// The team (owners only) and your own account.
import * as db from "./db.js";
import { h, refill, fresh, ROLES, say, fail, swap, select, confirmSheet, form, draft, waiting, broken, busy } from "./ui.js";

export const teamScreen = (page, me) => {
  const rows = h("tbody"), count = h("span", { class: "count" }), wait = h("div", {}, waiting());
  const table = h("table", { class: "team", hidden: true }, h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Name"), h("th", { scope: "col", class: "wide" }, "Email"), h("th", { scope: "col" }, "Access"))), rows);
  page.append(h("h1", { tabindex: -1 }, "Team ", count), wait, table,
    h("dl", { class: "facts aside" }, Object.values(ROLES).map(([name, what]) => h("div", { class: "tall" }, h("dt", {}, name), h("dd", { class: "meta" }, what)))),
    h("p", { class: "aside" }, "To add someone, create a login for them in Supabase under Authentication, Users. They then appear here, waiting for you to give them a role."));
  let people = [];
  // One choice per person: their role, or switched off. Switched off remembers the role.
  const now = p => p.active ? p.role : "off";
  const change = (p, value) => {
    const show = v => { Object.assign(p, v === "off" ? { active: false } : { role: v, active: true }); draw(); };
    const save = v => db.setAccess(p.id, v === "off" ? { active: false } : { role: v, active: true });
    if (p.id !== me.id) return swap({ key: "access:" + p.id, was: now(p), value, show, save, told: v => v === "off" ? `${p.full_name} can’t see anything any more.` : v === "pending" ? `${p.full_name} has no access yet.` : `${p.full_name}: ${ROLES[v][0].toLowerCase()}.` });
    // Your own access could shut you out, so that asks first. Anyone else's has an undo.
    confirmSheet("Change your own access?", "You may not be able to undo this yourself. Another owner can.", "Change it", async () => { await save(value); location.reload(); }, draw);
  };
  const draw = () => {
    count.textContent = people.length; table.hidden = false;
    refill(rows, people.map(p => h("tr", {},
      h("td", {}, p.full_name, p.id === me.id && " (you)", h("span", { class: "sub" }, p.email)),
      h("td", { class: "wide" }, p.email),
      h("td", {}, select({ key: p.id, label: `Access for ${p.full_name}`, value: now(p), pick: v => change(p, v),
        options: { ...(p.role === "pending" && { pending: "Needs a role" }), owner: "Owner", sales: "Sales", tech: "Tech", off: "Switched off" } })))));
  };
  const load = async () => {
    try {
      people = await fresh(db.team); wait.replaceChildren();
      people.sort((a, b) => (a.role !== "pending" || !a.active) - (b.role !== "pending" || !b.active) || b.active - a.active);
      draw();
    } catch (e) { people.length ? fail(e.message) : wait.replaceChildren(broken(e, load)); }
  };
  load();
  return load;
};

export const ME = "teleios-crm-me";
// What this device keeps about the person: who they are, and anything half typed.
export const forget = () => { draft.dropAll(); localStorage.removeItem(ME); };
let onPurpose = false;
export const signingOut = () => onPurpose;
export const signOut = async button => busy(button, async () => {
  onPurpose = true; forget();
  try { await db.auth.signOut({ scope: "local" }); } catch { /* no signal: forgetting the login on this phone is what matters */ }
  localStorage.removeItem(db.SESSION);
  history.replaceState(null, "", location.pathname); location.reload();   // the next person starts on the list
}, "Logging out");

export const accountScreen = (page, me) => {
  page.classList.add("narrow");
  page.append(h("h1", { tabindex: -1 }, "Account"),
    h("p", {}, `${me.email}, ${ROLES[me.role][0].toLowerCase()}`),
    form({ main: false, button: "Save name", values: { name: me.full_name }, fields: [{ name: "name", label: "Your name", required: "The team needs something to call you.", max: 80, caps: "words", autocomplete: "name", hint: "Shown beside everything you add." }],
      save: async v => { await db.rename(me.id, v.name); me.full_name = v.name; say("Name saved."); } }),
    form({ main: false, button: "Set password", fields: [{ name: "password", label: "New password", type: "password", required: "Type a new password.", max: 72, autocomplete: "new-password", hint: "At least 10 characters. Three or four random words work well.", test: s => s.length < 10 && "Make it at least 10 characters." }],
      save: async v => { await db.ask(db.auth.updateUser({ password: v.password })); page.querySelector("[name=password]").value = ""; say("Password set."); } }),
    h("div", { class: "last" }, h("button", { type: "button", class: "btn", onclick: e => signOut(e.currentTarget) }, "Log out"),
      h("p", { class: "meta" }, "Logging out clears anything unsaved from this device.")));
};
