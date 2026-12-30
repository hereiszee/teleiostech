# Portfolio: how to turn a build into a write-up

The public "work" page (`work.html`) shows projects Teleios Tech has built. Each project on it comes from one brief in `portfolio/`. This file says how to get a good brief out of a build, and what may and may not go on the page.

This repository is public, and everything in it can be read by anyone. A brief in `portfolio/` holds only the wording that is cleared to appear on the page. Research notes, "keep out" lists, names and open questions stay out of the repository: keep them in the build's own session or in a private note.

## The rules

1. **Facts only.** Every claim on the page must be checkable in the build's code, tests or history. No invented clients, numbers, quotes or results. If something is not known, leave it out.
2. **Nothing private.** No client names without permission, no personal names, emails, addresses, login links, keys, repository names or admin pages. Demo data is shown only if it is clearly fictional.
3. **Show how it works, not how it is done.** The page shows what a user sees and does. It leaves out the know-how: rules, methods, data sources, pricing, plans, suppliers and the technology used. By default a project is shown without its name, its owner, its client or its stage. Never imply customers or usage that did not happen.
4. **Read, never touch.** When a brief is gathered from another session or repository, that source is read-only: no messages to it, no changes, no pushes.
5. **The owner approves** each project before it goes live: the name used, whether a link is shown, and the pictures.

## Getting the facts

There are two ways. The first gives better results.

### A. Ask the build's own session

At the end of a build, paste this into the session that did the work. It has the full history and the code.

```
Write a portfolio brief for this project, for a public company website. Facts only: state
nothing you cannot point to in this conversation or the code, and mark anything uncertain as
"unclear". Keep it under 600 words, in plain language a business owner would understand.

1. What it is, in two sentences, and who uses it (each kind of user).
2. Whose it is: outside client, our own product, or internal tool. Is the name final?
3. The problem it replaced or solved, in the owner's own words where the conversation has them.
4. What it does: capabilities that are built and working, as short plain lines. Separately,
   what is planned or mocked.
5. How it was built: framework, database, hosting, sign-in, payments, notifications, AI. Only
   what is really used.
6. Work worth telling a customer about: security, testing, audits, accessibility, speed,
   design decisions and why they were made.
7. Real numbers only: tests passing, screens, roles, findings fixed, dates.
8. Status: live, private alpha, demo. What is left.
9. Pictures: which five screens show it best, at phone and desktop size, with fictional data.
   Save them as PNG, 2x, no personal data, and say where they are.
10. Keep off a public page: every name, link, key or detail that must not be published.
11. Questions the owner must answer before publishing.
```

### B. Read it from outside

When the build session cannot be asked, a different session reads it:

- Read the session's messages (the requests and the end-of-turn summaries, newest first, back to the first message, which says what the product is for).
- Read the repository if it can be opened: README, dependency list, routes or pages, data model, tests.
- Answer the same eleven points. Say plainly what was read and what was not, because a brief built from summaries is weaker than one built from code.

## Pictures

- Real screens of the real product, not mock-ups, unless labelled as design concepts.
- Phone at 390x844 and desktop at 1440x900, PNG at 2x, fictional data only.
- If the product sits behind a login or a bot check, the owner captures them by hand, or the build session captures them from a local run with demo data.
- Stored in `portfolio/img/<project>/`, as WebP under 120 KB each, named for what they show (`tenant-home.webp`). The PNG originals stay out of the repository.
- A project can go on the page without pictures. It cannot go on with misleading ones.

## The brief file

One file per project: `portfolio/<project>.md`, holding only what the page shows.

```
# <Descriptive title, no product name unless the owner asks for it>

- Services: which of IT support, cloud and email, website, app, software and automation
- Year:

## One line
## How it works     (four to six steps a user sees)
## Who uses it, or what is in it   (short plain lines)
## Numbers          (real, generic ones only)
## Pictures         (file names and captions, if any)
```

## From brief to page

1. Write or update the brief.
2. The owner answers the open questions and approves.
3. Add or update the project's block in `work.html`, following the blocks already there. Keep the site's design rules (see `HANDOVER.md`).
4. Check the page at phone and desktop sizes, then ship it the usual way.
