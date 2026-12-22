# Setting up the CRM's database

About 20 minutes, once, in the [Supabase dashboard](https://supabase.com/dashboard).

1. **Make a project.** Pick the region nearest the team. Keep the database password somewhere safe. The app never needs it.
2. **Run the SQL.** SQL Editor, New query, paste all of `crm.sql`, Run. The last block does nothing yet.
3. **Turn off public sign-ups.** Authentication, Sign In / Providers: switch off **Allow new users to sign up**. Leave the Email provider on. In its settings, set the minimum password length to 10.
4. **Set the addresses.** Authentication, URL Configuration: Site URL `https://teleiostech.co/app/`, and add the same address under Redirect URLs.
5. **Create the three logins.** Authentication, Users, Add user, Create new user. Type the email and a temporary password, and tick **Auto Confirm User**. Give each person their password in person or by phone. They can change it in the app under account.
6. **Make them owners.** Copy the block marked OWNERS at the end of `crm.sql` into a new query, put in the three real email addresses, Run. The table that appears should say `owner` beside all three. Do this in the editor only: this repository is published with the website, so real addresses must not be saved here.
7. **Connect the app.** Copy the project URL and the **publishable** key (`sb_publishable_...`, under Project Settings, API Keys) into `app/config.js`. Never the secret or `service_role` key.

## Adding someone later

Step 5 again. They log in, see "waiting for an owner to give you access", and an owner picks their role on the team screen.
When someone leaves, switch off their access on the team screen. That works at once. Don't delete their login: their name is on the clients they added, and Supabase will refuse.

## Emailed links

Passwords work from the start. Emailed links need one more thing. Supabase's built-in sender only delivers to people who are members of your Supabase organisation, and only 2 emails an hour for the whole project, on every plan ([docs](https://supabase.com/docs/guides/auth/auth-smtp)).

To send links to anyone else, connect an email service under Authentication, Emails, SMTP Settings. Resend, Postmark and Amazon SES are among those that work, and you will need to prove you own teleiostech.co by adding DNS records they give you. The limit then starts at 30 an hour and can be raised.

Once that is connected, also add `{{ .Token }}` to the **Magic link or OTP** email template. On an iPhone, a link opens in Safari, not in the app on the home screen, so the app also accepts a typed code. New projects on the free plan cannot edit templates until an email service is connected. Until then, iPhone home screen users should log in with a password.

## The free plan: pausing and backups

**Pausing.** Supabase can pause a free project after about a week with little activity. It emails a warning first; opening the project in the dashboard or using the app is enough to stop it. If it does get paused, the app says it can't reach the server and nothing is lost. To bring it back, open the dashboard, pick the project, press **Resume project** and confirm. You have a year to do that. Paid projects are not paused.

**Backups.** Free projects have no backups you can download, so take your own copy, say once a month, and keep it somewhere private: it holds every client's details.

- In the dashboard: Table Editor, open a table, and export it as CSV. Do this for `clients`, `client_notes`, `client_tech`, `tech_notes`, `client_money`, `payments`, `activity` and `profiles`.
- Or all of it in one file, from a computer with PostgreSQL 17 or later installed. Press Connect at the top of the project, copy the session pooler connection string, put your database password in it, and run:

```
pg_dump "CONNECTION-STRING" --schema=public --schema=private --no-owner -f crm-backup.sql
```

Neither includes the logins themselves. Never save a copy in this repository: everything in it is published with the website.

## Worth knowing

- Running `crm.sql` again is safe, including after changes to it. It replaces its own rules and never removes data.
- A salesperson sees the clients assigned to them. When an owner passes a client to somebody else, the first person stops seeing it, even if they added it. "Added by" stays on the record for good.
- Sales set the quote and monthly amount on their own clients. Only owners set the commission. The tech team reads a client's notes, so keep prices in the money section.

## Tests

They need Docker, Node and, for the second, Playwright. They start their own throwaway Supabase and refuse to run against a real one.

```
supabase/tests/stack.sh           # start it and load crm.sql twice
node supabase/tests/access.mjs    # who can do what, on every table
node supabase/tests/ui.mjs shots  # the app in a browser, as each role
supabase/tests/stack.sh stop
```
