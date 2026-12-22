// The list of clients, and adding one.
import * as db from "./db.js";
import { h, put, fit, STAGES, TECH, SERVICES, day, time, draft, form, door, back, waiting, broken, say } from "./ui.js";

// What was loaded last, so that going back to the list is instant. Memory only: never saved.
export const store = { list: null, search: "", stage: "", scroll: 0 };

const when = d => day(d) === day(new Date()) ? "today " + time(d) : day(d).replace(" " + new Date().getFullYear(), "");

export const listScreen = (page, me) => {
  const owner = me.role === "owner", tech = me.role === "tech";
  const title = h("h1", { tabindex: -1 }, "clients"), body = h("div", {}, waiting()), found = h("p", { class: "sr", role: "status" });
  const unfinished = draft.get("new")?.values?.name;
  put(page, title, unfinished && h("p", { class: "kept" }, h("a", { href: "#/new" }, `Finish adding ${unfinished}`), ". It isn’t saved yet."), body, found);

  const rows = h("ul", { class: "list" });
  const search = h("input", { type: "search", id: "search", placeholder: "name, business, phone or email", autocomplete: "off", value: store.search, oninput: () => { store.search = search.value; fill(); } });
  const stages = h("div", { class: "filter", role: "group", "aria-label": "Show a stage" });
  const fill = () => {
    const words = store.search.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = store.list.filter(c => { const s = `${c.name} ${c.business} ${c.phone} ${c.phone.replace(/\D/g, "")} ${c.email}`.toLowerCase(); return words.every(w => s.includes(w)); });
    const shown = hits.filter(c => !store.stage || c.stage === store.stage);
    stages.replaceChildren(...["", ...Object.keys(STAGES)].map(s => h("button", { type: "button", "aria-pressed": String(s === store.stage), onclick: () => { store.stage = s; fill(); stages.querySelector("[aria-pressed=true]").focus(); } },
      s ? STAGES[s] : "all", " ", h("b", {}, String(s ? hits.filter(c => c.stage === s).length : hits.length)))));
    rows.replaceChildren(...shown.map(c => h("li", {}, h("a", { href: `#/client/${c.id}` },
      h("span", { class: "name", style: fit(c.name) }, c.name),
      h("span", { class: "biz" }, c.business),
      h("span", { class: "stage" }, STAGES[c.stage]),
      h("span", { class: "who" }, owner ? (c.assigned_to === me.id ? "you" : db.nameOf(c.assigned_to)) : tech ? TECH[c.client_tech?.status] : null),
      h("time", { datetime: c.updated_at }, when(c.updated_at))))));
    if (!shown.length) rows.append(h("li", { class: "none" }, h("p", {}, "Nobody matches that."), h("p", {}, h("button", { type: "button", class: "text", onclick: () => { store.search = search.value = ""; store.stage = ""; fill(); search.focus(); } }, "show everyone"))));
    found.textContent = `${shown.length} shown`;
  };
  const draw = () => {
    title.textContent = store.list.length === 1 ? "1 client" : store.list.length ? `${store.list.length} clients` : "no clients yet";
    if (!store.list.length) return body.replaceChildren(h("div", { class: "empty" }, door("OPEN"), h("div", {},
      h("p", {}, me.role === "sales" ? "The people you add show up here, with where each one has got to. Only you and the owners can see them." : "Everyone you talk to about work goes here, from the first message to the last payment."),
      h("a", { class: "btn main", href: "#/new" }, "add the first one"))));
    if (!rows.isConnected) body.replaceChildren(h("div", { class: "find" }, h("label", { class: "sr", for: "search" }, "Search clients"), search), stages, rows);
    fill();
  };
  const load = async () => {
    try {
      const [list] = await Promise.all([db.clients(), db.loadNames()]);
      store.list = list;
      if (page.isConnected) draw();
    } catch (e) { if (page.isConnected && !store.list) body.replaceChildren(broken(e, () => { body.replaceChildren(waiting()); load(); })); }
  };
  if (store.list) { draw(); requestAnimationFrame(() => scrollTo(0, store.scroll)); }
  load();
  return load;
};

const phone = s => s && s.replace(/\D/g, "").length < 5 && "That number looks too short.";
export const clientFields = [
  { name: "name", label: "name", required: "Who is it? A first name is enough.", max: 120, caps: "words", enter: "next" },
  { name: "business", label: "business", max: 160, caps: "words", enter: "next" },
  { name: "phone", label: "phone", type: "tel", max: 40, test: phone, enter: "next" },
  { name: "email", label: "email", type: "email", inputmode: "email", caps: "none", max: 254, enter: "next" },
  { name: "services", label: "what do they want?", type: "checks", options: SERVICES },
  { name: "notes", label: "notes", type: "area", max: 5000 }
];

export const addScreen = (page, me) => {
  const fields = me.role === "tech" ? clientFields.map(f => f.name === "notes" ? { ...f, hint: "For sales and owners. You won’t see this again after saving." } : f) : clientFields;
  page.classList.add("narrow", "adding");
  page.append(back("#/", "back to clients"), h("h1", { tabindex: -1 }, "add a client"), form({
    key: "new", fields, button: "add client",
    save: (v, id) => db.addClient(id, v),
    done: (v, id) => {
      store.list = null;
      location.replace(`#/client/${id}`);
      say(`${v.name} is added. You’re down as the one who added them.`);
    }
  }));
};
