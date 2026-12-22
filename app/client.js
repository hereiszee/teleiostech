// One client on one page: who they are, the tech work, the money and the history.
import * as db from "./db.js";
import { CURRENCY } from "./config.js";
import { h, put, refill, STAGES, TECH, SERVICES, word, money, percent, total, day, time, today, orSo, say, fail, swap, select, stageTag, confirmSheet, form, opener, waiting, broken } from "./ui.js";
import { store, clientFields } from "./clients.js";

const FEW = 6;   // history lines and tech notes shown before "Show more"

export const clientScreen = (page, me, [id]) => {
  const owner = me.role === "owner", tech = me.role === "tech", sales = me.role === "sales";
  const who = person => person === me.id ? "you" : db.nameOf(person), Who = person => { const w = who(person); return w[0].toUpperCase() + w.slice(1); };
  const known = store.list?.find(c => c.id === id);
  let c, team = [], redraw;

  const title = h("h1", { tabindex: -1 }, known?.name || "Client"), biz = h("p", { class: "sub" }, known?.business), at = h("div", {});
  const body = h("div", {}, waiting());
  page.classList.add("client");
  page.append(h("a", { class: "back", href: "#/" }, "Clients"), h("div", { class: "head" }, h("div", {}, title, biz), at), body);

  const load = async () => {
    const had = c;
    try {
      const [row, , people] = await Promise.all([db.client(id), db.loadNames(), owner && db.team()]);
      if (!page.isConnected) return;
      if (!row) {
        store.drop(id); title.textContent = "Not here"; biz.remove(); at.remove();
        return body.replaceChildren(h("p", {}, "This client has been deleted, or isn’t one of yours."));
      }
      c = row; team = people || [];
      store.patch(id, { name: c.name, business: c.business, phone: c.phone, email: c.email, stage: c.stage, assigned_to: c.assigned_to, client_tech: c.client_tech });
      redraw ||= build(); redraw(); log.load();
    } catch (e) {
      if (!page.isConnected) return;
      had ? fail(e.message) : body.replaceChildren(broken(e, () => { body.replaceChildren(waiting()); load(); }));
    }
  };
  const saved = async text => { await load(); say(text); };
  // Shows a change at once here and in the list, with an undo.
  const change = (was, value, set, save, told) => swap({ was, value, save, told, after: () => page.isConnected && log.load(),
    show: v => { store.patch(id, set(v)); if (page.isConnected) redraw(); } });
  const section = (name, action, ...kids) => { const head = h("h2", { id: "s-" + name.toLowerCase() }, name); return put(h("section", { "aria-labelledby": head.id }), h("div", { class: "bit" }, head, action), ...kids); };
  const button = (label, onclick, props) => h("button", { type: "button", class: "text", onclick, ...props }, label);

  // Everything is put on the page once. After that redraw() only refreshes what can have changed,
  // so a half-typed form is never swept away by something else being saved.
  const build = () => {
    const facts = h("dl", { class: "facts" });
    const edit = opener("Edit", () => ({ key: "edit:" + id, button: "Save", fields: clientFields, values: { ...c, notes: c.client_notes?.body || "" },
      save: v => db.saveClient(id, v), done: () => saved("Details saved.") }), { away: facts });
    const details = section("Details", !tech && edit[0], !tech && edit[1], facts);
    const remove = owner && h("div", { class: "last" }, button("Delete client", () => confirmSheet(`Delete ${c.name}?`, "Their details, notes, payments and history all go. This can’t be undone.", "Delete for good",
        async () => { await db.deleteClient(id); store.drop(id); location.replace("#/"); say(`${c.name} is deleted.`); }), { class: "text danger" }));

    const status = h("div", {}), notes = h("ul", { class: "log" }), write = h("div", {});
    const noteForm = () => form({ key: "tech-note:" + id, main: false, button: "Add note", fields: [{ name: "body", label: "Add a tech note", type: "area", rows: 2, max: 5000, required: "There’s nothing to add yet." }],
      save: (v, note) => db.addTechNote(note, id, v.body), done: async () => { write.replaceChildren(noteForm()); write.querySelector("textarea").focus({ preventScroll: true }); await saved("Note added."); } });
    if (!sales) write.append(noteForm());
    const work = section("Tech", status, write, notes);

    const sums = h("dl", { class: "sums" }), pays = h("ul", { class: "log" });
    const amounts = opener("Edit amounts", () => ({ key: "amounts:" + id, button: "Save amounts", values: c.client_money || {}, fields: [
      [{ name: "quoted", label: `Quoted (${CURRENCY})`, type: "money" }, { name: "monthly", label: `Every month (${CURRENCY})`, type: "money" }],
      owner && { name: "commission_pct", label: "Commission %", type: "money", hint: "Leave empty for no commission.", test: s => +s > 100 && "That’s more than 100%." }].filter(Boolean),
      save: v => db.saveMoney(id, v), done: () => saved("Amounts saved.") }), { away: sums });
    const pay = opener("Record a payment", () => payment(), { cls: "btn" });
    const cash = !tech && section("Money", amounts[0], amounts[1], sums, pay, pays);

    body.replaceChildren(); put(body, put(h("div", { class: "cols" }), ...(tech ? [h("div", {}, work), h("div", {}, details, log.box)] : [h("div", {}, details, work), h("div", {}, cash, log.box)])), remove);
    return () => {
      document.title = `${c.name} | Teleios`;
      title.textContent = c.name; biz.textContent = c.business;
      refill(at, tech ? stageTag(c.stage) : select({ tag: true, key: "stage", label: "Stage", options: STAGES, value: c.stage,
        pick: s => change(c.stage, s, v => ({ stage: c.stage = v }), v => db.setStage(id, v), v => `Moved to ${word(STAGES, v)}.`) }));
      refill(facts, factRows());
      refill(status, sales ? h("span", {}, TECH[techState()]) : select({ key: "tech", label: "Tech work", options: TECH, value: techState(),
        pick: s => change(techState(), s, v => { c.client_tech = { status: v }; return { client_tech: { status: v } }; }, v => db.setTech(id, v), v => `Tech work is ${word(TECH, v)}.`) }));
      few(notes, c.tech_notes, noteRow, sales ? "No notes from the tech side yet." : "No notes yet.");
      if (!tech) { refill(sums, sumRows()); few(pays, c.payments, payRow, "Nothing received yet."); }
    };
  };
  const techState = () => c.client_tech?.status || "not_started";
  // The first few, and a button for the rest, so that a long history does not bury what is under it.
  const open = new Set();
  const few = (list, items, line, none) => refill(list, !items.length && h("li", { class: "nothing" }, none), (open.has(list) ? items : items.slice(0, FEW)).map(x => orSo(() => line(x))),
    !open.has(list) && items.length > FEW && h("li", {}, button(`Show all ${items.length}`, () => { open.add(list); few(list, items, line, none); })));

  // --- details ---
  const fact = (label, value, tall) => h("div", { class: tall ? "tall" : null }, h("dt", {}, label), h("dd", {}, value || h("span", { class: "nil" }, "Not added")));
  const factRows = () => {
    const people = team.filter(p => p.active && p.role !== "pending" || p.id === c.assigned_to);
    return [
      fact("Phone", c.phone && h("a", { href: "tel:" + c.phone.replace(/[^\d+]/g, ""), "data-key": "phone" }, c.phone)),
      fact("Email", c.email && h("a", { href: "mailto:" + encodeURIComponent(c.email).replace("%40", "@"), "data-key": "email" }, c.email)),
      fact("Wants", c.services.map(s => SERVICES[s] || "unknown").join(", ")),
      fact("Notes", c.client_notes?.body && h("p", { class: "typed" }, c.client_notes.body), !!c.client_notes?.body),
      fact("Assigned to", owner && people.length ? select({ key: "assigned", label: "Assigned to", value: c.assigned_to, options: Object.fromEntries(people.map(p => [p.id, p.full_name + (p.id === me.id ? " (you)" : "")])),
        pick: p => change(c.assigned_to, p, v => ({ assigned_to: c.assigned_to = v }), v => db.reassign(id, v), v => `Assigned to ${who(v)}.`) }) : Who(c.assigned_to)),
      fact("Added by", `${Who(c.created_by)}, ${day(c.created_at)}`)];
  };

  // --- tech notes ---
  const lineWith = (content, foot, acts, slot) => h("li", {}, h("div", { class: "line" }, h("div", {}, content, foot), acts && h("div", { class: "acts" }, acts)), slot);
  const noteRow = n => {
    const text = h("p", { class: "typed" }, n.body), can = owner || tech && n.author_id === me.id;
    const edit = can && opener("Edit", () => ({ key: "edit-note:" + n.id, button: "Save note", values: { body: n.body }, fields: [{ name: "body", label: "Tech note", type: "area", max: 5000, required: "To get rid of it, cancel this and press remove." }],
      save: v => db.saveTechNote(n.id, v.body), done: () => saved("Note saved.") }), { away: text, key: "note-" + n.id });
    return lineWith(text, h("p", { class: "meta" }, `${Who(n.author_id)}, ${day(n.created_at)}`), can && [edit[0], button("Remove", () => confirmSheet("Remove this note?", "The history keeps a record of what it said.", "Remove note",
      async () => { await db.removeTechNote(n.id); await saved("Note removed."); }))], edit && edit[1]);
  };

  // --- money ---
  const sumRows = () => {
    const m = c.client_money || {}, got = total(c.payments), left = m.monthly == null && m.quoted > got ? m.quoted - got : 0;
    const sum = (label, value, part) => h("div", {}, h("dt", {}, label), h("dd", {}, value ?? h("span", { class: "nil" }, "Not set"), part && h("span", { class: "part" }, part)));
    return [sum("Received", money(got)), sum("Quoted", m.quoted != null ? money(m.quoted) : null), left > 0 && sum("Still to come", money(left)),
      m.monthly != null && sum("Every month", money(m.monthly)),
      m.commission_pct != null && sum("Commission", money(Math.round(got * m.commission_pct) / 100), ` ${percent(m.commission_pct)} of received`)];
  };
  const payment = p => ({ key: `payment:${p?.id || id}`, button: p ? "Save payment" : "Add payment", values: p || { paid_on: today() }, fields: [
    [{ name: "amount", label: `Amount (${CURRENCY})`, type: "money", required: "How much was it?", test: s => +s <= 0 && "That has to be more than nothing." },
      { name: "paid_on", label: "Date received", type: "date", required: "When did it come in?", maxDate: today(), test: s => s > today() ? "That date hasn’t happened yet." : s < "2000-01-01" && "Check the year." }],
    { name: "note", label: "Note", max: 500 }],
    save: (v, i) => p ? db.savePayment(p.id, v) : db.addPayment(i, id, v), done: v => saved(p ? "Payment saved." : `${money(v.amount)} recorded.`) });
  const payRow = p => {
    const what = h("p", {}, h("span", { class: "amount" }, money(p.amount)), p.note && ` ${p.note}`), edit = owner && opener("Edit", () => payment(p), { away: what, key: "pay-" + p.id });
    if (edit) edit[0].setAttribute("aria-label", `Edit the ${money(p.amount)} payment`);
    return lineWith(what, h("p", { class: "meta" }, `${day(p.paid_on)}, recorded by ${who(p.recorded_by)}`), owner && [edit[0], button("Remove", () => confirmSheet(`Remove ${money(p.amount)}?`, "It comes off the total. The history keeps a record of it.", "Remove payment",
      async () => { await db.removePayment(p.id); await saved("Payment removed."); }), { "aria-label": `Remove the ${money(p.amount)} payment` })], edit && edit[1]);
  };

  // --- history ---
  const log = (() => {
    const list = h("ul", { class: "log history" }), more = button("Show more", () => next()), wait = h("div", {}, waiting());
    let lines = [], shown = FEW, end = false;
    const draw = () => { refill(list, lines.slice(0, shown).map(a => orSo(() => h("li", {}, h("div", {}, told(a)), h("p", { class: "meta" }, `${day(a.at)}, ${time(a.at)}`))))); more.hidden = end && shown >= lines.length; };
    const fetch = async before => { const some = await db.log(id, before); wait.remove(); end = some.length < 50; return some; };
    const next = async () => {
      try { if (shown >= lines.length) lines.push(...await fetch(lines.at(-1))); shown = shown === FEW ? 50 : shown + 50; draw(); } catch (e) { fail(e.message); }
    };
    more.hidden = true;
    return { box: section("History", null, wait, list, more),
      load: async () => { try { lines = await fetch(); shown = Math.min(shown, 50); draw(); } catch (e) { lines.length ? fail(e.message) : wait.replaceChildren(broken(e, load)); } } };
  })();
  const label = { name: "Name", business: "Business", phone: "Phone", email: "Email", services: "Wants", quoted: "Quoted", monthly: "Every month", commission_pct: "Commission", amount: "Amount", paid_on: "Date", note: "Note", body: "Note" };
  const show = (field, v) => v == null || v === "" || Array.isArray(v) && !v.length ? "nothing" : field === "services" ? v.map(s => SERVICES[s] || "unknown").join(", ")
    : field === "commission_pct" ? percent(v) : ["quoted", "monthly", "amount"].includes(field) ? money(v) : field === "paid_on" ? day(v) : v;
  const diffs = d => h("ul", { class: "diffs" }, Object.entries(d).map(([f, [from, to]]) => h("li", {}, `${label[f]}: ${show(f, from)} to ${show(f, to)}`)));
  const told = ({ kind, detail: d, actor_id }) => {
    const by = actor_id ? Who(actor_id) : "Someone in the database", p = (text, ...more) => [h("p", { class: "typed" }, `${by} ${text}`), ...more];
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

  load();
  return load;
};
