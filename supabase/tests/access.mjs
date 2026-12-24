// Proves the access rules by trying to break them, through the same API the app uses.
//   supabase/tests/stack.sh && node supabase/tests/access.mjs
// Signs in as each kind of person and tries to read, add, change and delete on every table,
// then checks with the admin key what really happened. Exits 1 if anything is not as expected.
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { randomUUID as uuid } from "node:crypto";
import { execFileSync } from "node:child_process";
import { request } from "node:http";
import { join } from "node:path";

const dir = process.env.CRM_STACK || `${process.env.TMPDIR || tmpdir()}/teleios-crm-stack`;
const env = Object.fromEntries(readFileSync(`${dir}/env`, "utf8").trim().split("\n").map(l => {
  const i = l.indexOf("="); return [l.slice(0, i), JSON.parse(l.slice(i + 1))];
}));
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(env.API_URL)) throw new Error("These tests write rubbish data. Local only.");

const call = async (who, method, path, body, headers = {}) => {
  const key = who?.admin ? env.SERVICE_ROLE_KEY : env.PUBLISHABLE_KEY;
  const token = who?.admin ? env.SERVICE_ROLE_KEY : who?.token;
  const r = await fetch(env.API_URL + path, {
    method,
    headers: { apikey: key, "Content-Type": "application/json", Prefer: "return=minimal", ...(token && { Authorization: `Bearer ${token}` }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: r.ok, status: r.status, data, code: data?.code };
};
const admin = { admin: true };
const rest = (who, method, path, body, headers) => call(who, method, `/rest/v1/${path}`, body, headers);
const must = async p => { const r = await p; if (!r.ok) throw new Error(`Set-up failed: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const rows = async (who, path) => { const r = await rest(who, "GET", path); return r.ok && Array.isArray(r.data) ? r.data : []; };

// Straight to the database, as someone pasting into the Supabase SQL editor would.
const sql = text => execFileSync("docker", ["exec", "-i", "supabase_db_teleios-crm-test", "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-qAt"], { input: text, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
const file = name => readFileSync(join(import.meta.dirname, "..", name), "utf8");

// --- people ---
const run = Date.now().toString(36), password = "correct horse " + run;
const person = async (name, role, active = true) => {
  const email = `${name}-${run}@example.com`;
  const { id } = await must(call(admin, "POST", "/auth/v1/admin/users", { email, password, email_confirm: true }));
  const [born] = await rows(admin, `profiles?id=eq.${id}`);
  await must(rest(admin, "PATCH", `profiles?id=eq.${id}`, { role, active }));
  const { access_token: token } = await must(call(null, "POST", "/auth/v1/token?grant_type=password", { email, password }));
  return { name, id, email, token, born };
};
const [owner, owner2, salesA, salesB, tech, tech2, pending, off] = await Promise.all([
  person("owner", "owner"), person("owner2", "owner"), person("salesA", "sales"), person("salesB", "sales"),
  person("tech", "tech"), person("tech2", "tech"), person("pending", "pending"), person("switchedoff", "owner", false)
]);
const anon = { name: "anon" };

// --- 1. every person, every table, every operation, on a client that belongs to sales A ---
// S select, I insert, U update, D delete. Anything not listed must be refused.
const expected = {
  //              owner   salesA salesB tech    pending anon off
  profiles:      ["SU",   "",    "",    "",     "",     "",  ""],   // someone else's row
  clients:       ["SIUD", "SIU", "I",   "SI",   "",     "",  ""],   // I: a new client of their own
  client_notes:  ["SIU",  "SIU", "",    "S",    "",     "",  ""],
  client_tech:   ["SU",   "S",   "",    "SU",   "",     "",  ""],
  tech_notes:    ["SIUD", "S",   "",    "SIUD", "",     "",  ""],   // tech: U and D on their own notes only
  client_money:  ["SU",   "SU",  "",    "",     "",     "",  ""],
  payments:      ["SIUD", "SI",  "",    "",     "",     "",  ""],
  activity:      ["S",    "S",   "",    "S",    "",     "",  ""]    // tech: without money lines
};
const actors = [owner, salesA, salesB, tech, pending, anon, off];
// A separate bystander for each, because they are all tested at once.
const victims = Object.fromEntries(await Promise.all(actors.map(async a => [a.name, (await person("bystander-" + a.name, "sales")).id])));

const newClient = async (by, over = {}) => {
  const id = uuid();
  await must(rest(by, "POST", "rpc/add_client", { p_id: id, p_name: "Ada Client", p_business: "Ada Ltd", p_phone: "", p_email: "", p_services: ["website"], p_notes: "", ...over }));
  return id;
};
const fixture = async () => {
  const cid = await newClient(salesA, { p_notes: "secret note" }), bare = await newClient(salesA);
  const note = uuid(), pay = uuid();
  await must(rest(tech, "POST", "tech_notes", { id: note, client_id: cid, body: "note" }));
  await must(rest(owner, "PATCH", `client_money?client_id=eq.${cid}`, { quoted: 1000, monthly: 50, commission_pct: 10 }));
  await must(rest(salesA, "POST", "payments", { id: pay, client_id: cid, amount: 100 }));
  return { cid, bare, note, pay };
};
const plan = {
  profiles:     f => ({ row: `id=eq.${f.victim}`, insert: { id: uuid(), email: "x@x.x", full_name: "x", role: "owner" }, update: { full_name: "Renamed " + uuid().slice(0, 6) } }),
  clients:      f => ({ row: `id=eq.${f.cid}`, insert: { id: uuid(), name: "New" }, update: { name: "Changed" } }),
  client_notes: f => ({ row: `client_id=eq.${f.cid}`, insert: { client_id: f.bare, body: "hi" }, update: { body: "Changed" } }),
  client_tech:  f => ({ row: `client_id=eq.${f.cid}`, insert: { client_id: f.bare, status: "done" }, update: { status: "done" } }),
  tech_notes:   f => ({ row: `id=eq.${f.note}`, insert: { client_id: f.cid, body: "hi" }, update: { body: "Changed" } }),
  client_money: f => ({ row: `client_id=eq.${f.cid}`, insert: { client_id: f.bare, quoted: 5 }, update: { quoted: 7 } }),
  payments:     f => ({ row: `id=eq.${f.pay}`, insert: { client_id: f.cid, amount: 5 }, update: { amount: 7 } }),
  activity:     f => ({ row: `client_id=eq.${f.cid}`, insert: { client_id: f.cid, area: "client", kind: "forged" }, update: { kind: "forged" } })
};
const failures = [];
const attempt = async (who, table) => {
  const p = plan[table]({ ...await fixture(), victim: victims[who.name] }), q = `${table}?${p.row}`;
  const truth = async () => JSON.stringify((await rows(admin, q)).map(r => JSON.stringify(r)).sort());
  let got = "";
  if ((await rows(who, q)).length) got += "S";
  const ins = await rest(who, "POST", table, p.insert);
  if (ins.ok) got += "I";
  // Refused has to mean refused for lack of permission, not tripped over something else.
  else if (ins.code !== "42501") failures.push(`${who.name} insert ${table}: refused with ${ins.status} ${JSON.stringify(ins.data)}, not a permission error`);
  for (const [letter, method, body] of [["U", "PATCH", p.update], ["D", "DELETE", undefined]]) {
    const before = await truth(); if (before === "[]") throw new Error("nothing to test on");
    await rest(who, method, q, body);
    if ((await truth()) !== before) got += letter;
  }
  return got;
};
const table = Object.keys(expected);
const grid = {};
await Promise.all(actors.map(async (who, i) => {   // tables in turn, people side by side
  for (const t of table) {
    const got = await attempt(who, t), want = expected[t][i];
    (grid[t] ??= [])[i] = got === want ? (got ? got.split("").join(" ") : "nothing") + " ✓" : `got "${got}", want "${want}" ✗`;
    if (got !== want) failures.push(`${who.name} on ${t}: got "${got}", expected "${want}"`);
  }
}));

// --- 2. the rules a grid cannot show ---
const checks = [];
const check = async (what, fn) => {
  let ok = false, why = "";
  try { const r = await fn(); ok = r === true; if (!ok) why = ` (${JSON.stringify(r)})`; } catch (e) { why = ` (${e.message})`; }
  checks.push([ok, what]); if (!ok) failures.push(what + why);
};
const denied = r => r.code === "42501" || r;
const one = async (path, who = admin) => (await rows(who, path))[0];

await check("A new login starts as pending", () => owner.born.role === "pending" && owner.born.active);
await check("created_by is stamped as the caller", async () => (await one(`clients?id=eq.${await newClient(salesA)}`)).created_by === salesA.id);
for (const who of [salesA, tech, owner]) await check(`${who.name} cannot send a created_by`, async () =>
  denied(await rest(who, "POST", "clients", { name: "x", created_by: salesB.id })));
for (const who of [salesA, owner]) await check(`${who.name} cannot change created_by or created_at later`, async () => {
  const id = await newClient(salesA);
  return denied(await rest(who, "PATCH", `clients?id=eq.${id}`, { created_by: salesB.id })) === true
    && denied(await rest(who, "PATCH", `clients?id=eq.${id}`, { created_at: "2001-01-01" }));
});
await check("Not even the admin key can change created_by", async () => {
  const id = await newClient(salesA);
  await rest(admin, "PATCH", `clients?id=eq.${id}`, { created_by: salesB.id });
  return (await one(`clients?id=eq.${id}`)).created_by === salesA.id;
});
await check("Nobody can sign a tech note or payment as someone else", async () => {
  const f = await fixture();
  return denied(await rest(tech, "POST", "tech_notes", { client_id: f.cid, body: "x", author_id: owner.id })) === true
    && denied(await rest(salesA, "POST", "payments", { client_id: f.cid, amount: 1, recorded_by: owner.id }));
});
await check("A tech person cannot change or delete another tech person's note", async () => {
  const f = await fixture(), q = `tech_notes?id=eq.${f.note}`;
  await rest(tech2, "PATCH", q, { body: "x" }); await rest(tech2, "DELETE", q);
  return (await one(q))?.body === "note";
});
for (const [who, name] of [[salesA, "Sales"], [tech, "Tech"], [pending, "Pending"], [off, "A switched-off owner"]])
  await check(`${name} cannot promote or reactivate themself`, async () => {
    const before = await one(`profiles?id=eq.${who.id}`);
    await rest(who, "PATCH", `profiles?id=eq.${who.id}`, { role: "owner" });
    await rest(who, "PATCH", `profiles?id=eq.${who.id}`, { role: "owner", active: true });
    const after = await one(`profiles?id=eq.${who.id}`);
    return after.role === before.role && after.active === before.active;
  });
await check("Writing role: owner into your own login data changes nothing", async () => {
  await must(call(pending, "PUT", "/auth/v1/user", { data: { role: "owner", app_role: "owner" } }));
  const { access_token: token } = await must(call(null, "POST", "/auth/v1/token?grant_type=password", { email: pending.email, password }));
  return (await rows({ token }, "clients")).length === 0;
});
await check("Someone with a role can change their own name", async () => {
  await rest(salesA, "PATCH", `profiles?id=eq.${salesA.id}`, { full_name: "Sales A" });
  return (await one(`profiles?id=eq.${salesA.id}`)).full_name === "Sales A";
});
await check("Pending, switched-off and anonymous people get no names", async () => {
  for (const who of [pending, off, anon]) { const r = await rest(who, "POST", "rpc/people", {}); if (r.ok && r.data.length) return r; }
  return true;
});
await check("Sales gets the names on their own clients and nobody else's, never emails or roles", async () => {
  // A salesperson of their own, so that the other tests running on sales A do not add names.
  const p = await person("quiet", "sales"), names = async () => (await must(rest(p, "POST", "rpc/people", {})));
  const same = async (...who) => { const got = (await names()).map(x => x.id).sort().join(), want = who.map(x => x.id).sort().join(); return got === want || `${got} instead of ${want}`; };
  if ((await same(p)) !== true) return `with no clients: ${await same(p)}`;
  const mine = await newClient(p), given = await newClient(salesB), theirs = await newClient(salesB);
  await must(rest(tech2, "POST", "tech_notes", { client_id: theirs, body: "not for them" }));
  await must(rest(tech, "POST", "tech_notes", { client_id: mine, body: "x" }));
  if ((await same(p, tech)) !== true) return `after a tech note: ${await same(p, tech)}`;
  // Passed on twice: added by B, held by A for a while. All three names are in the history they can read.
  for (const to of [salesA, p]) await must(rest(owner, "PATCH", `clients?id=eq.${given}`, { assigned_to: to.id }));
  if ((await same(p, tech, salesB, salesA, owner)) !== true) return `after being given a client: ${await same(p, tech, salesB, salesA, owner)}`;
  await must(rest(owner, "PATCH", `clients?id=eq.${given}`, { assigned_to: salesB.id }));
  return (await names()).every(x => Object.keys(x).join() === "id,full_name") && same(p, tech);
});
await check("Owners and tech get everyone's name, but not people still waiting", async () => {
  const everyone = (await rows(admin, "profiles?role=neq.pending&select=id")).map(p => p.id);
  for (const who of [owner, tech]) { const got = (await must(rest(who, "POST", "rpc/people", {}))).map(p => p.id); if (!everyone.every(id => got.includes(id)) || got.includes(pending.id)) return who.name; }
  return true;
});
await check("Sales cannot reassign a client, or add one in someone else's name", async () => {
  const id = await newClient(salesA), other = await newClient(salesA, { p_assigned_to: salesB.id });
  const r = denied(await rest(salesA, "PATCH", `clients?id=eq.${id}`, { assigned_to: salesB.id }));
  return r === true && (await one(`clients?id=eq.${other}`)).assigned_to === salesA.id;
});
await check("An owner reassigns: sales B gains the client, sales A who added it loses all of it", async () => {
  const f = await fixture(), all = who => Promise.all(["clients?id", "payments?client_id", "client_money?client_id", "activity?client_id", "client_notes?client_id", "client_tech?client_id", "tech_notes?client_id"].map(q => rows(who, `${q}=eq.${f.cid}`)));
  if ((await all(salesB)).some(r => r.length)) return "B saw it before";
  await must(rest(owner, "PATCH", `clients?id=eq.${f.cid}`, { assigned_to: salesB.id }));
  if (!(await all(salesB)).every(r => r.length)) return "B did not get all of it";
  if ((await all(salesA)).some(r => r.length)) return "A still sees some of it";
  // and A cannot write to it either
  const before = JSON.stringify([await one(`clients?id=eq.${f.cid}`), await one(`client_money?client_id=eq.${f.cid}`)]);
  await rest(salesA, "PATCH", `clients?id=eq.${f.cid}`, { stage: "paid" });
  await rest(salesA, "PATCH", `client_money?client_id=eq.${f.cid}`, { quoted: 1 });
  const pay = denied(await rest(salesA, "POST", "payments", { client_id: f.cid, amount: 1 }));
  const c = await one(`clients?id=eq.${f.cid}`);
  return pay === true && before === JSON.stringify([c, await one(`client_money?client_id=eq.${f.cid}`)]) && c.created_by === salesA.id;
});
await check("Passing it back returns sales A's access", async () => {
  const { cid } = await fixture();
  for (const p of [salesB, salesA]) await must(rest(owner, "PATCH", `clients?id=eq.${cid}`, { assigned_to: p.id }));
  return !!(await one(`payments?client_id=eq.${cid}`, salesA)) && !(await one(`payments?client_id=eq.${cid}`, salesB));
});
await check("A client cannot be given to someone without access", async () =>
  !(await rest(owner, "PATCH", `clients?id=eq.${await newClient(salesA)}`, { assigned_to: pending.id })).ok);
await check("Sales B cannot save over sales A's client through save_client", async () => {
  const id = await newClient(salesA);
  const r = await rest(salesB, "POST", "rpc/save_client", { p_id: id, p_name: "x", p_business: "", p_phone: "", p_email: "", p_services: [], p_notes: "" });
  return denied(r) === true && (await one(`clients?id=eq.${id}`)).name === "Ada Client";
});
const details = (over = {}) => ({ name: "Ada Client", business: "Ada Ltd", phone: "", email: "", services: ["website"], notes: "", ...over });
const saving = (id, v, was) => ({ p_id: id, p_name: v.name, p_business: v.business, p_phone: v.phone, p_email: v.email, p_services: v.services, p_notes: v.notes, ...(was && { p_was: was }) });
await check("A save from an old copy of a client is refused and changes nothing", async () => {
  const id = await newClient(salesA), opened = details(), mine = details({ business: "Mine" }), theirs = details({ phone: "999 888 7777", notes: "gate code 4411" });
  await must(rest(owner, "POST", "rpc/save_client", saving(id, theirs, [opened])));
  const r = await rest(salesA, "POST", "rpc/save_client", saving(id, mine, [opened]));
  const now = await one(`clients?id=eq.${id}&select=business,phone,client_notes(body)`);
  if (r.status !== 409 || r.code !== "PT409" || now.business !== "Ada Ltd" || now.phone !== "999 888 7777" || now.client_notes.body !== "gate code 4411") return { r, now };
  await must(rest(salesA, "POST", "rpc/save_client", saving(id, { ...theirs, business: "Mine" }, [theirs])));
  return (await one(`clients?id=eq.${id}`)).business === "Mine";
});
await check("Sending the same save twice is fine, and one that arrived unheard can be corrected", async () => {
  const id = await newClient(salesA), first = details({ phone: "11111" }), second = details({ phone: "22222" });
  for (let i = 0; i < 2; i++) await must(rest(salesA, "POST", "rpc/save_client", saving(id, first, [details()])));
  await must(rest(salesA, "POST", "rpc/save_client", saving(id, second, [details(), first])));
  return (await one(`clients?id=eq.${id}`)).phone === "22222" && (await rows(admin, `activity?client_id=eq.${id}&kind=eq.edited`)).length === 2;
});
await check("Of several saves from the same copy at the same moment, exactly one gets through", async () => {
  const id = await newClient(salesA);
  const rs = await Promise.all([1, 2, 3, 4, 5, 6].map(n => rest(n % 2 ? salesA : owner, "POST", "rpc/save_client", saving(id, details({ phone: "1000" + n, notes: "n" + n }), [details()]))));
  const now = await one(`clients?id=eq.${id}&select=phone,client_notes(body)`);
  return rs.filter(r => r.ok).length === 1 && rs.filter(r => r.status === 409).length === 5 && now.phone.at(-1) === now.client_notes.body.at(-1) || rs.map(r => r.status);
});
await check("Amounts, payments and notes are only replaced in the version that was opened", async () => {
  const f = await fixture();
  for (const [who, table, key, id, a, b] of [[owner, "client_money", "client_id", f.cid, { quoted: 1 }, { quoted: 2 }], [owner, "payments", "id", f.pay, { amount: 1 }, { amount: 2 }], [tech, "tech_notes", "id", f.note, { body: "a" }, { body: "b" }]]) {
    const { updated_at } = await one(`${table}?${key}=eq.${id}`, who), save = v => rest(who, "PATCH", `${table}?${key}=eq.${id}&updated_at=eq.${encodeURIComponent(updated_at)}&select=${key}`, v, { Prefer: "return=representation" });
    if ((await save(a)).data?.length !== 1 || (await save(b)).data?.length !== 0) return table;
    const now = await one(`${table}?${key}=eq.${id}`), [k] = Object.keys(a); if (now[k] !== a[k]) return now;
  }
  return true;
});
for (const who of [pending, anon, off]) await check(`${who.name} cannot use add_client`, async () =>
  denied(await rest(who, "POST", "rpc/add_client", { p_id: uuid(), p_name: "x", p_business: "", p_phone: "", p_email: "", p_services: [], p_notes: "" })));
await check("Sales sets the quote and monthly amount on their own client", async () => {
  const { cid } = await fixture();
  await must(rest(salesA, "PATCH", `client_money?client_id=eq.${cid}`, { quoted: 2000, monthly: 75 }));
  const m = await one(`client_money?client_id=eq.${cid}`);
  return m.quoted === 2000 && m.monthly === 75 && m.commission_pct === 10;
});
await check("Sales sees the commission but cannot change, clear or first set it, alone or with other amounts", async () => {
  const { cid, bare } = await fixture(), q = `client_money?client_id=eq.${cid}`;
  if ((await one(q, salesA)).commission_pct !== 10) return "cannot see it";
  for (const [path, body] of [[q, { commission_pct: 50 }], [q, { commission_pct: null }], [q, { quoted: 9, commission_pct: 50 }], [`client_money?client_id=eq.${bare}`, { commission_pct: 50 }]]) {
    const r = await rest(salesA, "PATCH", path, body); if (r.code !== "42501") return r;
  }
  const m = await one(q); return m.commission_pct === 10 && m.quoted === 1000 && (await one(`client_money?client_id=eq.${bare}`)).commission_pct === null;
});
await check("Tech history leaves out money, sales and owner history has it", async () => {
  const { cid } = await fixture(), areas = async who => [...new Set((await rows(who, `history?client_id=eq.${cid}`)).map(a => a.area))].sort().join();
  const got = [await areas(tech), await areas(salesA), await areas(owner)];
  return got.join(" ") === "client,notes,tech client,money,notes,tech client,money,notes,tech" || got;
});
await check("Tech cannot reach money by joining from the client, or through GraphQL", async () => {
  const { cid } = await fixture();
  const j = await one(`clients?id=eq.${cid}&select=name,client_money(*),payments(*)`, tech);
  const g = await call(tech, "POST", "/graphql/v1", { query: "{ paymentsCollection { edges { node { amount } } } client_moneyCollection { edges { node { quoted } } } }" });
  return !!j && !j.client_money && !j.payments.length && !/"(amount|quoted)":\s*"?\d/.test(JSON.stringify(g.data)) || j;
});
// Hiding rows one by one takes longer the more there are, so a hidden payment shows in how long the
// answer takes. The plan has to say that the tables were never opened. The comment in front is there
// because the database refuses to explain a query to anybody (see not_guessing).
await check("Asking about money never opens a money table for tech, so the wait says nothing either", async () => {
  const { cid } = await fixture(), money = /Scan.* on (payments|client_money|money_activity|activity_actor|\S*pay\S*)/;
  const plan = (who, query) => sql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${who.id}"}', true);\n/* */ explain (analyze, costs off, timing off) ${query}; rollback;`).split("\n").filter(l => money.test(l));
  const embed = (table, col) => `select c.id, x.* from public.clients c left join lateral (select json_agg(y) from (select ${col} from public.${table} t where t.client_id = c.id) y) x on true where c.id = '${cid}'`;
  for (const q of [embed("payments", "id"), embed("client_money", "quoted"), embed("history", "id"), `select id from public.payments where client_id = '${cid}'`, `select count(*) from public.history where client_id = '${cid}'`,
    `update public.client_money set quoted = 1 where client_id = '${cid}'`, `delete from public.payments where client_id = '${cid}'`]) {
    const [t, o] = [plan(tech, q), plan(owner, q)];
    if (!t.length || !t.every(l => l.includes("never executed"))) return `tech: ${q}: ${t.join(" / ")}`;
    if (o.every(l => l.includes("never executed"))) return `the test proves nothing, an owner opens nothing either: ${q}`;
  }
  const direct = await rest(owner, "GET", "payments?limit=1", undefined, { "Accept-Profile": "private" });
  return !direct.ok || "the tables behind the views can be reached";
});
await check("A tech person who adds a client can write its first note, read it, but not change it", async () => {
  const id = await newClient(tech, { p_notes: "from tech" });
  return (await one(`client_notes?client_id=eq.${id}`)).body === "from tech" && (await one(`client_notes?client_id=eq.${id}`, tech)).body === "from tech"
    && (await rest(tech, "PATCH", `client_notes?client_id=eq.${id}`, { body: "x" }), (await one(`client_notes?client_id=eq.${id}`)).body === "from tech");
});
await check("Every action is logged with who did it", async () => {
  const { cid } = await fixture();
  await must(rest(salesA, "PATCH", `clients?id=eq.${cid}`, { stage: "quoted" }));
  await must(rest(salesA, "PATCH", `clients?id=eq.${cid}`, { phone: "123" }));
  await must(rest(tech, "PATCH", `client_tech?client_id=eq.${cid}`, { status: "done" }));
  const log = (await rows(admin, `history?client_id=eq.${cid}&order=at`)).map(a => `${a.kind}:${[salesA, tech, owner].find(p => p.id === a.actor_id)?.name}`);
  const stage = await one(`activity?client_id=eq.${cid}&kind=eq.stage`);
  const want = "created:salesA notes_edited:salesA tech_note:tech money_edited:owner payment:salesA stage:salesA edited:salesA tech_status:tech";
  return log.join(" ") === want && stage.detail.from === "new_lead" && stage.detail.to === "quoted" || log;
});
await check("A tech update moves a client up the list", async () => {
  const id = await newClient(salesA), before = (await one(`clients?id=eq.${id}`)).updated_at;
  await must(rest(tech, "POST", "tech_notes", { client_id: id, body: "x" }));
  return (await one(`clients?id=eq.${id}`)).updated_at > before;
});
await check("Money leaves no trace on the client that tech could notice", async () => {
  const { cid, pay } = await fixture(), see = async () => JSON.stringify(await rows(tech, `clients?id=eq.${cid}`)), before = await see(), id = uuid();
  await must(rest(salesA, "POST", "payments", { id, client_id: cid, amount: 9 }));
  await must(rest(owner, "PATCH", `payments?id=eq.${pay}`, { amount: 11 }));
  await must(rest(owner, "DELETE", `payments?id=eq.${id}`));
  await must(rest(salesA, "PATCH", `client_money?client_id=eq.${cid}`, { quoted: 12 }));
  return before.length > 9 && (await see()) === before && (await rows(owner, `history?client_id=eq.${cid}&area=eq.money`)).length === 6;
});
await check("Tech cannot tell a client with money entries from one without, by ids, order, counts or Postgres's own columns", async () => {
  // The same visible steps on both, with money going on between them on the first only.
  const rich = await newClient(salesA, { p_notes: "n" }), poor = await newClient(salesA, { p_notes: "n" });
  for (const id of [rich, poor]) for (const step of ["contacted", "quoted", "paid"]) {
    if (id === rich) { await must(rest(salesA, "POST", "payments", { client_id: id, amount: 3 })); await must(rest(salesA, "PATCH", `client_money?client_id=eq.${id}`, { quoted: step.length })); }
    await must(rest(salesA, "PATCH", `clients?id=eq.${id}`, { stage: step }));
    await must(rest(tech, "POST", "tech_notes", { client_id: id, body: step }));
  }
  let from = "activity"; const look = async (id, order) => (await rows(tech, `${from}?client_id=eq.${id}${order}`));
  for (from of ["activity", "history"]) for (const order of ["", "&order=at", "&order=at.desc,id.desc"]) {
    const [a, b] = [await look(rich, order), await look(poor, order)], said = l => l.map(x => x.kind + JSON.stringify(x.detail)), words = l => (order ? said(l) : said(l).sort()).join();   // unasked, any order will do
    if (a.length !== 8 || words(a) !== words(b)) return `differ with "${order}": ${words(a)} / ${words(b)}`;
    if (![...a, ...b].every(x => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]/.test(x.id))) return `ids say something: ${a.map(x => x.id)}`;
    if (Object.keys(a[0]).sort().join() !== "actor_id,area,at,client_id,detail,id,kind") return Object.keys(a[0]);
  }
  for (const t of ["activity", "history", "payments", "client_money", "clients", "tech_notes", "client_notes", "client_tech", "profiles"]) for (const col of ["ctid", "xmin", "cmin", "xmax", "tableoid"]) {
    const r = await rest(tech, "GET", `${t}?select=${col}&limit=1`); if (r.ok) return `${t}.${col} can be read: ${JSON.stringify(r.data)}`;
  }
  const refused = await rest(tech, "GET", `activity?client_id=eq.${rich}&order=ctid`); return !refused.ok || "can sort by position on disk";
});
await check("History keeps the order things happened in, even within one save", async () => {
  const { cid } = await fixture(); await must(rest(owner, "PATCH", `clients?id=eq.${cid}`, { phone: "1", stage: "paid", assigned_to: salesB.id }));
  const l = (await rows(owner, `activity?client_id=eq.${cid}&order=at`)); return new Set(l.map(x => x.at)).size === l.length && l.slice(0, 2).map(x => x.kind).join() === "created,notes_edited" && l.slice(-3).map(x => x.kind).join() === "edited,stage,reassigned" || l.map(x => x.kind);
});
// PostgREST obeys every Prefer line but shows a pre-request function only the last one, so the guess is
// asked for on its own, and hidden before and after a harmless line.
await check("Nobody can ask the database to guess how many rows a table has", async () => {
  const guess = (who, table, prefer, extra = "") => new Promise((done, no) => request(`${env.API_URL}/rest/v1/${table}?select=*${extra}`, { headers: { apikey: env.PUBLISHABLE_KEY, ...(who.token && { Authorization: `Bearer ${who.token}` }), Prefer: prefer } },
    r => { r.resume(); done(r.statusCode >= 400 && r.statusCode < 416 && !/\/\d/.test(r.headers["content-range"] || "") || `${who.name} on ${table} with ${prefer}: ${r.statusCode} ${r.headers["content-range"]}`); }).on("error", no).end());
  const leaks = [];
  for (const who of [owner, salesB, tech, pending, anon]) for (const t of [...table, "history"])
    for (const prefer of [["count=planned"], ["count=planned", "return=minimal"], ["return=minimal", "count=planned"]]) leaks.push(await guess(who, t, prefer));
  leaks.push(await guess(tech, "payments", ["count=planned"], "&amount=gt.5"), await guess(tech, "clients", ["count=planned"], ",payments!inner(*)"));
  const bad = leaks.filter(x => x !== true); return !bad.length || `${bad.length} of ${leaks.length} answered, such as ${bad.slice(0, 2).join(" and ")}`;
});
await check("An exact count still works, and counts only what you can see", async () => {
  const r = await fetch(`${env.API_URL}/rest/v1/payments?select=id`, { headers: { apikey: env.PUBLISHABLE_KEY, Authorization: `Bearer ${tech.token}`, Prefer: "count=exact" } });
  return r.headers.get("content-range") === "*/0";
});
await check("Switching someone off stops them at once, on the login they already have", async () => {
  const p = await person("leaver", "sales"), id = await newClient(p);
  const before = (await rows(p, `clients?id=eq.${id}`)).length;
  await must(rest(owner, "PATCH", `profiles?id=eq.${p.id}`, { active: false }));
  return before === 1 && (await rows(p, "clients")).length === 0;
});
await check("Zero, negative and nameless entries are refused", async () => {
  const { cid } = await fixture();
  return !(await rest(salesA, "POST", "payments", { client_id: cid, amount: 0 })).ok
    && !(await rest(salesA, "POST", "payments", { client_id: cid, amount: -5 })).ok
    && !(await rest(salesA, "POST", "clients", { name: "  " })).ok;
});
await check("Names nobody could read are refused: only blanks, invisible marks, control characters, text turned backwards", async () => {
  const through = [], bad = ["\n", "\t\t", "\u00a0", "\u200b", "\u200b \u2060", "\u202e", "\ufeff", "\u3164", "Ada\nClient", "Ada\u202eClient", "Ada\u2066Client", "Ada\u0007"];
  const { cid } = await fixture();
  for (const v of bad) {
    if ((await rest(salesA, "POST", "rpc/add_client", { p_id: uuid(), p_name: v, p_business: "", p_phone: "", p_email: "", p_services: [], p_notes: "" })).ok) through.push(["client", v]);
    if ((await rest(salesA, "PATCH", `profiles?id=eq.${salesA.id}`, { full_name: v })).ok) through.push(["profile", v]);
    if (!/^Ada/.test(v) && (await rest(tech, "POST", "tech_notes", { client_id: cid, body: v })).ok) through.push(["note", v]);
  }
  if (through.length) return through.map(t => JSON.stringify(t));
  for (const p_name of ["José Álvarez", "O’Brien", "李小龍", "Анна", "نور\u200cا", "👩\u200d💻 Studio", "3"]) await newClient(salesA, { p_name });
  await must(rest(tech, "POST", "tech_notes", { client_id: cid, body: "two\nlines\tand a tab" }));
  const odd = await must(call(admin, "POST", "/auth/v1/admin/users", { email: `odd-${run}@example.com`, password, email_confirm: true, user_metadata: { full_name: "Eve\n\u202eLast" } }));
  return (await one(`profiles?id=eq.${odd.id}`)).full_name === "Eve Last";
});
await check("What a client wants is a short flat list", async () => {
  const id = await newClient(salesA), set = services => rest(salesA, "PATCH", `clients?id=eq.${id}`, { services });
  for (const s of [Array(6).fill("website"), Array(20000).fill("website"), [["website"], ["app"]], ["website", null]]) if ((await set(s)).ok) return s.slice(0, 3);
  await must(set([])); return (await set(["it_support", "cloud_email", "website", "app", "automation"])).ok;
});
await check("Amounts that are not numbers and dates that are not days are refused, from sales and from owners", async () => {
  const { cid, pay } = await fixture(), through = [];
  const payment = [["amount", ["NaN", "Infinity", "-Infinity", -5]], ["paid_on", ["infinity", "-infinity", "1999-12-31", "2100-01-02", "0044-03-15 BC"]]];
  for (const who of [salesA, owner]) {
    for (const [field, values] of payment) for (const v of values) {
      if ((await rest(who, "POST", "payments", { client_id: cid, amount: 5, [field]: v })).ok) through.push(`${who.name} payment ${field} ${v}`);
      if (who === owner && (await rest(who, "PATCH", `payments?id=eq.${pay}`, { [field]: v })).ok) through.push(`${who.name} changing ${field} to ${v}`);
    }
    for (const field of ["quoted", "monthly", ...(who === owner ? ["commission_pct"] : [])]) for (const v of ["NaN", "Infinity", "-Infinity", -1])
      if ((await rest(who, "PATCH", `client_money?client_id=eq.${cid}`, { [field]: v })).ok) through.push(`${who.name} ${field} ${v}`);
  }
  if (through.length) return through;
  await must(rest(salesA, "PATCH", `client_money?client_id=eq.${cid}`, { quoted: 0, monthly: null }));
  for (const paid_on of ["2000-01-01", "2100-01-01"]) await must(rest(salesA, "POST", "payments", { client_id: cid, amount: 0.01, paid_on }));
  return true;
});
await check("An owner deleting a client takes its money, notes and history with it", async () => {
  const { cid } = await fixture();
  await must(rest(owner, "DELETE", `clients?id=eq.${cid}`));
  const left = await Promise.all(["payments", "activity", "client_money", "client_notes", "tech_notes", "client_tech"].map(t => rows(admin, `${t}?client_id=eq.${cid}`)));
  return left.every(r => !r.length);
});
await check("The private helpers cannot be called through the API", async () =>
  !(await rest(owner, "POST", "rpc/my_role", {})).ok && !(await rest(owner, "POST", "rpc/my_role", {}, { "Content-Profile": "private" })).ok);
await check("Nobody can sign themself up", async () =>
  !(await call(null, "POST", "/auth/v1/signup", { email: `stranger-${run}@example.com`, password })).ok
  && !(await call(null, "POST", "/auth/v1/otp", { email: `stranger-${run}@example.com`, create_user: true })).ok);
await check("The last owner cannot step down, even when two leave at the same moment", async () => {
  const others = (await rows(admin, "profiles?role=eq.owner&active=is.true")).filter(p => ![owner.id, owner2.id].includes(p.id));
  for (const p of others) await must(rest(admin, "PATCH", `profiles?id=eq.${p.id}`, { role: "tech" }));
  for (let i = 0; i < 10; i++) {
    await Promise.all([[owner, owner2], [owner2, owner]].map(([by, target]) => rest(by, "PATCH", `profiles?id=eq.${target.id}`, { role: "sales" })));
    const left = await rows(admin, "profiles?role=eq.owner&active=is.true");
    if (left.length !== 1) return `${left.length} owners left`;
    if ((await rest(left[0].id === owner.id ? owner : owner2, "PATCH", `profiles?id=eq.${left[0].id}`, { active: false })).ok) return "last owner switched off";
    for (const p of [owner, owner2]) await must(rest(admin, "PATCH", `profiles?id=eq.${p.id}`, { role: "owner" }));
  }
  return true;
});

// Fewest owners first: these two need the whole team to themselves, so nothing else may be running.
await check("The last owner's login cannot be deleted, but one of two can", async () => {
  // Fresh logins with no clients, so that nothing but the owner rule stands in the way.
  const solo = await person("solo", "owner"), spare = await person("spare", "owner");
  const bosses = (await rows(admin, "profiles?role=eq.owner&active=is.true")).filter(p => ![solo.id, spare.id].includes(p.id));
  for (const p of bosses) await must(rest(admin, "PATCH", `profiles?id=eq.${p.id}`, { role: "tech" }));
  try {
    if (!(await call(admin, "DELETE", `/auth/v1/admin/users/${spare.id}`)).ok) return "could not delete one of two";
    if ((await call(admin, "DELETE", `/auth/v1/admin/users/${solo.id}`)).ok) return "deleted the last owner through the admin API";
    if ((await rest(admin, "DELETE", `profiles?id=eq.${solo.id}`)).ok) return "deleted the last owner's profile";
    return (await one(`profiles?id=eq.${solo.id}`))?.role === "owner" && (await call(admin, "GET", `/auth/v1/admin/users/${solo.id}`)).ok;
  } finally { for (const p of bosses) await must(rest(admin, "PATCH", `profiles?id=eq.${p.id}`, { role: "owner" })); }
});
await check("Running crm.sql on the first version of the database moves everything across, repairs what the new rules refuse, and loses nothing", async () => {
  const { cid } = await fixture(), before = await rows(admin, `history?client_id=eq.${cid}&order=at`), total = (await rows(admin, "history?select=id")).length, paid = (await rows(admin, "payments?select=id")).length;
  // Puts the database back to how the first version had it, then upgrades, in a transaction that is thrown away.
  const out = sql(`begin;
    drop view public.history, public.payments, public.client_money;
    alter table private.payments set schema public; alter table private.client_money set schema public;
    alter table public.activity drop constraint activity_area_check, add constraint activity_area_check check (area in ('client','notes','tech','money'));
    insert into public.activity (id, client_id, actor_id, area, kind, detail, at) select id, client_id, actor_id, 'money', kind, detail, at from private.money_activity;
    drop table private.money_activity cascade;
    create or replace function private.log(cid uuid, in_area text, what text, info jsonb) returns void language sql security definer set search_path = '' as
      'insert into public.activity (client_id, actor_id, area, kind, detail) values (cid, auth.uid(), in_area, what, info)';
    drop function public.save_client(uuid,text,text,text,text,public.service_kind[],text,jsonb);
    create function public.save_client(p_id uuid, p_name text, p_business text, p_phone text, p_email text, p_services public.service_kind[], p_notes text) returns void language sql as 'select';
    alter table public.clients drop constraint clients_name_readable, drop constraint clients_services_check;
    alter table public.tech_notes drop constraint tech_notes_body_readable;
    update public.clients set name = E'Ada\\nClient', services = array_fill('website'::public.service_kind, array[40]) where id = '${cid}';
    update public.tech_notes set body = E'\\u200b' where client_id = '${cid}';
    ${file("crm.sql").replace(/^(begin|commit);$/gm, "")}
    select 'lines=' || count(*) from public.history where client_id = '${cid}' and id in (${before.map(a => `'${a.id}'`)});
    select 'money=' || count(*) from private.money_activity where client_id = '${cid}';
    select 'left=' || count(*) from public.activity where area = 'money';
    select 'all=' || (count(*) >= ${total}) from public.history;
    select 'paid=' || count(*) from public.payments;
    select 'client=' || name || cardinality(services) from public.clients where id = '${cid}';
    select 'note=' || body from public.tech_notes where client_id = '${cid}';
    select 'functions=' || count(*) from pg_proc where proname = 'save_client';
    rollback;`);
  const want = [`lines=${before.length}`, `money=${before.filter(a => a.area === "money").length}`, "left=0", "all=true", `paid=${paid}`, "client=Ada Client1", "note=(empty)", "functions=1"];
  return want.every(w => out.split("\n").includes(w)) || out.split("\n").filter(l => l.includes("="));
});
await check("Running crm.sql again gives nobody a role, and owners.sql only ever makes the first owners", async () => {
  const founders = await Promise.all(["one", "two", "three"].map(n => call(admin, "POST", "/auth/v1/admin/users", { email: `founder-${n}@example.com`, password, email_confirm: true })));
  const roles = async () => (await rows(admin, "profiles?email=like.founder-*@example.com&select=role")).map(p => p.role).join();
  const refused = text => { try { sql(text); return false; } catch (e) { return String(e.stderr); } };
  try {
    sql(file("crm.sql"));
    if (await roles() !== "pending,pending,pending") return `crm.sql made them ${await roles()}`;
    const block = file("owners.sql"), real = `boss-${run}@teleios.test`, edited = block.replace(/'founder-one@example\.com'[\s\S]*?(?=\n\s*\])/, `'${real.toUpperCase()}'`);
    if (edited === block) return "the test could not put an address in";
    if (!/placeholder/i.test(refused(block))) return "ran with the placeholders still in";
    if (!/placeholder/i.test(refused(edited.replace(/'BOSS/, "'founder-two@example.com', 'BOSS")))) return "ran with one placeholder left";
    const boss = await must(call(admin, "POST", "/auth/v1/admin/users", { email: real, password, email_confirm: true }));
    if (!/already/i.test(refused(edited)) || (await one(`profiles?id=eq.${boss.id}`)).role !== "pending") return "added an owner when there was one";
    // With no owner at all it works. Tried inside a transaction that is thrown away.
    const alone = body => sql(`begin; alter table public.profiles disable trigger guard; update public.profiles set role = 'tech' where role = 'owner'; alter table public.profiles enable trigger guard;\n${body}\n; select 'owners=' || string_agg(email, ',') from public.profiles where role = 'owner'; rollback;`);
    if (!alone(edited).includes(`owners=${real}\n`)) return "did not make the first owner";
    try { alone(edited.replace(/'BOSS/, "'NOBODY")); return "said nothing about an address with no login"; } catch (e) { if (!/no login/i.test(e.stderr)) return String(e.stderr); }
    return true;
  } finally { for (const f of founders) await call(admin, "DELETE", `/auth/v1/admin/users/${f.data.id}`); }
});

// --- report ---
const line = cells => `| ${cells.join(" | ")} |`;
console.log("S read, I add, U change, D delete, on a client that belongs to sales A. ✓ = exactly as the rules say.\n");
console.log(line(["table", "owner", "sales A", "sales B", "tech", "pending", "anonymous", "switched off"]));
console.log(line(Array(8).fill("---")));
for (const t of table) console.log(line([t, ...grid[t]]));
console.log();
for (const [ok, what] of checks) console.log(`${ok ? "pass" : "FAIL"}  ${what}`);
console.log(`\n${table.length * actors.length * 4} grid cells and ${checks.length} rules, ${failures.length} failures`);
for (const f of failures) console.log("  FAIL " + f);
process.exit(failures.length ? 1 : 0);
