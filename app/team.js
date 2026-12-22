// The team (owners only) and your own account.
import * as db from "./db.js";
import { h, fit, ROLES, say, fail, sheet, choose, form, draft, waiting, broken, busy } from "./ui.js";

export const teamScreen = (page, me) => {
  const list = h("ul", { class: "list team" }, waiting());
  page.append(h("h1", { tabindex: -1 }, "team"), list, h("p", { class: "aside" }, "To add someone, create a login for them in Supabase under Authentication, Users. They then appear here, waiting for you to give them access."));
  const save = async (p, values, text) => {
    try { await db.setAccess(p.id, values); await load(); say(text); }
    catch (e) { fail(`Not changed. ${e.message}`); }
  };
  const open = p => {
    const roles = Object.fromEntries(Object.entries(ROLES).filter(([r]) => r !== "pending" || p.role === "pending"));
    if (!p.active) return sheet(p.full_name, h("p", {}, "Their access is switched off. Clients they added are still here."),
      h("button", { type: "button", class: "btn", onclick: e => { e.target.closest("dialog").close(); save(p, { active: true }, `${p.full_name} is back, as ${ROLES[p.role][0]}.`); } }, "switch access back on"));
    choose(`${p.full_name} is`, roles, p.role, role => save(p, { role }, `${p.full_name} is now ${ROLES[role][0]}.`));
    document.querySelector("dialog .sheet").append(h("p", { class: "last" }, h("button", { type: "button", class: "text", onclick: e => {
      e.target.closest("dialog").close(); save(p, { active: false }, `${p.full_name} can’t see anything any more.`); } }, p.id === me.id ? "switch off my own access" : "switch off their access")));
  };
  const load = async () => {
    try {
      const people = await db.team();
      people.sort((a, b) => (a.role !== "pending" || !a.active) - (b.role !== "pending" || !b.active) || b.active - a.active);
      list.replaceChildren(...people.map(p => h("li", {}, h("button", { type: "button", onclick: () => open(p) },
        h("span", { class: "name", style: fit(p.full_name) }, p.full_name),
        h("span", { class: "biz" }, p.email),
        h("span", { class: "side stage" }, !p.active ? "switched off" : p.role === "pending" ? "needs a role" : ROLES[p.role][0], p.id === me.id && ", you")))));
    } catch (e) { list.replaceChildren(h("li", {}, broken(e, load))); }
  };
  load();
  return () => { if (!document.querySelector("dialog")) load(); };
};

export const ME = "teleios-crm-me";
export const signOut = async button => busy(button, async () => {
  draft.dropAll();
  localStorage.removeItem(ME); // first, so that main.js knows this was on purpose
  try { await db.auth.signOut({ scope: "local" }); } catch { /* no signal: forgetting the login on this phone is what matters */ }
  localStorage.removeItem(db.SESSION);
  location.replace(location.pathname); location.reload();
}, "signing out");

export const accountScreen = (page, me) => {
  page.classList.add("narrow");
  if (["invite", "recovery"].includes(db.arrived.type)) page.append(h("p", { class: "kept" }, "You’re in. Set a password below so you can log in without an email next time."));
  page.append(h("h1", { tabindex: -1 }, "account"),
    h("p", {}, `${me.email}, ${ROLES[me.role][0]}`),
    form({ main: false, button: "save name", values: { name: me.full_name }, fields: [{ name: "name", label: "your name", required: "The team needs something to call you.", max: 80, caps: "words", autocomplete: "name", hint: "Shown beside everything you add." }],
      save: async v => { await db.rename(me.id, v.name); me.full_name = v.name; say("Name saved."); } }),
    form({ main: false, button: "set password", fields: [{ name: "password", label: "new password", type: "password", required: "Type a new password.", max: 72, autocomplete: "new-password", hint: "At least 10 characters. Three or four random words work well.", test: s => s.length < 10 && "Make it at least 10 characters." }],
      save: async v => { await db.ask(db.auth.updateUser({ password: v.password })); page.querySelector("[name=password]").value = ""; say("Password set."); } }),
    h("p", { class: "last" }, h("button", { type: "button", class: "btn", onclick: e => signOut(e.currentTarget) }, "sign out"),
      h("small", {}, "Signing out clears anything unsaved from this device.")));
};
