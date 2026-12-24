// Everything that talks to Supabase. Who may see or do what is decided there, not here.
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

export const configured = !/YOUR-/.test(SUPABASE_URL + SUPABASE_KEY);
export const SESSION = "teleios-crm";

// What an emailed link brought with it: a one-time code, which only works in the browser that asked
// for the link, or an error. A ready-made login in the address is never accepted, because anyone
// could send a link that quietly logs you in as somebody else. It is wiped before the library looks.
export const arrived = {};
const LOOSE = /^((provider_)?(access|refresh)_token|token_type|expires_(in|at)|type|error(_code|_description)?)$/;
export const tidy = (codeToo = false) => {
  const url = new URL(location.href), query = url.searchParams, hash = new URLSearchParams(url.hash.slice(1));
  for (const from of [query, hash]) if (from.get("error")) arrived.error = from.get("error_code") || from.get("error");
  if ([...hash.keys()].some(k => LOOSE.test(k))) url.hash = "";
  for (const k of [...query.keys()]) if (LOOSE.test(k)) query.delete(k);
  if (query.has("code")) { arrived.code = true; if (codeToo) query.delete("code"); }
  if (url.href !== location.href) history.replaceState(null, "", url);
};
tidy();

if (configured) {
  const { origin, host } = new URL(SUPABASE_URL);
  const csp = document.createElement("meta");
  csp.httpEquiv = "Content-Security-Policy";
  csp.content = `connect-src ${origin} wss://${host}`;
  document.head.append(csp);
}

// A phone with one bar of signal can hang for minutes. Give up after 20 seconds and say so.
const patient = (url, o = {}) => fetch(url, { ...o, signal: o.signal || AbortSignal.timeout(20000) });
const supa = configured && window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { storageKey: SESSION, flowType: "pkce" }, global: { fetch: patient }
});
export const auth = supa && supa.auth;

const TAKEN = "Someone else changed this while you were working on it, so yours hasn’t been saved.";
const plain = e => {
  const m = e.message || "", code = String(e.code || "");
  if (!navigator.onLine) return "You’re offline.";
  if (e.name === "AuthRetryableFetchError" || /fetch|network|abort|timed? ?out|load failed/i.test(m) && !code.startsWith("P")) return "Couldn’t reach the server. Check your signal and try again.";
  if (code === "invalid_credentials") return "That email and password don’t match.";
  if (code === "otp_disabled" || code === "signup_disabled" || code === "user_not_found") return "There’s no login for that email. Ask an owner to add you.";
  if (code === "email_address_not_authorized") return "Emailed links aren’t set up for that address yet. Use your password.";
  if (code === "over_email_send_rate_limit") return "Too many emails have been sent for now. Use your password, or try again in an hour.";
  if (code.startsWith("over_")) return "Too many tries. Wait a few minutes and try again.";
  if (code === "otp_expired") return "That code or link is wrong or has expired. Ask for a new one.";
  if (/reauth/.test(code)) return "For safety, log out and in again, then set the password.";
  if (/current_password/.test(code)) return "For safety, log out, log in with an emailed link, then set the password.";
  if (/password/.test(code)) return m.replace(/\.?$/, ".");
  if (code === "PGRST301" || code === "PGRST303" || e.status === 401) return "Your login has ended. Copy anything you haven’t saved, then log out under Account and log in again.";
  if (code === "PT409") return TAKEN;
  if (code === "P0001" || code === "42501" && /^(Only|You) /.test(m)) return m;
  if (code === "42501" || code === "PGRST116") return "You don’t have access to do that.";
  if (/^2[23]/.test(code)) return "Something there isn’t in the right form. Check it and try again.";
  return "Something went wrong. Try again.";
};
// Every request comes through here: data back, or an error whose message can be shown as it is.
// The library sits on a request for a while when there is no signal, so do not start one.
export const ask = async promise => {
  let r;
  if (!navigator.onLine) {
    if (promise instanceof Promise) promise.catch(() => {});
    throw Object.assign(new Error(plain({})), { offline: true, unsent: true });
  }
  try { r = await promise; } catch (e) { r = { error: e }; }
  if (r.error) throw Object.assign(new Error(plain(r.error)), {
    code: r.error.code, offline: !navigator.onLine || r.error.name === "AuthRetryableFetchError" || /reach the server/.test(plain(r.error))
  });
  return r.data;
};
const oops = (code, message, more) => Object.assign(new Error(message), { code, ...more });
const NO = "You don’t have access to do that.";
const same = (row, v) => Object.keys(v).every(k => JSON.stringify(row[k] ?? null) === JSON.stringify(v[k] ?? null));
const look = (table, key, id) => ask(supa.from(table).select("*").eq(key, id).maybeSingle());

// Nobody's work is overwritten without a word. A save names what it may replace: the row as it was
// when the form was opened. If the row has changed since, nothing is written.
// tries: what this same form sent before without hearing back. Finding one of those in the
// database means it did arrive, so it is this person's own and may be replaced.
// Gives back the row as it now is, so that the next change can start from it.
const over = async (table, key, id, v, was, tries = []) => {
  const put = async at => (await ask(supa.from(table).update(v).eq(key, id).eq("updated_at", at).select()))[0];
  const row = await put(was.updated_at);
  if (row) return row;
  const now = await look(table, key, id);
  if (!now) throw oops("gone", "This has been removed, or isn’t yours any more.");
  if (same(now, v)) return now;
  if (now.updated_at === was.updated_at) throw oops("42501", NO);
  const again = tries.some(t => same(now, t)) && await put(now.updated_at);
  if (!again) throw oops("PT409", TAKEN);
  return again;
};
// Changes one choice, if it is still one of the values in froms. If not, the error says what it is now.
const flip = async (table, key, id, field, value, froms) => {
  if ((await ask(supa.from(table).update({ [field]: value }).eq(key, id).in(field, froms).select(key))).length) return;
  const now = await look(table, key, id);
  if (!now) throw oops("gone", "This has been deleted, or isn’t yours any more.");
  if (now[field] === value) return;
  if (froms.includes(now[field])) throw oops("42501", NO);
  throw oops("PT409", "Someone else changed it first.", { now: now[field] });
};
// Each new thing gets its id on the phone. If the reply was lost and the person presses save again,
// the database already has that id. What is in the form now is what counts, so if it differs from
// what arrived the first time, fix() puts it right.
const once = (p, fix) => ask(p).catch(e => { if (e.code !== "23505") throw e; return fix(); });
// Gone already is as good as removed, whoever did it.
const remove = async (table, id) => {
  if (!(await ask(supa.from(table).delete().eq("id", id).select("id"))).length && await look(table, "id", id)) throw oops("42501", NO);
};

// ended: the server no longer knows this login, so there is nothing to go back to.
export const me = id => ask(supa.from("profiles").select("id,email,full_name,role,active").eq("id", id).single())
  .catch(e => { throw Object.assign(e, { ended: ["PGRST116", "PGRST301", "PGRST303"].includes(e.code) }); });
export const rename = (id, full_name) => ask(supa.from("profiles").update({ full_name }).eq("id", id).select("id").single());

let names = new Map();
export const loadNames = async () => { names = new Map((await ask(supa.rpc("people"))).map(p => [p.id, p.full_name])); };
export const nameOf = id => names.get(id) || "someone who has left";

export const clients = async () => {
  const all = [], page = 1000;
  for (let from = 0; ; from += page) {
    const some = await ask(supa.from("clients").select("id,name,business,phone,email,stage,assigned_to,updated_at,client_tech(status)")
      .order("updated_at", { ascending: false }).order("id").range(from, from + page - 1));
    all.push(...some);
    if (some.length < page) return all;
  }
};
export const exists = async id => !!await ask(supa.from("clients").select("id").eq("id", id).maybeSingle());
export const client = id => ask(supa.from("clients")
  .select("*,client_notes(body),client_tech(status),tech_notes(*),client_money(quoted,monthly,commission_pct,updated_at),payments(*)")
  .eq("id", id)
  .order("created_at", { referencedTable: "tech_notes", ascending: false })
  .order("paid_on", { referencedTable: "payments", ascending: false })
  .order("created_at", { referencedTable: "payments", ascending: false }).maybeSingle());

const fields = v => ({ p_name: v.name, p_business: v.business, p_phone: v.phone, p_email: v.email, p_services: v.services, p_notes: v.notes });
// What of a client the details form covers, as the database compares it.
export const detailsOf = c => ({ name: c.name, business: c.business, phone: c.phone, email: c.email, services: c.services, notes: c.client_notes?.body || "" });
export const saveClient = (id, v, was, tries = []) => ask(supa.rpc("save_client", { p_id: id, ...fields(v), p_was: [was, ...tries] }));
export const addClient = (id, v, _, tries) => once(supa.rpc("add_client", { p_id: id, ...fields(v) }), async () => {
  const now = await ask(supa.from("clients").select("*,client_notes(body)").eq("id", id).maybeSingle());
  if (!now) throw oops("gone", "This client was added, and has since been deleted or passed to somebody else.");
  if (same(detailsOf(now), v)) return;
  await saveClient(id, v, tries[0], tries.slice(1)).catch(e => {
    if (e.code !== "42501") throw e;   // tech can add a client but not change one
    throw oops("42501", "This client was added the first time you pressed, without what you changed since. An owner, or whoever looks after them, can change it.");
  });
});
export const setStage = (id, stage, froms) => flip("clients", "id", id, "stage", stage, froms);
export const reassign = (id, to, froms) => flip("clients", "id", id, "assigned_to", to, froms);
export const deleteClient = id => remove("clients", id);

export const setTech = (id, status, froms) => flip("client_tech", "client_id", id, "status", status, froms);
// Puts right a thing that arrived the first time. The first try stands in for "as it was".
const arrivedFirst = async (table, id, v, tries) => { await over(table, "id", id, v, { updated_at: "2000-01-01T00:00:00Z" }, tries); };
export const addTechNote = (id, client_id, v, tries) => once(supa.from("tech_notes").insert({ id, client_id, ...v }), () => arrivedFirst("tech_notes", id, v, tries));
export const saveTechNote = (id, v, was, tries) => over("tech_notes", "id", id, v, was, tries);
export const removeTechNote = id => remove("tech_notes", id);

export const saveMoney = (id, v, was, tries) => over("client_money", "client_id", id, v, was, tries);
export const addPayment = (id, client_id, v, tries, mayFix) => once(supa.from("payments").insert({ id, client_id, ...v }), async () => {
  if (mayFix) return arrivedFirst("payments", id, v, tries);
  const now = await look("payments", "id", id);
  if (!now) throw oops("gone", "This has been removed, or isn’t yours any more.");
  if (!same(now, v)) return now;   // only an owner can change a payment, so say what was recorded
});
export const savePayment = (id, v, was, tries) => over("payments", "id", id, v, was, tries);
export const removePayment = id => remove("payments", id);

export const log = (id, before) => {
  let q = supa.from("history").select("id,actor_id,kind,detail,at").eq("client_id", id).order("at", { ascending: false }).order("id", { ascending: false }).limit(50);
  if (before) q = q.or(`at.lt."${before.at}",and(at.eq."${before.at}",id.lt.${before.id})`);
  return ask(q);
};

export const team = () => ask(supa.from("profiles").select("id,email,full_name,role,active").order("created_at"));
export const setAccess = (id, values) => ask(supa.from("profiles").update(values).eq("id", id).select("id").single());
