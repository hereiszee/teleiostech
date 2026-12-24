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
// Redraws part of a screen without losing your place. A row (data-row) with a form open in it stays
// as it is while the others around it are redrawn, and the focus stays where it was. If what had
// the focus has gone, the row that took its place gets it, or else the section's first button.
export const refill = (el, ...kids) => {
  const active = document.activeElement, had = el.contains(active) && active !== el, key = had && active.closest("[data-key]")?.dataset.key, nth = had ? [...el.children].findIndex(k => k.contains(active)) : -1;
  const open = [...el.children].filter(k => k.dataset.row && k.querySelector("form"));
  const list = put(document.createDocumentFragment(), ...kids), next = [...list.childNodes].map(k => open.find(o => o.dataset.row === k.dataset?.row) || k);
  next.unshift(...open.filter(o => !next.includes(o)));   // somebody removed it: what was typed still stays
  for (const old of [...el.childNodes]) if (!open.includes(old)) old.remove();
  let at = el.firstChild;
  for (const k of next) k === at ? at = at.nextSibling : el.insertBefore(k, at);
  if (!had || el.contains(document.activeElement)) return;
  const near = el.children[Math.min(nth, el.children.length - 1)];
  (key && el.querySelector(`[data-key="${CSS.escape(key)}"]`) || near?.querySelector(active.localName + "[data-key]") || near?.querySelector("[data-key]") || el.closest("section")?.querySelector("button") || document.querySelector("[aria-pressed=true]"))?.focus({ preventScroll: true });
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
const notice = document.getElementById("notice"), alarm = document.getElementById("alarm"), slabs = notice.parentElement;
let timer, lasts = 0, saidAt = 0, missed = false, back = null;
const hush = () => { clearTimeout(timer); lasts = 0; missed = false; notice.replaceChildren(); alarm.replaceChildren(); };
const slab = (text, label, act) => h("div", { class: "slab" }, h("p", {}, text),
  h("button", { type: "button", class: "text", "aria-keyshortcuts": act ? "Control+Z" : null, onclick: () => { const had = slabs.contains(document.activeElement); hush(); if (had) goBack(); act && act(); } }, label));
// Pressing a message away puts the focus back where it was before.
const goBack = () => {
  const key = back?.dataset?.key;
  (back?.isConnected ? back : key && document.querySelector(`[data-key="${CSS.escape(key)}"]`))?.focus({ preventScroll: true });
  if (document.activeElement === document.body) document.querySelector("h1")?.focus({ preventScroll: true });
};
// A message does not vanish while it is pointed at or has the focus.
const rest = () => { clearTimeout(timer); if (lasts && !slabs.matches(":focus-within") && !(matchMedia("(hover:hover)").matches && slabs.matches(":hover"))) timer = setTimeout(hush, lasts); };
slabs.addEventListener("focusin", e => { if (!slabs.contains(e.relatedTarget)) back = e.relatedTarget; });
for (const on of ["focusin", "focusout", "mouseenter", "mouseleave"]) slabs.addEventListener(on, () => setTimeout(rest));
addEventListener("keydown", e => {
  const undo = (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !e.target.closest("input:not([type=checkbox]),textarea") && notice.querySelector("[aria-keyshortcuts]");
  if (undo) { e.preventDefault(); undo.click(); }
});
// On moving to another screen: clear what is old, keep what was only just said.
export const settle = () => { if (Date.now() - saidAt > 800) hush(); };
export const say = (text, undo) => { hush(); saidAt = Date.now(); notice.append(slab(text, undo ? "Undo" : "OK", undo)); lasts = undo ? 15000 : 7000; rest(); };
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
// Changes to the same thing (key) go one after another, in the order they were made, so what is
// shown at the end is what was saved last. save(value, froms) must only replace a value in froms.
// That way neither a change nor an undo wipes out what somebody else has just done.
const lines = new Map(), moves = { n: 0, waiting: 0, idle: Promise.resolve() };
export const swap = o => {
  const { key, was, value, show, save, told, name, after } = o;
  const line = lines.get(key) || { waiting: 0, maybe: [], last: Promise.resolve() };
  lines.set(key, line);
  if (!line.waiting) { line.froms = [was, ...line.maybe]; line.clash = null; }
  line.waiting++; moves.waiting++; moves.n++;
  show(value);
  const run = async () => {
    try {
      if (line.clash) throw line.clash;
      await save(value, line.froms);
      line.froms = [value]; line.maybe = [];
      if (line.waiting === 1) { say(told(value), () => swap({ ...o, was: value, value: was })); after?.(); }
    } catch (e) {
      const lost = e.offline && !e.unsent;
      if (lost) { line.maybe.push(value); line.froms.push(value); }   // it may have arrived all the same
      if ("now" in e) { line.froms = [e.now]; line.maybe = []; line.clash = e; }
      if (line.waiting === 1) show(line.froms[0]);
      fail(`${lost ? "This may not have changed" : "Not changed"}. ${e.message}${"now" in e && name ? ` It’s now ${name(e.now)}.` : ""}`); missed = !!e.offline;
      if ("now" in e) after?.();
    } finally { line.waiting--; moves.waiting--; moves.n++; }
  };
  line.last = line.last.then(run);
  moves.idle = Promise.all([moves.idle, line.last]);
  return line.last;
};
// Something was saved some other way: whatever is loading now is from before it.
export const moved = () => { moves.n++; };
// Loads something, and loads it again if a change was made meanwhile: what came back is from before it.
export const fresh = async get => {
  for (;;) {
    const n = moves.n, got = await get();
    if (n === moves.n && !moves.waiting) return got;
    await moves.idle;
  }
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
  const from = document.activeElement, around = from.closest("section");
  const b = h("button", { type: "button", class: "btn danger" }, label), err = h("p", { class: "err", role: "alert", hidden: true });
  // It opens on Cancel, so pressing Enter twice never removes anything.
  const d = h("dialog", { "aria-labelledby": "sheet-title", "aria-describedby": "sheet-text" }, h("h2", { id: "sheet-title" }, title), h("p", { id: "sheet-text" }, text), err,
    h("div", { class: "row" }, b, h("button", { type: "button", class: "btn", autofocus: true, onclick: () => d.close() }, "Cancel")));
  let done = false;
  d.addEventListener("click", e => {
    const r = d.getBoundingClientRect();
    if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
  });
  d.addEventListener("close", () => {
    d.remove(); if (!done) kept?.();
    if (document.activeElement === document.body) (from.isConnected ? from : around?.isConnected ? around.querySelector("button:not([hidden]),select") : document.querySelector("h1"))?.focus({ preventScroll: true });
  });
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

// --- unsaved typing, kept on this device until it is saved or thrown away ---
let owner = "";
const PREFIX = "teleios-crm-draft:";
export const draftsFor = id => { owner = id; };
export const draft = {
  get: key => { try { return JSON.parse(localStorage.getItem(PREFIX + owner + ":" + key)); } catch { return null; } },
  set: (key, v) => { try { localStorage.setItem(PREFIX + owner + ":" + key, JSON.stringify(v)); } catch { /* storage full or blocked: the form still holds it */ } },
  about: () => Object.keys(localStorage).filter(k => k.startsWith(PREFIX + owner + ":")).map(k => k.slice((PREFIX + owner + ":").length)).map(key => ({ ...draft.get(key), key })).filter(d => d.about),
  drop: key => localStorage.removeItem(PREFIX + owner + ":" + key),
  dropAll: () => Object.keys(localStorage).filter(k => k.startsWith(PREFIX)).forEach(k => localStorage.removeItem(k))
};

// --- forms ---
// An amount is digits, with thousands commas, a currency symbol in front and pence if you like.
// Anything else, "2k" or "1200 or 1500", is not guessed at: null means it could not be read.
const asMoney = (s, share) => {
  const m = (share ? /^(\d+)(\.\d{1,2})?\s?%?$/ : /^\p{Sc}?\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?$/u).exec(s), whole = m && m[1].replaceAll(",", "");
  return m && whole.length <= 9 ? whole + (m[2] || "") : null;
};
// Marks nobody can see come along when a name or number is copied from a chat or a contact card.
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]+/g, SEEN = /[^\s\u00ad\u034f\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202f\u2060-\u206f\u2800\u3164\uffa0]/;
const clean = (f, s) => f.type === "password" ? s : SEEN.test(s) ? (f.type === "area" ? s : s.replace(UNSEEN, " ")).trim() : "";
const count = new Intl.NumberFormat("en-GB");
const tooLong = (f, s) => { const n = f.max ? [...s].length - f.max : 0; return n > 0 && `That’s ${count.format(n)} character${n === 1 ? "" : "s"} too long. The most is ${count.format(f.max)}.`; };
const touch = matchMedia("(pointer:coarse)");
const control = (f, value) => {
  const shared = { id: "f-" + f.name, name: f.name, autocomplete: f.autocomplete || "off", "aria-required": f.required ? "true" : null, value: value ?? "" };
  if (f.type === "area") return h("textarea", { ...shared, rows: f.rows || 3 });
  if (f.type === "money") return h("input", { ...shared, type: "text", inputmode: "decimal" });
  return h("input", { ...shared, type: f.type || "text", inputmode: f.inputmode, autocapitalize: f.caps, max: f.maxDate });
};
// fields: [{ name, label, type, required, hint, max }].
// save(values, id, was, tries) throws if it did not work. was: what the form was opened on, which is
// all it may replace. tries: what it sent before without hearing whether that arrived.
// done(values, id, said) runs once it has worked and the unsaved copy is gone. said: what save() returned.
// cancel() puts the screen back; reopen() is there so that throwing typing away can be undone.
// about, place: what this is and where it is kept, for when its screen is no longer showing.
export const form = options => {
  const { key, fields, values = {}, button, save, done, main = true, cancel, reopen, reload, about, place, client } = options;
  const kept = key && draft.get(key), id = kept?.id || newId(), was = kept?.was || options.was, tries = kept?.tries || [];
  const start = { ...values, ...kept?.values }, clearing = new Set();
  let saving = false;
  const err = h("p", { class: "err", role: "alert", hidden: true }), latest = h("button", { type: "button", class: "btn", hidden: true, onclick: () => { quit ? quit() : draft.drop(key); reload?.(); } }, "Load the latest");
  const submit = h("button", { class: main ? "btn main" : "btn" }, button);
  const problems = {}, counts = {};
  const keep = () => key && draft.set(key, { id, values: read(), was, tries, held: !!el.dataset.held, about: kept?.about || about, client });
  const quit = cancel && (() => {
    if (saving) return;
    const typed = key && draft.get(key);
    if (key) draft.drop(key);
    cancel();
    if (tries.length) reload?.();
    if (typed) say(tries.length ? "Closed. It may have saved before the signal went, so check here first." : "Changes discarded.", reopen && (() => { draft.set(key, typed); reopen(); }));
  });
  const row = f => {
    if (Array.isArray(f)) return h("div", { class: "pair" }, f.map(row));
    if (f.type === "checks") return h("fieldset", { class: "checks" }, h("legend", {}, f.label), Object.entries(f.options).map(([v, label]) =>
      h("label", { class: "check" }, h("input", { type: "checkbox", name: f.name, value: v, checked: (start[f.name] || []).includes(v) }), h("span", {}, label))));
    const input = control(f, start[f.name]), p = problems[f.name] = h("p", { class: "problem", id: input.id + "-p", hidden: true });
    if (f.hint) input.setAttribute("aria-describedby", input.id + "-h");
    return h("div", { class: "field" }, h("label", { for: input.id }, f.label), f.hint && h("small", { id: input.id + "-h" }, f.hint), input,
      f.type === "area" && (counts[f.name] = h("small", { hidden: true })), p);
  };
  const flat = fields.flat(), rows = fields.map(row);
  const read = () => Object.fromEntries(flat.map(f => [f.name, f.type === "checks"
    ? [...el.querySelectorAll(`[name=${f.name}]:checked`)].map(c => c.value) : el.elements[f.name].value]));
  const mark = (f, wrong) => {
    const input = el.elements[f.name], p = problems[f.name];
    p.hidden = !wrong; p.textContent = wrong || "";
    input.setAttribute("aria-invalid", !!wrong);
    input.setAttribute("aria-describedby", [f.hint && input.id + "-h", wrong && input.id + "-p"].filter(Boolean).join(" "));
    return wrong ? input : null;
  };
  // Text that is too long is never cut. It says so while you type, and will not save.
  const measure = f => {
    if (!f.max) return;
    const s = el.elements[f.name].value, long = tooLong(f, s), n = [...s].length;
    if (long || problems[f.name].textContent.startsWith("That’s ") && !problems[f.name].hidden) mark(f, long);
    if (counts[f.name]) { counts[f.name].hidden = !!long || n < f.max * .9; counts[f.name].textContent = `${count.format(n)} of ${count.format(f.max)} characters`; }
  };
  const check = v => {
    let first;
    for (const f of flat) {
      if (f.type === "checks") continue;
      const typed = clean(f, v[f.name]), s = f.type === "money" && typed ? asMoney(typed, f.share) : typed;
      const clears = f.type === "money" && s === "" && values[f.name] != null && !clearing.has(f.name) && !f.required;
      if (clears) clearing.add(f.name);
      const wrong = f.required && s === "" ? f.required
        : s === null ? (f.share ? "Type a percentage, like 10 or 12.5." : "Type an amount, like 250 or 99.50.")
        : clears ? `This was ${f.share ? percent(values[f.name]) : money(values[f.name])}. To clear it, press ${button} again.`
        : f.type === "email" && s && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? "That email doesn’t look right."
        : tooLong(f, s) || f.test && f.test(s);
      const bad = mark(f, wrong); first ||= bad;
      v[f.name] = f.type === "money" ? (s === "" ? null : +s) : s;
    }
    first?.focus();
    return !first;
  };
  const found = kept && h("p", { class: "kept" }, "You typed this earlier and didn’t save it. ",
    h("button", { type: "button", class: "text", onclick: () => { if (saving) return; draft.drop(key); const fresh = form(options); el.replaceWith(fresh); fresh.querySelector("input,textarea").focus(); } }, "Start again"));
  const el = h("form", { novalidate: true,
    onkeydown: e => {
      if (e.key === "Escape" && quit) { e.preventDefault(); quit(); }
      if (e.key !== "Enter" || e.isComposing) return;
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); return el.requestSubmit(); }
      // A phone's keyboard says "next" on this key, so that is what it does.
      const next = touch.matches && e.target.matches("input") && after(e.target);
      if (next) { e.preventDefault(); next.focus(); }
    },
    onclick: e => { if (saving && e.target.closest(".check")) e.preventDefault(); },
    oninput: e => { clearing.delete(e.target.name); const f = flat.find(f => f.name === e.target.name); if (f) measure(f); keep(); },
    onsubmit: async e => {
      e.preventDefault();
      if (saving) return;
      const v = read();
      err.hidden = latest.hidden = true; err.setAttribute("role", "alert");
      if (!check(v)) return;
      delete el.dataset.held;
      hold(true); tries.push(v); if (tries.length > 5) tries.shift(); keep();
      await busy(submit, async () => {
        let said;
        try {
          said = await save(v, id, was, tries);
        } catch (e) {
          hold(false);
          const lost = e.offline && !e.unsent, there = !key || draft.get(key);   // logging out has cleared it
          if (!lost) tries.pop();
          if (e.offline) promise();
          if (there) keep();
          if (!el.isConnected) return void (there && about && fail(`${about} ${lost ? "may not have been" : "wasn’t"} saved. ${e.message}${key ? ` It’s kept ${place}.` : ""}`));
          err.textContent = e.code === "PT409" ? `${e.message} What you typed is still here. Copy anything you need, then load the latest.`
            : `${lost ? "This may not have saved" : "Not saved"}. ${e.message}` + (key && e.offline ? ` What you typed is kept on this device. Press ${button} again when you’re back${lost ? ". It won’t be saved twice" : ""}.` : "");
          latest.hidden = e.code !== "PT409" || !reload;
          return void (err.hidden = false);
        }
        hold(false);
        if (key) draft.drop(key);
        await done?.(v, id, said);
      }, "Saving");
    } }, found, ...rows, err, h("div", { class: "row" }, submit, quit && h("button", { type: "button", class: "btn", onclick: quit }, "Cancel"), latest));
  const after = input => { const all = [...el.elements].filter(x => x.matches("input,textarea")); return all[all.indexOf(input) + 1]; };
  for (const x of el.elements) if (x.matches("input:not([type=checkbox])")) x.setAttribute("enterkeyhint", after(x) ? "next" : "done");
  // While it is saving, nothing more can be typed: it would be lost when the form closes.
  const hold = on => {
    saving = on;
    for (const x of el.elements) if (x.matches("input,textarea")) x.readOnly = on; else if (x !== submit && x.matches("button")) on ? x.setAttribute("aria-disabled", "true") : x.removeAttribute("aria-disabled");
  };
  // Marks a form whose save failed for lack of signal, with what to do about it. See backOnline.
  const promise = () => { el.dataset.held = `Press ${button} to ${key ? "save" : "try again"}.`; };
  if (kept?.held) promise();
  flat.forEach(f => f.type !== "checks" && measure(f));
  return el;
};

// A button that makes way for a small form, and comes back when it is saved or cancelled.
// away: anything else to hide meanwhile. options(): what form() needs, asked for each time it opens.
export const opener = (label, options, { away, key, cls = "text" } = {}) => {
  const slot = h("div", { class: "slot" }), b = h("button", { type: "button", class: cls, "data-key": key, onclick: () => open() }, label);
  // Closing it brings what was edited back into view, and tells the screen to redraw what it put off.
  const shut = () => { slot.replaceChildren(); b.hidden = false; if (away) away.hidden = false; b.focus(); b.dispatchEvent(new Event("shut", { bubbles: true })); };
  const open = quiet => {
    const o = options();
    hush(); // a message must not cover the form
    slot.replaceChildren(form({ ...o, cancel: shut, reopen: open, done: (v, id, said) => { shut(); return o.done(v, id, said); } }));
    b.hidden = true; if (away) away.hidden = true;
    if (quiet !== true) slot.querySelector("input,textarea").focus();
  };
  if (draft.get(options().key)) open(true);
  return [b, slot];
};
export const waiting = () => h("p", { class: "wait", role: "status" }, "Loading");
// Something that could not load: say why, offer the way out.
export const broken = (e, again) => h("div", { class: "empty" }, h("p", {}, e.message), h("button", { type: "button", class: "btn", onclick: again }, "Try again"));
