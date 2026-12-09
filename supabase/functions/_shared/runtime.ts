// Deno-only wiring: Postgres (postgres.js) + secrets.
// Optional secrets: ASSIGNMENT_KEY (else derived from SUPABASE_SERVICE_ROLE_KEY),
// SITE_URL (else the GitHub Pages URL).
// SUPABASE_DB_URL is provided by the platform.

import postgres from "npm:postgres@3.4.5";
import type { Db } from "./db.ts";
import { b64urlEncode, importKeys } from "./crypto.ts";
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

/**
 * ASSIGNMENT_KEY if set; otherwise derived from the platform's service-role
 * key, so a deploy needs no manual secrets. (Rotating that key would make
 * existing pairings unreadable, so set ASSIGNMENT_KEY before rotating.)
 */
async function assignmentKey(): Promise<string> {
  const explicit = Deno.env.get("ASSIGNMENT_KEY");
  if (explicit) return explicit;
  const base = env("SUPABASE_SERVICE_ROLE_KEY");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`secret-santa/assignment-key/v1:${base}`));
  return b64urlEncode(new Uint8Array(digest));
}

export function getApi() {
  cached ??= (async () => {
    const sql = postgres(env("SUPABASE_DB_URL"), { prepare: false, max: 3, idle_timeout: 20 });
    return createApi({
      db: adapt(sql),
      keys: await importKeys(await assignmentKey()),
      siteUrl: Deno.env.get("SITE_URL") ?? "https://jeetrix-ux.github.io/secret-santa",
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
