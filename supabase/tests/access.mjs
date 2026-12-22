// Proves the access rules by trying to break them, through the same API the app uses.
//   supabase/tests/stack.sh && node supabase/tests/access.mjs
// Signs in as each kind of person and tries to read, add, change and delete on every table,
// then checks with the admin key what really happened. Exits 1 if anything is not as expected.
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { randomUUID as uuid } from "node:crypto";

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
await check("Sales gets colleagues' names, never emails or roles", async () => {
  const list = await must(rest(salesA, "POST", "rpc/people", {}));
  return list.length > 3 && list.every(p => Object.keys(p).join() === "id,full_name");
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
  const { cid } = await fixture(), areas = async who => [...new Set((await rows(who, `activity?client_id=eq.${cid}`)).map(a => a.area))].sort().join();
  const got = [await areas(tech), await areas(salesA), await areas(owner)];
  return got.join(" ") === "client,notes,tech client,money,notes,tech client,money,notes,tech" || got;
});
await check("Tech cannot reach money by joining from the client, or through GraphQL", async () => {
  const { cid } = await fixture();
  const j = await one(`clients?id=eq.${cid}&select=name,client_money(*),payments(*)`, tech);
  const g = await call(tech, "POST", "/graphql/v1", { query: "{ paymentsCollection { edges { node { amount } } } client_moneyCollection { edges { node { quoted } } } }" });
  return !!j && !j.client_money && !j.payments.length && !/"(amount|quoted)":\s*"?\d/.test(JSON.stringify(g.data)) || j;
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
  const log = (await rows(admin, `activity?client_id=eq.${cid}&order=id`)).map(a => `${a.kind}:${[salesA, tech, owner].find(p => p.id === a.actor_id)?.name}`);
  const stage = await one(`activity?client_id=eq.${cid}&kind=eq.stage`);
  const want = "created:salesA notes_edited:salesA tech_note:tech money_edited:owner payment:salesA stage:salesA edited:salesA tech_status:tech";
  return log.join(" ") === want && stage.detail.from === "new_lead" && stage.detail.to === "quoted" || log;
});
await check("Tech updates and payments move a client up the list", async () => {
  const id = await newClient(salesA), before = (await one(`clients?id=eq.${id}`)).updated_at;
  await must(rest(tech, "POST", "tech_notes", { client_id: id, body: "x" }));
  return (await one(`clients?id=eq.${id}`)).updated_at > before;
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
