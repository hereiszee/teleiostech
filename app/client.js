// One client: who they are, where they have got to, the tech work, the money and the history.
import * as db from "./db.js";
import { h, fit, STAGES, TECH, SERVICES, money, percent, total, day, time, today, orSo, say, fail, sheet, choose, confirmSheet, form, back, waiting, broken } from "./ui.js";
import { store, clientFields } from "./clients.js";

export const clientScreen = (page, me, [id, tab]) => {
  const owner = me.role === "owner", tech = me.role === "tech", canEdit = !tech, canTech = !(me.role === "sales");
  const tabs = ["details", "tech", !tech && "money", "history"].filter(Boolean);
  if (!tabs.includes(tab)) tab = tech ? "tech" : "details";
  const known = store.list?.find(c => c.id === id);
  const who = person => person === me.id ? "you" : db.nameOf(person);
  let c;

  const title = h("h1", { class: "name", tabindex: -1 }, known?.name || "client"), head = h("div", { class: "head" }, title), body = h("section", { "aria-label": tab }, waiting());
  page.classList.add("client");
  const side = h("div", {}, h("nav", { class: "tabs", "aria-label": "About this client" }, tabs.map(t =>
    h("a", { href: `#/client/${id}/${t}`, "aria-current": t === tab ? "page" : null, onclick: e => { e.preventDefault(); location.replace(`#/client/${id}/${t}`); } }, t))), body);
  page.append(back("#/", "back to clients"), head, side);

  const load = async () => {
    const had = c;
    try {
      const [row] = await Promise.all([db.client(id), db.loadNames()]);
      if (!page.isConnected) return;
      if (!row) {
        title.className = ""; title.textContent = "not here";
        return side.replaceChildren(h("p", {}, "This client has been deleted, or isn’t one of yours."));
      }
      c = row; draw();
    } catch (e) {
      if (!page.isConnected) return;
      had ? fail(e.message) : body.replaceChildren(broken(e, () => { body.replaceChildren(waiting()); load(); }));
    }
  };
  // Show a change straight away, put it back if the database says no.
  const swap = async (get, set, value, save, told) => {
    const was = get();
    set(value); draw();
    try { await save(value); store.list = null; say(told(value), () => swap(get, set, was, save, told)); if (tab === "history") load(); }
    catch (e) { set(was); draw(); fail(`Not changed. ${e.message}`); }
  };
  const saved = async text => { store.list = null; await load(); say(text); };
  const inSheet = (heading, options) => { const d = sheet(heading, form({ ...options, done: v => { d.close(); return options.done(v); } })); };

  const draw = () => {
    document.title = `${c.name} | Teleios`;
    title.textContent = c.name; title.style = fit(c.name);
    const stage = [h("small", {}, "stage"), h("span", {}, STAGES[c.stage])];
    head.replaceChildren(title, c.business && h("p", { class: "biz" }, c.business),
      canEdit ? h("button", { type: "button", class: "btn main stage", onclick: () => choose("move to", STAGES, c.stage, s =>
          swap(() => c.stage, v => { c.stage = v; }, s, v => db.setStage(id, v), v => `${c.name} is now at ${STAGES[v]}.`)) }, ...stage, h("b", {}, "change"))
        : h("p", { class: "stage flat" }, ...stage),
      (c.phone || c.email) && h("div", { class: "row reach" },
        c.phone && h("a", { class: "btn", href: "tel:" + c.phone.replace(/[^\d+]/g, "") }, "call"),
        c.email && h("a", { class: "btn", href: "mailto:" + encodeURIComponent(c.email).replace("%40", "@") }, "email")));
    body.replaceChildren(...[views[tab]()].flat().filter(Boolean));
  };

  const fact = (label, value, extra) => h("div", {}, h("dt", {}, label), h("dd", {}, value || h("span", { class: "nil" }, "not added"), extra));
  const views = {
    details: () => [
      h("dl", {},
        fact("phone", c.phone), fact("email", c.email),
        fact("wants", c.services.length && h("ul", {}, c.services.map(s => h("li", {}, SERVICES[s])))),
        fact("notes", c.client_notes?.body && h("p", { class: "typed" }, c.client_notes.body)),
        fact("looked after by", who(c.assigned_to), owner && h("button", { type: "button", class: "text", onclick: giveTo }, "change")),
        fact("added by", `${who(c.created_by)}, ${day(c.created_at)}`)),
      canEdit && h("button", { type: "button", class: "btn", onclick: edit }, "edit details"),
      owner && h("p", { class: "last" }, h("button", { type: "button", class: "text", onclick: () => confirmSheet(`delete ${c.name}?`,
        "Their details, notes, payments and history all go. This can’t be undone.", "delete for good",
        async () => { await db.deleteClient(id); store.list = null; location.replace("#/"); say(`${c.name} is deleted.`); }) }, "delete this client"))
    ],
    tech: () => {
      const status = c.client_tech?.status || "not_started";
      return [
        canTech ? h("button", { type: "button", class: "btn state", onclick: () => choose("tech work is", TECH, status, s =>
            swap(() => c.client_tech.status, v => { c.client_tech.status = v; }, s, v => db.setTech(id, v), v => `Tech work is ${TECH[v]}.`)) }, h("small", {}, "tech work"), h("span", {}, TECH[status]), h("b", {}, "change"))
          : h("p", { class: "state flat" }, h("small", {}, "tech work"), h("span", {}, TECH[status])),
        canTech && form({ key: "tech-note:" + id, main: false, button: "add note", fields: [{ name: "body", label: "add a note", type: "area", rows: 3, max: 5000, required: "There’s nothing to add yet." }],
          save: (v, note) => db.addTechNote(note, id, v.body), done: () => saved("Note added.") }),
        c.tech_notes.length ? h("ul", { class: "log" }, c.tech_notes.map(n => h("li", {},
          h("p", { class: "meta" }, `${day(n.created_at)}, ${who(n.author_id)}`),
          h("div", {}, h("p", { class: "typed" }, n.body),
            canTech && (owner || n.author_id === me.id) && h("p", { class: "acts" },
              h("button", { type: "button", class: "text", onclick: () => inSheet("change note", { key: "edit-note:" + n.id, button: "save note", values: { body: n.body },
                fields: [{ name: "body", label: "note", type: "area", rows: 6, max: 5000, required: "To get rid of it, close this and press remove." }],
                save: v => db.saveTechNote(n.id, v.body), done: () => saved("Note saved.") }) }, "change"),
              h("button", { type: "button", class: "text", onclick: () => confirmSheet("remove this note?", "It leaves this list. The history keeps a record of what it said.", "remove note",
                async () => { await db.removeTechNote(n.id); await saved("Note removed."); }) }, "remove"))))))
          : h("p", { class: "nothing" }, canTech ? "No notes yet. Write down what you did, or what you’re waiting for." : "The tech side hasn’t written any notes yet.")
      ];
    },
    money: () => {
      const m = c.client_money || {}, got = total(c.payments), left = m.monthly == null && m.quoted > got ? m.quoted - got : 0;
      return [
        h("p", { class: "sum" }, h("small", {}, "received so far"), h("span", {}, money(got))),
        h("dl", {},
          fact("quoted", m.quoted != null && money(m.quoted)),
          left > 0 && fact("still to come", money(left)),
          fact("every month", m.monthly != null && money(m.monthly)),
          m.commission_pct != null && fact("commission", `${money(Math.round(got * m.commission_pct) / 100)}, which is ${percent(m.commission_pct)} of what’s been received`)),
        h("div", { class: "row" },
          h("button", { type: "button", class: "btn", onclick: () => payment() }, "record a payment"),
          h("button", { type: "button", class: "btn", onclick: amounts }, "set amounts")),
        h("h2", {}, "payments"),
        c.payments.length ? h("ul", { class: "log" }, c.payments.map(p => orSo(() => h("li", {},
          h("p", { class: "meta" }, `${day(p.paid_on)}, recorded by ${who(p.recorded_by)}`),
          h("div", {}, h("p", { class: "amount" }, money(p.amount)), p.note && h("p", { class: "typed" }, p.note),
            owner && h("p", { class: "acts" },
              h("button", { type: "button", class: "text", "aria-label": `change the ${money(p.amount)} payment`, onclick: () => payment(p) }, "change"),
              h("button", { type: "button", class: "text", "aria-label": `remove the ${money(p.amount)} payment`, onclick: () => confirmSheet(`remove ${money(p.amount)}?`, "It comes off the total. The history keeps a record of it.", "remove payment",
                async () => { await db.removePayment(p.id); await saved("Payment removed."); }) }, "remove")))))))
          : h("p", { class: "nothing" }, "Nothing received yet.")
      ];
    },
    history: () => {
      const list = h("ul", { class: "log" }), more = h("button", { type: "button", class: "btn", hidden: true }, "show earlier"), wait = waiting();
      let last;
      const next = async () => {
        try {
          const some = await db.log(id, last);
          wait.remove();
          list.append(...some.map(a => orSo(() => h("li", {}, h("p", { class: "meta" }, `${day(a.at)}, ${time(a.at)}`), h("div", {}, told(a))))));
          last = some.at(-1) || last; more.hidden = some.length < 50;
        } catch (e) { wait.replaceWith(broken(e, load)); if (last) fail(e.message); }
      };
      more.onclick = next; next();
      return [wait, list, more];
    }
  };

  // --- history, in words ---
  const label = { name: "the name", business: "the business", phone: "the phone", email: "the email", services: "what they want", quoted: "the quote", monthly: "the monthly amount", commission_pct: "commission", amount: "the amount", paid_on: "the date", note: "the note", body: "a tech note" };
  const show = (field, v) => v == null || v === "" || Array.isArray(v) && !v.length ? "nothing" : field === "services" ? v.map(s => word(SERVICES, s)).join(", ")
    : field === "commission_pct" ? percent(v) : ["quoted", "monthly", "amount"].includes(field) ? money(v) : field === "paid_on" ? day(v) : v;
  const diffs = d => h("ul", { class: "diffs" }, Object.entries(d).map(([f, [from, to]]) => h("li", {}, `${label[f]}: from ${show(f, from)} to ${show(f, to)}`)));
  const word = (set, key) => set[key] || "unknown";
  const told = ({ kind, detail: d, actor_id }) => {
    const by = actor_id ? who(actor_id) : "someone in the database", By = by[0].toUpperCase() + by.slice(1);
    const p = (text, ...more) => [h("p", { class: "typed" }, `${By} ${text}`), ...more];
    switch (kind) {
      case "created": return p(d.for ? `added this client for ${who(d.for)}` : "added this client");
      case "edited": return p("changed the details", diffs(d));
      case "notes_edited": return p("wrote in the notes");
      case "stage": return p(`moved them from ${word(STAGES, d.from)} to ${word(STAGES, d.to)}`);
      case "reassigned": return p(`passed them from ${who(d.from)} to ${who(d.to)}`);
      case "tech_status": return p(`set tech work to ${word(TECH, d.to)}. It was ${word(TECH, d.from)}`);
      case "tech_note": return p("added a tech note");
      case "tech_note_edited": return p("changed a tech note", diffs(d));
      case "tech_note_removed": return p(`removed a tech note that said: ${d.body || "nothing"}`);
      case "money_edited": return p("changed the amounts", diffs(d));
      case "payment": return p(`recorded a payment of ${money(d.amount)}, dated ${day(d.paid_on)}`);
      case "payment_edited": return p("changed a payment", diffs(d));
      case "payment_removed": return p(`removed a payment of ${money(d.amount)}, dated ${day(d.paid_on)}`);
      default: return p("made a change");
    }
  };

  // --- panels ---
  const edit = () => inSheet("edit details", { key: "edit:" + id, button: "save details", fields: clientFields,
    values: { ...c, notes: c.client_notes?.body || "" },
    save: v => db.saveClient(id, v), done: () => saved("Details saved.") });
  const giveTo = async () => {
    try {
      const people = (await db.team()).filter(p => p.active && p.role !== "pending");
      choose("looked after by", Object.fromEntries(people.map(p => [p.id, [p.full_name, p.role]])), c.assigned_to, p =>
        swap(() => c.assigned_to, v => { c.assigned_to = v; }, p, v => db.reassign(id, v), v => `${c.name} is now looked after by ${who(v)}.`));
    } catch (e) { fail(e.message); }
  };
  const amounts = () => inSheet("set amounts", { key: "amounts:" + id, button: "save amounts", values: c.client_money || {}, fields: [
    { name: "quoted", label: "quoted", type: "money" },
    { name: "monthly", label: "every month", type: "money", hint: "For continued payment. Leave empty if there isn’t one." },
    owner && { name: "commission_pct", label: "commission %", type: "money", hint: "Leave empty for no commission.", test: s => +s > 100 && "That’s more than 100%." }].filter(Boolean),
    save: v => db.saveMoney(id, v), done: () => saved("Amounts saved.") });
  const payment = p => inSheet(p ? "change payment" : "record a payment", { key: `payment:${p?.id || id}`, button: p ? "save payment" : "add payment", values: p || { paid_on: today() }, fields: [
    { name: "amount", label: "amount", type: "money", required: "How much was it?", test: s => +s <= 0 && "That has to be more than nothing." },
    { name: "paid_on", label: "date received", type: "date", required: "When did it come in?", maxDate: today(), test: s => s > today() ? "That date hasn’t happened yet." : s < "2000-01-01" && "Check the year." },
    { name: "note", label: "note", max: 500 }],
    save: (v, i) => p ? db.savePayment(p.id, v) : db.addPayment(i, id, v), done: v => saved(p ? "Payment saved." : `${money(v.amount)} recorded.`) });

  load();
  return () => { if (!document.querySelector("dialog") && !page.contains(document.activeElement?.closest("form"))) load(); };
};
