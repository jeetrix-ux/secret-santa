// Deno-only wiring: Postgres (postgres.js) + secrets.
// Secrets (supabase secrets set ...): ASSIGNMENT_KEY, SITE_URL.
// SUPABASE_DB_URL is provided by the platform.

import postgres from "npm:postgres@3.4.5";
import type { Db } from "./db.ts";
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
    return createApi({
      db: adapt(sql),
      keys: await importKeys(env("ASSIGNMENT_KEY")),
      siteUrl: env("SITE_URL"),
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
