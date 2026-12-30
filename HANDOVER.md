# Handover: Teleios Tech website and CRM

For whoever picks this work up next, person or AI. It records what exists, the decisions behind it, how to change it safely, and what is still open. This repository is public, so nothing private belongs in this file.

Last updated: 28 December 2026.

## What this is

Teleios Tech is a managed tech company for businesses: IT support, cloud and email, websites, apps, software and automation. Customers are mostly physical businesses. The team is three owners; two also sell and one also does the tech work. Salespeople and tech staff with limited access may be hired later.

This repository holds two things:

1. **The public website**, at https://teleiostech.co. Files at the repository root.
2. **The team's CRM**, at https://teleiostech.co/app/. Files in `app/`, database setup in `supabase/`.

Both are plain HTML, CSS and JavaScript with no build step and no framework.

## How it is hosted

- **GitHub Pages** serves the `main` branch from the repository root. A push to `main` is live in about a minute. There is no staging site.
- **Domain:** teleiostech.co, registered at Namecheap, on Namecheap BasicDNS. Four A records and a `www` CNAME point to GitHub Pages. HTTPS is enforced.
- **Email:** the domain uses Namecheap email forwarding (a catch-all). Its MX and SPF records must be left alone. A DMARC record and the GitHub Pages domain verification record are in place.
- **Database:** a hosted Supabase project, named in `app/config.js`. That file holds the project URL and the publishable key, which are public by design. No secret or service-role key may ever be committed.

`CNAME` and `.nojekyll` at the root must stay.

## Rules for changing things

1. **Work on a branch, then fast-forward `main`.** `main` is production.
2. **Database first.** If `supabase/crm.sql` changes, the owner pastes the new file into the Supabase SQL editor *before* the matching app version reaches `main`. The file is written to be re-run safely over an existing database. Test the upgrade from the previous version before asking.
3. **Bump `VERSION` in `app/sw.js`** whenever any file in `app/` changes, or installed phones keep the old copy.
4. **Run both test suites** before shipping anything in `app/` or `supabase/` (see Tests below).
5. **Treat the hosted Supabase project as read-only** from any automated session: no sign-ups, no users created, no rows written. Test against the local stack.
6. **Keep the Content-Security-Policy strict.** It is a meta tag on every page. No inline scripts or styles, nothing loaded from other sites. The app allows connections to the one Supabase project only.
7. **Never invent content**: no made-up testimonials, prices, statistics, credentials or team details.

## The public website

Files: `index.html`, `privacy.html`, `404.html`, `style.css`, `main.js`, `config.js`, fonts in `fonts/`, icons, `og.png`, `robots.txt`, `sitemap.xml`.

**Contact details** live in `config.js`. `main.js` wires them into the page. Call, WhatsApp and booking buttons stay hidden until a value is set. Email is the only contact route at present, and "book a call" opens an email. The address `hello@teleiostech.co` is also written directly into `index.html` (including the JSON-LD block) and `privacy.html`, so change all three if it changes.

**Design system.** The owner asked for neobrutalism mixed with the look of a bold sports-drink brand, and for the site to be unique, fast, easy to read and easy to contact. Keep these rules:

- White ground, black ink, one acid-lime accent (`#d9f21c`).
- Lime appears in few places: the shop illustration, the primary button, the contact band, and the highlighted service row.
- Anton (condensed capitals) for the headline, wordmark and service names. Host Grotesk for everything else, with section headings, navigation and buttons shown in lowercase.
- Hard offset shadows only on things that can be pressed.
- Two line weights: 3px for controls and illustration, 1px for structure.
- One shared left edge. No rounded corners, gradients, emoji or scroll animations.
- The hero is an inline SVG "shop cutaway" with clickable labels; each service row reuses a crop of it.

Things the owner removed and does not want back: a "Teleios is Greek for complete" line, and the phrase "in plain English".

**Not built yet:** a contact form. The owner dropped it for launch and wants it later. GitHub Pages cannot run server code, so it needs a form service.

## The work page

`work.html` shows what has been built, one `<article>` per project (a comment in the file explains how to add one). `PORTFOLIO.md` is the guide for getting the facts and pictures out of a build and onto that page; `portfolio/` holds the cleared wording and the images. Projects are shown by how they work, with real screenshots on made-up data, and without their name, owner, client, stage or technology unless the owner says otherwise. This repository is public: working notes about other projects stay out of it. The owner approves every project before it goes live.

## The CRM

A private, login-only client list that installs to a phone's home screen.

**What it does**

- Anyone on the team adds a client. Who added it and when is recorded by the database and cannot be edited.
- Client fields: name, business, phone, email, services wanted, notes.
- Stage: new lead, contacted, quoted, paid, continued payment, declined.
- Tech progress: a status (not started, in progress, waiting on client, done) and dated notes.
- Money: amount quoted, monthly amount, and a list of payments. Shown in USD (`CURRENCY` in `app/config.js`).
- Commission: only an optional percentage per client, set by owners, shown as a figure on money received. The real rules are not decided.
- History: every change, with who and when, written by database triggers.

**Roles** (enforced by Row Level Security in the database, not by the screens)

| Role | Sees and does |
| --- | --- |
| owner | Everything, including the team screen, reassigning and deleting clients. There must always be one active owner. |
| sales | Only clients currently assigned to them. Edits details, stage, notes, quoted and monthly amounts; records payments; reads tech progress and their commission figure. Loses access when a client is reassigned away. Sees only the names of people on their own clients. |
| tech | Every client's details, stage, notes and tech progress. Edits tech status and tech notes. May add clients. Never sees money, payments or commission, and must not be able to infer them. |
| pending | Nothing, until an owner gives a role. |

"Added by" is permanent. Access follows the current assignee.

**Sign-in.** Email and password. Emailed links exist but only work in the browser that asked for them, and Supabase's built-in sender only reaches members of the Supabase organisation, so they need a mail service connected first. Sign-ups are off; owners create logins in the Supabase dashboard. Details are in `supabase/README.md`.

**Design direction.** The owner rejected a first version that matched the public site. The brief is a plain, quiet, dense, functional work tool: system font, ordinary controls, compact rows, a sortable table on desktop, one scrolling client page, fast common actions (change stage from the list with undo, tap to call or email, inline payment and note forms). It deliberately does not look like the public site. Do not add dashboards, charts or branding.

**Behaviour worth knowing before changing it**

- Saves are conditional on the version of the row the editor loaded. A save over someone else's newer change is refused with an offer to load the latest.
- Amount fields are parsed strictly. Entries such as "2k" or "TBC" are rejected, not guessed.
- After a dropped connection, a retry resends the current values and cannot create a duplicate.
- The money tables sit in a `private` schema behind views, so response timing tells the tech role nothing about payments.
- The offline notice sits in the page flow and never covers a field. Typed data is kept on the device, and nothing is submitted automatically when the connection returns.
- The service worker caches only the app's own files, never data.

**Files**

- `app/index.html`, `app/app.css`: the shell and styles.
- `app/main.js`: start-up and routing. `signin.js`, `clients.js`, `client.js`, `team.js`: the screens. `db.js`: all database calls. `ui.js`: shared helpers.
- `app/sw.js`, `app/manifest.webmanifest`, `app/icons/`: install and offline support.
- `app/vendor/`: a pinned copy of supabase-js, identical to the npm package.
- `supabase/crm.sql`: tables, triggers and access rules. `supabase/owners.sql`: run once to make the first owners. `supabase/README.md`: setup and upkeep.

## Tests

They need Docker, Node and Playwright, and start their own throwaway Supabase. They refuse to run against a real project.

```
supabase/tests/stack.sh           # start a local stack and load crm.sql twice
node supabase/tests/access.mjs    # who can do what, on every table
node supabase/tests/ui.mjs        # the app in a browser, as each role
supabase/tests/stack.sh stop
```

At the last run: access suite 224 cells and 56 rules, browser suite 197 checks, no failures. There are no automated tests for the public pages; they were checked by hand-written browser scripts during audits.

## What has been checked

- The live public site was audited twice (function, links, redirects, search setup, speed, design at six widths). Confirmed findings were fixed.
- The CRM's access rules were attacked independently twice. Confirmed findings were fixed and have tests.
- A full audit of both, with each finding reproduced by a second checker, ran on 24 December 2026. All confirmed findings were fixed and re-verified.

**Never tested:** real iPhones or Android phones, installing to a real home screen, Safari or Firefox, screen readers, a real login on the hosted project, emailed sign-in links, and delivery of mail to `hello@teleiostech.co`.

## Open items

**Waiting on the owner**

- Create the first login in Supabase and run `owners.sql` with that email (keep only that one line, without a trailing comma). Until then nobody can use the app. Add the other two people afterwards and set their role on the team screen.
- Try the app on real phones: add to home screen, add a client, change a stage, record a payment.
- Confirm two Supabase settings that cannot be seen from outside: minimum password length 10, and "Secure password change" on.
- Phone number, WhatsApp number and an optional booking link, for `config.js`.
- Confirm or change the contact address `hello@teleiostech.co`, and send it a test email.
- Optional content for the public site: location or area served, logo and brand colours, pricing, story, team, photos, real testimonials or certifications.

**To build when asked**

- The contact form on the public site.
- Commission rules, once the owner decides them.
- Emailed sign-in links for people outside the Supabase organisation (needs a mail service and DNS records for it).
- Notifications. None exist; the owner said not yet.

## How the owner likes to work

- The lead session plans, splits the work, hands each task to a worker on a cheaper model suited to it, checks what comes back, and only then moves on. Cost low, quality high.
- Independent review before anything that holds client or payment data goes live.
- Plain language and exact click-by-click steps for anything the owner has to do in Namecheap, GitHub or Supabase.
- Few warnings and caveats. State what was verified and what was not, once.
- Do not ask for details that are not needed yet.
