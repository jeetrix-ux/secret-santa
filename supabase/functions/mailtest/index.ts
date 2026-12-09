// Email spike: proves Gmail SMTP works from the deployed Edge Function.
// POST with header x-cron-secret and body {"to": "..."}; delete after setup.

import nodemailer from "npm:nodemailer@6.9.16";

Deno.serve(async (req) => {
  const secret = Deno.env.get("CRON_SECRET");
  if (!secret || req.headers.get("x-cron-secret") !== secret) return new Response("nope", { status: 401 });
  const { to } = await req.json();
  const user = Deno.env.get("GMAIL_USER")!;
  const t0 = Date.now();
  try {
    const transport = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user, pass: Deno.env.get("GMAIL_APP_PASSWORD")!.replace(/\s+/g, "") },
    });
    const info = await transport.sendMail({
      from: { name: "Secret Santa 🎅", address: user },
      to,
      subject: "Secret Santa bot: SMTP test",
      text: "If you can read this, the Edge Function can send mail. 🎄",
    });
    return Response.json({ ok: true, ms: Date.now() - t0, id: info.messageId });
  } catch (e) {
    return Response.json({ ok: false, ms: Date.now() - t0, error: String(e) }, { status: 500 });
  }
});
