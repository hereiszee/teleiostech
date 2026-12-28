# Teleios Tech

The website for teleiostech.co. Plain HTML, CSS and JavaScript, with no build step.

Contact details live in `config.js`.

## The team's CRM

`app/` is a private client list for the team, at teleiostech.co/app/. Also plain files with no build step. It keeps its data in Supabase; `supabase/README.md` says how to set that up.

After changing any file in `app/`, change `VERSION` in `app/sw.js`, or phones that have it installed keep the old copy.

## Picking this work up

`HANDOVER.md` records the decisions, the rules for changing things safely, and what is still open.
