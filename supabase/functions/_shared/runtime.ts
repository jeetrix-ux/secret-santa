// Deno-only wiring: Postgres (postgres.js), Gmail SMTP (nodemailer), secrets.
// Secrets (supabase secrets set ...): ASSIGNMENT_KEY, CREATE_PASSCODE, SITE_URL,
// GMAIL_USER, GMAIL_APP_PASSWORD, CRON_SECRET. SUPABASE_DB_URL is provided.

import postgres from "npm:postgres@3.4.5";
import nodemailer from "npm:nodemailer@6.9.16";
import type { Db, Mailer } from "./db.ts";
import { importKeys } from "./crypto.ts";
import { createApi } from "./handler.ts";

function env(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`missing secret ${name}`);
  return v;
}

// deno-lint-ignore no-explicit-any
function adapt(sql: any): Db {
  return {
    query: async (text, params = []) => [...(await sql.unsafe(text, params as never[]))],
    // deno-lint-ignore no-explicit-any
    tx: (fn) => sql.begin((t: any) => fn(adapt(t))),
  };
}

let cached: Promise<ReturnType<typeof createApi>> | null = null;

export function getApi() {
  cached ??= (async () => {
    const sql = postgres(env("SUPABASE_DB_URL"), { prepare: false, max: 3, idle_timeout: 20 });
    const user = env("GMAIL_USER");
    const transport = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user, pass: env("GMAIL_APP_PASSWORD").replace(/\s+/g, "") },
    });
    const mailer: Mailer = {
      async send(m) {
        await transport.sendMail({ from: { name: "Secret Santa 🎅", address: user }, ...m });
      },
    };
    return createApi({
      db: adapt(sql),
      mailer,
      keys: await importKeys(env("ASSIGNMENT_KEY")),
      siteUrl: env("SITE_URL"),
      createPasscode: env("CREATE_PASSCODE"),
      // deno-lint-ignore no-explicit-any
      defer: (work) => (globalThis as any).EdgeRuntime?.waitUntil?.(work) ?? work,
    });
  })();
  return cached;
}

export const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type, authorization, apikey, x-client-info",
  "access-control-max-age": "86400",
};

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
