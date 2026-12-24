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
  if (file.endsWith("app/config.js")) body = String(body).replace(/SUPABASE_URL = "[^"]*"/, `SUPABASE_URL = "${PROJECT}"`).replace(/SUPABASE_KEY = "[^"]*"/, `SUPABASE_KEY = "${env.PUBLISHABLE_KEY}"`);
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
const ok = (what, pass, why) => { if (!pass && why) what += ` (${why})`; results.push([!!pass, `${current}: ${what}`]); console.log(`${pass ? "pass" : "FAIL"}  ${current}: ${what}`); };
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
  // Everything that can be pressed is at least 44 by 44 on a phone and 32 high on a computer, counting a label with its checkbox.
  const least = page.viewportSize().width > 780 ? 31.5 : 43.5, small = await page.evaluate(least => [...document.querySelectorAll("a,button,input,textarea,select")].filter(e => e.offsetParent && !e.closest("[aria-hidden]")).map(e => [e, (e.type === "checkbox" ? e.closest("label") : e).getBoundingClientRect()]).filter(([, r]) => r.width && (r.height < least || r.width < least)).map(([e, r]) => `${e.textContent.trim() || e.name} ${Math.round(r.width)}x${Math.round(r.height)}`), least);
  const junk = (await page.locator("body").innerText()).match(/\b(undefined|null|false|NaN|\[object)\b/); if (junk) ok(`${name} has no stray "${junk[0]}"`, false);
  if (small.length) ok(`${name} has big enough targets (${small.join("; ")})`, false);
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};
const login = async (page, who) => {
  await page.fill("#email", who.email); await page.fill("#password", password);
  await page.click("form button.main");
};
const h1 = (page, text) => page.locator("h1", { hasText: text }).waitFor();
const told = (page, text) => page.locator("#notice", { hasText: text }).waitFor();
const btn = (page, name) => page.getByRole("button", { name, exact: true });
const choose = (page, label, option) => page.getByLabel(label, { exact: true }).selectOption({ label: option });
const shows = (page, label) => page.getByLabel(label, { exact: true }).evaluate(s => s.selectedOptions[0].textContent);
const part = (page, name) => page.locator(`section[aria-labelledby=s-${name}]`);
const focused = page => page.evaluate(() => document.activeElement.textContent.trim() || document.activeElement.name);

// === the owner on a phone: the whole life of a client ===
const asOwner = async () => {
  current = "owner, phone";
  const p = await open("phone"); await h1(p, "Log in to Teleios"); await shot(p, "phone-1-sign-in");
  p.expectTrouble = true;
  await p.fill("#email", owner.email); await p.fill("#password", "wrong"); await p.click("form button.main");
  await p.locator(".err", { hasText: "don’t match" }).waitFor(); ok("a wrong password is explained", true); await shot(p, "phone-1b-sign-in-wrong");
  p.expectTrouble = false;
  await login(p, owner); await p.getByText("No clients yet").waitFor(); await shot(p, "phone-2-empty"); ok("logs in with a password", true);
  ok("uses the phone's own type and loads no fonts", await p.evaluate(() => document.fonts.size === 0 && !performance.getEntriesByType("resource").some(e => /woff/.test(e.name)) && getComputedStyle(document.body).fontFamily.startsWith("system-ui")));
  await p.click("main .btn.main"); await h1(p, "Add client"); await shot(p, "phone-3-add");
  await btn(p, "Add client").click(); await p.locator(".problem:visible", { hasText: "Who is it?" }).waitFor(); ok("an empty form says what is missing", true);
  await p.fill("[name=name]", "Priya Raman"); await p.fill("[name=business]", "Raman Dental"); await p.fill("[name=phone]", "020 7946 0018"); await p.fill("[name=email]", "priya@ramandental.example");
  await p.locator("label.check", { hasText: "Website" }).click(); await p.fill("[name=notes]", "<img src=x onerror=alert(1)> Wants online booking.");
  await p.reload(); await h1(p, "Add client");
  ok("typing survives closing the app", await p.inputValue("[name=name]") === "Priya Raman" && await p.locator("[value=website]").isChecked()); await shot(p, "phone-3b-add-kept");
  // no signal
  p.expectTrouble = true; await p.context().setOffline(true); await p.locator("#offline").waitFor();
  ok("the offline notice is part of the page, and the bar says so too", await p.evaluate(() => { const n = document.getElementById("offline").getBoundingClientRect(); return scrollY === 0 && n.bottom <= document.querySelector("h1").getBoundingClientRect().top; }) && await p.locator("#bar #off").isVisible());
  await uncovered(p, "offline"); await p.setViewportSize({ width: 320, height: 420 }); await uncovered(p, "offline, a small phone with little room left"); ok("the bar still fits a small phone", await p.evaluate(() => [...document.querySelectorAll("#bar nav > :not([hidden])")].every(a => a.scrollWidth <= a.clientWidth + 1 && a.getBoundingClientRect().right <= innerWidth))); await shot(p, "phone-4a-offline-small"); await p.setViewportSize(sizes.phone);
  await btn(p, "Add client").click(); await p.locator(".err", { hasText: "kept on this phone" }).waitFor(); ok("offline says so and keeps the typing", await p.inputValue("[name=name]") === "Priya Raman");
  await p.evaluate(() => scrollTo(0, 9999)); await shot(p, "phone-4-offline");
  ok("scrolled down, the notice is gone and the bar still says offline", await p.evaluate(() => scrollY > 0 && document.getElementById("offline").getBoundingClientRect().bottom <= 0 && document.getElementById("off").getBoundingClientRect().bottom <= innerHeight));
  await p.setViewportSize({ width: 390, height: 500 }); await p.evaluate(() => scrollTo(0, 400)); const notes = () => p.locator("[name=notes]").evaluate(e => Math.round(e.getBoundingClientRect().top)), at = await notes();
  await p.context().setOffline(false); await p.locator("#offline").waitFor({ state: "hidden" }); await p.waitForTimeout(100); const back = await notes(); await p.context().setOffline(true); await p.locator("#off").waitFor(); await p.waitForTimeout(100); const again = await notes();
  ok("losing or finding signal does not move what you are looking at", Math.abs(at - back) < 2 && Math.abs(at - again) < 2, `${at}, ${back}, ${again}`); await p.setViewportSize(sizes.phone);
  await p.reload(); await h1(p, "Add client"); ok("the app opens with no signal, typing still there", await p.inputValue("[name=name]") === "Priya Raman");
  await p.setViewportSize({ width: 360, height: 440 }); await p.locator("form button.main").evaluate(b => { b.focus({ preventScroll: true }); scrollBy(0, b.getBoundingClientRect().bottom - innerHeight + 70); });
  await p.context().setOffline(false); await told(p, "Back online. Press Add client to save."); p.expectTrouble = false;
  ok("back online: says so, and what to press, to a screen reader too", await p.locator("#notice").getAttribute("role") === "status" && await p.locator("#offline").isHidden() && await p.locator("#off").isHidden() && (await p.locator("form .err").innerText()) === "Not saved yet. Press Add client to save.");
  ok("back online: the message is not on top of the button it names", await p.evaluate(() => { const b = document.querySelector("form button.main").getBoundingClientRect(), n = document.querySelector("#notice .slab").getBoundingClientRect(); return b.bottom <= n.top && b.top >= 0; })); await p.setViewportSize(sizes.phone); await shot(p, "phone-4b-back-online");
  await p.locator("#notice .slab").waitFor({ state: "detached" }); ok("back online: the message clears itself, and nothing was sent by itself", (await adm("GET", "/rest/v1/clients?name=eq.Priya%20Raman&select=id")).length === 0 && await p.inputValue("[name=name]") === "Priya Raman");
  await btn(p, "Add client").click(); await h1(p, "Priya Raman"); await told(p, "Priya Raman added"); await p.locator(".facts").waitFor(); await shot(p, "phone-5-client"); ok("adds a client", true);
  ok("markup typed into notes stays text", await p.locator("main img").count() === 0 && await p.getByText("<img src=x").count() === 1);
  ok("the phone number and the email are links to press", await p.locator("a[href='tel:02079460018']").isVisible() && await p.locator("a[href='mailto:priya@ramandental.example']").isVisible());
  await choose(p, "Stage", "Quoted"); await told(p, "Moved to quoted"); await btn(p, "Undo").click(); await told(p, "Moved to new lead"); ok("moves the stage, and undo puts it back", await shows(p, "Stage") === "New lead" && await p.locator(".head .tag").textContent() === "New lead");
  await choose(p, "Stage", "Quoted"); await told(p, "Moved to quoted");
  // a failure is shown and put back
  p.expectTrouble = true; await p.route("**/rest/v1/clients*", r => r.request().method() === "PATCH" ? r.abort() : r.fallback());
  await choose(p, "Stage", "Paid"); await p.locator("#alarm", { hasText: "Not changed" }).waitFor();
  ok("a failed stage change is put back and explained", await shows(p, "Stage") === "Quoted"); await shot(p, "phone-6-stage-failed");
  await p.setViewportSize({ width: 360, height: 440 }); await uncovered(p, "a client, with an error showing"); await p.setViewportSize(sizes.phone);
  await p.unrouteAll(); p.expectTrouble = false; await p.click("#alarm button");
  await p.context().setOffline(true); await p.locator("#off").waitFor(); await p.context().setOffline(false); await p.locator("#notice .slab").waitFor(); ok("back online with nothing waiting: just says so", await p.locator("#notice p").innerText() === "Back online.");
  p.expectTrouble = true; await p.context().setOffline(true); await p.locator("#off").waitFor(); await choose(p, "Stage", "Paid"); await p.locator("#alarm", { hasText: "Not changed" }).waitFor(); await p.context().setOffline(false); await told(p, "Your last change wasn’t made, so make it again."); ok("back online after a change that failed: says it wasn’t made", await shows(p, "Stage") === "Quoted"); p.expectTrouble = false; await p.click("#notice button");
  // money, all from the keyboard once a form is open
  await btn(p, "Edit amounts").click(); await p.fill("[name=quoted]", "1,200"); await p.fill("[name=commission_pct]", "10"); await shot(p, "phone-7-amounts"); await p.keyboard.press("Enter"); await told(p, "Amounts saved"); ok("Enter saves a form, and focus goes back to its button", await focused(p) === "Edit amounts");
  await p.fill("textarea[name=body]", "Half a no");
  for (const [amount, note] of [["400", "Deposit"], ["99.50", ""]]) { await btn(p, "Record a payment").click(); await p.fill("[name=amount]", amount); await p.fill("[name=note]", note); if (note) await shot(p, "phone-7b-payment"); await btn(p, "Add payment").click(); await told(p, `$${amount} recorded`); }
  ok("a half-typed note is still there after saving something else", await p.inputValue("textarea[name=body]") === "Half a no");
  const m = await part(p, "money").innerText();
  ok("money adds up: received $499.50, $700.50 to come, commission $49.95", m.includes("$499.50") && m.includes("$700.50") && m.includes("$49.95")); await part(p, "money").scrollIntoViewIfNeeded(); await shot(p, "phone-8-money");
  await btn(p, "Record a payment").click(); await p.fill("[name=amount]", "abc"); await btn(p, "Add payment").click(); await p.locator(".problem:visible").first().waitFor(); ok("a payment that isn’t a number is refused", true);
  await p.locator("[name=amount]").focus(); await p.keyboard.press("Escape"); await told(p, "Not saved"); ok("Escape cancels and focus goes back", await p.locator("[name=amount]").count() === 0 && await focused(p) === "Record a payment");
  await btn(p, "Undo").click(); ok("undo brings back what was typed", await p.inputValue("[name=amount]") === "abc"); await btn(p, "Cancel").click();
  // the reply to a save is lost: pressing again must not record it twice
  p.expectTrouble = true; let lost = false;
  await p.route("**/rest/v1/payments*", async r => { if (r.request().method() === "POST" && !lost) { lost = true; await r.fetch(); await r.abort(); } else await r.fallback(); });
  await btn(p, "Record a payment").click(); await p.fill("[name=amount]", "50"); await btn(p, "Add payment").click(); await p.locator("form .err:visible").waitFor();
  await btn(p, "Add payment").click(); await told(p, "$50 recorded"); await p.unrouteAll(); p.expectTrouble = false;
  ok("a payment whose reply was lost is not recorded twice", (await p.locator(".sums").innerText()).includes("$549.50"));
  await choose(p, "Tech work", "In progress"); await told(p, "Tech work is in progress");
  await p.fill("textarea[name=body]", "Domain moved over.\nWaiting for logo files."); await p.keyboard.press("Control+Enter"); await told(p, "Note added"); ok("tech status and note saved, box is empty again", await p.inputValue("textarea[name=body]") === "" && await p.locator(".kept").count() === 0); await part(p, "tech").scrollIntoViewIfNeeded(); await shot(p, "phone-9-tech");
  await part(p, "history").getByRole("button", { name: "Show more" }).click(); await p.locator(".history li").nth(8).waitFor(); const log = await p.locator(".history").innerText();
  ok("history shows it all in words", ["You added this client", "moved them from new lead to quoted", "recorded a payment of $400", "changed the amounts", "added a tech note"].every(t => log.includes(t))); await part(p, "history").scrollIntoViewIfNeeded(); await shot(p, "phone-10-history");
  await part(p, "details").getByRole("button", { name: "Edit", exact: true }).click(); await shot(p, "phone-11-edit"); await p.fill("section [name=business]", "Raman Dental Care"); await btn(p, "Save").click(); await told(p, "Details saved"); ok("edits details", await p.locator(".head .sub").innerText() === "Raman Dental Care");
  return p;
};

// === sales on a phone ===
const asSales = async () => {
  current = "sales, phone"; const p = await open("phone"); await login(p, sales); await p.getByText("No clients yet").waitFor(); await shot(p, "phone-20-sales-empty");
  ok("does not see the owner’s client or the team link", await p.locator("a[href='#/team']").isHidden());
  await p.click("nav >> text=Add"); await p.fill("[name=name]", "Bartholomew Featherstonehaugh"); await p.fill("[name=business]", "Featherstonehaugh & Daughters Bookbinding"); await btn(p, "Add client").click(); await h1(p, "Bartholomew"); await p.locator(".facts").waitFor(); await shot(p, "phone-21-long-name");
  await btn(p, "Edit amounts").click(); ok("is not offered the commission", await p.locator("[name=commission_pct]").count() === 0);
  await p.fill("[name=quoted]", "300"); await btn(p, "Save amounts").click(); await told(p, "Amounts saved"); ok("sets the quote on their own client", (await part(p, "money").innerText()).includes("$300"));
  await btn(p, "Record a payment").click(); await p.fill("[name=amount]", "75"); await btn(p, "Add payment").click(); await told(p, "$75 recorded"); ok("cannot change a payment once recorded", await part(p, "money").locator(".acts").count() === 0);
  ok("reads tech work but cannot change it", await p.locator("textarea").count() === 0 && await part(p, "tech").locator("select").count() === 0); ok("cannot pass a client on or delete it", await p.getByLabel("Assigned to").count() === 0 && await btn(p, "Delete client").count() === 0);
  await p.goto(SITE + "/app/#/team"); await h1(p, "Clients 1"); ok("typing the team address goes nowhere", true); await shot(p, "phone-22-sales-list");
  const id = (await adm("GET", "/rest/v1/clients?name=eq.Priya%20Raman&select=id"))[0].id;
  await p.goto(`${SITE}/app/#/client/${id}`); await h1(p, "Not here"); ok("the address of someone else’s client shows nothing", !(await p.locator("main").innerText()).includes("Priya")); await shot(p, "phone-23-not-yours");
  await p.click("nav >> text=Account"); await h1(p, "Account"); await shot(p, "phone-24-account");
  await p.fill("[name=name]", "Samuel Reid"); await btn(p, "Save name").click(); await told(p, "Name saved"); ok("changes own name", true);
  await p.fill("[name=password]", "ninechars"); await btn(p, "Set password").click(); await p.locator(".problem:visible", { hasText: "at least 10" }).waitFor(); ok("a password under 10 characters is refused", true);
  await p.fill("[name=password]", password + "x"); await btn(p, "Set password").click(); await told(p, "Password set"); ok("changes own password", true);
  await btn(p, "Sign out").click(); await h1(p, "Log in"); ok("signs out, nothing left on the phone", await p.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("teleios-crm")).length) === 0);
};

// Goes through every field from the keyboard; nothing fixed or sticky may lie over the one in use.
const uncovered = async (page, when) => {
  await page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); }); const bad = [], n = await page.locator("main :is(input,textarea,select)").count();
  for (const way of ["down", "up"]) for (let i = 0; i < n; i++) {
    const r = await page.locator("main :is(input,textarea,select)").nth(way === "down" ? i : n - 1 - i).evaluate(async e => { e.focus(); await new Promise(r => setTimeout(r, 30)); const b = e.getBoundingClientRect(); return [b.top + 2, (b.top + b.bottom) / 2, b.bottom - 2].every(y => { const t = document.elementFromPoint((b.left + b.right) / 2, y); return t && (t === e || e.contains(t)); }) ? "" : e.name || e.id || e.ariaLabel; });
    if (r) bad.push(`${r} going ${way}`);
  }
  ok(`${when}: nothing covers the field in use`, !bad.length, bad.join(", ")); await page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); });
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
  current = "tech, phone"; const p = await open("phone"); await login(p, tech); await h1(p, "Clients 7"); await shot(p, "phone-30-tech-list"); ok("sees every client", await p.locator(".clients tbody tr").count() === 7); ok("cannot change a stage from the list", await p.locator("main select").count() === 0);
  await p.click("text=Priya Raman"); await p.getByLabel("Tech work").waitFor(); const all = async () => (await p.locator("main").innerText()).toLowerCase();
  ok("has no money section, no stage control", await part(p, "money").count() === 0 && await p.locator(".head select").count() === 0); await shot(p, "phone-31-tech-client");
  ok("reads the notes but cannot edit details", (await all()).includes("online booking") && await part(p, "details").getByRole("button").count() === 0);
  await p.locator(".history li").first().waitFor(); while (await btn(p, "Show more").isVisible()) await btn(p, "Show more").click(); ok("finds no money anywhere, history included", !/\$|payment|commission/.test(await all()));
  await choose(p, "Tech work", "Done"); await told(p, "Tech work is done"); ok("changes tech status", true);
  await p.fill("textarea", "Site is live."); await btn(p, "Add note").click(); await told(p, "Note added"); ok("can change own note only", await p.locator(".acts").count() === 1);
  await p.locator(".acts").getByRole("button", { name: "Edit" }).click(); await p.locator(".slot textarea").fill("Site is live. Password in the vault."); await btn(p, "Save note").click(); await told(p, "Note saved"); ok("edits own note", await part(p, "tech").getByText("in the vault").count() === 1);
};

// === the owner lets someone in ===
const asPending = async (o) => {
  current = "pending, phone"; const p = await open("phone"); await login(p, pending); await h1(p, "Waiting for an owner"); await shot(p, "phone-40-waiting"); ok("sees only the waiting screen", await p.locator("#bar").isHidden());
  current = "owner, phone"; const people = () => o.locator(".clients tbody tr");
  await o.click("nav >> text=Clients"); await h1(o, "Clients 7"); await people().nth(6).waitFor(); await shot(o, "phone-41-list");
  const box = await people().nth(1).boundingBox(); ok(`a row is compact (${Math.round(box.height)}px)`, box.height >= 56 && box.height <= 64);
  ok("the stage filters stay on one line", (await o.locator(".filter").boundingBox()).height <= 46);
  await choose(o, "Stage of Ruth Vance", "Contacted"); await told(o, "Ruth Vance moved to contacted"); await shot(o, "phone-41b-moved"); await btn(o, "Undo").click(); await told(o, "moved to new lead");
  ok("changes a stage from the list, with an undo", (await adm("GET", "/rest/v1/clients?name=eq.Ruth%20Vance&select=stage"))[0].stage === "new_lead" && await shows(o, "Stage of Ruth Vance") === "New lead");
  o.expectTrouble = true; await o.route("**/rest/v1/clients*", r => r.request().method() === "PATCH" ? r.abort() : r.fallback()); await choose(o, "Stage of Ruth Vance", "Paid"); await o.locator("#alarm", { hasText: "Not changed" }).waitFor(); ok("a failed one is put back", await shows(o, "Stage of Ruth Vance") === "New lead"); await o.unrouteAll(); o.expectTrouble = false; await o.click("#alarm button");
  await o.fill("#search", "0207946"); ok("search finds by phone number", await people().count() >= 5);
  await o.fill("#search", "featherstone"); ok("search narrows the list", await people().count() === 1); await o.fill("#search", "zzz"); await shot(o, "phone-42-no-match"); await btn(o, "Show everyone").click();
  await o.locator(".filter button", { hasText: "Declined" }).click(); ok("filters by stage", await people().count() === 1 && await o.locator("h1").innerText() === "Clients 1 of 7"); await o.locator(".filter button", { hasText: "All" }).click();
  await o.click("text=Ruth Vance"); await o.locator(".facts").waitFor(); await choose(o, "Assigned to", "Bola Finch"); await told(o, "Assigned to Bola Finch"); ok("reassigns a client", true); ok("still says who added it", /Added by\s+Samuel Reid/.test(await o.locator(".facts").innerText())); await shot(o, "phone-43-reassigned");
  await o.click("nav >> text=Team"); await o.locator(".team td", { hasText: "Nina Holt" }).waitFor(); await shot(o, "phone-44-team");
  await choose(o, "Access for Nina Holt", "Sales"); await told(o, "Nina Holt: sales"); ok("gives a role", true);
  await btn(p, "Check again").click(); await p.getByText("No clients yet").waitFor(); current = "pending, phone"; ok("is let in once an owner says so", true);
  current = "owner, phone"; await choose(o, "Access for Nina Holt", "Switched off"); await told(o, "can’t see anything"); await btn(o, "Undo").click(); await told(o, "Nina Holt: sales"); ok("switches someone off, with an undo", (await adm("GET", `/rest/v1/profiles?id=eq.${pending.id}`))[0].active);
  o.expectTrouble = true;
  for (const x of await adm("GET", "/rest/v1/profiles?role=eq.owner&active=is.true")) if (x.id !== owner.id) await adm("PATCH", `/rest/v1/profiles?id=eq.${x.id}`, { active: false });
  await choose(o, "Access for Maya Okafor", "Switched off"); await shot(o, "phone-45-own-access"); await btn(o, "Change it").click(); await o.locator("dialog .err", { hasText: "at least one owner" }).waitFor(); ok("the last owner cannot lock everyone out", true); o.expectTrouble = false;
  await btn(o, "Cancel").click(); await o.waitForTimeout(100); ok("and cancelling leaves the choice as it was", await shows(o, "Access for Maya Okafor") === "Owner");
};

// === the salesperson it was taken from ===
const asSalesAfter = async () => {
  current = "sales, after reassigning"; const p = await open("phone"); await p.fill("#email", sales.email); await p.fill("#password", password + "x"); await btn(p, "Log in").click(); await h1(p, "Clients 2");
  ok("no longer lists the client they added", !(await p.locator("main").innerText()).includes("Ruth Vance"));
  const id = (await adm("GET", "/rest/v1/clients?name=eq.Ruth%20Vance&select=id"))[0].id;
  await p.goto(`${SITE}/app/#/client/${id}`); await h1(p, "Not here"); ok("cannot open it by address either", true);
};

// === emailed link and code ===
const byEmail = async () => {
  current = "emailed link"; const p = await open("phone");
  const mail = async () => { for (let i = 0; i < 40; i++) { const l = await (await fetch(`${env.MAILPIT_URL}/api/v1/search?query=to:${other.email}`)).json(); if (l.messages?.length) return (await (await fetch(`${env.MAILPIT_URL}/api/v1/message/${l.messages[0].ID}`)).json()); await new Promise(r => setTimeout(r, 100)); } throw new Error("no email"); };
  p.expectTrouble = true; await p.fill("#email", "stranger@example.com"); await btn(p, "Email me a link").click(); await p.locator(".err", { hasText: "no login for that email" }).waitFor(); ok("a stranger gets no link and no account", true); p.expectTrouble = false;
  await p.fill("#email", other.email); await btn(p, "Email me a link").click(); await h1(p, "Check your email"); await shot(p, "phone-50-check-email");
  const m = await mail(), url = m.HTML.match(/href="([^"]+)"/)[1].replace(/&amp;/g, "&").replace(env.API_URL, PROJECT), code = m.Text.match(/Code: (\d+)/)[1];
  await p.fill("#code", code); await btn(p, "Log in with the code").click(); await h1(p, "Clients"); ok("the code logs you in", true);
  const q = await open("phone"); q.expectTrouble = true; await q.goto(url); await q.locator(".err", { hasText: "expired or was already used" }).waitFor(); ok("a used link is explained", true);
  await fetch(`${env.MAILPIT_URL}/api/v1/messages`, { method: "DELETE" }); await q.waitForTimeout(1100);
  await q.fill("#email", other.email); await btn(q, "Email me a link").click(); await h1(q, "Check your email");
  const m2 = await mail(); await q.goto(m2.HTML.match(/href="([^"]+)"/)[1].replace(/&amp;/g, "&").replace(env.API_URL, PROJECT)); await h1(q, "Clients"); ok("the link logs you in and lands on the app", q.url().startsWith(SITE + "/app/") && !/token|code/.test(q.url()));
  // the same kind of link, opened somewhere that did not ask for it
  await fetch(`${env.MAILPIT_URL}/api/v1/messages`, { method: "DELETE" }); await q.waitForTimeout(1100);
  const r = await open("phone"); await r.fill("#email", other.email); await btn(r, "Email me a link").click(); await h1(r, "Check your email"); const m3 = await mail();
  const s = await open("phone"); await s.goto(m3.HTML.match(/href="([^"]+)"/)[1].replace(/&amp;/g, "&").replace(env.API_URL, PROJECT)); await s.locator(".err", { hasText: "browser you asked for it from" }).waitFor({ timeout: 4000 }).then(() => ok("a link opened in another browser logs nobody in, and says why", !s.url().includes("code")), () => ok("a link opened in another browser logs nobody in, and says why", false));
};

// === somebody else's login in the address ===
const tokenFor = async who => (await (await fetch(env.API_URL + "/auth/v1/token?grant_type=password", { method: "POST", headers: { apikey: env.PUBLISHABLE_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ email: who.email, password }) })).json());
const planted = async () => {
  current = "planted link"; const t = await tokenFor(owner), bag = `access_token=${t.access_token}&refresh_token=${t.refresh_token}&expires_in=3600&token_type=bearer&type=magiclink`;
  const whoIs = async p => { await p.waitForTimeout(900); const s = await p.evaluate(() => JSON.parse(localStorage.getItem("teleios-crm") || "null")?.user.email); return [s, /token/.test(p.url())]; };
  for (const [name, address] of [["after the #", "#" + bag], ["after the ?", "?" + bag], ["behind a screen", "#/new&" + bag]]) {
    const p = await open("phone"); await login(p, tech); await h1(p, "Clients");
    const q = await p.context().newPage(); await q.goto(SITE + "/app/" + address); const [email, left] = await whoIs(q);
    ok(`a login ${name} does not replace yours, and is wiped from the address`, email === tech.email && !left);
    if (name === "after the #") { await p.evaluate(b => { location.hash = b; }, bag); const [e2, l2] = await whoIs(p); ok("nor does one added while the app is open", e2 === tech.email && !l2); }
    await p.context().close();
  }
  const n = await open("phone"); await n.goto("about:blank"); await n.goto(SITE + "/app/#" + bag); const [email, left] = await whoIs(n); ok("nor does one log in a phone nobody is using", !email && !left && await n.locator("#email").isVisible());
};

// === one bad row must not take the screen down ===
const badRows = async () => {
  current = "bad rows"; const p = await open("phone"); await login(p, owner); await h1(p, "Clients");
  const id = (await adm("GET", "/rest/v1/clients?name=eq.Priya%20Raman&select=id"))[0].id;
  await p.route(/rest\/v1\/clients\?.*payments/, async r => { const a = await r.fetch(), d = await a.json(), c = d[0] || d;
    Object.assign(c.payments[0], { amount: "NaN", paid_on: "infinity" }); Object.assign(c.client_money, { quoted: "NaN", monthly: "NaN", commission_pct: "NaN" }); await r.fulfill({ response: a, json: d }); });
  await p.route(/rest\/v1\/activity/, async r => { const a = await r.fetch(), d = await a.json(); const like = { ...d[0], actor_id: owner.id };
    d.unshift({ ...like, kind: "payment", detail: { amount: "NaN", paid_on: "infinity" } }, { ...like, kind: "money_edited", detail: { quoted: ["NaN", 5], commission_pct: [null, "NaN"] } }, { ...like, kind: "payment_edited", detail: { paid_on: ["-infinity", "junk"] } }, { ...like, kind: "edited", detail: null }, { ...like, at: "infinity", kind: "stage", detail: {} }); await r.fulfill({ response: a, json: d }); });
  const clean = async () => !/NaN|undefined|Invalid|infinity/i.test(await p.locator("main").innerText());
  await p.goto(`${SITE}/app/#/client/${id}`); const pays = part(p, "money").locator(".log > li"); await pays.first().waitFor({ timeout: 3000 }).catch(() => {});
  ok("money shows the good payments, and leaves the bad one out of the total", await pays.count() === 3 && /\$\d/.test(await p.locator(".sums").innerText().catch(() => "")) && await clean()); await part(p, "money").scrollIntoViewIfNeeded(); await shot(p, "phone-70-bad-money");
  ok("the bad payment can still be removed", await pays.first().getByRole("button", { name: /Remove/ }).count() === 1);
  await btn(p, "Show more").click({ timeout: 3000 }).catch(() => {}); await p.locator(".history > li").nth(8).waitFor({ timeout: 3000 }).catch(() => {});
  ok("history shows every line", await p.locator(".history > li").count() > 8 && await clean()); await part(p, "history").scrollIntoViewIfNeeded(); await shot(p, "phone-71-bad-history"); await p.context().close();
};

// === every way a login can end leaves nothing behind ===
const endings = async () => {
  current = "login ends"; const leaver = await person("leaver", "Lee Vernon", "sales");
  const left = p => p.evaluate(() => Object.keys(localStorage).filter(k => /^teleios-crm(-me|-draft:.*)$/.test(k)));
  const typed = async () => { const p = await open("phone"); await login(p, leaver); await h1(p, "Clients 0"); await p.click("nav >> text=Add"); await p.fill("[name=name]", "Secret Lead"); if ((await left(p)).length !== 2) throw new Error("nothing was kept to begin with"); p.expectTrouble = true; return p; };
  const expire = p => p.evaluate(() => { const s = JSON.parse(localStorage.getItem("teleios-crm")); s.expires_at = 1; localStorage.setItem("teleios-crm", JSON.stringify(s)); });
  const revoke = async p => { const t = await p.evaluate(() => JSON.parse(localStorage.getItem("teleios-crm")).access_token); await fetch(env.API_URL + "/auth/v1/logout?scope=global", { method: "POST", headers: { apikey: env.PUBLISHABLE_KEY, Authorization: `Bearer ${t}` } }); };
  const gone = async (p, what) => { const k = await left(p); ok(`${what}: nothing left on the phone${k.length ? " (" + k + ")" : ""}`, !k.length); await p.context().close(); };
  let p = await typed(); await expire(p); await p.route("**/auth/v1/token*", r => r.abort()); await p.reload(); await p.waitForTimeout(2500); ok("a login that needs renewing with no way through is not an ending: typing is kept", (await left(p)).length === 2); await p.unrouteAll();
  await p.reload(); await h1(p, "Add client"); ok("and it carries on once there is", await p.inputValue("[name=name]") === "Secret Lead"); await p.context().close();
  p = await typed(); await revoke(p); await expire(p); await p.reload(); await h1(p, "Log in"); await p.waitForTimeout(300); await gone(p, "ended elsewhere, found on opening");
  p = await typed(); await revoke(p); await expire(p); await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true }))); await h1(p, "Log in"); await p.waitForTimeout(300); await gone(p, "ended elsewhere, found while open");
  p = await typed(); const tab = await p.context().newPage(); await tab.goto(SITE + "/app/#/account"); await h1(tab, "Account"); await btn(tab, "Sign out").click(); await h1(tab, "Log in"); await p.waitForTimeout(500);
  ok("signing out in one tab closes the other", await p.locator("#email").isVisible()); await gone(p, "signed out in another tab");
  p = await typed(); await adm("PATCH", `/rest/v1/profiles?id=eq.${leaver.id}`, { active: false }); await p.reload(); await h1(p, "switched off"); await gone(p, "switched off");
  await adm("PATCH", `/rest/v1/profiles?id=eq.${leaver.id}`, { active: true });
  p = await typed(); await adm("DELETE", `/auth/v1/admin/users/${leaver.id}`); await p.reload(); await p.waitForTimeout(1200); ok("a deleted login lands on the log in screen", await p.locator("#email").isVisible()); await gone(p, "login deleted");
};

// === desktop ===
const onDesk = async () => {
  current = "desktop"; const p = await open("desk"); await shot(p, "desk-1-sign-in"); await login(p, owner); await h1(p, "Clients 7"); await shot(p, "desk-2-list"); const names = () => p.locator(".clients .name").allTextContents();
  ok("the list is a real table with every column", (await p.locator(".clients th").allInnerTexts()).join() === "Name,Business,Stage,Assigned to,Tech,Updated" && await p.locator(".clients th").first().evaluate(t => getComputedStyle(t).position) === "sticky");
  await p.setViewportSize({ width: 1440, height: 320 }); await uncovered(p, "the list in a short window"); await p.setViewportSize(sizes.desk);
  await btn(p, "Name").click(); const up = await names(); await btn(p, "Name").click(); const down = await names(); ok("columns sort both ways", up.join() === [...up].sort((a, b) => a.localeCompare(b)).join() && down.join() === [...up].reverse().join() && await p.locator("th[aria-sort=descending]").innerText() === "Name");
  await btn(p, "Stage").click(); ok("stages sort in the order they happen", (await p.locator(".clients .tag").allTextContents()).join() === "New lead,New lead,Contacted,Quoted,Paid,Continued payment,Declined"); await btn(p, "Updated").click();
  await p.locator(".clients tr", { hasText: "Priya Raman" }).locator("time").click(); await h1(p, "Priya Raman"); ok("pressing anywhere on a row opens it", true); await p.locator(".history li").first().waitFor(); await shot(p, "desk-3-client");
  ok("details, tech, money and history are all on one page", (await p.locator("main h2").allInnerTexts()).join() === "Details,Tech,Money,History");
  await btn(p, "Record a payment").click(); await shot(p, "desk-4-payment"); await p.keyboard.press("Escape"); await part(p, "details").getByRole("button", { name: "Edit", exact: true }).click(); await shot(p, "desk-5-edit"); await p.keyboard.press("Escape");
  await p.click("nav >> text=Add"); await h1(p, "Add client"); ok("the cursor is already in the name", await p.evaluate(() => new Promise(r => setTimeout(() => r(document.activeElement.name), 100))) === "name"); await shot(p, "desk-6-add"); await p.click("nav >> text=Team"); await p.locator(".team td").first().waitFor(); await shot(p, "desk-7-team"); await p.click("nav >> text=Account"); await h1(p, "Account"); await shot(p, "desk-8-account");
  // keyboard only: find someone, open them, change the stage, go back to the same row
  await p.click("nav >> text=Clients"); await p.locator("#search").focus(); await p.keyboard.type("olly"); await p.keyboard.press("Enter"); await h1(p, "Olly"); await p.getByLabel("Stage", { exact: true }).focus(); await p.keyboard.type("Con"); await told(p, "Moved to contacted"); ok("works from the keyboard alone", true);
  await p.goBack(); await p.locator(".clients a").first().waitFor(); await p.waitForTimeout(100); ok("going back lands on the row you came from", (await focused(p)).startsWith("Olly Tan") && await shows(p, "Stage of Olly Tan") === "Contacted"); await p.fill("#search", "");
  await p.click("text=Olly Tan"); await p.locator(".facts").waitFor(); await btn(p, "Delete client").click(); await shot(p, "desk-9-delete"); await btn(p, "Delete for good").click(); await h1(p, "Clients 6"); ok("an owner can delete a client", true);
  const n = await open("desk"); await adm("PATCH", `/rest/v1/profiles?id=eq.${pending.id}`, { role: "pending" }); await login(n, pending); await h1(n, "Waiting"); await shot(n, "desk-10-waiting");
};

// === installed: cache, policy, update ===
const installed = async () => {
  current = "installed app"; const p = await open("phone"); await login(p, owner); await h1(p, "Clients");
  const kept = await p.evaluate(async () => (await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).map(r => r.url)))).flat());
  ok("only the app’s own files are stored, never data", kept.length > 10 && kept.every(u => u.startsWith("https://teleiostech.co/")));
  const needed = [...readdirSync(join(root, "app")).filter(f => /\.(js|css|webmanifest)$/.test(f) && f !== "sw.js"), ...readdirSync(join(root, "app/vendor")).filter(f => f.endsWith(".js")).map(f => "vendor/" + f)];
  ok("every file the app needs is in that list", needed.every(f => kept.includes(`${SITE}/app/${f}`)));
  p.expectTrouble = true;
  ok("the browser refuses any other address, another Supabase project included", await p.evaluate(async () => (await Promise.allSettled(["https://other.supabase.co/x", "https://example.com/x"].map(u => fetch(u)))).every(r => r.status === "rejected")) && await p.evaluate(() => new Promise(r => { document.addEventListener("securitypolicyviolation", () => r(true)); fetch("https://other.supabase.co/y").catch(() => {}); setTimeout(() => r(false), 1000); })));
  p.expectTrouble = false;
  await p.click("nav >> text=Add"); await p.fill("[name=name]", "Half typed");
  swVersion = "next"; await p.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update()); await p.locator("#update button").waitFor(); await shot(p, "phone-60-update");
  await Promise.all([p.waitForEvent("load"), p.click("#update button")]); await h1(p, "Add client");
  ok("updating swaps the stored copy and keeps the typing", await p.inputValue("[name=name]") === "Half typed" && (await p.evaluate(() => caches.keys())).join() === "teleios-crm-next"); swVersion = null;
  current = "iPhone"; const i = await open("phone", { userAgent: devices["iPhone 13"].userAgent }); await login(i, tech); await i.locator("#hint", { hasText: "home screen" }).waitFor(); await shot(i, "phone-61-iphone-hint"); await btn(i, "Got it").click(); await i.reload(); await h1(i, "Clients"); ok("the home screen hint shows once", await i.locator("#hint p").count() === 0);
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
