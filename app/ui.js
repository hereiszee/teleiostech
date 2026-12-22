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
// Lets the stylesheet shrink a name until its longest word fits, instead of breaking it.
export const fit = name => `--longest:${Math.max(...name.split(/[\s-]+/).map(w => w.length))}`;

export const STAGES = { new_lead: "new lead", contacted: "contacted", quoted: "quoted", paid: "paid", continued_payment: "continued payment", declined: "declined" };
export const TECH = { not_started: "not started", in_progress: "in progress", waiting_on_client: "waiting on client", done: "done" };
export const SERVICES = { it_support: "IT support", cloud_email: "cloud and email", website: "website", app: "app", automation: "software and automation" };
export const ROLES = {
  owner: ["owner", "Sees and changes everything, and manages the team."],
  sales: ["sales", "Sees only the clients they look after. Sets amounts and records payments for them."],
  tech: ["tech", "Sees every client and the tech work. Never sees money."],
  pending: ["no access yet", "Can log in, but sees nothing."]
};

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
let timer, saidAt = 0;
const hush = () => { clearTimeout(timer); notice.replaceChildren(); alarm.replaceChildren(); };
const slab = (text, label, act) => h("div", { class: "slab" }, h("p", {}, text),
  h("button", { type: "button", class: "text", onclick: () => { hush(); act && act(); } }, label));
// On moving to another screen: clear what is old, keep what was only just said.
export const settle = () => { if (Date.now() - saidAt > 800) hush(); };
export const say = (text, undo) => { hush(); saidAt = Date.now(); notice.append(slab(text, undo ? "undo" : "ok", undo)); timer = setTimeout(hush, 7000); };
export const fail = text => { hush(); saidAt = Date.now(); alarm.append(slab(text, "ok")); };

// --- a panel over the page: from the bottom on a phone, where a thumb can reach it ---
export const sheet = (title, ...body) => {
  const d = h("dialog", { "aria-labelledby": "sheet-title" },
    h("div", { class: "sheet" }, h("div", { class: "sheet-head" }, h("h2", { id: "sheet-title" }, title),
      h("button", { type: "button", class: "text", onclick: () => d.close() }, "close")), ...body));
  d.addEventListener("click", e => e.target === d && d.close());
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
};
export const choose = (title, options, current, pick) => {
  const d = sheet(title, h("ul", { class: "choices" }, Object.entries(options).map(([value, label]) => {
    const [name, hint] = [label].flat();
    return h("li", {}, h("button", { type: "button", "aria-current": value === current ? "true" : null,
      onclick: () => { d.close(); if (value !== current) pick(value); } }, h("span", {}, name), hint && h("small", {}, hint)));
  })));
};
export const confirmSheet = (title, text, label, act) => {
  const b = h("button", { type: "button", class: "btn" }, label), err = h("p", { class: "err", role: "alert", hidden: true });
  const d = sheet(title, h("p", {}, text), err, h("div", { class: "row" }, b, h("button", { type: "button", class: "btn", onclick: () => d.close() }, "keep it")));
  b.onclick = () => busy(b, async () => {
    try { await act(); d.close(); } catch (e) { err.textContent = `Not done. ${e.message}`; err.hidden = false; }
  });
};
// Holds a button while its work is going on, so a second press cannot do it twice.
export const busy = async (button, work, label = "one moment") => {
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
  if (f.type === "area") return h("textarea", { ...shared, rows: f.rows || 4 });
  if (f.type === "money") return h("input", { ...shared, type: "text", inputmode: "decimal", maxlength: 14 });
  return h("input", { ...shared, type: f.type || "text", inputmode: f.inputmode, autocapitalize: f.caps, max: f.maxDate, enterkeyhint: f.enter });
};
// fields: [{ name, label, type, required, hint, max }]. save(values, id) throws if it did not work.
// done(values, id) runs once it has worked and the unsaved copy is gone.
export const form = ({ key, fields, values = {}, button, save, done, main = true }) => {
  const kept = key && draft.get(key), id = kept?.id || newId();
  const start = { ...values, ...kept?.values };
  const err = h("p", { class: "err", role: "alert", hidden: true });
  const submit = h("button", { class: main ? "btn main" : "btn" }, button);
  const problems = {};
  const rows = fields.map(f => {
    if (f.type === "checks") return h("fieldset", {}, h("legend", {}, f.label), Object.entries(f.options).map(([v, label]) =>
      h("label", { class: "check" }, h("input", { type: "checkbox", name: f.name, value: v, checked: (start[f.name] || []).includes(v) }), h("span", {}, label))));
    const input = control(f, start[f.name]), p = problems[f.name] = h("p", { class: "problem", id: input.id + "-p", hidden: true });
    if (f.hint) input.setAttribute("aria-describedby", input.id + "-h");
    return h("div", { class: "field" }, h("label", { for: input.id }, f.label), f.hint && h("small", { id: input.id + "-h" }, f.hint), input, p);
  });
  const read = () => Object.fromEntries(fields.map(f => [f.name, f.type === "checks"
    ? [...el.querySelectorAll(`[name=${f.name}]:checked`)].map(c => c.value) : el.elements[f.name].value]));
  const check = v => {
    let first;
    for (const f of fields) {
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
    h("button", { type: "button", class: "text", onclick: () => { draft.drop(key); el.replaceWith(form({ key, fields, values, button, save, done, main })); } }, "start again"));
  const el = h("form", { novalidate: true, oninput: () => key && draft.set(key, { id, values: read() }),
    onsubmit: async e => {
      e.preventDefault();
      const v = read();
      err.hidden = true;
      if (!check(v)) return;
      await busy(submit, async () => {
        try {
          await save(v, id);
        } catch (e) {
          err.textContent = `Not saved. ${e.message}` + (key && e.offline ? " What you typed is kept on this phone. Press the button again when you’re back." : "");
          return void (err.hidden = false);
        }
        if (key) draft.drop(key);
        await done?.(v, id);
      }, "saving");
    } }, found, ...rows, err, submit);
  return el;
};

// The shop door from the public site, with whatever the sign needs to say.
export const door = word => {
  const d = document.getElementById("door").content.firstElementChild.cloneNode(true);
  d.querySelector("text").textContent = word;
  return d;
};
export const back = (href, label) => h("a", { class: "back", href }, label);
export const waiting = () => h("p", { class: "wait", role: "status" }, "loading");
// A screen that could not load: say why, offer the way out.
export const broken = (e, again) => h("div", { class: "empty" }, door(e.offline ? "OFF" : "SHUT"), h("div", {},
  h("h2", {}, e.offline ? "no connection" : "that didn’t load"), h("p", {}, e.message),
  h("button", { type: "button", class: "btn", onclick: again }, "try again")));
