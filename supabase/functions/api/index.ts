// POST { action, ...params } -> JSON. Deployed with verify_jwt = false: the
// browser calls it with no key; every action authenticates by its own token.

import { ApiError } from "../_shared/handler.ts";
import { CORS, getApi, json } from "../_shared/runtime.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json(405, { error: "POST only" });
  let body: Record<string, unknown>;
  try {
    const text = await req.text();
    if (text.length > 64_000) return json(413, { error: "too big" });
    body = JSON.parse(text);
  } catch {
    return json(400, { error: "bad JSON" });
  }
  const action = typeof body?.action === "string" ? body.action : "";
  try {
    const api = await getApi();
    return json(200, await api.handle(action, body));
  } catch (e) {
    if (e instanceof ApiError) return json(e.status, { error: e.message });
    console.error(action, e);
    return json(500, { error: "something went wrong at the North Pole" });
  }
});
