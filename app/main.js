// Starts the app, works out who is here, and moves between screens.
import * as db from "./db.js";
import { h, draftsFor, settle, fail, broken, waiting } from "./ui.js";
import { listScreen, addScreen, store } from "./clients.js";
import { clientScreen } from "./client.js";
import { teamScreen, accountScreen, ME } from "./team.js";
import { signInScreen, waitingScreen, iphone } from "./signin.js";

const view = document.getElementById("view"), bar = document.getElementById("bar"), offline = document.getElementById("offline");
let me = null, refresh = null, at = "";

const screens = {
  "": { name: "clients", show: listScreen },
  new: { name: "add a client", show: addScreen },
  client: { name: "client", show: clientScreen },
  team: { name: "team", show: teamScreen, only: "owner" },
  account: { name: "account", show: accountScreen }
};
const blank = (...kids) => { const page = h("div", { class: "page" }, ...kids); view.replaceChildren(page); refresh = null; return page; };

const route = () => {
  if (!me) return;
  const [, name = "", ...rest] = location.hash.split("/");
  const allowed = screens[name] && (!screens[name].only || screens[name].only === me.role);
  const screen = screens[allowed ? name : ""];
  settle();
  if (at === "" && name !== "") store.scroll = scrollY;
  const sameClient = name === "client" && at === rest[0];
  document.querySelectorAll("dialog").forEach(d => d.close());
  document.title = `${screen.name} | Teleios`;
  for (const a of bar.querySelectorAll("a[href^='#']")) a.toggleAttribute("aria-current", a.getAttribute("href") === "#/" + (allowed ? name : ""));
  const page = blank();
  refresh = screen.show(page, me, rest) || null;
  // Changing tab on the same client keeps your place. Anywhere else starts at the top.
  if (sameClient) page.querySelector(".tabs [aria-current]")?.focus({ preventScroll: true });
  else { scrollTo(0, 0); if (at !== null) page.querySelector("h1")?.focus({ preventScroll: true }); }
  at = name === "client" ? rest[0] : name;
};

const enter = async () => {
  const { data } = await db.auth.getSession();
  const session = data?.session;
  // No signal and an old login: the phone still knows who this is, so let them write things down.
  if (!session && !(localStorage.getItem(db.SESSION) && !navigator.onLine)) { leave(); return; }
  try {
    if (!session) throw Object.assign(new Error("You’re offline."), { offline: true });
    me = await db.me(session.user.id);
    localStorage.setItem(ME, JSON.stringify(me));
  } catch (e) {
    const known = JSON.parse(localStorage.getItem(ME) || "null");
    if (!e.offline || !known || session && known.id !== session.user.id) { bar.hidden = true; return void blank(broken(e, enter)); }
    me = known;
  }
  draftsFor(me.id);
  const ready = me.active && me.role !== "pending";
  bar.hidden = !ready;
  if (!ready) { store.list = null; document.title = "Teleios"; return void waitingScreen(blank(), me, enter); }
  bar.querySelector("[href='#/team']").hidden = me.role !== "owner";
  if (["invite", "recovery"].includes(db.arrived.type) && !location.hash.startsWith("#/")) history.replaceState(null, "", "#/account");
  route(); hint();
};
const leave = () => {
  me = null; at = null; store.list = null; bar.hidden = true;
  document.title = "Log in | Teleios";
  signInScreen(blank());
};

// iPhones have no install button, so say how, once.
const hint = () => {
  if (!iphone || navigator.standalone || localStorage.getItem("teleios-crm-hint")) return;
  const strip = document.getElementById("hint");
  strip.replaceChildren(h("p", {}, "Keep this on your home screen: press share, then “add to home screen”."),
    h("button", { type: "button", class: "text", onclick: () => { localStorage.setItem("teleios-crm-hint", "1"); strip.replaceChildren(); } }, "got it"));
};

const connection = () => { offline.hidden = navigator.onLine; };
addEventListener("online", () => { connection(); if (db.configured) me ? refresh?.() : enter(); });
addEventListener("offline", connection);
connection();

if (!db.configured) blank(h("h1", {}, "not connected yet"), h("p", {}, "Put the Supabase address and publishable key into app/config.js."));
else {
  blank(waiting());
  db.auth.onAuthStateChange((event, session) => {
    // The library must not be called from inside this callback, so step out of it first.
    if (event === "SIGNED_OUT" && me && localStorage.getItem(ME)) setTimeout(() => { leave(); fail("You’ve been logged out. Log in again to carry on."); });
    if (event === "SIGNED_IN" && session.user.id !== me?.id) setTimeout(enter);
  });
  addEventListener("hashchange", route);
  // Coming back to the app: see what has changed, including your own access.
  let seen = Date.now();
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden) { seen = Date.now(); return; }
    if (!me || Date.now() - seen < 15000 || !navigator.onLine) return;
    try {
      const now = await db.me(me.id);
      if (now.role !== me.role || now.active !== me.active) return enter();
      refresh?.();
    } catch { /* the next thing they press will say what is wrong */ }
  });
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
      document.getElementById("update").replaceChildren(h("p", {}, "There’s a new version. Anything you’ve typed is kept."),
        h("button", { type: "button", class: "text", onclick: () => { asked = true; reg.waiting.postMessage("take over"); } }, "update"));
    };
    offer();
    reg.addEventListener("updatefound", () => reg.installing.addEventListener("statechange", offer));
    document.addEventListener("visibilitychange", () => document.hidden || reg.update().catch(() => {}));
  }).catch(() => { /* the app works without it, just not offline */ });
}
