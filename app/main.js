// Starts the app, works out who is here, and moves between screens.
import * as db from "./db.js";
import { h, draftsFor, settle, fail, broken, waiting, backOnline } from "./ui.js";
import { listScreen, addScreen, store } from "./clients.js";
import { clientScreen } from "./client.js";
import { teamScreen, accountScreen, forget, signingOut, ME } from "./team.js";
import { signInScreen, waitingScreen, iphone } from "./signin.js";

const view = document.getElementById("view"), bar = document.getElementById("bar"), offline = document.getElementById("offline"), off = document.getElementById("off");
let me = null, refresh = null, at = "", stuck = false;

const screens = {
  "": { name: "Clients", show: listScreen },
  new: { name: "Add client", show: addScreen },
  client: { name: "Client", show: clientScreen },
  team: { name: "Team", show: teamScreen, only: "owner" },
  account: { name: "Account", show: accountScreen }
};
const blank = (...kids) => { document.querySelectorAll("dialog").forEach(d => d.close()); const page = h("div", { class: "page" }, ...kids); view.replaceChildren(page); refresh = null; return page; };

const route = () => {
  if (!me) return;
  const [, name = "", ...rest] = location.hash.split("/");
  const allowed = screens[name] && (!screens[name].only || screens[name].only === me.role);
  const screen = screens[allowed ? name : ""];
  settle();
  if (at === "" && name !== "") store.scroll = scrollY;
  store.from = at && !(at in screens) ? at : null;   // the client being left, if it was one
  document.title = `${screen.name} | Teleios`;
  for (const a of bar.querySelectorAll("a[href^='#']")) a.getAttribute("href") === "#/" + (allowed && name !== "client" ? name : "") ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  const page = blank();
  refresh = screen.show(page, me, rest) || null;
  scrollTo(0, 0);
  if (at !== null) page.querySelector("h1")?.focus({ preventScroll: true });
  at = name === "client" ? rest[0] : name;
};

const cached = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const enter = async () => {
  stuck = false;
  // No signal: asking who this is would only keep them waiting. The phone knows who used it last,
  // and check() asks once there is a signal.
  if (!navigator.onLine && cached(ME)?.id && cached(ME).id === cached(db.SESSION)?.user?.id) { me = cached(ME); return open(); }
  const { data, error } = await db.auth.getSession();
  db.tidy(true);
  const session = data?.session, known = cached(ME);
  // An old login that could not be renewed for lack of signal has not ended: the phone still knows
  // who this is, so let them write things down. Any other missing login has ended.
  const unsure = !session && localStorage.getItem(db.SESSION) && (!navigator.onLine || error?.name === "AuthRetryableFetchError");
  if (!session && !unsure) return leave();
  if (session && known && known.id !== session.user.id) forget();
  try {
    if (!session) throw Object.assign(new Error(navigator.onLine ? "Couldn’t reach the server. Check your signal and try again." : "You’re offline."), { offline: true });
    me = await db.me(session.user.id);
  } catch (e) {
    if (e.ended) return end();
    if (!e.offline || !known || session && known.id !== session.user.id) { bar.hidden = true; stuck = true; return void blank(broken(e, enter)); }
    me = known;
  }
  db.arrived.error = db.arrived.code = null;
  return open();
};
// Says whether they were let in.
const open = () => {
  draftsFor(me.id);
  const ready = me.active && me.role !== "pending";
  if (ready) localStorage.setItem(ME, JSON.stringify(me)); else forget();
  bar.hidden = !ready;
  if (!ready) { store.list = null; document.title = "Teleios"; waitingScreen(blank(), me, enter); return false; }
  bar.querySelector("[href='#/team']").hidden = me.role !== "owner";
  route(); hint();
  return true;
};
// Has anything changed about this person's access? If not, only what is on the screen is brought up to date.
const check = async () => {
  try {
    const now = await db.me(me.id);
    if (now.role !== me.role || now.active !== me.active) return enter();
    refresh?.();
  } catch (e) { if (e.ended) end(); /* otherwise the next thing they press will say what is wrong */ }
};
// Every way a login can end comes through here, and leaves nothing about the person on the device.
const leave = () => {
  forget(); localStorage.removeItem(db.SESSION);
  me = null; at = null; store.list = null; bar.hidden = true;
  document.title = "Log in | Teleios";
  signInScreen(blank());
};

const LOGGED_OUT = "You’ve been logged out. For safety, anything that wasn’t saved has been cleared from this device.";
const end = async () => { me = null; await db.auth.signOut({ scope: "local" }).catch(() => {}); leave(); fail(LOGGED_OUT); };

// iPhones have no install button, so say how, once.
const hint = () => {
  if (!iphone || navigator.standalone || localStorage.getItem("teleios-crm-hint")) return;
  const strip = document.getElementById("hint");
  strip.replaceChildren(h("p", {}, "Keep this on your home screen: press Share, then “Add to Home Screen”."),
    h("button", { type: "button", class: "text", onclick: () => { localStorage.setItem("teleios-crm-hint", "1"); strip.replaceChildren(); } }, "Got it"));
};

const connection = () => {
  // The notice is part of the page. If you have scrolled past it, what you are looking at stays put.
  const root = document.documentElement, was = view.getBoundingClientRect().top, scrolled = scrollY > 0;
  root.style.overflowAnchor = "none";
  offline.hidden = off.hidden = navigator.onLine;
  if (scrolled) scrollBy(0, view.getBoundingClientRect().top - was);
  requestAnimationFrame(() => { root.style.overflowAnchor = ""; });
};
addEventListener("online", () => { const was = !offline.hidden; connection(); if (was) backOnline(); if (!db.configured) return; if (me) check(); else if (stuck) enter(); });
addEventListener("offline", connection);
connection();

if (!db.configured) blank(h("h1", {}, "Not connected yet"), h("p", {}, "Put the Supabase address and publishable key into app/config.js."));
else {
  blank(waiting());
  db.auth.onAuthStateChange((event, session) => {
    // The library must not be called from inside this callback, so step out of it first.
    if (event === "SIGNED_OUT" && !signingOut()) setTimeout(() => { if (me) { leave(); fail(LOGGED_OUT); } });
    if (event === "SIGNED_IN" && session.user.id !== me?.id) setTimeout(enter);
  });
  addEventListener("hashchange", () => { db.tidy(); route(); });
  // Coming back to the app: see what has changed, including your own access.
  let seen = Date.now();
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden) { seen = Date.now(); return; }
    if (!me || Date.now() - seen < 15000 || !navigator.onLine) return;
    check();
  });
  // Pressing the screen you are already on goes back to the top of it.
  bar.addEventListener("click", e => { if (e.target.closest("a")?.hash === location.hash || !location.hash && e.target.closest("a[href='#/']")) scrollTo(0, 0); });
  enter();
}

// --- installed copy and updates ---
if ("serviceWorker" in navigator) {
  const had = !!navigator.serviceWorker.controller;
  let asked = false, going = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if ((had || asked) && !going) { going = true; location.reload(); } });
  navigator.serviceWorker.register("sw.js").then(reg => {
    const offer = () => {
      if (!reg.waiting || !navigator.serviceWorker.controller) return;
      document.getElementById("update").replaceChildren(h("p", {}, "There’s a new version. What you’ve typed about clients is kept."),
        h("button", { type: "button", class: "text", onclick: () => { asked = true; reg.waiting.postMessage("take over"); } }, "Update"));
    };
    offer();
    reg.addEventListener("updatefound", () => reg.installing.addEventListener("statechange", offer));
    document.addEventListener("visibilitychange", () => document.hidden || reg.update().catch(() => {}));
  }).catch(() => { /* the app works without it, just not offline */ });
}
