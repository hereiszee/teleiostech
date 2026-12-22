// Small building blocks shared by every screen.
import { CURRENCY } from "./config.js";

// Text always goes in as text, never as HTML, so nothing a person types can become markup.
export const h = (tag, props, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  return put(el, ...kids);
};
// Adds children, leaving out the ones a condition turned off.
export const put = (el, ...kids) => { el.append(...kids.flat().filter(k => k != null && k !== false && k !== "")); return el; };
// Redraws part of a screen without losing your place: an open form stays, and so does the focus.
export const refill = (el, ...kids) => {
  if (el.querySelector("form")) return;
  const key = el.contains(document.activeElement) && document.activeElement.closest("[data-key]")?.dataset.key;
  el.replaceChildren(); put(el, ...kids);
  if (key) (el.querySelector(`[data-key="${key}"]`) || el.closest("section")?.querySelector("button"))?.focus({ preventScroll: true });
};

export const STAGES = { new_lead: "New lead", contacted: "Contacted", quoted: "Quoted", paid: "Paid", continued_payment: "Continued payment", declined: "Declined" };
export const TECH = { not_started: "Not started", in_progress: "In progress", waiting_on_client: "Waiting on client", done: "Done" };
export const SERVICES = { it_support: "IT support", cloud_email: "Cloud and email", website: "Website", app: "App", automation: "Software and automation" };
export const ROLES = {
  owner: ["Owner", "Sees and changes everything, and manages the team."],
  sales: ["Sales", "Sees only the clients they look after. Sets amounts and records payments for them."],
  tech: ["Tech", "Sees every client and the tech work. Never sees money."],
  pending: ["No access yet", "Can log in, but sees nothing."]
};

// Stage and tech words in the middle of a sentence.
export const word = (set, key) => (set[key] || "unknown").toLowerCase();

// narrowSymbol: "$1,200", where British formatting would otherwise say "US$1,200".
const cash = new Intl.NumberFormat("en-GB", { style: "currency", currency: CURRENCY, currencyDisplay: "narrowSymbol" });
const round = new Intl.NumberFormat("en-GB", { style: "currency", currency: CURRENCY, currencyDisplay: "narrowSymbol", maximumFractionDigits: 0 });
// The database refuses amounts and dates that make no sense. If one is there anyway, say so in
// words and carry on, so that it can never hide the rest of the screen.
const real = n => n != null && n !== "" && Number.isFinite(+n);
export const money = n => real(n) ? (Number.isInteger(+n) ? round : cash).format(n) : "unknown amount";
export const percent = n => real(n) ? +n + "%" : "unknown share";
export const total = list => list.reduce((sum, p) => sum + (real(p.amount) ? Math.round(p.amount * 100) : 0), 0) / 100;
export const orSo = line => { try { return line(); } catch { return h("li", {}, h("p", { class: "meta" }, "This line can’t be shown.")); } };
const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const date = d => new Date(/^\d{4}-\d\d-\d\d$/.test(d) ? d + "T12:00" : d);
export const day = d => isNaN(date(d)) ? "unknown date" : dayFormat.format(date(d));
export const time = d => isNaN(date(d)) ? "unknown time" : date(d).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
export const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const newId = () => crypto.randomUUID();

// --- telling people what happened ---
const notice = document.getElementById("notice"), alarm = document.getElementById("alarm");
let timer, saidAt = 0, missed = false;
const hush = () => { clearTimeout(timer); missed = false; notice.replaceChildren(); alarm.replaceChildren(); };
const slab = (text, label, act) => h("div", { class: "slab" }, h("p", {}, text),
  h("button", { type: "button", class: "text", onclick: () => { hush(); act && act(); } }, label));
// On moving to another screen: clear what is old, keep what was only just said.
export const settle = () => { if (Date.now() - saidAt > 800) hush(); };
export const say = (text, undo) => { hush(); saidAt = Date.now(); notice.append(slab(text, undo ? "Undo" : "OK", undo)); timer = setTimeout(hush, 7000); };
export const fail = text => { hush(); saidAt = Date.now(); alarm.append(slab(text, "OK")); };

// The signal is back. Nothing is sent by itself: say what is still waiting and which button saves it.
export const backOnline = () => {
  const held = [...document.querySelectorAll("form[data-held]")], again = missed;
  for (const f of held) {
    const p = f.querySelector(".err");
    p.removeAttribute("role"); p.textContent = "Not saved yet. " + f.dataset.held; p.hidden = false; // the message below is read out, so this is not
  }
  say(["Back online.", again && "Your last change wasn’t made, so make it again.", ...held.map(f => f.dataset.held)].filter(Boolean).join(" "));
  // It comes unasked, so it must not land on the button it names or on the field being typed in.
  const box = notice.getBoundingClientRect();
  for (const e of [...held.map(f => f.querySelector("button:not([type])")), document.activeElement.closest("input,textarea,select")]) {
    const r = e?.getBoundingClientRect();
    if (r && r.bottom > box.top && r.top < box.bottom && r.left < box.right && r.right > box.left) e.scrollIntoView({ block: "nearest" });
  }
};

// Changes something straight away, offers an undo, and puts it back if the database says no.
export const swap = async ({ was, value, show, save, told, after }) => {
  show(value);
  try { await save(value); say(told(value), () => swap({ was: value, value: was, show, save, told, after })); after?.(); }
  catch (e) { show(was); fail(`Not changed. ${e.message}`); missed = !!e.offline; }
};

// --- choosing one of a few: the phone's or computer's own menu ---
// With tag it looks like the small coloured label, and the real select lies over it.
export const select = ({ label, options, value, pick, tag, key, id }) => {
  const s = h("select", { id, "aria-label": label, "data-key": key, onchange: () => pick(s.value),
    // On some computers an arrow key changes a closed menu at once. Open it instead, so that
    // passing three stages on the way to the fourth is not saved as three changes.
    onkeydown: e => { if (/^Arrow/.test(e.key) && s.showPicker) { e.preventDefault(); try { s.showPicker(); } catch { /* already open */ } } } },
    Object.entries(options).map(([v, text]) => h("option", { value: v }, text)));
  const face = tag && h("span", { "aria-hidden": "true" }), el = tag ? h("span", { class: "pick" }, face, s) : s;
  el.show = v => { s.value = v; if (face) { face.className = "tag " + v; face.textContent = options[v]; } };
  el.show(value);
  return el;
};
export const stageTag = v => h("span", { class: "tag " + v }, STAGES[v]);

// --- the one thing that interrupts: making sure about something that can't be undone ---
export const confirmSheet = (title, text, label, act, kept) => {
  const b = h("button", { type: "button", class: "btn danger" }, label), err = h("p", { class: "err", role: "alert", hidden: true });
  const d = h("dialog", { "aria-labelledby": "sheet-title" }, h("h2", { id: "sheet-title" }, title), h("p", {}, text), err,
    h("div", { class: "row" }, b, h("button", { type: "button", class: "btn", onclick: () => d.close() }, "Cancel")));
  let done = false;
  d.addEventListener("click", e => e.target === d && d.close());
  d.addEventListener("close", () => { d.remove(); if (!done) kept?.(); });
  b.onclick = () => busy(b, async () => {
    try { await act(); done = true; d.close(); } catch (e) { err.textContent = `Not done. ${e.message}`; err.hidden = false; }
  });
  document.body.append(d);
  d.showModal();
};
// Holds a button while its work is going on, so a second press cannot do it twice.
export const busy = async (button, work, label = "One moment") => {
  if (button.getAttribute("aria-disabled")) return;
  const was = button.textContent;
  button.setAttribute("aria-disabled", "true"); button.textContent = label;
  try { return await work(); } finally { button.removeAttribute("aria-disabled"); button.textContent = was; }
};

// --- unsaved typing, kept on this phone until it is saved or thrown away ---
let owner = "";
const PREFIX = "teleios-crm-draft:";
export const draftsFor = id => { owner = id; };
export const draft = {
  get: key => { try { return JSON.parse(localStorage.getItem(PREFIX + owner + ":" + key)); } catch { return null; } },
  set: (key, v) => { try { localStorage.setItem(PREFIX + owner + ":" + key, JSON.stringify(v)); } catch { /* storage full or blocked: the form still holds it */ } },
  drop: key => localStorage.removeItem(PREFIX + owner + ":" + key),
  dropAll: () => Object.keys(localStorage).filter(k => k.startsWith(PREFIX)).forEach(k => localStorage.removeItem(k))
};

// --- forms ---
const asMoney = s => s.replace(/[^\d.,-]/g, "").replace(/,(?=\d{3}(\D|$))/g, "");
const control = (f, value) => {
  const id = "f-" + f.name, shared = { id, name: f.name, maxlength: f.max, autocomplete: f.autocomplete || "off", "aria-required": f.required ? "true" : null, value: value ?? "" };
  if (f.type === "area") return h("textarea", { ...shared, rows: f.rows || 3 });
  if (f.type === "money") return h("input", { ...shared, type: "text", inputmode: "decimal", maxlength: 14 });
  return h("input", { ...shared, type: f.type || "text", inputmode: f.inputmode, autocapitalize: f.caps, max: f.maxDate, enterkeyhint: f.enter });
};
// fields: [{ name, label, type, required, hint, max }]. save(values, id) throws if it did not work.
// done(values, id) runs once it has worked and the unsaved copy is gone.
// cancel() puts the screen back; reopen() is there so that throwing typing away can be undone.
export const form = options => {
  const { key, fields, values = {}, button, save, done, main = true, cancel, reopen } = options;
  const kept = key && draft.get(key), id = kept?.id || newId();
  const start = { ...values, ...kept?.values };
  const err = h("p", { class: "err", role: "alert", hidden: true });
  const submit = h("button", { class: main ? "btn main" : "btn" }, button);
  const problems = {};
  const quit = cancel && (() => {
    const typed = key && draft.get(key);
    if (key) draft.drop(key);
    cancel();
    if (typed) say("Not saved.", reopen && (() => { draft.set(key, typed); reopen(); }));
  });
  const row = f => {
    if (Array.isArray(f)) return h("div", { class: "pair" }, f.map(row));
    if (f.type === "checks") return h("fieldset", { class: "checks" }, h("legend", {}, f.label), Object.entries(f.options).map(([v, label]) =>
      h("label", { class: "check" }, h("input", { type: "checkbox", name: f.name, value: v, checked: (start[f.name] || []).includes(v) }), h("span", {}, label))));
    const input = control(f, start[f.name]), p = problems[f.name] = h("p", { class: "problem", id: input.id + "-p", hidden: true });
    if (f.hint) input.setAttribute("aria-describedby", input.id + "-h");
    return h("div", { class: "field" }, h("label", { for: input.id }, f.label), f.hint && h("small", { id: input.id + "-h" }, f.hint), input, p);
  };
  const flat = fields.flat(), rows = fields.map(row);
  const read = () => Object.fromEntries(flat.map(f => [f.name, f.type === "checks"
    ? [...el.querySelectorAll(`[name=${f.name}]:checked`)].map(c => c.value) : el.elements[f.name].value]));
  const check = v => {
    let first;
    for (const f of flat) {
      if (f.type === "checks") continue;
      const s = f.type === "money" ? asMoney(v[f.name]) : v[f.name].trim(), input = el.elements[f.name];
      const wrong = f.required && !s ? f.required
        : f.type === "money" && s && !/^\d{1,9}(\.\d{1,2})?$/.test(s) ? "Type an amount, like 250 or 99.50."
        : f.type === "email" && s && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? "That email doesn’t look right."
        : f.test && f.test(s);
      problems[f.name].hidden = !wrong; problems[f.name].textContent = wrong || "";
      input.setAttribute("aria-invalid", !!wrong);
      input.setAttribute("aria-describedby", [f.hint && input.id + "-h", wrong && input.id + "-p"].filter(Boolean).join(" "));
      if (wrong) first ||= input;
      v[f.name] = f.type === "money" ? (s === "" ? null : +s) : s;
    }
    first?.focus();
    return !first;
  };
  const found = kept && h("p", { class: "kept" }, "You typed this earlier and didn’t save it. ",
    h("button", { type: "button", class: "text", onclick: () => { draft.drop(key); const fresh = form(options); el.replaceWith(fresh); fresh.querySelector("input,textarea").focus(); } }, "Start again"));
  const el = h("form", { novalidate: true,
    onkeydown: e => {
      if (e.key === "Escape" && quit) { e.preventDefault(); quit(); }
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); el.requestSubmit(); }
    },
    oninput: () => key && draft.set(key, { id, values: read(), tried: !!el.dataset.held }),
    onsubmit: async e => {
      e.preventDefault();
      const v = read();
      err.hidden = true; err.setAttribute("role", "alert");
      if (!check(v)) return;
      delete el.dataset.held;
      await busy(submit, async () => {
        try {
          await save(v, id);
        } catch (e) {
          if (e.offline) { hold(); if (key) draft.set(key, { id, values: read(), tried: true }); }
          err.textContent = `Not saved. ${e.message}` + (key && e.offline ? " What you typed is kept on this phone. Press the button again when you’re back." : "");
          return void (err.hidden = false);
        }
        if (key) draft.drop(key);
        await done?.(v, id);
      }, "Saving");
    } }, found, ...rows, err, h("div", { class: "row" }, submit, quit && h("button", { type: "button", class: "btn", onclick: quit }, "Cancel")));
  // Marks a form whose save failed for lack of signal, with what to do about it. See backOnline.
  const hold = () => { el.dataset.held = `Press ${button} to ${key ? "save" : "try again"}.`; };
  if (kept?.tried) hold();
  return el;
};

// A button that makes way for a small form, and comes back when it is saved or cancelled.
// away: anything else to hide meanwhile. options(): what form() needs, asked for each time it opens.
export const opener = (label, options, { away, key, cls = "text" } = {}) => {
  const slot = h("div", { class: "slot" }), b = h("button", { type: "button", class: cls, "data-key": key, onclick: () => open() }, label);
  const shut = () => { slot.replaceChildren(); b.hidden = false; if (away) away.hidden = false; b.focus({ preventScroll: true }); };
  const open = quiet => {
    const o = options();
    hush(); // a message must not cover the form
    slot.replaceChildren(form({ ...o, cancel: shut, reopen: open, done: (v, id) => { shut(); return o.done(v, id); } }));
    b.hidden = true; if (away) away.hidden = true;
    if (quiet !== true) slot.querySelector("input,textarea").focus();
  };
  if (draft.get(options().key)) open(true);
  return [b, slot];
};
export const waiting = () => h("p", { class: "wait", role: "status" }, "Loading");
// Something that could not load: say why, offer the way out.
export const broken = (e, again) => h("div", { class: "empty" }, h("p", {}, e.message), h("button", { type: "button", class: "btn", onclick: again }, "Try again"));
