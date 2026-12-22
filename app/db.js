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
  if (/reauth/.test(code)) return "For safety, sign out and log in again, then set the password.";
  if (/current_password/.test(code)) return "For safety, sign out, log in with an emailed link, then set the password.";
  if (/password/.test(code)) return m.replace(/\.?$/, ".");
  if (code === "PGRST301" || code === "PGRST303" || e.status === 401) return "Your login has ended. Sign out and log in again.";
  if (code === "P0001" || code === "42501" && /^(Only|You) /.test(m)) return m;
  if (code === "42501" || code === "PGRST116") return "You don’t have access to do that.";
  if (/^2[23]/.test(code)) return "Something there isn’t in the right form. Check it and try again.";
  return "Something went wrong. Try again.";
};
// Every request comes through here: data back, or an error whose message can be shown as it is.
export const ask = async promise => {
  let r;
  try { r = await promise; } catch (e) { r = { error: e }; }
  if (r.error) throw Object.assign(new Error(plain(r.error)), {
    code: r.error.code, offline: !navigator.onLine || r.error.name === "AuthRetryableFetchError" || /reach the server/.test(plain(r.error))
  });
  return r.data;
};
// Each new thing gets its id on the phone. If the reply was lost and the person presses save
// again, the database already has that id, which means it was saved the first time.
const once = p => ask(p).catch(e => { if (e.code !== "23505") throw e; });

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
export const client = id => ask(supa.from("clients")
  .select("*,client_notes(body),client_tech(status),tech_notes(*),client_money(quoted,monthly,commission_pct),payments(*)")
  .eq("id", id)
  .order("created_at", { referencedTable: "tech_notes", ascending: false })
  .order("paid_on", { referencedTable: "payments", ascending: false })
  .order("created_at", { referencedTable: "payments", ascending: false }).maybeSingle());

const fields = v => ({ p_name: v.name, p_business: v.business, p_phone: v.phone, p_email: v.email, p_services: v.services, p_notes: v.notes });
export const addClient = (id, v) => once(supa.rpc("add_client", { p_id: id, ...fields(v) }));
export const saveClient = (id, v) => ask(supa.rpc("save_client", { p_id: id, ...fields(v) }));
const change = (table, key, id, values) => ask(supa.from(table).update(values).eq(key, id).select(key).single());
export const setStage = (id, stage) => change("clients", "id", id, { stage });
export const reassign = (id, assigned_to) => change("clients", "id", id, { assigned_to });
export const deleteClient = id => ask(supa.from("clients").delete().eq("id", id).select("id").single());

export const setTech = (id, status) => change("client_tech", "client_id", id, { status });
export const addTechNote = (id, client_id, body) => once(supa.from("tech_notes").insert({ id, client_id, body }));
export const saveTechNote = (id, body) => change("tech_notes", "id", id, { body });
export const removeTechNote = id => ask(supa.from("tech_notes").delete().eq("id", id).select("id").single());

export const saveMoney = (id, values) => change("client_money", "client_id", id, values);
export const addPayment = (id, client_id, v) => once(supa.from("payments").insert({ id, client_id, ...v }));
export const savePayment = (id, v) => change("payments", "id", id, v);
export const removePayment = id => ask(supa.from("payments").delete().eq("id", id).select("id").single());

export const log = (id, before) => {
  let q = supa.from("activity").select("id,actor_id,kind,detail,at").eq("client_id", id).order("at", { ascending: false }).order("id", { ascending: false }).limit(50);
  if (before) q = q.or(`at.lt."${before.at}",and(at.eq."${before.at}",id.lt.${before.id})`);
  return ask(q);
};

export const team = () => ask(supa.from("profiles").select("id,email,full_name,role,active").order("created_at"));
export const setAccess = (id, values) => change("profiles", "id", id, values);
