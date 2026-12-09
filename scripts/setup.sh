#!/usr/bin/env bash
# One-time backend setup. Run from the repo root:  bash scripts/setup.sh <project-ref>
# Generates ASSIGNMENT_KEY without printing it, pushes the schema and deploys
# the API function. No email account or scheduled job is needed.
set -euo pipefail

REF="${1:?usage: bash scripts/setup.sh <supabase-project-ref>}"
SITE_URL="${SITE_URL:-https://jeetrix-ux.github.io/secret-santa}"
SB="npx --yes supabase@latest"

echo "== Linking project $REF (you may be asked to log in and for the database password)"
$SB link --project-ref "$REF"

KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))")"
echo "== Setting secrets (values are not shown)"
$SB secrets set "ASSIGNMENT_KEY=$KEY" "SITE_URL=$SITE_URL" >/dev/null
unset KEY

echo "== Pushing database schema"
$SB db push

echo "== Deploying the API"
$SB functions deploy api --no-verify-jwt

cat <<DONE

== Done. API URL: https://$REF.supabase.co/functions/v1/api
Last step: GitHub repo > Settings > Secrets and variables > Actions > Variables
  VITE_API_URL = https://$REF.supabase.co/functions/v1/api
DONE
