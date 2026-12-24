// One client on one page: who they are, the tech work, the money and the history.
import * as db from "./db.js";
import { CURRENCY } from "./config.js";
import { h, put, refill, STAGES, TECH, SERVICES, word, money, percent, total, day, time, today, orSo, draft, fresh, moved, say, fail, swap, select, stageTag, confirmSheet, form, opener, waiting, broken } from "./ui.js";
import { store, clientFields } from "./clients.js";

const wide = matchMedia("(min-width:781px)");
const LOST = "This client has been deleted, or isn’t one of yours any more.";
// Only the main number is dialled: not an extension, not a second number, and not the 0 in "+44 (0)20".
const dial = s => {
  const main = (s.match(/[+\d][\d\s().\u2010-\u2015-]*/g) || []).find(n => n.replace(/\D/g, "").length > 4) || s;
  const plus = main.trim().startsWith("+");
  return "tel:" + (plus ? "+" : "") + (plus ? main.replace(/\(0\)/, "") : main).replace(/\D/g, "");
};

const FEW = 6;   // history lines and tech notes shown before "Show more"

export const clientScreen = (page, me, [id]) => {
  const owner = me.role === "owner", tech = me.role === "tech", sales = me.role === "sales";
  const who = person => person === me.id ? "you" : db.nameOf(person), Who = person => { const w = who(person); return w[0].toUpperCase() + w.slice(1); };
  const known = store.list?.find(c => c.id === id);
  let c, team = [], redraw;

  const title = h("h1", { tabindex: -1 }, known?.name || "Client"), biz = h("p", { class: "sub" }, known?.business), at = h("div", {});
  const body = h("div", {}, waiting());
  page.classList.add("client");
  page.append(h("a", { class: "back", href: "#/" }, h("span", { "aria-hidden": "true" }, "←"), "Clients"), h("div", { class: "head" }, h("div", {}, title, biz), at), body);

  const load = async () => {
    const had = c;
    try {
      const [row, , people] = await fresh(() => Promise.all([db.client(id), db.loadNames(), owner && db.team()]));
      if (!page.isConnected) return;
      if (!row) {
        store.drop(id); title.textContent = "Not here"; biz.remove(); at.remove();
        return body.replaceChildren(h("p", {}, "This client has been deleted, or isn’t one of yours."));
      }
      c = row; team = people || [];
      store.patch(id, { name: c.name, business: c.business, phone: c.phone, email: c.email, stage: c.stage, assigned_to: c.assigned_to, client_tech: c.client_tech });
      const typing = !redraw && body.contains(document.activeElement) && document.activeElement.name;
      redraw ||= build(); redraw(); log.load();
      if (typing) body.querySelector(`[name="${typing}"]`)?.focus({ preventScroll: true });
    } catch (e) {
      if (!page.isConnected) return;
      if (had) return fail(e.message);
      // What you typed about them earlier is still here to read and carry on with. Not while it is
      // being typed in, though: a second try must not sweep it away.
      if (body.querySelector("form")) return;
      const kept = Object.values(forms).map(f => f()).filter(o => draft.get(o.key)).map(o => h("section", {}, h("h2", {}, `${draft.get(o.key).about}, not saved yet`), form({ ...o, done: (...a) => { body.replaceChildren(waiting()); return o.done(...a); } })));
      body.replaceChildren(broken(e, () => { body.replaceChildren(waiting()); load(); })); put(body, kept);
    }
  };
  const saved = async (text, but) => { await load(); but ? fail(but) : say(text); };
  // When something is refused, see whether the client is still there, because that is the likelier reason.
  const still = save => (...a) => save(...a).then(r => { moved(); return r; }, async e => {
    if (["23503", "42501", "gone"].includes(e.code) && !await db.exists(id).catch(() => true)) e.message = LOST;
    throw e;
  });
  // What was just saved goes on the page before the form closes. Until the client has loaded again,
  // a form opened once more would otherwise start from the old copy and be refused as a clash.
  const keep = (save, set) => still(async (v, ...a) => {
    const row = await save(v, ...a);
    if (c) { set(row, v); if (page.isConnected) redraw(); }
  });
  const swapIn = list => row => { c[list] = c[list].map(x => x.id === row.id ? { ...x, ...row } : x); };
  // Shows a change at once here and in the list, with an undo.
  const change = (what, was, value, set, save, names, told) => swap({ key: `${what}:${id}`, was, value, save: still(save), told, name: names, after: () => page.isConnected && load(),
    show: v => { store.patch(id, set(v)); if (page.isConnected) redraw(); } });
  const them = () => c?.name || known?.name || "this client";
  // The forms on this page. was: what the form may replace. See over() in db.js.
  const place = "on their page";
  const forms = {
    edit: () => ({ key: "edit:" + id, client: id, about: `The changes to ${them()}`, place, button: "Save", fields: clientFields, values: c && db.detailsOf(c), was: c && db.detailsOf(c), reload: load,
      save: keep((v, _, was, tries) => db.saveClient(id, v, was, tries), (_, { notes, ...v }) => {
        Object.assign(c, v, { client_notes: { body: notes } }); store.patch(id, { name: v.name, business: v.business, phone: v.phone, email: v.email });
      }), done: () => saved("Details saved.") }),
    note: () => ({ key: "tech-note:" + id, client: id, about: `The tech note on ${them()}`, place, main: false, button: "Add note", fields: [{ name: "body", label: "Add a tech note", type: "area", rows: 2, max: 5000, required: "There’s nothing to add yet." }], reload: load,
      save: still((v, note, _, tries) => db.addTechNote(note, id, v, tries)), done: () => saved("Note added.") }),
    pay: () => payment(),
    amounts: () => ({ key: "amounts:" + id, client: id, about: `The amounts for ${them()}`, place, button: "Save amounts", values: c?.client_money || {}, was: c?.client_money, reload: load, fields: [
      [{ name: "quoted", label: `Quoted (${CURRENCY})`, type: "money" }, { name: "monthly", label: `Every month (${CURRENCY})`, type: "money" }],
      owner && { name: "commission_pct", label: "Commission %", type: "money", share: true, hint: "Leave empty for no commission.", test: s => +s > 100 && "That’s more than 100%." }].filter(Boolean),
      save: keep((v, _, was, tries) => db.saveMoney(id, v, was, tries), row => { c.client_money = row; }), done: () => saved("Amounts saved.") })
  };
  const section = (name, action, ...kids) => { const head = h("h2", { id: "s-" + name.toLowerCase() }, name); return put(h("section", { "aria-labelledby": head.id }), h("div", { class: "bit" }, head, action), ...kids); };
  const button = (label, onclick, props) => h("button", { type: "button", class: "text", onclick, ...props }, label);

  // Everything is put on the page once. After that redraw() only refreshes what can have changed,
  // so a half-typed form is never swept away by something else being saved.
  const build = () => {
    const facts = h("dl", { class: "facts" });
    const edit = opener("Edit", forms.edit, { away: facts });
    const details = section("Details", !tech && edit[0], !tech && edit[1], facts);
    const remove = owner && h("div", { class: "last" }, button("Delete client", () => confirmSheet(`Delete ${c.name}?`, "Their details, notes, payments and history all go. This can’t be undone.", "Delete for good",
        async () => { await db.deleteClient(id); draft.about().filter(d => d.client === id).forEach(d => draft.drop(d.key)); store.drop(id); location.replace("#/"); say(`${c.name} is deleted.`); }), { class: "text danger" }));

    const status = h("div", {}), notes = h("ul", { class: "log" }), write = h("div", {});
    const noteForm = () => form({ ...forms.note(), done: async () => { write.replaceChildren(noteForm()); write.querySelector("textarea").focus({ preventScroll: true }); await saved("Note added."); } });
    if (!sales) write.append(noteForm());
    const work = section("Tech", status, write, notes);

    const sums = h("dl", { class: "sums" }), pays = h("ul", { class: "log" });
    const amounts = opener("Edit amounts", forms.amounts, { away: sums });
    const pay = opener("Record a payment", forms.pay, { cls: "btn" });
    const cash = !tech && section("Money", amounts[0], amounts[1], sums, pay, pays);

    // Two columns, or one below the other: money comes before the tech work, except for tech.
    const cols = h("div", { class: "cols" });
    const arrange = () => {
      if (cols.isConnected && !page.isConnected) return;
      const at = document.activeElement;
      cols.replaceChildren(...(wide.matches ? tech ? [[work], [details, log.box]] : [[details, work], [cash, log.box]] : [tech ? [work, details, log.box] : [details, cash, work, log.box]]).map(col => h("div", {}, col)));
      if (cols.contains(at)) at.focus({ preventScroll: true });   // turning the phone round must not close the keyboard
    };
    arrange(); wide.addEventListener("change", arrange);
    page.addEventListener("shut", () => redraw());
    body.replaceChildren(); put(body, cols, remove);
    return () => {
      document.title = `${c.name} | Teleios`;
      title.textContent = c.name; biz.textContent = c.business;
      refill(at, tech ? stageTag(c.stage) : select({ tag: true, key: "stage", label: "Stage", options: STAGES, value: c.stage,
        pick: s => change("stage", c.stage, s, v => ({ stage: c.stage = v }), (v, froms) => db.setStage(id, v, froms), v => word(STAGES, v), v => `Moved to ${word(STAGES, v)}.`) }));
      refill(facts, factRows());
      refill(status, sales ? h("span", {}, TECH[techState()]) : select({ key: "tech", label: "Tech work", options: TECH, value: techState(),
        pick: s => change("tech", techState(), s, v => { c.client_tech = { status: v }; return { client_tech: { status: v } }; }, (v, froms) => db.setTech(id, v, froms), v => word(TECH, v), v => `Tech work is ${word(TECH, v)}.`) }));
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
      fact("Phone", c.phone && h("a", { href: dial(c.phone), "data-key": "phone" }, c.phone)),
      fact("Email", c.email && h("a", { href: "mailto:" + encodeURIComponent(c.email).replace("%40", "@"), "data-key": "email" }, c.email)),
      fact("Wants", c.services.map(s => SERVICES[s] || "unknown").join(", ")),
      fact("Notes", c.client_notes?.body && h("p", { class: "typed" }, c.client_notes.body), !!c.client_notes?.body),
      fact("Assigned to", owner && people.length ? select({ key: "assigned", label: "Assigned to", value: c.assigned_to, options: Object.fromEntries(people.map(p => [p.id, p.full_name + (p.id === me.id ? " (you)" : "")])),
        pick: p => change("assigned", c.assigned_to, p, v => ({ assigned_to: c.assigned_to = v }), (v, froms) => db.reassign(id, v, froms), who, v => `Assigned to ${who(v)}.`) }) : Who(c.assigned_to)),
      fact("Added by", `${Who(c.created_by)}, ${day(c.created_at)}`)];
  };

  // --- tech notes ---
  const lineWith = (row, content, foot, acts, slot) => h("li", { "data-row": row }, h("div", { class: "line" }, h("div", {}, content, foot), acts && h("div", { class: "acts" }, acts)), slot);
  const noteRow = n => {
    const text = h("p", { class: "typed" }, n.body), can = owner || tech && n.author_id === me.id;
    const edit = can && opener("Edit", () => ({ key: "edit-note:" + n.id, client: id, about: `The changed note on ${them()}`, place, button: "Save note", values: { body: n.body }, was: { updated_at: n.updated_at }, reload: load, fields: [{ name: "body", label: "Tech note", type: "area", max: 5000, required: "To get rid of it, cancel this and press remove." }],
      save: keep((v, _, was, tries) => db.saveTechNote(n.id, v, was, tries), swapIn("tech_notes")), done: () => saved("Note saved.") }), { away: text, key: "note-" + n.id });
    return lineWith(n.id, text, h("p", { class: "meta" }, `${Who(n.author_id)}, ${day(n.created_at)}`), can && [edit[0], button("Remove", () => confirmSheet("Remove this note?", "The history keeps a record of what it said.", "Remove note",
      async () => { await still(db.removeTechNote)(n.id); await saved("Note removed."); }))], edit && edit[1]);
  };

  // --- money ---
  const sumRows = () => {
    const m = c.client_money || {}, got = total(c.payments), left = m.quoted > got ? m.quoted - got : 0, monthly = m.monthly != null && +m.monthly !== 0;
    const sum = (label, value, part) => h("div", {}, h("dt", {}, label), h("dd", {}, value ?? h("span", { class: "nil" }, "Not set"), part && h("span", { class: "part" }, part)));
    return [sum("Received", money(got)), sum("Quoted", m.quoted != null ? money(m.quoted) : null), left > 0 && (monthly ? sum("Still to come", h("span", { class: "nil" }, "Not worked out alongside monthly payments")) : sum("Still to come", money(left))),
      monthly && sum("Every month", money(m.monthly)),
      m.commission_pct != null && sum("Commission", money(Math.round(got * m.commission_pct) / 100), ` ${percent(m.commission_pct)} of received`)];
  };
  const payment = p => ({ key: `payment:${p?.id || id}`, client: id, about: p ? `The changed payment for ${them()}` : `The payment for ${them()}`, place, was: p && { updated_at: p.updated_at }, reload: load, button: p ? "Save payment" : "Add payment", values: p || { paid_on: today() }, fields: [
    [{ name: "amount", label: `Amount (${CURRENCY})`, type: "money", required: "How much was it?", test: s => +s <= 0 && "That has to be more than nothing." },
      { name: "paid_on", label: "Date received", type: "date", required: "When did it come in?", maxDate: today(), test: s => s > today() ? "That date hasn’t happened yet." : s < "2000-01-01" && "Check the year." }],
    { name: "note", label: "Note", max: 500 }],
    save: p ? keep((v, _, was, tries) => db.savePayment(p.id, v, was, tries), swapIn("payments")) : still((v, i, _, tries) => db.addPayment(i, id, v, tries, owner)),
    // Only sales can get a first payment back: it arrived before they changed it, and they may not correct one.
    done: (v, _, first) => saved(p ? "Payment saved." : `${money(v.amount)} recorded.`, first && `${money(first.amount)}, dated ${day(first.paid_on)}, was recorded the first time you pressed. What you changed after that wasn’t. Ask an owner to correct it.`) });
  const payRow = p => {
    const what = h("p", {}, h("span", { class: "amount" }, money(p.amount)), p.note && ` ${p.note}`), edit = owner && opener("Edit", () => payment(p), { away: what, key: "pay-" + p.id });
    if (edit) edit[0].setAttribute("aria-label", `Edit the ${money(p.amount)} payment`);
    return lineWith(p.id, what, h("p", { class: "meta" }, `${day(p.paid_on)}, recorded by ${who(p.recorded_by)}`), owner && [edit[0], button("Remove", () => confirmSheet(`Remove ${money(p.amount)}?`, "It comes off the total. The history keeps a record of it.", "Remove payment",
      async () => { await still(db.removePayment)(p.id); await saved("Payment removed."); }), { "aria-label": `Remove the ${money(p.amount)} payment` })], edit && edit[1]);
  };

  // --- history ---
  const log = (() => {
    const list = h("ul", { class: "log history" }), more = button("Show more", () => next()), wait = h("div", {}, waiting());
    let lines = [], shown = FEW, end = false;
    const draw = () => { refill(list, lines.slice(0, shown).map(a => orSo(() => h("li", {}, h("div", {}, told(a)), h("p", { class: "meta" }, `${day(a.at)}, ${time(a.at)}`))))); more.hidden = end && shown >= lines.length; };
    const fetch = async before => { const some = await db.log(id, before); wait.remove(); end = some.length < 50; return some; };
    const next = async () => {
      const were = list.children.length, on = document.activeElement === more;
      try { if (shown >= lines.length) lines.push(...await fetch(lines.at(-1))); shown = shown === FEW ? 50 : shown + 50; draw(); } catch (e) { return fail(e.message); }
      // The button has gone, so carry on from the first new line.
      const line = more.hidden && on && list.children[were]; if (line) { line.tabIndex = -1; line.focus({ preventScroll: true }); }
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
      case "tech_status": return p(`changed tech work from ${word(TECH, d.from)} to ${word(TECH, d.to)}`);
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
