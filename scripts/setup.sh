#!/usr/bin/env bash
# One-time backend setup. Run from the repo root:  bash scripts/setup.sh <project-ref>
# Asks for the bot Gmail + app password + organiser passcode (input hidden),
# generates ASSIGNMENT_KEY and CRON_SECRET without printing them, pushes the
# schema, deploys the functions and prints the SQL that schedules the daily job.
set -euo pipefail

REF="${1:?usage: bash scripts/setup.sh <supabase-project-ref>}"
SITE_URL="${SITE_URL:-https://jeetrix-ux.github.io/secret-santa}"
SB="npx --yes supabase@latest"

echo "== Linking project $REF (you may be asked to log in / for the DB password)"
$SB link --project-ref "$REF"

read -rp  "Bot Gmail address: " GMAIL_USER
read -rsp "Bot Gmail app password (16 letters, input hidden): " GMAIL_APP_PASSWORD; echo
read -rsp "Organiser passcode for creating events (input hidden): " CREATE_PASSCODE; echo

gen() { node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"; }
ENVFILE="$(mktemp)"
trap 'rm -f "$ENVFILE"' EXIT
{
  echo "GMAIL_USER=$GMAIL_USER"
  echo "GMAIL_APP_PASSWORD=$GMAIL_APP_PASSWORD"
  echo "CREATE_PASSCODE=$CREATE_PASSCODE"
  echo "SITE_URL=$SITE_URL"
  echo "ASSIGNMENT_KEY=$(gen)"
  echo "CRON_SECRET=$(gen)"
} > "$ENVFILE"

echo "== Setting secrets (values are not shown)"
$SB secrets set --env-file "$ENVFILE" >/dev/null
CRON_SECRET="$(grep ^CRON_SECRET= "$ENVFILE" | cut -d= -f2-)"

echo "== Pushing database schema"
$SB db push

echo "== Deploying functions"
$SB functions deploy api --no-verify-jwt
$SB functions deploy cron --no-verify-jwt
$SB functions deploy mailtest --no-verify-jwt

SQL="scripts/.schedule-cron.local.sql"
cat > "$SQL" <<SQL
-- Paste into Supabase dashboard > SQL Editor and run once.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('santa-daily') where exists (select 1 from cron.job where jobname = 'santa-daily');
select cron.schedule(
  'santa-daily',
  '30 4 * * *', -- 10:00 IST every day
  \$\$ select net.http_post(
       url := 'https://$REF.supabase.co/functions/v1/cron',
       headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', '$CRON_SECRET'),
       body := '{}'::jsonb) \$\$
);
SQL

cat <<DONE

== Done.
API URL:   https://$REF.supabase.co/functions/v1/api
Next:
 1. Test email:  curl -s -X POST https://$REF.supabase.co/functions/v1/mailtest \\
                   -H "x-cron-secret: <see $SQL>" -d '{"to":"you@example.com"}'
 2. Run the SQL in $SQL (git-ignored) in the dashboard's SQL editor.
 3. GitHub repo > Settings > Secrets and variables > Actions > Variables:
    VITE_API_URL = https://$REF.supabase.co/functions/v1/api
DONE
