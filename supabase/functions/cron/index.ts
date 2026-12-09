// Called daily by pg_cron (see scripts/schedule-cron.sql): reminders + auto-reveal.

import { getApi, json } from "../_shared/runtime.ts";

Deno.serve(async (req) => {
  const secret = Deno.env.get("CRON_SECRET");
  if (!secret || req.headers.get("x-cron-secret") !== secret) return json(401, { error: "nope" });
  try {
    const api = await getApi();
    return json(200, await api.cron());
  } catch (e) {
    console.error("cron", e);
    return json(500, { error: String(e) });
  }
});
