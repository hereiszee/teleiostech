// Drives the real app in a real browser, as each kind of person, against the local Supabase.
//   supabase/tests/stack.sh && node supabase/tests/ui.mjs [folder for screenshots]
// Needs Playwright and openssl. In the test browser teleiostech.co and crm-test.supabase.co are
// served from this machine and nothing else is reachable, so the app runs from its real address with its real security policy.
// Only the two values in config.js are swapped, as they will be for the real project.
import { createRequire } from "node:module";
import { readFileSync, mkdirSync, existsSync, statSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createServer } from "node:https";
import { request, createServer as createGate } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, extname, normalize } from "node:path";
const { chromium, devices } = createRequire(import.meta.url)("playwright");

const root = join(import.meta.dirname, "../..");
const dir = process.env.CRM_STACK || `${process.env.TMPDIR || tmpdir()}/teleios-crm-stack`;
const shots = process.argv[2]; if (shots) mkdirSync(shots, { recursive: true });
const env = Object.fromEntries(readFileSync(`${dir}/env`, "utf8").trim().split("\n").map(l => { const i = l.indexOf("="); return [l.slice(0, i), JSON.parse(l.slice(i + 1))]; }));
if (!/127\.0\.0\.1|localhost/.test(env.API_URL)) throw new Error("Local only.");
const API = new URL(env.API_URL), PROJECT = "https://crm-test.supabase.co", SITE = "https://teleiostech.co";

// --- one local server for both addresses ---
if (!existsSync(`${dir}/key.pem`)) execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-subj", "/CN=teleiostech.co", "-keyout", `${dir}/key.pem`, "-out", `${dir}/cert.pem`], { stdio: "ignore" });
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".txt": "text/plain" };
let swVersion = null;
const server = createServer({ key: readFileSync(`${dir}/key.pem`), cert: readFileSync(`${dir}/cert.pem`) }, (req, res) => {
  if (req.headers.host === "crm-test.supabase.co") {
    const up = request({ host: API.hostname, port: API.port, path: req.url, method: req.method, headers: req.headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on("error", () => res.destroy()); return void req.pipe(up);
  }
  let file = normalize(join(root, decodeURIComponent(new URL(req.url, SITE).pathname)));
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  const ok = file.startsWith(root) && existsSync(file);
  let body = readFileSync(ok ? file : join(root, "404.html"));
  if (file.endsWith("app/config.js")) body = String(body).replace("https://YOUR-PROJECT.supabase.co", PROJECT).replace("YOUR-PUBLISHABLE-KEY", env.PUBLISHABLE_KEY);
  if (file.endsWith("app/sw.js") && swVersion) body = String(body).replace(/VERSION = "[^"]+"/, `VERSION = "${swVersion}"`);
  res.writeHead(ok ? 200 : 404, { "Content-Type": types[ok ? extname(file) : ".html"] || "application/octet-stream", "Cache-Control": "max-age=600" }); res.end(body);
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
// The browser's only way out is this little proxy, which knows two addresses and refuses the rest.
const gate = createGate((_, res) => res.writeHead(403).end());
gate.on("connect", (req, socket) => {
  if (!["teleiostech.co:443", "crm-test.supabase.co:443"].includes(req.url)) return socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  const inside = connect(server.address().port, "127.0.0.1", () => { socket.write("HTTP/1.1 200 OK\r\n\r\n"); inside.pipe(socket).pipe(inside); });
  inside.on("error", () => socket.destroy()); socket.on("error", () => inside.destroy());
});
await new Promise(r => gate.listen(0, "127.0.0.1", r));
const browser = await chromium.launch({ proxy: { server: `http://127.0.0.1:${gate.address().port}` }, args: ["--ignore-certificate-errors"] });

// --- people and a few clients to look at ---
const adm = async (method, path, body) => {
  const r = await fetch(env.API_URL + path, { method, headers: { apikey: env.SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SERVICE_ROLE_KEY}`, "Content-Type": "application/json", Prefer: "return=representation" }, body: body && JSON.stringify(body) });
  const d = await r.json().catch(() => null); if (!r.ok) throw new Error(JSON.stringify(d)); return d;
};
const run = Date.now().toString(36), password = "four random words " + run;
const person = async (key, full_name, role) => {
  const email = `${key}@${run}.example.com`;
  const { id } = await adm("POST", "/auth/v1/admin/users", { email, password, email_confirm: true, user_metadata: { full_name } });
  await adm("PATCH", `/rest/v1/profiles?id=eq.${id}`, { role });
  return { key, id, email, full_name };
};
await adm("DELETE", "/rest/v1/clients?id=not.is.null");   // rubbish from earlier runs
const [owner, sales, other, tech, pending] = await Promise.all([person("maya", "Maya Okafor", "owner"), person("sam", "Sam Reid", "sales"), person("bola", "Bola Finch", "sales"), person("tariq", "Tariq Nassar", "tech"), person("nina", "Nina Holt", "pending")]);

// The last owner's login cannot be deleted, so earlier people go only once the new ones are in.
const ours = [owner, sales, other, tech, pending].map(p => p.id);
for (let page; (page = (await adm("GET", "/auth/v1/admin/users?per_page=200")).users.filter(u => !ours.includes(u.id))).length;) await Promise.all(page.map(u => adm("DELETE", `/auth/v1/admin/users/${u.id}`)));

const results = []; let current = "";
const ok = (what, pass) => { results.push([!!pass, `${current}: ${what}`]); console.log(`${pass ? "pass" : "FAIL"}  ${current}: ${what}`); };
const troubles = [];
const sizes = { phone: { width: 360, height: 740 }, desk: { width: 1440, height: 900 } };
const open = async (size, extra = {}) => {
  const ctx = await browser.newContext({ viewport: sizes[size], hasTouch: size === "phone", isMobile: size === "phone", locale: "en-GB", ignoreHTTPSErrors: true, ...extra });
  const page = await ctx.newPage(); page.setDefaultTimeout(8000);
  page.on("console", m => { if (m.type() === "error" && !page.expectTrouble) troubles.push(`${current}: ${m.text()}`); });
  page.on("pageerror", e => troubles.push(`${current}: ${e.message}`));
  page.on("request", r => { const h = new URL(r.url()).host; if (!["teleiostech.co", "crm-test.supabase.co", ""].includes(h)) troubles.push("outside request: " + r.url()); });
  await page.goto(SITE + "/app/"); return page;
};
const shot = async (page, name) => {
  await page.waitForTimeout(120);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (wide > 0) ok(`${name} does not scroll sideways`, false);
  // Everything that can be pressed is at least 44 by 44, counting a label with its checkbox.
  const small = await page.evaluate(() => [...document.querySelectorAll("a,button,input,textarea")].filter(e => e.offsetParent && !e.closest("[aria-hidden]")).map(e => [e, (e.type === "checkbox" ? e.closest("label") : e).getBoundingClientRect()]).filter(([, r]) => r.width && (r.height < 43.5 || r.width < 43.5)).map(([e, r]) => `${e.textContent.trim() || e.name} ${Math.round(r.width)}x${Math.round(r.height)}`));
  const junk = (await page.locator("body").innerText()).match(/\b(undefined|null|false|NaN|\[object)\b/); if (junk) ok(`${name} has no stray "${junk[0]}"`, false);
  if (small.length) ok(`${name} has 44px targets (${small.join("; ")})`, false);
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};
const login = async (page, who) => {
  await page.fill("#email", who.email); await page.fill("#password", password);
  await page.click("button:has-text('log in')");
};
const h1 = (page, text) => page.locator("h1", { hasText: text }).waitFor();
const told = (page, text) => page.locator("#notice", { hasText: text }).waitFor();
const btn = (page, name) => page.getByRole("button", { name, exact: true });

// === the owner on a phone: the whole life of a client ===
const asOwner = async () => {
  current = "owner, phone";
  const p = await open("phone"); await h1(p, "Teleios Tech"); await shot(p, "phone-1-sign-in");
  p.expectTrouble = true;
  await p.fill("#email", owner.email); await p.fill("#password", "wrong"); await p.click("button:has-text('log in')");
  await p.locator(".err", { hasText: "don’t match" }).waitFor(); ok("a wrong password is explained", true); await shot(p, "phone-1b-sign-in-wrong");
  p.expectTrouble = false;
  await login(p, owner); await h1(p, "no clients yet"); await shot(p, "phone-2-empty"); ok("logs in with a password", true);
  await p.click("text=add the first one"); await h1(p, "add a client"); await shot(p, "phone-3-add"); await p.locator("[name=notes]").scrollIntoViewIfNeeded(); await shot(p, "phone-3c-add-notes");
  await btn(p, "add client").click(); await p.locator(".problem:visible", { hasText: "Who is it?" }).waitFor(); ok("an empty form says what is missing", true);
  await p.fill("[name=name]", "Priya Raman"); await p.fill("[name=business]", "Raman Dental"); await p.fill("[name=phone]", "020 7946 0018"); await p.fill("[name=email]", "priya@ramandental.example");
  await p.locator("label.check", { hasText: "website" }).click(); await p.fill("[name=notes]", "<img src=x onerror=alert(1)> Wants online booking.");
  await p.reload(); await h1(p, "add a client");
  ok("typing survives closing the app", await p.inputValue("[name=name]") === "Priya Raman" && await p.locator("[value=website]").isChecked()); await shot(p, "phone-3b-add-kept");
  // no signal
  p.expectTrouble = true; await p.context().setOffline(true); await p.locator("#offline").waitFor();
  await btn(p, "add client").click(); await p.locator(".err", { hasText: "kept on this phone" }).waitFor(); ok("offline says so and keeps the typing", await p.inputValue("[name=name]") === "Priya Raman");
  await p.locator(".err").scrollIntoViewIfNeeded(); await shot(p, "phone-4-offline");
  await p.reload(); await h1(p, "add a client"); ok("the app opens with no signal, typing still there", await p.inputValue("[name=name]") === "Priya Raman");
  await p.context().setOffline(false); await p.locator("#offline").waitFor({ state: "hidden" }); p.expectTrouble = false;
  await btn(p, "add client").click(); await h1(p, "Priya Raman"); await told(p, "is added"); await p.locator("dl").waitFor(); await shot(p, "phone-5-details"); ok("adds a client", true);
  ok("markup typed into notes stays text", await p.locator("main img").count() === 0 && await p.getByText("<img src=x").count() === 1);
  await p.locator("button.stage").click(); await shot(p, "phone-6-stage-sheet"); await btn(p, "quoted").click(); await told(p, "now at quoted");
  await btn(p, "undo").click(); await told(p, "now at new lead"); ok("moves the stage, and undo puts it back", (await p.locator("button.stage").textContent()).includes("new lead"));
  await p.locator("button.stage").click(); await btn(p, "quoted").click(); await told(p, "now at quoted");
  // a failure is shown and put back
  p.expectTrouble = true; await p.route("**/rest/v1/clients*", r => r.request().method() === "PATCH" ? r.abort() : r.fallback());
  await p.locator("button.stage").click(); await btn(p, "paid").click(); await p.locator("#alarm", { hasText: "Not changed" }).waitFor();
  ok("a failed stage change is put back and explained", (await p.locator("button.stage").textContent()).includes("quoted")); await shot(p, "phone-6b-stage-failed");
  await p.unrouteAll(); p.expectTrouble = false; await p.click("#alarm button");
  await p.click(".tabs >> text=money"); await p.getByText("Nothing received yet").waitFor(); await btn(p, "set amounts").click();
  await p.fill("[name=quoted]", "1,200"); await p.fill("[name=commission_pct]", "10"); await shot(p, "phone-7-amounts"); await btn(p, "save amounts").click(); await told(p, "Amounts saved");
  for (const [amount, note] of [["400", "Deposit"], ["99.50", ""]]) { await btn(p, "record a payment").click(); await p.fill("[name=amount]", amount); await p.fill("[name=note]", note); if (note) await shot(p, "phone-7b-payment"); await btn(p, "add payment").click(); await told(p, `$${amount} recorded`); }
  const m = await p.locator("section").innerText();
  ok("money adds up: received $499.50, $700.50 to come, commission $49.95", m.includes("$499.50") && m.includes("$700.50") && m.includes("$49.95")); await shot(p, "phone-8-money");
  await btn(p, "record a payment").click(); await p.fill("[name=amount]", "abc"); await btn(p, "add payment").click(); await p.locator(".problem:visible").first().waitFor(); ok("a payment that isn’t a number is refused", true); await btn(p, "close").click();
  // the reply to a save is lost: pressing again must not record it twice
  p.expectTrouble = true; let lost = false;
  await p.route("**/rest/v1/payments*", async r => { if (r.request().method() === "POST" && !lost) { lost = true; await r.fetch(); await r.abort(); } else await r.fallback(); });
  await btn(p, "record a payment").click(); await p.fill("[name=amount]", "50"); await btn(p, "add payment").click(); await p.locator("dialog .err").waitFor();
  await btn(p, "add payment").click(); await told(p, "$50 recorded"); await p.unrouteAll(); p.expectTrouble = false;
  ok("a payment whose reply was lost is not recorded twice", (await p.locator(".sum").innerText()).includes("$549.50"));
  await p.click(".tabs >> text=tech"); await p.locator("button.state").click(); await btn(p, "in progress").click(); await told(p, "in progress");
  await p.fill("textarea[name=body]", "Domain moved over.\nWaiting for logo files."); await btn(p, "add note").click(); await told(p, "Note added"); await shot(p, "phone-9-tech"); ok("tech status and note saved, box is empty again", await p.inputValue("textarea[name=body]") === "" && await p.locator(".kept").count() === 0);
  await p.click(".tabs >> text=history"); await p.locator("[aria-label=history] .log li").first().waitFor(); const log = await p.locator(".log").innerText();
  ok("history shows it all in words", ["You added this client", "moved them from new lead to quoted", "recorded a payment of $400", "changed the amounts", "added a tech note"].every(t => log.includes(t))); await shot(p, "phone-10-history");
  await p.click(".tabs >> text=details"); await btn(p, "edit details").click(); await shot(p, "phone-11-edit"); await p.fill("dialog [name=business]", "Raman Dental Care"); await btn(p, "save details").click(); await told(p, "Details saved"); ok("edits details", await p.locator(".head .biz").innerText() === "Raman Dental Care");
  return p;
};

// === sales on a phone ===
const asSales = async () => {
  current = "sales, phone"; const p = await open("phone"); await login(p, sales); await h1(p, "no clients yet"); await shot(p, "phone-20-sales-empty");
  ok("does not see the owner’s client or the team link", await p.locator("a[href='#/team']").isHidden());
  await p.click("nav >> text=add client"); await p.fill("[name=name]", "Bartholomew Featherstonehaugh"); await p.fill("[name=business]", "Featherstonehaugh & Daughters Bookbinding"); await btn(p, "add client").click(); await h1(p, "Bartholomew"); await shot(p, "phone-21-long-name");
  await p.click(".tabs >> text=money"); await btn(p, "set amounts").click(); ok("is not offered the commission", await p.locator("[name=commission_pct]").count() === 0); await shot(p, "phone-21b-sales-amounts");
  await p.fill("[name=quoted]", "300"); await btn(p, "save amounts").click(); await told(p, "Amounts saved"); ok("sets the quote on their own client", (await p.locator("section").innerText()).includes("$300"));
  await btn(p, "record a payment").click(); await p.fill("[name=amount]", "75"); await btn(p, "add payment").click(); await told(p, "$75 recorded"); ok("cannot change a payment once recorded", await p.locator(".acts").count() === 0);
  await p.click(".tabs >> text=tech"); await p.locator("p.state").waitFor(); ok("reads tech work but cannot change it", await p.locator("textarea").count() === 0);
  await p.goto(SITE + "/app/#/team"); await h1(p, "1 client"); ok("typing the team address goes nowhere", true); await shot(p, "phone-22-sales-list");
  const id = (await adm("GET", "/rest/v1/clients?name=eq.Priya%20Raman&select=id"))[0].id;
  await p.goto(`${SITE}/app/#/client/${id}`); await h1(p, "not here"); ok("the address of someone else’s client shows nothing", !(await p.locator("main").innerText()).includes("Priya")); await shot(p, "phone-23-not-yours");
  await p.click("nav >> text=account"); await h1(p, "account"); await shot(p, "phone-24-account");
  await p.fill("[name=name]", "Samuel Reid"); await btn(p, "save name").click(); await told(p, "Name saved"); ok("changes own name", true);
  await p.fill("[name=password]", "ninechars"); await btn(p, "set password").click(); await p.locator(".problem:visible", { hasText: "at least 10" }).waitFor(); ok("a password under 10 characters is refused", true);
  await p.fill("[name=password]", password + "x"); await btn(p, "set password").click(); await told(p, "Password set"); ok("changes own password", true);
  await btn(p, "sign out").click(); await h1(p, "Teleios Tech"); ok("signs out, nothing left on the phone", await p.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("teleios-crm")).length) === 0);
};

const seed = async () => {
  const add = async (name, business, stage, by, tstatus, services = ["app"]) => {
    const [c] = await adm("POST", "/rest/v1/clients", { name, business, stage, created_by: by.id, assigned_to: by.id, services, phone: "020 7946 0" + (100 + name.length), email: "hello@example.com" });
    await adm("PATCH", `/rest/v1/client_tech?client_id=eq.${c.id}`, { status: tstatus });
  };
  await add("Joan Achterberg", "Corner Cycles", "paid", sales, "done"); await add("Kwame Boateng", "Boateng Legal", "contacted", other, "not_started");
  await add("Lucía Ferrer", "", "continued_payment", owner, "waiting_on_client", ["it_support", "cloud_email", "automation"]); await add("Olly Tan", "Tan Physio", "declined", other, "not_started"); await add("Ruth Vance", "The Vance Rooms", "new_lead", sales, "not_started");
};

// === tech on a phone ===
const asTech = async () => {
  current = "tech, phone"; const p = await open("phone"); await login(p, tech); await h1(p, "7 clients"); await shot(p, "phone-30-tech-list"); ok("sees every client", await p.locator(".list li").count() === 7);
  await p.click("text=Priya Raman"); await p.locator("button.state").waitFor(); const all = async () => (await p.locator("main").innerText()).toLowerCase();
  ok("has no money tab, no stage control", await p.locator(".tabs a").count() === 3 && await p.locator("button.stage").count() === 0); await shot(p, "phone-31-tech-client");
  await p.click(".tabs >> text=details"); await p.locator("dl").waitFor(); await shot(p, "phone-32-tech-details"); ok("reads the notes but cannot edit details", (await all()).includes("online booking") && await btn(p, "edit details").count() === 0);
  await p.goto(p.url().replace("/details", "/money")); await p.locator("button.state").waitFor(); await p.click(".tabs >> text=history"); await p.locator(".log li").first().waitFor(); ok("finds no money anywhere, history included", !/\$|payment|commission/.test(await all()));
  await p.click(".tabs >> text=tech"); await p.locator("button.state").click(); await btn(p, "done").click(); await told(p, "Tech work is done"); ok("changes tech status", true);
  await p.fill("textarea", "Site is live."); await btn(p, "add note").click(); await told(p, "Note added"); ok("can change own note only", await p.locator(".acts").count() === 1);
  await btn(p, "change").click(); await p.fill("dialog textarea", "Site is live. Password in the vault."); await btn(p, "save note").click(); await told(p, "Note saved"); ok("edits own note", await p.getByText("in the vault").count() === 1);
};

// === the owner lets someone in ===
const asPending = async (o) => {
  current = "pending, phone"; const p = await open("phone"); await login(p, pending); await h1(p, "waiting for an owner"); await shot(p, "phone-40-waiting"); ok("sees only the waiting screen", await p.locator("#bar").isHidden());
  current = "owner, phone";
  await o.click("nav >> text=clients"); await h1(o, "clients"); await o.locator(".list li").nth(6).waitFor(); await shot(o, "phone-41-list");
  await o.fill("#search", "0207946"); ok("search finds by phone number", await o.locator(".list li a").count() >= 5);
  await o.fill("#search", "featherstone"); ok("search narrows the list", await o.locator(".list li a").count() === 1); await o.fill("#search", "zzz"); await shot(o, "phone-42-no-match"); await btn(o, "show everyone").click();
  await o.locator(".filter button", { hasText: "declined" }).click(); ok("filters by stage", await o.locator(".list li a").count() === 1); await o.locator(".filter button", { hasText: "all" }).click();
  await o.click("text=Ruth Vance"); await o.locator("dl").waitFor(); await btn(o, "change").click(); await shot(o, "phone-43-reassign"); await o.locator("dialog button", { hasText: "Bola Finch" }).click(); await told(o, "looked after by Bola Finch"); ok("reassigns a client", true); ok("still says who added it", /added by\s+Samuel Reid/.test(await o.locator("dl").innerText()));
  await o.click("nav >> text=team"); await o.locator(".team .name", { hasText: "Nina Holt" }).waitFor(); await shot(o, "phone-44-team");
  await o.locator(".team button", { hasText: "Nina Holt" }).click(); await shot(o, "phone-45-role"); await o.locator("dialog button", { hasText: "records payments" }).click(); await told(o, "is now sales"); ok("gives a role", true);
  await btn(p, "check again").click(); await h1(p, "no clients yet"); current = "pending, phone"; ok("is let in once an owner says so", true);
  current = "owner, phone"; o.expectTrouble = true;
  for (const x of await adm("GET", "/rest/v1/profiles?role=eq.owner&active=is.true")) if (x.id !== owner.id) await adm("PATCH", `/rest/v1/profiles?id=eq.${x.id}`, { active: false });
  await o.locator(".team button", { hasText: "Maya" }).first().click(); await btn(o, "switch off my own access").click(); await o.locator("#alarm", { hasText: "at least one owner" }).waitFor(); ok("the last owner cannot lock everyone out", true); o.expectTrouble = false;
  await o.click("#alarm button");
};

// === the salesperson it was taken from ===
const asSalesAfter = async () => {
  current = "sales, after reassigning"; const p = await open("phone"); await p.fill("#email", sales.email); await p.fill("#password", password + "x"); await btn(p, "log in").click(); await h1(p, "2 clients");
  ok("no longer lists the client they added", !(await p.locator("main").innerText()).includes("Ruth Vance"));
  const id = (await adm("GET", "/rest/v1/clients?name=eq.Ruth%20Vance&select=id"))[0].id;
  await p.goto(`${SITE}/app/#/client/${id}/money`); await h1(p, "not here"); ok("cannot open it by address either", true);
};

// === emailed link and code ===
const byEmail = async () => {
  current = "emailed link"; const p = await open("phone");
  const mail = async () => { for (let i = 0; i < 40; i++) { const l = await (await fetch(`${env.MAILPIT_URL}/api/v1/search?query=to:${other.email}`)).json(); if (l.messages?.length) return (await (await fetch(`${env.MAILPIT_URL}/api/v1/message/${l.messages[0].ID}`)).json()); await new Promise(r => setTimeout(r, 100)); } throw new Error("no email"); };
  p.expectTrouble = true; await p.fill("#email", "stranger@example.com"); await btn(p, "email me a link instead").click(); await p.locator(".err", { hasText: "no login for that email" }).waitFor(); ok("a stranger gets no link and no account", true); p.expectTrouble = false;
  await p.fill("#email", other.email); await btn(p, "email me a link instead").click(); await h1(p, "check your email"); await shot(p, "phone-50-check-email");
  const m = await mail(), url = m.HTML.match(/href="([^"]+)"/)[1].replace(/&amp;/g, "&").replace(env.API_URL, PROJECT), code = m.Text.match(/Code: (\d+)/)[1];
  await p.fill("#code", code); await btn(p, "log in with the code").click(); await h1(p, "client"); ok("the code logs you in", true);
  const q = await open("phone"); q.expectTrouble = true; await q.goto(url); await q.locator(".err", { hasText: "expired or was already used" }).waitFor(); ok("a used link is explained", true);
  await fetch(`${env.MAILPIT_URL}/api/v1/messages`, { method: "DELETE" }); await q.waitForTimeout(1100);
  await q.fill("#email", other.email); await btn(q, "email me a link instead").click(); await h1(q, "check your email");
  const m2 = await mail(); await q.goto(m2.HTML.match(/href="([^"]+)"/)[1].replace(/&amp;/g, "&").replace(env.API_URL, PROJECT)); await h1(q, "client"); ok("the link logs you in and lands on the app", q.url().startsWith(SITE + "/app/") && !/token|code/.test(q.url()));
  // the same kind of link, opened somewhere that did not ask for it
  await fetch(`${env.MAILPIT_URL}/api/v1/messages`, { method: "DELETE" }); await q.waitForTimeout(1100);
  const r = await open("phone"); await r.fill("#email", other.email); await btn(r, "email me a link instead").click(); await h1(r, "check your email"); const m3 = await mail();
  const s = await open("phone"); await s.goto(m3.HTML.match(/href="([^"]+)"/)[1].replace(/&amp;/g, "&").replace(env.API_URL, PROJECT)); await s.locator(".err", { hasText: "browser you asked for it from" }).waitFor({ timeout: 4000 }).then(() => ok("a link opened in another browser logs nobody in, and says why", !s.url().includes("code")), () => ok("a link opened in another browser logs nobody in, and says why", false));
};

// === somebody else's login in the address ===
const tokenFor = async who => (await (await fetch(env.API_URL + "/auth/v1/token?grant_type=password", { method: "POST", headers: { apikey: env.PUBLISHABLE_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ email: who.email, password }) })).json());
const planted = async () => {
  current = "planted link"; const t = await tokenFor(owner), bag = `access_token=${t.access_token}&refresh_token=${t.refresh_token}&expires_in=3600&token_type=bearer&type=magiclink`;
  const whoIs = async p => { await p.waitForTimeout(900); const s = await p.evaluate(() => JSON.parse(localStorage.getItem("teleios-crm") || "null")?.user.email); return [s, /token/.test(p.url())]; };
  for (const [name, address] of [["after the #", "#" + bag], ["after the ?", "?" + bag], ["behind a screen", "#/new&" + bag]]) {
    const p = await open("phone"); await login(p, tech); await h1(p, "client");
    const q = await p.context().newPage(); await q.goto(SITE + "/app/" + address); const [email, left] = await whoIs(q);
    ok(`a login ${name} does not replace yours, and is wiped from the address`, email === tech.email && !left);
    if (name === "after the #") { await p.evaluate(b => { location.hash = b; }, bag); const [e2, l2] = await whoIs(p); ok("nor does one added while the app is open", e2 === tech.email && !l2); }
    await p.context().close();
  }
  const n = await open("phone"); await n.goto("about:blank"); await n.goto(SITE + "/app/#" + bag); const [email, left] = await whoIs(n); ok("nor does one log in a phone nobody is using", !email && !left && await n.locator("#email").isVisible());
};

// === one bad row must not take the screen down ===
const badRows = async () => {
  current = "bad rows"; const p = await open("phone"); await login(p, owner); await h1(p, "client");
  const id = (await adm("GET", "/rest/v1/clients?name=eq.Priya%20Raman&select=id"))[0].id;
  await p.route(/rest\/v1\/clients\?.*payments/, async r => { const a = await r.fetch(), d = await a.json(), c = d[0] || d;
    Object.assign(c.payments[0], { amount: "NaN", paid_on: "infinity" }); Object.assign(c.client_money, { quoted: "NaN", monthly: "NaN", commission_pct: "NaN" }); await r.fulfill({ response: a, json: d }); });
  await p.route(/rest\/v1\/activity/, async r => { const a = await r.fetch(), d = await a.json(); const like = { ...d[0], actor_id: owner.id };
    d.unshift({ ...like, kind: "payment", detail: { amount: "NaN", paid_on: "infinity" } }, { ...like, kind: "money_edited", detail: { quoted: ["NaN", 5], commission_pct: [null, "NaN"] } }, { ...like, kind: "payment_edited", detail: { paid_on: ["-infinity", "junk"] } }, { ...like, kind: "edited", detail: null }, { ...like, at: "infinity", kind: "stage", detail: {} }); await r.fulfill({ response: a, json: d }); });
  const clean = async () => !/NaN|undefined|Invalid|infinity/i.test(await p.locator("main").innerText());
  await p.goto(`${SITE}/app/#/client/${id}/money`); await p.locator(".log li").first().waitFor({ timeout: 3000 }).catch(() => {});
  ok("the money tab shows the good payments, and leaves the bad one out of the total", await p.locator(".log li").count() === 3 && /\$\d/.test(await p.locator(".sum").innerText().catch(() => "")) && await clean()); await shot(p, "phone-70-bad-money");
  ok("the bad payment can still be removed", await p.locator(".log li").first().getByRole("button", { name: /remove/ }).count() === 1);
  await p.goto(`${SITE}/app/#/client/${id}/history`); await p.locator(".log li").nth(5).waitFor({ timeout: 3000 }).catch(() => {});
  ok("the history tab shows every line", await p.locator(".log > li").count() > 8 && await clean()); await shot(p, "phone-71-bad-history"); await p.context().close();
};

// === every way a login can end leaves nothing behind ===
const endings = async () => {
  current = "login ends"; const leaver = await person("leaver", "Lee Vernon", "sales");
  const left = p => p.evaluate(() => Object.keys(localStorage).filter(k => /^teleios-crm(-me|-draft:.*)$/.test(k)));
  const typed = async () => { const p = await open("phone"); await login(p, leaver); await h1(p, "no clients yet"); await p.click("nav >> text=add client"); await p.fill("[name=name]", "Secret Lead"); if ((await left(p)).length !== 2) throw new Error("nothing was kept to begin with"); p.expectTrouble = true; return p; };
  const expire = p => p.evaluate(() => { const s = JSON.parse(localStorage.getItem("teleios-crm")); s.expires_at = 1; localStorage.setItem("teleios-crm", JSON.stringify(s)); });
  const revoke = async p => { const t = await p.evaluate(() => JSON.parse(localStorage.getItem("teleios-crm")).access_token); await fetch(env.API_URL + "/auth/v1/logout?scope=global", { method: "POST", headers: { apikey: env.PUBLISHABLE_KEY, Authorization: `Bearer ${t}` } }); };
  const gone = async (p, what) => { const k = await left(p); ok(`${what}: nothing left on the phone${k.length ? " (" + k + ")" : ""}`, !k.length); await p.context().close(); };
  let p = await typed(); await expire(p); await p.route("**/auth/v1/token*", r => r.abort()); await p.reload(); await p.waitForTimeout(2500); ok("a login that needs renewing with no way through is not an ending: typing is kept", (await left(p)).length === 2); await p.unrouteAll();
  await p.reload(); await h1(p, "add a client"); ok("and it carries on once there is", await p.inputValue("[name=name]") === "Secret Lead"); await p.context().close();
  p = await typed(); await revoke(p); await expire(p); await p.reload(); await h1(p, "Teleios Tech"); await p.waitForTimeout(300); await gone(p, "ended elsewhere, found on opening");
  p = await typed(); await revoke(p); await expire(p); await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true }))); await h1(p, "Teleios Tech"); await p.waitForTimeout(300); await gone(p, "ended elsewhere, found while open");
  p = await typed(); const tab = await p.context().newPage(); await tab.goto(SITE + "/app/#/account"); await h1(tab, "account"); await btn(tab, "sign out").click(); await h1(tab, "Teleios Tech"); await p.waitForTimeout(500);
  ok("signing out in one tab closes the other", await p.locator("#email").isVisible()); await gone(p, "signed out in another tab");
  p = await typed(); await adm("PATCH", `/rest/v1/profiles?id=eq.${leaver.id}`, { active: false }); await p.reload(); await h1(p, "switched off"); await gone(p, "switched off");
  await adm("PATCH", `/rest/v1/profiles?id=eq.${leaver.id}`, { active: true });
  p = await typed(); await adm("DELETE", `/auth/v1/admin/users/${leaver.id}`); await p.reload(); await p.waitForTimeout(1200); ok("a deleted login lands on the log in screen", await p.locator("#email").isVisible()); await gone(p, "login deleted");
};

// === desktop ===
const onDesk = async () => {
  current = "desktop"; const p = await open("desk"); await shot(p, "desk-1-sign-in"); await login(p, owner); await h1(p, "7 clients"); await shot(p, "desk-2-list");
  await p.click("text=Priya Raman"); await p.locator("dl").waitFor(); await shot(p, "desk-3-details");
  for (const t of ["tech", "money", "history"]) { await p.click(`.tabs >> text=${t}`); await p.locator(`[aria-label=${t}] .log li`).first().waitFor(); await shot(p, `desk-4-${t}`); }
  await p.locator("button.stage").click(); await shot(p, "desk-5-stage"); await p.keyboard.press("Escape");
  await p.click("nav >> text=add client"); await h1(p, "add a client"); await shot(p, "desk-6-add"); await p.click("nav >> text=team"); await p.locator(".team .name").first().waitFor(); await shot(p, "desk-7-team"); await p.click("nav >> text=account"); await h1(p, "account"); await shot(p, "desk-8-account");
  // keyboard only: from the list to a changed stage
  await p.click("nav >> text=clients"); await p.locator(".list a", { hasText: "Olly" }).focus(); await p.keyboard.press("Enter"); await h1(p, "Olly"); await p.locator("button.stage").focus(); await p.keyboard.press("Enter"); await p.locator("dialog").waitFor();
  for (let i = 0; i < 12 && await p.evaluate(() => document.activeElement.textContent) !== "contacted"; i++) await p.keyboard.press("Tab");
  await p.keyboard.press("Enter"); await told(p, "now at contacted"); ok("works from the keyboard alone", true);
  await p.goto(p.url().replace(/\/(details|tech|money|history)$/, "")); await p.locator("dl").waitFor(); await btn(p, "delete this client").click(); await shot(p, "desk-9-delete"); await btn(p, "delete for good").click(); await h1(p, "6 clients"); ok("an owner can delete a client", true);
  const n = await open("desk"); await adm("PATCH", `/rest/v1/profiles?id=eq.${pending.id}`, { role: "pending" }); await login(n, pending); await h1(n, "waiting"); await shot(n, "desk-10-waiting");
};

// === installed: cache, policy, update ===
const installed = async () => {
  current = "installed app"; const p = await open("phone"); await login(p, owner); await h1(p, "client");
  const kept = await p.evaluate(async () => (await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).map(r => r.url)))).flat());
  ok("only the app’s own files are stored, never data", kept.length > 10 && kept.every(u => u.startsWith("https://teleiostech.co/")));
  const needed = [...readdirSync(join(root, "app")).filter(f => /\.(js|css|webmanifest)$/.test(f) && f !== "sw.js"), ...readdirSync(join(root, "app/vendor")).filter(f => f.endsWith(".js")).map(f => "vendor/" + f)];
  ok("every file the app needs is in that list", needed.every(f => kept.includes(`${SITE}/app/${f}`)));
  p.expectTrouble = true;
  ok("the browser refuses any other address, another Supabase project included", await p.evaluate(async () => (await Promise.allSettled(["https://other.supabase.co/x", "https://example.com/x"].map(u => fetch(u)))).every(r => r.status === "rejected")) && await p.evaluate(() => new Promise(r => { document.addEventListener("securitypolicyviolation", () => r(true)); fetch("https://other.supabase.co/y").catch(() => {}); setTimeout(() => r(false), 1000); })));
  p.expectTrouble = false;
  await p.click("nav >> text=add client"); await p.fill("[name=name]", "Half typed");
  swVersion = "next"; await p.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update()); await p.locator("#update button").waitFor(); await shot(p, "phone-60-update");
  await Promise.all([p.waitForEvent("load"), p.click("#update button")]); await h1(p, "add a client");
  ok("updating swaps the stored copy and keeps the typing", await p.inputValue("[name=name]") === "Half typed" && (await p.evaluate(() => caches.keys())).join() === "teleios-crm-next"); swVersion = null;
  current = "iPhone"; const i = await open("phone", { userAgent: devices["iPhone 13"].userAgent }); await login(i, tech); await i.locator("#hint", { hasText: "home screen" }).waitFor(); await shot(i, "phone-61-iphone-hint"); await btn(i, "got it").click(); await i.reload(); await h1(i, "client"); ok("the home screen hint shows once", await i.locator("#hint p").count() === 0);
};

try {
  const o = await asOwner(); await asSales(); await seed(); await asTech(); await asPending(o); await asSalesAfter(); await byEmail(); await planted(); await badRows(); await endings(); await onDesk(); await installed();
} catch (e) {
  ok(`stopped: ${e.message.split("\n").slice(0, 4).join(" ")} ${(e.stack || "").match(/ui\.mjs:\d+:\d+/g)?.[0]}`, false);
  const last = browser.contexts().at(-1)?.pages().at(-1); if (last && shots) await last.screenshot({ path: `${shots}/stopped.png` });
}
ok(`no console errors and no outside requests ${troubles.slice(0, 5).join(" | ")}`, !troubles.length);
await browser.close(); server.close(); gate.close();
const bad = results.filter(r => !r[0]);
console.log(`\n${results.length} checks, ${bad.length} failed`);
process.exit(bad.length ? 1 : 0);
