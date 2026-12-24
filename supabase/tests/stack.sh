#!/usr/bin/env bash
# Starts a throwaway local Supabase (needs Docker and Node), loads crm.sql twice to prove it can
# be run again, and writes the local address and keys to $CRM_STACK/env.
#   supabase/tests/stack.sh          start and load
#   supabase/tests/stack.sh stop     stop and delete it
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
dir=${CRM_STACK:-${TMPDIR:-/tmp}/teleios-crm-stack}
cli=(npx --yes supabase@3.7.0)
export SUPABASE_TELEMETRY_DISABLED=1

if [ "${1:-}" = stop ]; then "${cli[@]}" stop --no-backup --workdir "$dir"; exit; fi

mkdir -p "$dir/supabase/templates"
cat > "$dir/supabase/templates/link.html" <<'HTML'
<p><a href="{{ .ConfirmationURL }}">Log in</a></p><p>Code: {{ .Token }}</p>
HTML
# The same settings the README asks for, and new tables NOT exposed by default, which is the
# stricter of the two defaults a new hosted project can have.
cat > "$dir/supabase/config.toml" <<'TOML'
project_id = "teleios-crm-test"
[api]
auto_expose_new_tables = false
[db]
major_version = 17
[auth]
enable_signup = false
minimum_password_length = 10
site_url = "https://teleiostech.co/app/"
additional_redirect_urls = ["https://teleiostech.co/app/"]
[auth.rate_limit]
email_sent = 1000
sign_in_sign_ups = 1000
token_refresh = 1000
token_verifications = 1000
[auth.email]
enabled = true
enable_confirmations = true
secure_password_change = true
max_frequency = "1s"
[auth.email.template.magic_link]
subject = "Log in"
content_path = "./supabase/templates/link.html"
TOML
"${cli[@]}" start --workdir "$dir" -x realtime,storage-api,imgproxy,studio,edge-runtime,logflare,vector,supavisor,postgres-meta >/dev/null
sql() { docker exec -i supabase_db_teleios-crm-test psql -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
sql < "$here/../crm.sql" >/dev/null
sql < "$here/../crm.sql" >/dev/null
# Test only: lets the tests look at the truth behind the rules with the local admin key.
sql -c 'grant all on all tables in schema public, private to service_role'
"${cli[@]}" status --workdir "$dir" -o env > "$dir/env" 2>/dev/null
echo "Local Supabase is up and crm.sql loaded twice. Keys are in $dir/env"
