// Which Supabase project this app talks to. This is the only file to change when you connect it.
//
// NEVER put a "service_role" or "sb_secret_..." key here, or anywhere else in this repository.
// Everything in this folder is public. The publishable key is meant to be: on its own it opens
// nothing, because the rules in supabase/crm.sql decide what each signed-in person can reach.
//
// Supabase dashboard > Project settings > API keys, and > Data API for the address.
export const SUPABASE_URL = "https://drberfvgqsrlrarzzolx.supabase.co";
export const SUPABASE_KEY = "sb_publishable_lnfToMMoFeTi5cxt1CoVkA_WJ5zdsj9"; // starts with sb_publishable_

// What money is shown in: a three-letter currency code, such as "USD", "EUR" or "GBP".
// It only changes how amounts look. Set it before the first amount is typed in.
export const CURRENCY = "USD";

// The app also uses this address to narrow its content security policy: index.html allows
// *.supabase.co, and db.js cuts that down to this one project before anything is sent.
// If the project ever moves to a custom domain, change connect-src in index.html as well.
