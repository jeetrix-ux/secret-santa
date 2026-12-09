# Secret Santa · 54 Bikinis

A Secret Santa site for the 54 Bikinis group. It runs on GitHub Pages, uses Supabase for storage and a Gmail bot account to send the emails.

- The organiser lists names and emails. The 54 Bikinis roster is prefilled.
- The draw is one random loop, so nobody draws themselves and no two people simply swap. Each person gets an email with their giftee and a private link.
- **Nobody, including the organiser, can see who got whom** until the reveal. Pairings are stored AES-GCM-encrypted, and no API response ever contains them.
- Wishlists can include links, prices, notes and how much you want each thing. Your Santa gets a nudge when you change yours.
- You can chat anonymously with your giftee and with your Santa. A new message triggers an email.
- Each person ticks "gift bought", and the organiser sees a progress bar.
- Anyone who hasn't bought yet gets an automatic reminder N days before the exchange.
- The reveal opens at a set time, or the organiser can reveal early. It is a click-through chain of who had whom.
- Organiser tools: send invites before the draw, resend, fix an email (the old address is told about it), add or remove people after the draw (only the people affected get a new match), and delete the event.
- "Lost your link?" re-sends your links to your own email.

## Layout

| Path | What |
| --- | --- |
| `supabase/functions/_shared/handler.ts` | All API logic (runtime-free) |
| `supabase/functions/_shared/draw.ts` | Draw and splice algorithms |
| `supabase/functions/_shared/crypto.ts` | Tokens, hashes, AES-GCM, chat thread ids |
| `supabase/functions/_shared/templates.ts` | Email HTML and text |
| `supabase/functions/{api,cron}` | Deno entry points (postgres.js + Gmail SMTP) |
| `supabase/migrations/` | Schema (RLS on, no policies) |
| `web/` | Vite + React site (HashRouter, so it works on Pages) |
| `tests/` | Vitest: draw properties + full API flows on PGlite |

## Run locally (no backend needed)

```bash
npm install && npx vitest run          # 16 tests
cd web && npm install && npm run dev   # VITE_API_URL unset = local mode
```

Local mode runs the real API in the browser on PGlite. "Sent" email lands in the test inbox at `#/mailbox`, and the local passcode is `hohoho`.

## Going live

1. Create a Gmail account for the bot. Turn on 2-step verification, then create an **app password** (Google Account > Security > App passwords).
2. Create a free Supabase project and copy its project ref.
3. Run `bash scripts/setup.sh <project-ref>`. It sets the secrets (it asks for the Gmail details and passcode with hidden input), pushes the schema and deploys the functions.
4. Send a test email with the `curl` it prints, then run the SQL it writes (`scripts/.schedule-cron.local.sql`) in the Supabase SQL editor. That schedules the daily reminder and reveal job.
5. In the GitHub repo, set the Actions variable `VITE_API_URL` to `https://<ref>.supabase.co/functions/v1/api` and enable Pages (source: GitHub Actions).

Limits: Gmail allows about 500 sends a day. Free Supabase projects pause after a week with no activity, but the daily job keeps the project awake. The first bot emails may land in spam.
