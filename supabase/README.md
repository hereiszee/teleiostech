# Setting up the CRM's database

**Already set up before 24 December 2026? Run `crm.sql` once more, before the new app is published:** SQL Editor, New query, paste all of it, Run. Nothing is lost, and the app people have open keeps working (its history leaves out money until it updates). The new app cannot save client details or show history until it is done.

About 20 minutes, once, in the [Supabase dashboard](https://supabase.com/dashboard).

1. **Make a project.** Pick the region nearest the team. Keep the database password somewhere safe. The app never needs it.
2. **Run the SQL.** SQL Editor, New query, paste all of `crm.sql`, Run.
3. **Go through the [dashboard settings](#dashboard-settings) below**, all of them, before anyone has a login.
4. **Create the three logins.** Authentication, Users, Add user, Create new user. Type the email and a temporary password, and tick **Auto Confirm User**. Give each person their password in person or by phone. They can change it in the app under account.
5. **Make them owners.** Paste `owners.sql` into a new query, put in the three real email addresses, Run. The table that appears should say `owner` beside all three. Do this in the editor only: this repository is published with the website, so real addresses must not be saved here. It is run once. It refuses while a placeholder address is left in, and once there is an owner.
6. **Connect the app.** Copy the project URL and the **publishable** key (`sb_publishable_...`, under Project Settings, API Keys) into `app/config.js`. Never the secret or `service_role` key.

## Dashboard settings

Tick these off. The names are the ones the dashboard uses, though it does move them around.

- [ ] Authentication, Sign In / Providers: **Allow new users to sign up** is **off**.
- [ ] The same page: **Confirm email** is **on**.
- [ ] The same page, Email provider: enabled, **Minimum password length** is **10**, **Secure password change** is **on**.
- [ ] Authentication, URL Configuration: **Site URL** is `https://teleiostech.co/app/`.
- [ ] The same page, **Redirect URLs**: only `https://teleiostech.co/app/`. No wildcards, nothing else.

Two things to know. Checking new passwords against known leaks (**Leaked password protection**) needs a paid plan, so turn it on if you have one. The app does not ask for a second step at login (MFA) yet, so a good password matters.

## Adding someone later

Step 4 again. They log in, see "waiting for an owner to give you access", and an owner picks their role on the team screen.
When someone leaves, switch off their access on the team screen. That works at once. Don't delete their login: their name is on the clients they added, and Supabase will refuse. It also refuses to delete the last owner.

## Emailed links

A link logs you in only in the browser that asked for it, so ask for it from the app's own log in screen. **Invite user**, **Send magic link** and **Send password recovery** in the dashboard send a kind the app ignores on purpose: a login carried in a link could be anybody's.

Passwords work from the start. Emailed links need one more thing. Supabase's built-in sender only delivers to people who are members of your Supabase organisation, and only 2 emails an hour for the whole project, on every plan ([docs](https://supabase.com/docs/guides/auth/auth-smtp)).

To send links to anyone else, connect an email service under Authentication, Emails, SMTP Settings. Resend, Postmark and Amazon SES are among those that work, and you will need to prove you own teleiostech.co by adding DNS records they give you. The limit then starts at 30 an hour and can be raised.

Once that is connected, also add `{{ .Token }}` to the **Magic link or OTP** email template. On an iPhone, a link opens in Safari, which cannot log in the app on the home screen, so the app also accepts a typed code. New projects on the free plan cannot edit templates until an email service is connected. Until then, iPhone home screen users should log in with a password.

## The free plan: pausing and backups

**Pausing.** Supabase can pause a free project after about a week with little activity. It emails a warning first; opening the project in the dashboard or using the app is enough to stop it. If it does get paused, the app says it can't reach the server and nothing is lost. To bring it back, open the dashboard, pick the project, press **Resume project** and confirm. You have a year to do that. Paid projects are not paused.

**Backups.** Free projects have no backups you can download, so take your own copy, say once a month, and keep it somewhere private: it holds every client's details.

- In the dashboard: Table Editor, open a table, and export it as CSV. Do this for `clients`, `client_notes`, `client_tech`, `tech_notes`, `client_money`, `payments`, `history` and `profiles`.
- Or all of it in one file, from a computer with PostgreSQL 17 or later installed. Press Connect at the top of the project, copy the session pooler connection string, put your database password in it, and run:

```
pg_dump "CONNECTION-STRING" --schema=public --schema=private --no-owner -f crm-backup.sql
```

Neither includes the logins themselves. Never save a copy in this repository: everything in it is published with the website.

## Worth knowing

- Running `crm.sql` again is safe, including after changes to it. It replaces its own rules, never removes data and never gives anyone a role.
- A salesperson sees the clients assigned to them. When an owner passes a client to somebody else, the first person stops seeing it, even if they added it. "Added by" stays on the record for good.
- Sales set the quote and monthly amount on their own clients. Only owners set the commission. The tech team reads a client's notes, so keep prices in the money section.
- Payments and amounts do not move a client up the list. The tech team sees that order, and could tell from it that money had come in.
- `client_money`, `payments` and `history` are views. What is behind the money ones is in the `private` schema, where a tech login cannot even measure how long it takes to look. To change something by hand, use the views.
- Two people can have the same client open. Whoever saves second is told that it changed in the meantime, and nothing is overwritten.
- Sales see the names of people on their own clients, and nobody else's.

## Tests

They need Docker, Node and, for the second, Playwright. They start their own throwaway Supabase and refuse to run against a real one.

```
supabase/tests/stack.sh           # start it and load crm.sql twice
node supabase/tests/access.mjs    # who can do what, on every table
node supabase/tests/ui.mjs shots  # the app in a browser, as each role
ONLY=amounts node supabase/tests/ui.mjs   # one part of it: see the list at the end of the file
supabase/tests/stack.sh stop
```
