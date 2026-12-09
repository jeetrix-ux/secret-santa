# Secret Santa · 54 Bikinis

A Secret Santa site for the 54 Bikinis group. It runs on GitHub Pages with a free Supabase database. There's no email: everything happens on the site.

- **Create the event.** The organiser lists the names (the 54 Bikinis roster is prefilled) and picks their own PIN.
- **Join.** The organiser posts one group link in the chat. Each person taps their own name and sets a 4 to 8 digit PIN. Five wrong PINs lock that name for 15 minutes, and the organiser can reset a forgotten PIN (the person is told when they come back).
- **Draw.** The draw is one random loop, so nobody draws themselves and no two people simply swap. Each match lands in that person's **inbox on the site**.
- **Secrecy.** Nobody, including the organiser, can see who got whom until the reveal. Pairings and inbox text are AES-GCM-encrypted at rest, and no API response contains them.
- **Wishlists** take links, prices, notes and how much you want each thing. Your Santa gets an inbox nudge when you change yours.
- **Anonymous chat** works both ways: with your giftee, and with your own Santa.
- **Shopping progress.** Each person ticks "gift bought", and the organiser sees a progress bar.
- **Reminders.** Anyone who hasn't bought yet gets a reminder in their inbox N days before the exchange.
- **Reveal.** It opens at a set time, or the organiser can reveal early. It's a chain you click through one Santa at a time.
- **Organiser tools:** rename, add or remove people after the draw (only one person's match changes), reset a PIN, edit the event, delete the event.

## Layout

| Path | What |
| --- | --- |
| `supabase/functions/_shared/handler.ts` | All API logic (runtime-free) |
| `supabase/functions/_shared/draw.ts` | Draw and splice algorithms |
| `supabase/functions/_shared/crypto.ts` | Tokens, PIN hashing (PBKDF2), AES-GCM, chat thread ids |
| `supabase/functions/_shared/notices.ts` | Inbox message texts |
| `supabase/functions/api` | Deno entry point (postgres.js) |
| `supabase/migrations/` | Schema (RLS on, no policies) |
| `web/` | Vite + React site (HashRouter, so it works on Pages) |
| `tests/` | Vitest: draw properties + full API flows on PGlite |

## Try it locally (no backend)

```bash
npm install && npx vitest run          # 16 tests
cd web && npm install && npm run dev   # VITE_API_URL unset = test mode
```

Test mode runs the real API inside the browser on PGlite, so all data stays in that one browser. To act as different people, sign out and pick another name.

## Going live

1. Create a free Supabase project and copy its project ref.
2. Run `bash scripts/setup.sh <project-ref>`. It generates the encryption key without printing it, pushes the schema and deploys the API.
3. In the GitHub repo, set the Actions variable `VITE_API_URL` to `https://<ref>.supabase.co/functions/v1/api`, and set Pages to deploy from GitHub Actions.

Free Supabase projects pause after a week with no visits. Normal group use keeps it awake. If it does pause, restore it from the dashboard.
