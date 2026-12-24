// The list of clients, and adding one.
import * as db from "./db.js";
import { h, put, refill, STAGES, TECH, SERVICES, word, day, time, draft, form, fresh, select, stageTag, swap, waiting, broken, say } from "./ui.js";

// What was loaded last, so that going back to the list is instant. Memory only: never saved.
export const store = {
  list: null, search: "", stage: "", sort: "updated_at", down: true, all: false, scroll: 0, from: null,
  patch: (id, values) => { const c = store.list?.find(c => c.id === id); if (c) Object.assign(c, values); },
  drop: id => { store.list = store.list?.filter(c => c.id !== id) || null; }
};
const AT_ONCE = 200;
const when = d => day(d) === day(new Date()) ? "Today " + time(d) : day(d).replace(" " + new Date().getFullYear(), "");
const digits = s => s.replace(/\D/g, "");
// Searching ignores capitals, accents and apostrophes, and how a phone number is spaced or whether
// it was written with the country in front.
const plain = s => s.normalize("NFD").replace(/[\p{M}'’‘ʼ`´]/gu, "").toLowerCase();
const national = s => digits(s.replace(/\(0\)/, "")).replace(/^0+/, "");
const rings = (typed, stored) => {
  if (!stored) return false;
  const q = digits(typed), t = national(typed), n = national(stored);
  if (digits(stored).includes(q) || n.includes(q) || t.length > 4 && n.includes(t)) return true;
  // "+44 7700..." for a number stored as "07700...": a country is one to three figures.
  return /^\s*(\+|00)/.test(typed) && [1, 2, 3].some(k => t.length - k > 4 && n.startsWith(t.slice(k)));
};

export const listScreen = (page, me) => {
  const tech = me.role === "tech", sales = me.role === "sales", who = c => c.assigned_to === me.id ? "You" : db.nameOf(c.assigned_to);
  const count = h("span", { class: "count" }), title = h("h1", { tabindex: -1 }, "Clients ", count), body = h("div", {}, waiting()), found = h("p", { class: "sr", role: "status" });
  const unfinished = draft.get("new")?.values?.name;
  put(page, title, unfinished && h("p", { class: "kept" }, h("a", { href: "#/new" }, `Finish adding ${unfinished}, not saved yet`)), body, found);

  const columns = [
    ["name", "Name", c => c.name.toLowerCase()], ["business", "Business", c => c.business.toLowerCase()],
    ["stage", "Stage", c => Object.keys(STAGES).indexOf(c.stage)], !sales && ["assigned_to", "Assigned to", c => who(c).toLowerCase()],
    ["tech", "Tech", c => Object.keys(TECH).indexOf(c.client_tech?.status)], ["updated_at", "Updated", c => c.updated_at]].filter(Boolean);
  const heads = columns.map(([by, label]) => h("th", { scope: "col" }, h("button", { type: "button", onclick: () => {
    store.down = store.sort === by ? !store.down : by === "updated_at"; store.sort = by; fill(); } }, label)));
  const rows = h("tbody"), table = h("table", { class: "clients" }, h("thead", {}, h("tr", {}, heads)), rows), more = h("div", {});
  const search = h("input", { type: "search", id: "search", placeholder: "Name, business, phone or email", autocomplete: "off", enterkeyhint: "search", value: store.search,
    oninput: () => { store.search = search.value; fill(); }, onkeydown: e => { const only = rows.querySelectorAll("a"); if (e.key === "Enter" && only.length === 1) only[0].click(); } });
  const stages = h("div", { class: "filter", role: "group", "aria-label": "Show a stage" });

  const move = (id, name, was, value) => swap({ key: "stage:" + id, was, value, name: v => word(STAGES, v), after: () => page.isConnected && load(), told: v => `${name} moved to ${word(STAGES, v)}.`,
    show: v => { store.patch(id, { stage: v }); if (page.isConnected) fill(); }, save: (v, froms) => db.setStage(id, v, froms) });
  const line = c => h("tr", { onclick: e => { if (!e.target.closest("a,select") && !String(getSelection())) location.hash = `#/client/${c.id}`; } },
    h("td", {}, h("a", { href: `#/client/${c.id}`, "data-key": c.id }, h("span", { class: "name" }, c.name),
      h("span", { class: "sub" }, [tech && TECH[c.client_tech?.status], me.role === "owner" && who(c), c.business].filter(Boolean).join(" · ")))),
    h("td", { class: "wide" }, c.business),
    h("td", {}, tech ? stageTag(c.stage) : select({ tag: true, label: `Stage of ${c.name}`, options: STAGES, value: c.stage, key: "stage-" + c.id, pick: v => move(c.id, c.name, c.stage, v) })),
    !sales && h("td", { class: "wide" }, who(c)),
    h("td", { class: "wide" }, TECH[c.client_tech?.status]),
    h("td", { class: "wide" }, h("time", { datetime: c.updated_at }, when(c.updated_at))));

  const fill = () => {
    const words = plain(store.search).split(/\s+/).filter(Boolean), number = /^[\d\s()+.\/\u2010-\u2015-]+$/.test(store.search) && digits(store.search);
    const hits = store.list.filter(c => { const s = plain(`${c.name} ${c.business} ${c.phone} ${digits(c.phone)} ${c.email}`); return words.every(w => s.includes(w)) || number && rings(store.search, c.phone); });
    const value = (columns.find(([by]) => by === store.sort) || columns.at(-1))[2], way = store.down ? -1 : 1;
    const shown = hits.filter(c => !store.stage || c.stage === store.stage).map(c => [value(c), c])
      .sort(([a], [b]) => way * (typeof a === "string" ? a.localeCompare(b) : a - b)).map(([, c]) => c);
    refill(stages, ["", ...Object.keys(STAGES)].map(s => h("button", { type: "button", "data-key": s || "all", "aria-pressed": String(s === store.stage), onclick: () => { store.stage = s; fill(); } },
      h("span", {}, s ? STAGES[s] : "All", " ", h("b", {}, String(s ? hits.filter(c => c.stage === s).length : hits.length))))));
    heads.forEach((th, i) => columns[i][0] === store.sort ? th.setAttribute("aria-sort", store.down ? "descending" : "ascending") : th.removeAttribute("aria-sort"));
    refill(rows, (store.all ? shown : shown.slice(0, AT_ONCE)).map(line));
    table.hidden = !shown.length;
    more.replaceChildren(); put(more,
      !shown.length && h("div", { class: "empty" }, h("p", {}, store.search.trim() ? "Nobody matches that." : "Nobody at this stage."), h("button", { type: "button", class: "btn", onclick: () => { store.search = search.value = ""; store.stage = ""; fill(); search.focus(); } }, "Show everyone")),
      !store.all && shown.length > AT_ONCE && h("button", { type: "button", class: "text", onclick: () => { store.all = true; fill(); } }, `Show all ${shown.length}`));
    count.textContent = shown.length === store.list.length ? shown.length : `${shown.length} of ${store.list.length}`;
    found.textContent = `${shown.length} shown`;
  };
  const draw = () => {
    if (!store.list.length) {
      count.textContent = "0";
      return body.replaceChildren(h("div", { class: "empty" },
        h("p", {}, sales ? "No clients yet. The people you add show up here. Other salespeople can’t see them." : "No clients yet. Everyone you talk to about work goes here."),
        h("a", { class: "btn main", href: "#/new" }, "Add client")));
    }
    if (!table.isConnected) body.replaceChildren(h("div", { class: "tools" }, h("div", { class: "find" }, h("label", { class: "sr", for: "search" }, "Search clients"), search), stages), table, more);
    fill();
  };
  const load = async () => {
    try {
      const [list] = await fresh(() => Promise.all([db.clients(), db.loadNames()]));
      store.list = list;
      if (page.isConnected) draw();
    } catch (e) { if (page.isConnected && !store.list) {
      const kept = draft.about().filter(d => d.client);
      body.replaceChildren(broken(e, () => { body.replaceChildren(waiting()); load(); }));
      put(body, kept.length && h("p", {}, "Not saved yet, and kept on this device:"), kept.map(d => h("p", { class: "kept" }, h("a", { href: `#/client/${d.client}` }, d.about))));
    } }
  };
  if (store.list) {
    draw();
    // The stage chosen before may be off the edge of the strip.
    stages.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    // Back from a client: the list where you left it, on the client you came from.
    const { from, scroll } = store;
    requestAnimationFrame(() => { scrollTo(0, scroll); if (from) rows.querySelector(`a[data-key="${from}"]`)?.focus({ preventScroll: true }); });
  }
  load();
  return load;
};

const phone = s => s && digits(s).length < 5 && "That number looks too short.";
export const clientFields = [
  { name: "name", label: "Name", required: "Who is it? A first name is enough.", max: 120, caps: "words" },
  { name: "business", label: "Business", max: 160, caps: "words" },
  { name: "phone", label: "Phone", type: "tel", max: 40, test: phone },
  { name: "email", label: "Email", type: "email", inputmode: "email", caps: "none", max: 254 },
  { name: "services", label: "What do they want?", type: "checks", options: SERVICES },
  { name: "notes", label: "Notes", type: "area", max: 5000, hint: "The tech team can read these. Keep prices in the money section." }
];

export const addScreen = page => {
  page.classList.add("narrow");
  const f = form({
    key: "new", fields: clientFields, button: "Add client", about: "The new client", place: "under Add",
    save: (v, id, _, tries) => db.addClient(id, v, _, tries),
    done: (v, id) => { if (page.isConnected) location.replace(`#/client/${id}`); say(`${v.name} added.`); }
  });
  page.append(h("h1", { tabindex: -1 }, "Add client"), f);
  // With a keyboard, start typing at once. On a phone that would throw the keyboard up unasked.
  if (matchMedia("(hover:hover)").matches) requestAnimationFrame(() => f.elements.name.focus());
};
