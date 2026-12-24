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
  await btn(p, "Add client").click(); await p.locator(".err", { hasText: "kept on this device" }).waitFor(); ok("offline says so and keeps the typing", await p.inputValue("[name=name]") === "Priya Raman");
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
  await choose(p, "Stage", "Paid"); await p.locator("#alarm", { hasText: "This may not have changed" }).waitFor();
  ok("a failed stage change is put back and explained", await shows(p, "Stage") === "Quoted"); await shot(p, "phone-6-stage-failed");
  await p.setViewportSize({ width: 360, height: 440 }); await uncovered(p, "a client, with an error showing"); await p.setViewportSize(sizes.phone);
  await p.unrouteAll(); p.expectTrouble = false; await p.click("#alarm button");
  await p.context().setOffline(true); await p.locator("#off").waitFor(); await p.context().setOffline(false); await p.locator("#notice .slab").waitFor(); ok("back online with nothing waiting: just says so", await p.locator("#notice p").innerText() === "Back online.");
  p.expectTrouble = true; await p.context().setOffline(true); await p.locator("#off").waitFor(); await choose(p, "Stage", "Paid"); await p.locator("#alarm", { hasText: "Not changed" }).waitFor(); await p.context().setOffline(false); await told(p, "Your last change wasn’t made, so make it again."); ok("back online after a change that failed: says it wasn’t made", await shows(p, "Stage") === "Quoted"); p.expectTrouble = false; await p.click("#notice button");
  // money, all from the keyboard once a form is open
  await btn(p, "Edit amounts").click(); await p.fill("[name=quoted]", "1,200"); await p.keyboard.press("Enter"); ok("the Next key goes to the next field", await focused(p) === "monthly"); await p.fill("[name=commission_pct]", "10%"); await shot(p, "phone-7-amounts"); await p.keyboard.press("Enter"); await told(p, "Amounts saved"); ok("and on the last field it saves, and focus goes back to its button", await focused(p) === "Edit amounts");
  await p.fill("textarea[name=body]", "Half a no");
  for (const [amount, note] of [["400", "Deposit"], ["99.50", ""]]) { await btn(p, "Record a payment").click(); await p.fill("[name=amount]", amount); await p.fill("[name=note]", note); if (note) await shot(p, "phone-7b-payment"); await btn(p, "Add payment").click(); await told(p, `$${amount} recorded`); }
  ok("a half-typed note is still there after saving something else", await p.inputValue("textarea[name=body]") === "Half a no");
  const m = await part(p, "money").innerText();
  ok("money adds up: received $499.50, $700.50 to come, commission $49.95", m.includes("$499.50") && m.includes("$700.50") && m.includes("$49.95")); await part(p, "money").scrollIntoViewIfNeeded(); await shot(p, "phone-8-money");
  await btn(p, "Record a payment").click(); await p.fill("[name=amount]", "abc"); await btn(p, "Add payment").click(); await p.locator(".problem:visible").first().waitFor(); ok("a payment that isn’t a number is refused", true);
  await p.locator("[name=amount]").focus(); await p.keyboard.press("Escape"); await told(p, "Changes discarded"); ok("Escape cancels and focus goes back", await p.locator("[name=amount]").count() === 0 && await focused(p) === "Record a payment");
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
  await btn(p, "Log out").click(); await h1(p, "Log in"); ok("signs out, nothing left on the phone", await p.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith("teleios-crm")).length) === 0);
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
  o.expectTrouble = true; await o.route("**/rest/v1/clients*", r => r.request().method() === "PATCH" ? r.abort() : r.fallback()); await choose(o, "Stage of Ruth Vance", "Paid"); await o.locator("#alarm", { hasText: "This may not have changed" }).waitFor(); ok("a failed one is put back", await shows(o, "Stage of Ruth Vance") === "New lead"); await o.unrouteAll(); o.expectTrouble = false; await o.click("#alarm button");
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
  p = await typed(); await revoke(p); await expire(p); await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true }))); await h1(p, "Log in"); await p.waitForTimeout(300); ok("and the message says that unsaved typing was cleared", (await p.locator("#alarm").innerText()).includes("anything that wasn’t saved has been cleared")); await gone(p, "ended elsewhere, found while open");
  p = await typed(); const tab = await p.context().newPage(); await tab.goto(SITE + "/app/#/account"); await h1(tab, "Account"); await btn(tab, "Log out").click(); await h1(tab, "Log in"); await p.waitForTimeout(500);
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

// === two people, bad signal, odd input: nothing is lost, and nothing is said that isn't so ===
const API_CLIENTS = "**/rest/v1/clients*", isPatch = r => r.request().method() === "PATCH", pause = ms => new Promise(r => setTimeout(r, ms));
const make = async (name, over = {}) => (await adm("POST", "/rest/v1/clients", { name, created_by: owner.id, assigned_to: owner.id, services: [], ...over }))[0].id;
const row = async (table, q) => (await adm("GET", `/rest/v1/${table}?${q}`))[0];
const visit = async (page, id) => { await page.goto(`${SITE}/app/#/client/${id}`); await page.locator(".facts").first().waitFor(); await page.locator(".history li").first().waitFor(); };
const ready = async (who, size = "desk", extra) => { const p = await open(size, extra); await login(p, who); await h1(p, "Clients"); await p.locator(".clients tbody tr").first().waitFor(); return p; };
const editDetails = page => part(page, "details").getByRole("button", { name: "Edit", exact: true }).click();
// The first matching request arrives, but its answer never comes back.
const loseReply = async (page, url, method = "POST") => { let done = false; page.expectTrouble = true; await page.route(url, async r => { if (!done && r.request().method() === method) { done = true; await r.fetch(); await r.abort(); } else await r.fallback(); }); };
let second;

const together = async () => {
  current = "two people"; second = await person("ola", "Ola Berg", "owner"); const id = await make("Shared Client", { business: "Before", phone: "111 222 3333" });
  const a = await ready(owner), b = await ready(second); await visit(a, id); await visit(b, id); a.expectTrouble = true;
  await editDetails(a); await a.fill("section [name=business]", "Typed by A");
  await editDetails(b); await b.fill("section [name=phone]", "999 888 7777"); await b.fill("section [name=notes]", "Gate code 4411"); await btn(b, "Save").click(); await told(b, "Details saved");
  await btn(a, "Save").click(); await a.locator("form .err", { hasText: "Someone else changed this" }).waitFor(); await shot(a, "desk-20-conflict");
  let c = await row("clients", `id=eq.${id}&select=*,client_notes(body)`);
  ok("a save from an old copy is refused, says why, and what was typed is still there", c.phone === "999 888 7777" && c.client_notes.body === "Gate code 4411" && c.business === "Before" && await a.inputValue("section [name=business]") === "Typed by A");
  await a.setViewportSize({ width: 390, height: 844 }); await a.locator("form .err:visible").scrollIntoViewIfNeeded(); await shot(a, "phone-80-conflict"); await a.setViewportSize(sizes.desk);
  await btn(a, "Load the latest").click(); await a.locator(".facts", { hasText: "Gate code 4411" }).waitFor(); ok("and loading the latest shows what they saved", await a.locator(".facts", { hasText: "999 888 7777" }).count() === 1);
  await editDetails(a); await a.fill("section [name=business]", "Typed by A"); await btn(a, "Save").click(); await told(a, "Details saved"); c = await row("clients", `id=eq.${id}`); ok("after which it saves", c.business === "Typed by A" && c.phone === "999 888 7777");
  // amounts, a note, a payment
  await btn(a, "Edit amounts").click(); await a.fill("[name=monthly]", "99"); await adm("PATCH", `/rest/v1/client_money?client_id=eq.${id}`, { quoted: 5000 }); await btn(a, "Save amounts").click(); await a.locator("form .err", { hasText: "Someone else changed this" }).waitFor();
  const m = await row("client_money", `client_id=eq.${id}`); ok("amounts are not saved over somebody else’s", m.quoted === 5000 && m.monthly === null); await btn(a, "Load the latest").click(); await part(a, "money").getByText("$5,000").first().waitFor();
  await adm("POST", "/rest/v1/tech_notes", { client_id: id, body: "first", author_id: owner.id }); await adm("POST", "/rest/v1/payments", { client_id: id, amount: 250.25, recorded_by: owner.id }); await a.reload(); await visit(a, id);
  await part(a, "tech").locator(".acts").getByRole("button", { name: "Edit" }).click(); await a.fill(".slot textarea", "mine"); await adm("PATCH", `/rest/v1/tech_notes?client_id=eq.${id}`, { body: "theirs" }); await btn(a, "Save note").click(); await a.locator(".slot form .err", { hasText: "Someone else changed this" }).waitFor(); ok("nor is a tech note", (await row("tech_notes", `client_id=eq.${id}`)).body === "theirs"); await btn(a, "Load the latest").click(); await part(a, "tech").getByText("theirs").waitFor();
  await btn(a, "Edit the $250.25 payment").click(); await a.fill("[name=amount]", "1"); await adm("PATCH", `/rest/v1/payments?client_id=eq.${id}`, { note: "cheque" }); await btn(a, "Save payment").click(); await a.locator(".slot form .err", { hasText: "Someone else changed this" }).waitFor(); ok("nor a payment", (await row("payments", `client_id=eq.${id}`)).amount === 250.25); await btn(a, "Load the latest").click();
  // undo and stages
  await visit(a, id); await choose(a, "Stage", "Contacted"); await told(a, "Moved to contacted"); await adm("PATCH", `/rest/v1/clients?id=eq.${id}`, { stage: "paid" }); await btn(a, "Undo").click(); await a.locator("#alarm", { hasText: "Someone else changed it first. It’s now paid." }).waitFor();
  ok("undo leaves a newer change by somebody else alone, and shows it", (await row("clients", `id=eq.${id}`)).stage === "paid" && await shows(a, "Stage") === "Paid"); await shot(a, "desk-21-undo-refused");
  await choose(b, "Stage", "Declined"); await b.locator("#alarm", { hasText: "It’s now paid" }).waitFor(); ok("a stage change from an old copy is refused as well", (await row("clients", `id=eq.${id}`)).stage === "paid" && await shows(b, "Stage") === "Paid");
  await choose(a, "Tech work", "Done"); await told(a, "Tech work is done"); await adm("PATCH", `/rest/v1/client_tech?client_id=eq.${id}`, { status: "waiting_on_client" }); await btn(a, "Undo").click(); await a.locator("#alarm", { hasText: "It’s now waiting on client" }).waitFor(); ok("and the same goes for tech work", (await row("client_tech", `client_id=eq.${id}`)).status === "waiting_on_client");
  // deleted by one while the other has it open
  await editDetails(b); await b.fill("section [name=business]", "Too late"); await b.fill("textarea[name=body]", "Too late as well"); await adm("DELETE", `/rest/v1/clients?id=eq.${id}`); b.expectTrouble = true;
  const said = [["Save", "form .err"], ["Add note", "form .err"]]; for (const [name] of said) { await btn(b, name).click(); await b.locator("form", { has: btn(b, name) }).locator(".err", { hasText: "This client has been deleted, or isn’t one of yours any more." }).waitFor(); }
  ok("saving on a deleted client says that, and keeps the typing on the page", await b.inputValue("section [name=business]") === "Too late"); await choose(b, "Stage", "Quoted"); await b.locator("#alarm", { hasText: "This client has been deleted" }).waitFor(); ok("so does changing its stage", true);
  await a.context().close(); await b.context().close();
};

const amounts = async () => {
  current = "amounts"; const id = await make("Money Client"), p = await ready(owner); await visit(p, id); await adm("PATCH", `/rest/v1/client_money?client_id=eq.${id}`, { quoted: 1200, commission_pct: 10 }); await p.reload(); await visit(p, id);
  const now = async () => { const m = await row("client_money", `client_id=eq.${id}`); return [m.quoted, m.monthly, m.commission_pct].join(); }, wrong = [];
  await btn(p, "Edit amounts").click();
  for (const v of ["2k", "1.5k", "1e5", "TBC", "1200 or 1500", "-5", "1,20", "1.234", "12,3456", "1 or 2", "$", "50%"]) { await p.fill("[name=quoted]", v); await btn(p, "Save amounts").click(); await p.locator("#f-quoted-p:visible", { hasText: "Type an amount" }).waitFor({ timeout: 1500 }).catch(() => wrong.push(v)); if (await now() !== "1200,,10") wrong.push(v + " saved"); }
  ok("anything that is not plainly an amount is refused, and never saved or cleared", !wrong.length, wrong.join("; ")); await shot(p, "desk-22-amount-refused"); await p.fill("[name=quoted]", "1200"); await p.fill("[name=commission_pct]", "ten"); await btn(p, "Save amounts").click(); await p.locator("#f-commission_pct-p:visible", { hasText: "Type a percentage" }).waitFor(); ok("nor is a commission", await now() === "1200,,10"); await p.fill("[name=commission_pct]", "12.5%");
  await p.fill("[name=quoted]", ""); await btn(p, "Save amounts").click(); await p.locator("#f-quoted-p:visible", { hasText: "This was $1,200. To clear it, press Save amounts again." }).waitFor(); ok("emptying an amount asks first, and the field put right stops complaining", await now() === "1200,,10" && await p.locator("#f-commission_pct-p").isHidden()); await shot(p, "desk-23-amount-clearing"); await btn(p, "Save amounts").click(); await told(p, "Amounts saved"); ok("and pressing again clears it", await now() === ",,12.5");
  for (const [typed, want] of [["$1,234.50", 1234.5], ["£ 1,200,000", 1200000], ["99.5", 99.5], [" 1200 ", 1200]]) { await btn(p, "Edit amounts").click(); await p.fill("[name=quoted]", typed); await btn(p, "Save amounts").click(); await told(p, "Amounts saved"); await p.click("#notice button"); if ((await row("client_money", `client_id=eq.${id}`)).quoted !== want) wrong.push(typed); } ok("commas, a currency symbol and two decimals are fine", !wrong.length, wrong.join("; "));
  await btn(p, "Record a payment").click(); await p.fill("[name=amount]", "2k"); await btn(p, "Add payment").click(); await p.locator("#f-amount-p:visible", { hasText: "Type an amount" }).waitFor(); ok("a payment of “2k” is not recorded", !await row("payments", `client_id=eq.${id}`)); await p.fill("[name=amount]", "400"); await btn(p, "Add payment").click(); await told(p, "$400 recorded");
  await btn(p, "Edit amounts").click(); await p.fill("[name=monthly]", "0"); await btn(p, "Save amounts").click(); await told(p, "Amounts saved"); ok("a monthly amount of nothing does not hide what is still to come", /Still to come\s+\$800/.test(await p.locator(".sums").innerText()) && !(await p.locator(".sums").innerText()).includes("Every month"));
  await btn(p, "Edit amounts").click(); await p.fill("[name=monthly]", "50"); await btn(p, "Save amounts").click(); await told(p, "Amounts saved"); ok("and with a real one it says why it isn’t worked out", (await p.locator(".sums").innerText()).includes("Not worked out")); await shot(p, "desk-24-sums");
  // lists stay up to date around an open form
  await btn(p, "Edit the $400 payment").click(); await p.fill("[name=note]", "half"); await btn(p, "Record a payment").click(); await p.locator(".slot form", { has: btn(p, "Add payment") }).locator("[name=amount]").fill("777"); await btn(p, "Add payment").click(); await told(p, "$777 recorded");
  ok("a new payment shows up while another is being edited, and the typing stays", await part(p, "money").locator(".log > li").count() === 2 && await p.inputValue("[name=note]") === "half"); await adm("PATCH", `/rest/v1/payments?client_id=eq.${id}&amount=eq.400`, { amount: 401 }); await btn(p, "Remove the $777 payment").click(); await btn(p, "Remove payment").click(); await told(p, "Payment removed"); ok("and a removed one goes", await part(p, "money").locator(".log > li").count() === 1);
  ok("the focus stays in the section after removing something", await p.evaluate(() => !!document.activeElement.closest("section[aria-labelledby=s-money]")));
  await p.locator(".slot form", { has: btn(p, "Save payment") }).getByRole("button", { name: "Cancel" }).click(); ok("cancelling shows the row as it is now, not as it was", await btn(p, "Edit the $401 payment").count() === 1);
  await p.fill("textarea[name=body]", "one"); await btn(p, "Add note").click(); await told(p, "Note added"); await part(p, "tech").locator(".acts").getByRole("button", { name: "Edit" }).click(); await p.locator("textarea[name=body]").first().fill("two"); await btn(p, "Add note").click(); await part(p, "tech").locator(".log > li").nth(1).waitFor({ timeout: 3000 }).catch(() => {}); ok("the same goes for tech notes", await part(p, "tech").locator(".log > li").count() === 2);
  await adm("DELETE", `/rest/v1/clients?id=eq.${id}`); await p.context().close();
};

// The page loads the client again after a save. Opening the form once more before that is done must
// start from what was just saved, not from the old copy, which would be refused as somebody else's.
const editAgain = async () => {
  current = "edit again at once"; const id = await make("Twice Client", { business: "Before", phone: "111 222 3333" }); await adm("PATCH", `/rest/v1/client_money?client_id=eq.${id}`, { quoted: 100 });
  await adm("POST", "/rest/v1/tech_notes", { client_id: id, body: "note before", author_id: owner.id }); await adm("POST", "/rest/v1/payments", { client_id: id, amount: 250, recorded_by: owner.id });
  const p = await ready(owner); await visit(p, id); p.expectTrouble = true;
  let waiting = 0, landed = 0; await p.route(API_CLIENTS, async r => { if (r.request().method() !== "GET") return r.fallback(); waiting++; const a = await r.fetch(); await pause(2000); await r.fulfill({ response: a }).catch(() => {}); landed++; });
  // Saves once, opens the form again before the reload is back, waits for it, and saves something else.
  const twice = async (what, { edit, save, field, first, other, second: then }) => {
    const before = landed; await edit(); await p.fill(field, first); await btn(p, save).click(); await p.locator(field).waitFor({ state: "detached" }); await edit();
    const early = landed === before, shown = await p.inputValue(field);
    for (let i = 0; i < 100 && (landed === before || landed < waiting); i++) await pause(100); await pause(300);
    await p.fill(other, then); await btn(p, save).click(); await p.locator(field).waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
    const refused = await p.locator(".slot form .err:visible").allTextContents();
    ok(`${what}: the form opened again shows what was just saved`, early && shown === first, `${early ? "" : "too late, "}${shown}`); ok(`${what}: and the second save is not refused`, !refused.length, refused.join());
    if (refused.length) await btn(p, "Load the latest").click();
    for (let i = 0; i < 100 && landed < waiting; i++) await pause(100); await pause(300);
  };
  await twice("details", { edit: () => editDetails(p), save: "Save", field: "section [name=business]", first: "First", other: "section [name=phone]", second: "999 888 7777" });
  let c = await row("clients", `id=eq.${id}`); ok("details: both changes are saved", c.business === "First" && c.phone === "999 888 7777", `${c.business}, ${c.phone}`);
  await twice("amounts", { edit: () => btn(p, "Edit amounts").click(), save: "Save amounts", field: "[name=quoted]", first: "1200", other: "[name=monthly]", second: "50" });
  const m = await row("client_money", `client_id=eq.${id}`); ok("amounts: both changes are saved", m.quoted === 1200 && m.monthly === 50, `${m.quoted}, ${m.monthly}`);
  await twice("a tech note", { edit: () => part(p, "tech").locator(".acts").getByRole("button", { name: "Edit" }).click(), save: "Save note", field: ".slot textarea", first: "note first", other: ".slot textarea", second: "note second" });
  ok("a tech note: the second is what is saved", (await row("tech_notes", `client_id=eq.${id}`)).body === "note second");
  await twice("a payment", { edit: () => part(p, "money").locator(".log .acts").getByRole("button", { name: /^Edit/ }).click(), save: "Save payment", field: "[name=amount]", first: "300", other: "[name=note]", second: "cheque" });
  const paid = await row("payments", `client_id=eq.${id}`); ok("a payment: both changes are saved", paid.amount === 300 && paid.note === "cheque", `${paid.amount}, ${paid.note}`);
  // Somebody else's change in that same gap is still theirs.
  for (const [what, edit, save, field, mine, table, theirs] of [["details", () => editDetails(p), "Save", "section [name=business]", "Mine", "clients", { phone: "000 000 0000" }], ["amounts", () => btn(p, "Edit amounts").click(), "Save amounts", "[name=quoted]", "7", "client_money", { monthly: 77 }]]) {
    await edit(); await p.fill(field, mine); await btn(p, save).click(); await p.locator(field).waitFor({ state: "detached" }); await edit(); await adm("PATCH", `/rest/v1/${table}?${table === "clients" ? "id" : "client_id"}=eq.${id}`, theirs);
    await p.fill(field, mine + "1"); await btn(p, save).click(); await p.locator(".slot form .err", { hasText: "Someone else changed this" }).waitFor(); const now = await row(table, `${table === "clients" ? "id" : "client_id"}=eq.${id}`), [k, v] = Object.entries(theirs)[0];
    ok(`${what}: a change by somebody else in between is still not saved over`, now[k] === v && String(now[table === "clients" ? "business" : "quoted"]) === mine); await btn(p, "Load the latest").click(); for (let i = 0; i < 100 && landed < waiting; i++) await pause(100); await pause(300);
  }
  await p.unrouteAll({ behavior: "ignoreErrors" }); await adm("DELETE", `/rest/v1/clients?id=eq.${id}`); await p.context().close();
};

const lostReplies = async () => {
  current = "lost replies"; const id = await make("Lost Client"), p = await ready(owner); await visit(p, id);
  await loseReply(p, "**/rest/v1/payments*"); await btn(p, "Record a payment").click(); await p.fill("[name=amount]", "500"); await btn(p, "Add payment").click(); await p.locator("form .err", { hasText: "This may not have saved." }).waitFor(); await shot(p, "desk-25-may-not-have-saved"); await p.fill("[name=amount]", "50"); await btn(p, "Add payment").click(); await told(p, "$50 recorded"); await p.unrouteAll();
  const pays = await adm("GET", `/rest/v1/payments?client_id=eq.${id}`); ok("a payment corrected before the second try is saved as corrected, once", pays.length === 1 && pays[0].amount === 50, JSON.stringify(pays.map(x => x.amount))); ok("and what it says is what is there", (await p.locator(".sums").innerText()).includes("$50"));
  await loseReply(p, "**/rest/v1/tech_notes*"); await p.fill("textarea[name=body]", "First words"); await btn(p, "Add note").click(); await p.locator("form .err:visible").waitFor(); await p.fill("textarea[name=body]", "Better words"); await btn(p, "Add note").click(); await told(p, "Note added"); await p.unrouteAll(); const notes = await adm("GET", `/rest/v1/tech_notes?client_id=eq.${id}`); ok("so is a tech note", notes.length === 1 && notes[0].body === "Better words");
  await loseReply(p, "**/rpc/save_client"); await editDetails(p); await p.fill("section [name=phone]", "111 111"); await btn(p, "Save").click(); await p.locator("form .err:visible").waitFor(); await p.fill("section [name=phone]", "222 222"); await btn(p, "Save").click(); await told(p, "Details saved"); await p.unrouteAll(); ok("and details, which are not taken for somebody else’s", (await row("clients", `id=eq.${id}`)).phone === "222 222");
  await loseReply(p, "**/rest/v1/client_money*", "PATCH"); await btn(p, "Edit amounts").click(); await p.fill("[name=quoted]", "10"); await btn(p, "Save amounts").click(); await p.locator("form .err:visible").waitFor(); await p.fill("[name=quoted]", "20"); await btn(p, "Save amounts").click(); await told(p, "Amounts saved"); await p.unrouteAll(); ok("and amounts", (await row("client_money", `client_id=eq.${id}`)).quoted === 20);
  await loseReply(p, "**/rpc/add_client"); await p.click("nav >> text=Add"); await p.fill("[name=name]", "Lost Reply"); await p.fill("[name=phone]", "11111"); await btn(p, "Add client").last().click(); await p.locator("form .err:visible").waitFor(); await p.fill("[name=phone]", "22222"); await p.fill("[name=notes]", "Wants a call Friday"); await p.locator("form button.main").click(); await told(p, "Lost Reply added"); await p.unrouteAll();
  const added = await adm("GET", "/rest/v1/clients?name=eq.Lost%20Reply&select=id,phone,client_notes(body)"); ok("a new client is added once, with what was typed last", added.length === 1 && added[0].phone === "22222" && added[0].client_notes?.body === "Wants a call Friday", JSON.stringify(added));
  // sales may not correct a payment, so they are told what was recorded
  await adm("PATCH", `/rest/v1/clients?id=eq.${id}`, { assigned_to: other.id }); await adm("DELETE", `/rest/v1/payments?client_id=eq.${id}`); const s = await ready(other); await visit(s, id); await loseReply(s, "**/rest/v1/payments*"); await btn(s, "Record a payment").click(); await s.fill("[name=amount]", "500"); await btn(s, "Add payment").click(); await s.locator("form .err:visible").waitFor(); await s.fill("[name=amount]", "50"); await btn(s, "Add payment").click();
  await s.locator("#alarm", { hasText: "$500" }).waitFor(); ok("sales are told that the first amount is the one recorded", (await s.locator("#alarm").innerText()).includes("was recorded the first time you pressed") && (await s.locator(".sums").innerText()).includes("$500")); await shot(s, "desk-26-first-amount-stands"); await s.context().close();
  // while it is saving
  await visit(p, id); await p.route("**/rpc/save_client", async r => { await pause(700); await r.fallback(); }); await editDetails(p); await p.fill("section [name=business]", "Slow"); await btn(p, "Save").click(); await btn(p, "Cancel").click({ force: true }).catch(() => {}); await p.keyboard.press("Escape");
  ok("while it is saving, cancel waits and nothing more can be typed", await p.locator("section [name=business]").evaluate(e => e.readOnly).catch(() => false) && await p.locator("#notice .slab").count() === 0); await told(p, "Details saved"); await p.unrouteAll();
  // left the page before it failed
  await p.route("**/rest/v1/tech_notes*", async r => { if (r.request().method() !== "POST") return r.fallback(); await pause(600); await r.abort(); }); await p.fill("textarea[name=body]", "Sent on the way out"); await btn(p, "Add note").click(); await p.click("nav >> text=Clients"); await p.locator("#alarm", { hasText: "The tech note on Lost Client may not have been saved." }).waitFor(); ok("a save that fails after you left is still mentioned", (await p.locator("#alarm").innerText()).includes("It’s kept on their page.")); await shot(p, "desk-27-failed-elsewhere"); await p.unrouteAll();
  await visit(p, id); ok("and is there when you go back", await p.inputValue("textarea[name=body]") === "Sent on the way out");
  for (const x of [id, added[0].id]) await adm("DELETE", `/rest/v1/clients?id=eq.${x}`); await p.context().close();
};

const quickStages = async () => {
  current = "quick changes"; const id = await make("Quick Client", { stage: "contacted" }), p = await ready(owner); const stage = async () => (await row("clients", `id=eq.${id}`)).stage; p.expectTrouble = true;
  const settled = async (label, page = p) => { await page.waitForTimeout(1500); return [STAGE[await shows(page, label)], await stage()]; }, STAGE = { "New lead": "new_lead", Contacted: "contacted", Quoted: "quoted", Paid: "paid", Declined: "declined" };
  await visit(p, id); let n = 0; await p.route(API_CLIENTS, async r => { if (isPatch(r) && !n++) await pause(700); await r.fallback(); }); await choose(p, "Stage", "Declined"); await choose(p, "Stage", "Paid"); let [seen, saved] = await settled("Stage"); ok("two quick changes end on the second, even if the first is slow", seen === "paid" && saved === "paid", `${seen}, ${saved}`); await p.unrouteAll();
  n = 0; await p.route(API_CLIENTS, async r => { if (isPatch(r) && !n++) { await pause(400); await r.abort(); } else await r.fallback(); }); await choose(p, "Stage", "Quoted"); await choose(p, "Stage", "Contacted"); [seen, saved] = await settled("Stage"); ok("if the first fails, the second still counts", seen === saved && saved === "contacted", `${seen}, ${saved}`); await p.unrouteAll();
  n = 0; await p.route(API_CLIENTS, async r => { if (isPatch(r) && n++) await r.abort(); else await r.fallback(); }); await choose(p, "Stage", "Quoted"); await choose(p, "Stage", "Paid"); [seen, saved] = await settled("Stage"); ok("if the second fails, it goes back to the first", seen === saved && saved === "quoted", `${seen}, ${saved}`); await p.unrouteAll();
  await p.route(API_CLIENTS, async r => { if (r.request().method() === "GET") { const a = await r.fetch(); await pause(700); await r.fulfill({ response: a }); } else await r.fallback(); }); await p.click(".back"); await p.locator(".clients tbody tr").first().waitFor(); await choose(p, "Stage of Quick Client", "Paid"); await told(p, "moved to paid"); await p.waitForTimeout(2200); [seen, saved] = [STAGE[await shows(p, "Stage of Quick Client")], await stage()]; ok("a list that was already loading does not bring the old stage back", seen === "paid" && saved === "paid", `${seen}, ${saved}`); await p.unrouteAll();
  // Undo from the keyboard; a message with the focus on it stays
  await p.getByLabel("Stage of Quick Client").focus(); await choose(p, "Stage of Quick Client", "Declined"); await told(p, "moved to declined"); await p.keyboard.press("Control+z"); await told(p, "moved to paid"); ok("Ctrl+Z is undo", await stage() === "paid");
  await p.locator("#notice button").focus(); await p.waitForTimeout(16000); ok("a message does not vanish while it has the focus", await p.locator("#notice .slab").count() === 1); await p.keyboard.press("Enter"); await told(p, "moved to declined"); ok("and pressing it puts the focus back where it was", await p.evaluate(() => document.activeElement.ariaLabel) === "Stage of Quick Client");
  // a row that leaves the filtered list hands the focus on
  await p.locator(".filter button", { hasText: "Declined" }).click(); await p.getByLabel("Stage of Quick Client").focus(); await choose(p, "Stage of Quick Client", "Paid"); await told(p, "moved to paid"); ok("when a row leaves the list, the focus does not fall to the top", await p.evaluate(() => document.activeElement !== document.body));
  await adm("DELETE", "/rest/v1/clients?stage=eq.declined"); await p.reload(); await h1(p, "Clients"); await p.locator(".filter button", { hasText: "Declined" }).click(); ok("an empty stage does not talk about searching", await p.getByText("Nobody at this stage.").isVisible()); await adm("DELETE", `/rest/v1/clients?id=eq.${id}`); await p.context().close();
};

const searching = async () => {
  current = "searching"; const ids = [await make("José Álvarez", { phone: "(555) 010-2345" }), await make("Maeve O’Brien", { phone: "+44 7700 900123" }), await make("Zed Home", { phone: "07700 900456" }), await make("Yan Long", { phone: "+44 (0)20 7946 0958" }), await make("Xa Ext", { phone: "555-0100 x12" }), await make("Wu Two", { phone: "020 7946 0018 / 07700 900789" })];
  const p = await ready(owner), wrong = [];
  for (const [typed, name] of [["555-010-2345", "José"], ["555.010.2345", "José"], ["(555)0102345", "José"], ["alvarez", "José"], ["JOSE", "José"], ["+447700900123", "Maeve"], ["07700 900123", "Maeve"], ["0044 7700 900123", "Maeve"], ["O'Brien", "Maeve"], ["obrien", "Maeve"], ["maeve o`brien", "Maeve"], ["+44 7700 900456", "Zed"], ["+44 7700 9004", "Zed"], ["020 7946 0958", "Yan"], ["+442079460958", "Yan"]]) { await p.fill("#search", typed); const got = await p.locator(".clients .name").allTextContents(); if (got.length !== 1 || !got[0].startsWith(name)) wrong.push(`${typed}: ${got}`); }
  ok("search finds people however the number or name is typed", !wrong.length, wrong.join("; "));
  const want = ["tel:5550102345", "tel:+447700900123", "tel:07700900456", "tel:+442079460958", "tel:5550100", "tel:02079460018"], got = []; for (const id of ids) { await visit(p, id); got.push(await p.locator("a[href^='tel:']").getAttribute("href")); } ok("call links dial the main number only", got.join() === want.join(), got.join());
  for (const id of ids) await adm("DELETE", `/rest/v1/clients?id=eq.${id}`); await p.context().close();
};

const small = async () => {
  current = "small things"; const id = await make("Enter Twice"), p = await ready(owner); await visit(p, id);
  await btn(p, "Delete client").focus(); await p.keyboard.press("Enter"); await p.locator("dialog").waitFor(); ok("the delete question opens on Cancel and reads out its warning", await focused(p) === "Cancel" && await p.evaluate(() => document.getElementById(document.querySelector("dialog").getAttribute("aria-describedby")).textContent.includes("can’t be undone"))); await shot(p, "desk-28-delete-focus"); await p.keyboard.press("Enter"); await p.locator("dialog").waitFor({ state: "detached" }); ok("so Enter twice deletes nobody", !!await row("clients", `id=eq.${id}`) && await focused(p) === "Delete client");
  await editDetails(p); await p.locator("section [name=notes]").fill("x".repeat(4900)); ok("near the limit it counts", await p.getByText("4,900 of 5,000 characters").isVisible()); await p.locator("section [name=notes]").fill("x".repeat(7003)); await p.locator("#f-notes-p:visible", { hasText: "That’s 2,003 characters too long." }).waitFor(); await btn(p, "Save").click(); ok("text that is too long is not cut, and not saved until it fits", (await p.inputValue("section [name=notes]")).length === 7003 && !await row("client_notes", `client_id=eq.${id}`)); await p.locator("#f-notes-p").scrollIntoViewIfNeeded(); await shot(p, "desk-29-too-long"); await p.keyboard.press("Escape");
  ok("the current screen is announced", await p.evaluate(() => { location.hash = "#/team"; return new Promise(r => setTimeout(() => r([...document.querySelectorAll("#bar [aria-current]")].map(a => a.textContent + a.getAttribute("aria-current")).join()), 100)); }) === "Teampage");
  await p.click("nav >> text=Account"); await btn(p, "Log out").click(); await h1(p, "Log in"); await btn(p, "Log in").click(); ok("a sign-in error belongs to its field", await p.locator("#email").evaluate(e => e.getAttribute("aria-invalid") === "true" && document.getElementById(e.getAttribute("aria-describedby")).textContent) === "Type your email address first."); await login(p, owner); await h1(p, "Clients"); ok("logging in after logging out starts on the list", !/account/.test(p.url()));
  // pending: only says nothing changed when nothing changed
  const w = await open("phone"); await adm("PATCH", `/rest/v1/profiles?id=eq.${pending.id}`, { role: "pending" }); await login(w, pending); await h1(w, "Waiting"); await btn(w, "Check again").click(); await told(w, "Nothing has changed yet"); await adm("PATCH", `/rest/v1/profiles?id=eq.${pending.id}`, { role: "sales" }); await w.waitForTimeout(900); await btn(w, "Check again").click(); await h1(w, "Clients"); await w.waitForTimeout(200); ok("being let in is not called “nothing has changed”", !(await w.locator("#notice").innerText()).includes("Nothing")); await w.context().close();
  // reconnecting keeps what is on the screen
  const s = await open("phone"); s.expectTrouble = true; const blip = async () => { await s.context().setOffline(true); await s.locator("#offline").waitFor(); await s.context().setOffline(false); await s.locator("#offline").waitFor({ state: "hidden" }); await s.waitForTimeout(500); };
  await s.fill("#email", other.email); await s.fill("#password", "half typed"); await blip(); ok("finding signal again leaves the log in screen as it was", await s.inputValue("#email") === other.email && await s.inputValue("#password") === "half typed"); await btn(s, "Email me a link").click(); await h1(s, "Check your email"); await s.fill("#code", "1234"); await blip(); ok("and the emailed code screen", await s.locator("#code").isVisible() && await s.inputValue("#code") === "1234"); await s.context().close();
  await adm("DELETE", `/rest/v1/clients?id=eq.${id}`); await p.context().close();
};

const noSignal = async () => {
  current = "opened with no signal"; const id = await make("Far Away"), p = await ready(owner, "phone"); await visit(p, id); await p.fill("textarea[name=body]", "Typed in the lift"); await editDetails(p); await p.fill("section [name=phone]", "020 7946 0999"); await p.reload(); await h1(p, "Far Away"); await p.evaluate(() => navigator.serviceWorker.ready);
  p.expectTrouble = true; await p.context().setOffline(true); let t = Date.now(); await p.reload(); await p.getByText("You’re offline.", { exact: true }).waitFor(); t = Date.now() - t; ok(`says so at once (${t}ms)`, t < 2000);
  ok("and what was typed on that client is there", await p.inputValue("textarea[name=body]") === "Typed in the lift" && await p.inputValue("[name=phone]") === "020 7946 0999" && (await p.locator("main").innerText()).includes("The tech note on Far Away, not saved yet")); await shot(p, "phone-81-offline-client"); await p.fill("textarea[name=body]", "Typed in the lift, and more");
  t = Date.now(); await p.click("nav >> text=Clients"); await p.locator("a", { hasText: "The tech note on Far Away" }).waitFor(); ok(`the list says what is waiting (${Date.now() - t}ms)`, Date.now() - t < 1500); await shot(p, "phone-82-offline-list"); await p.click("text=The tech note on Far Away"); await p.locator("textarea[name=body]").waitFor();
  await p.context().setOffline(false); await p.locator(".facts").first().waitFor({ state: "attached" }); ok("with signal again the page fills in around it", await p.inputValue("textarea[name=body]") === "Typed in the lift, and more"); await btn(p, "Add note").click(); await told(p, "Note added"); await btn(p, "Save").click(); await told(p, "Details saved"); ok("and it saves", (await row("tech_notes", `client_id=eq.${id}`)).body === "Typed in the lift, and more" && (await row("clients", `id=eq.${id}`)).phone === "020 7946 0999");
  await adm("DELETE", `/rest/v1/clients?id=eq.${id}`); await p.context().close();
};

const thumbs = async () => {
  current = "phone"; sizes.phone = { width: 390, height: 844 }; const id = await make("Thumb Client", { business: "Castillo Bakery", assigned_to: other.id }), p = await ready(owner, "phone"); await shot(p, "phone-83-list"); ok("an owner’s list says who has each client", (await p.locator("tr", { hasText: "Thumb Client" }).locator(".sub").innerText()) === "Bola Finch · Castillo Bakery");
  await p.locator(".filter button", { hasText: "Declined" }).click(); await p.click("nav >> text=Account"); await h1(p, "Account"); await p.click("nav >> text=Clients"); await p.locator(".filter button").first().waitFor(); ok("coming back, the chosen stage is in view", await p.locator(".filter [aria-pressed=true]").evaluate(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })); await p.locator(".filter button", { hasText: "All" }).click();
  await p.setViewportSize({ width: 390, height: 300 }); await p.evaluate(() => scrollTo(0, 400)); await p.click("nav >> text=Clients"); ok("pressing Clients again goes to the top", await p.evaluate(() => scrollY) === 0); await p.setViewportSize(sizes.phone);
  await visit(p, id); const order = async page => (await page.locator("main h2").allInnerTexts()).join(), top = b => b.evaluate(e => e.getBoundingClientRect().bottom); ok("for an owner money comes before tech, and recording a payment is on the first screen", await order(p) === "Details,Money,Tech,History" && await top(btn(p, "Record a payment")) < 788); await shot(p, "phone-84-client");
  await editDetails(p); await p.locator("section [name=notes]").fill("Line\n".repeat(30)); await btn(p, "Save").click(); await told(p, "Details saved"); ok("after saving, the section you edited is in view", await p.locator("#s-details").evaluate(e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom < innerHeight; }));
  await p.click("nav >> text=Add"); await p.fill("[name=name]", "Next Key"); const went = []; for (let i = 0; i < 4; i++) { await p.keyboard.press("Enter"); went.push(await p.evaluate(() => document.activeElement.name)); if (i < 3) await p.keyboard.type(["Biz", "020 7946 0011", "a@b.example"][i]); }
  ok("the Next key moves on and adds nobody", went.join() === "business,phone,email,services" && !await row("clients", "name=eq.Next%20Key"), went.join()); ok("and that is what the key is called", await p.locator("[name=name]").getAttribute("enterkeyhint") === "next");
  await p.goto(SITE + "/app/#/"); await h1(p, "Clients"); const long = await p.context().newPage(); await long.goto(SITE + "/app/#/new"); await long.fill("[name=name]", "Bartholomew Featherstonehaugh-Cholmondeley Junior the Third"); await long.click("nav >> text=Clients"); await long.locator(".kept a").waitFor(); await shot(long, "phone-85-unfinished"); await long.close();
  const t = await ready(tech, "phone"); await visit(t, id); ok("for tech, tech work still comes first", await order(t) === "Tech,Details,History"); await shot(t, "phone-86-tech-client"); await t.context().close();
  // turned sideways, and tablets: as big as on a phone
  for (const [w, hgt] of [[844, 390], [1024, 768], [1180, 820]]) {
    await p.setViewportSize({ width: w, height: hgt }); const bad = [];
    for (const where of ["", "client/" + id, "team", "account", "new"]) { await p.goto(`${SITE}/app/#/${where}`); await p.waitForTimeout(500); if (where.startsWith("client")) await editDetails(p);
      bad.push(...await p.evaluate(() => [...document.querySelectorAll("a,button,input,textarea,select")].filter(e => e.offsetParent && !e.closest("[aria-hidden]")).map(e => [e, (e.type === "checkbox" ? e.closest("label") : e).getBoundingClientRect()]).filter(([e, r]) => r.width && (r.height < 43.5 || r.width < 43.5 || e.matches("input:not([type=checkbox]),textarea,select") && parseFloat(getComputedStyle(e).fontSize) < 16)).map(([e, r]) => `${e.textContent.trim().slice(0, 20) || e.name} ${Math.round(r.width)}x${Math.round(r.height)}`)));
      if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) bad.push(where + " scrolls sideways"); if (shots) await p.screenshot({ path: `${shots}/touch-${w}-${where.split("/")[0] || "list"}.png` }); if (where.startsWith("client")) await p.keyboard.press("Escape"); }
    ok(`by touch at ${w}x${hgt} everything is big enough for a thumb and no field zooms`, !bad.length, bad.slice(0, 6).join("; "));
  }
  await visit(p, id); await p.fill("textarea[name=body]", "turning"); await p.setViewportSize(sizes.phone); await p.waitForTimeout(200); ok("turning the phone round keeps the typing and the keyboard", await p.inputValue("textarea[name=body]") === "turning" && await p.evaluate(() => document.activeElement.name) === "body");
  await adm("DELETE", `/rest/v1/clients?id=eq.${id}`); await p.context().close();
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

// Each of these stands on its own, so one can be run by itself: ONLY=amounts node supabase/tests/ui.mjs
const alone = [together, amounts, editAgain, lostReplies, quickStages, searching, small, noSignal, thumbs], only = process.env.ONLY?.split(",");
const life = async () => { const o = await asOwner(); await asSales(); await seed(); await asTech(); await asPending(o); await asSalesAfter(); await byEmail(); await planted(); await badRows(); await endings(); await onDesk(); };
if (only) await seed();
for (const part of only ? alone.filter(f => only.includes(f.name)) : [life, ...alone, installed]) try { await part(); } catch (e) {
  ok(`stopped: ${e.message.split("\n").slice(0, 4).join(" ")} ${(e.stack || "").match(/ui\.mjs:\d+:\d+/g)?.join(" ")}`, false);
  const last = browser.contexts().at(-1)?.pages().at(-1); if (last && shots) await last.screenshot({ path: `${shots}/stopped-${part.name}.png` });
}
ok(`no console errors and no outside requests ${troubles.slice(0, 5).join(" | ")}`, !troubles.length);
await browser.close(); server.close(); gate.close();
const bad = results.filter(r => !r[0]);
console.log(`\n${results.length} checks, ${bad.length} failed`);
process.exit(bad.length ? 1 : 0);
