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

## Worth knowing

- On the free plan Supabase may pause a project that goes quiet for a week (it emails first, and you can restore it), and you cannot download backups. For real client and payment records, the paid plan is worth it.
- Running `crm.sql` again is safe, including after changes to it. It replaces its own rules and never removes data.
- Someone who adds a client keeps seeing it after an owner passes it to somebody else. To change that, edit `private.is_my_client` and the two `clients` policies that mention `created_by, assigned_to`.
- Only owners set the quote, monthly amount and commission. Letting sales set amounts takes a new policy on `client_money` and also a guard, or they could set their own commission.

## Tests

They need Docker, Node and, for the second, Playwright. They start their own throwaway Supabase and refuse to run against a real one.

```
supabase/tests/stack.sh           # start it and load crm.sql twice
node supabase/tests/access.mjs    # who can do what, on every table
node supabase/tests/ui.mjs shots  # the app in a browser, as each role
supabase/tests/stack.sh stop
```
