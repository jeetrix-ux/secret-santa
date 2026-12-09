import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { createApi } from "../supabase/functions/_shared/handler.ts";
import type { Db, Mail } from "../supabase/functions/_shared/db.ts";
import { generateKeyB64, importKeys } from "../supabase/functions/_shared/crypto.ts";

const MIGRATION = readFileSync(new URL("../supabase/migrations/20261209000000_init.sql", import.meta.url), "utf8");
const SITE = "https://example.test/santa";

function adapt(q: { query: (t: string, p?: unknown[]) => Promise<{ rows: unknown[] }> }): Db {
  return {
    query: async <T>(t: string, p?: unknown[]) => (await q.query(t, p)).rows as T[],
    tx: () => {
      throw new Error("nested tx");
    },
  };
}

async function setup(clock = { ms: Date.parse("2026-12-10T06:00:00Z") }) {
  const pg = new PGlite();
  await pg.exec(MIGRATION);
  const db: Db = {
    ...adapt(pg),
    tx: (fn) => pg.transaction((t) => fn(adapt(t))),
  };
  const mails: Mail[] = [];
  let failFor: string | null = null;
  const api = createApi({
    db,
    mailer: {
      send: async (m) => {
        if (failFor && m.to === failFor) throw new Error("smtp down");
        mails.push(m);
      },
    },
    keys: await importKeys(generateKeyB64()),
    siteUrl: SITE,
    createPasscode: "hohoho",
    now: () => new Date(clock.ms),
  });
  return { api, mails, pg, clock, failNext: (to: string | null) => (failFor = to) };
}

const people = [
  { name: "Abiram", email: "abiram@x.test" },
  { name: "Steve", email: "steve@x.test" },
  { name: "Pranav", email: "pranav@x.test" },
  { name: "Noel", email: "noel@x.test" },
];

const tokenIn = (m: Mail) => m.text.match(/#\/p\/([A-Za-z0-9_-]+)/)?.[1];
const adminTokenIn = (m: Mail) => m.text.match(/#\/admin\/([A-Za-z0-9_-]+)/)?.[1];

async function createEvent(api: Awaited<ReturnType<typeof setup>>["api"]) {
  return (await api.handle("create", {
    passcode: "hohoho",
    event: { name: "54 Bikinis Xmas", exchangeDate: "2026-12-24", budget: "₹500", location: "Room 3131", message: "No socks." },
    organizer: { name: "Jeet", email: "Jeet@X.test" },
    participants: [...people, { name: "", email: "" }],
  })) as { eventId: string; adminToken: string };
}

async function expectStatus(p: Promise<unknown>, status: number) {
  await expect(p).rejects.toMatchObject({ status });
}

describe("create + admin", () => {
  let ctx: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => (ctx = await setup()));

  it("needs the passcode", async () => {
    await expectStatus(ctx.api.handle("create", { passcode: "nope" }), 403);
  });

  it("validates people", async () => {
    const base = { passcode: "hohoho", event: { name: "X", exchangeDate: "2026-12-24" }, organizer: { name: "J", email: "j@x.test" } };
    await expectStatus(ctx.api.handle("create", { ...base, participants: [{ name: "A", email: "a@x.test" }] }), 400);
    await expectStatus(ctx.api.handle("create", { ...base, participants: [{ name: "A", email: "J@x.test" }, { name: "B", email: "b@x.test" }] }), 400);
    await expectStatus(ctx.api.handle("create", { ...base, participants: [{ name: "A", email: "nope" }, { name: "B", email: "b@x.test" }] }), 400);
  });

  it("creates, mails the organiser link and never shows pairings", async () => {
    const { adminToken } = await createEvent(ctx.api);
    expect(ctx.mails).toHaveLength(1);
    expect(ctx.mails[0].to).toBe("jeet@x.test");
    expect(adminTokenIn(ctx.mails[0])).toBe(adminToken);

    await ctx.api.handle("admin.draw", { adminToken });
    const view = (await ctx.api.handle("admin.get", { adminToken })) as { participants: unknown[] };
    expect(view.participants).toHaveLength(5);
    const json = JSON.stringify(view);
    expect(json).not.toMatch(/giftee|santa"|assignment/i);
    // The only participant link exposed is the organiser's own.
    const links = json.match(/#\/p\/[A-Za-z0-9_-]+/g) ?? [];
    expect(links).toHaveLength(1);
  });

  it("rejects a wrong admin or participant token", async () => {
    await createEvent(ctx.api);
    await expectStatus(ctx.api.handle("admin.get", { adminToken: "x".repeat(43) }), 404);
    await expectStatus(ctx.api.handle("me", { token: "y".repeat(43) }), 404);
    await expectStatus(ctx.api.handle("me", { token: "<script>" }), 404);
  });
});

describe("full flow", () => {
  it("invite, wishlist, draw, chat, reminders, add/remove, reveal", async () => {
    const ctx = await setup();
    const { api, mails } = ctx;
    const { eventId, adminToken } = await createEvent(api);

    // Invites before the draw; people can start wishlists.
    const inv = (await api.handle("admin.invite", { adminToken })) as { sent: number };
    expect(inv.sent).toBe(5);
    const tokens = new Map<string, string>(); // email -> token
    for (const m of mails.slice(1)) tokens.set(m.to, tokenIn(m)!);
    expect(tokens.size).toBe(5);

    const steveTok = tokens.get("steve@x.test")!;
    await expectStatus(api.handle("wishlist.save", { token: steveTok, item: { title: "Hack", url: "javascript:alert(1)" } }), 400);
    const saved = (await api.handle("wishlist.save", { token: steveTok, item: { title: "Hoodie", url: "amazon.in/hoodie", price: "₹900", priority: 1 } })) as { wishlist: { url: string }[] };
    expect(saved.wishlist[0].url).toBe("https://amazon.in/hoodie");
    await expectStatus(api.handle("bought", { token: steveTok, value: true }), 409);

    // Draw.
    mails.length = 0;
    const drawn = (await api.handle("admin.draw", { adminToken })) as { sent: number };
    expect(drawn.sent).toBe(5);
    await expectStatus(api.handle("admin.draw", { adminToken }), 409);
    expect(mails.every((m) => tokens.get(m.to) === tokenIn(m))).toBe(true); // same links as invites

    const mapping = async () => {
      const m = new Map<string, string>();
      for (const [, tok] of tokens) {
        const r = (await api.handle("me", { token: tok })) as { me: { name: string }; giftee: { name: string } };
        m.set(r.me.name, r.giftee.name);
      }
      return m;
    };
    const assertCycle = (m: Map<string, string>) => {
      let cur = [...m.keys()][0];
      const seen = new Set<string>();
      for (let i = 0; i < m.size; i++) {
        seen.add(cur);
        expect(m.get(cur)).not.toBe(cur);
        cur = m.get(cur)!;
      }
      expect(seen.size).toBe(m.size);
      expect(cur).toBe([...m.keys()][0]);
    };
    const pairs = await mapping();
    assertCycle(pairs);
    // Mail says the same giftee as the page.
    for (const m of mails) {
      const me = [...tokens].find(([, t]) => t === tokenIn(m))!;
      const r = (await api.handle("me", { token: me[1] })) as { giftee: { name: string } };
      expect(m.text).toContain(`Secret Santa for: ${r.giftee.name}`);
    }

    // Steve's Santa sees Steve's wishlist.
    const steveSanta = [...pairs].find(([, r]) => r === "Steve")![0];
    const nameToEmail = new Map([["Jeet", "jeet@x.test"], ...people.map((p) => [p.name, p.email] as [string, string])]);
    const santaTok = tokens.get(nameToEmail.get(steveSanta)!)!;
    const santaView = (await api.handle("me", { token: santaTok })) as { giftee: { name: string; wishlist: { title: string }[] } };
    expect(santaView.giftee.wishlist[0].title).toBe("Hoodie");

    // Wishlist ping to Santa, once.
    mails.length = 0;
    await api.handle("wishlist.save", { token: steveTok, item: { title: "Socks (jk)" } });
    await api.handle("wishlist.save", { token: steveTok, item: { title: "Book" } });
    expect(mails.filter((m) => m.subject.includes("updated their wishlist"))).toHaveLength(1);
    expect(mails[0].to).toBe(nameToEmail.get(steveSanta));

    // Anonymous chat.
    mails.length = 0;
    const sent = (await api.handle("chat.send", { token: santaTok, to: "giftee", body: "What size hoodie?" })) as { thread: unknown[] };
    expect(sent.thread).toHaveLength(1);
    await api.handle("chat.send", { token: santaTok, to: "giftee", body: "Colour?" });
    expect(mails).toHaveLength(1); // throttled
    expect(mails[0].to).toBe("steve@x.test");
    expect(mails[0].text).not.toContain(steveSanta);
    const steveView = (await api.handle("me", { token: steveTok })) as { fromSanta: { mine: boolean; body: string }[] };
    expect(steveView.fromSanta.map((x) => [x.mine, x.body])).toEqual([[false, "What size hoodie?"], [false, "Colour?"]]);
    expect(JSON.stringify(steveView)).not.toContain(`"${steveSanta}"`);
    mails.length = 0;
    await api.handle("chat.send", { token: steveTok, to: "santa", body: "L, black" });
    expect(mails[0].to).toBe(nameToEmail.get(steveSanta));
    expect(mails[0].subject).toContain("Steve replied");
    const santaThread = (await api.handle("me", { token: santaTok })) as { toGiftee: { mine: boolean; body: string }[] };
    expect(santaThread.toGiftee.map((x) => x.mine)).toEqual([true, true, false]);

    // Bought + reminder 2 days before (reminder window is 3 days).
    await api.handle("bought", { token: steveTok, value: true });
    mails.length = 0;
    ctx.clock.ms = Date.parse("2026-12-22T05:00:00Z");
    expect(await api.cron()).toEqual({ reminders: 4, reveals: 0 });
    expect(mails.some((m) => m.to === "steve@x.test")).toBe(false);
    expect(await api.cron()).toEqual({ reminders: 0, reveals: 0 });

    // Add someone after the draw.
    mails.length = 0;
    await api.handle("admin.addParticipant", { adminToken, name: "Tarun", email: "tarun@x.test" });
    expect(mails).toHaveLength(2);
    expect(mails.filter((m) => m.subject.includes("changed"))).toHaveLength(1);
    tokens.set("tarun@x.test", tokenIn(mails.find((m) => m.to === "tarun@x.test")!)!);
    nameToEmail.set("Tarun", "tarun@x.test");
    assertCycle(await mapping());

    // Remove someone (not the organiser).
    const view = (await api.handle("admin.get", { adminToken })) as { participants: { id: string; name: string; isOrganizer: boolean }[] };
    const jeetId = view.participants.find((p) => p.isOrganizer)!.id;
    await expectStatus(api.handle("admin.removeParticipant", { adminToken, participantId: jeetId }), 400);
    const noel = view.participants.find((p) => p.name === "Noel")!;
    mails.length = 0;
    await api.handle("admin.removeParticipant", { adminToken, participantId: noel.id });
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toContain("changed");
    tokens.delete("noel@x.test");
    assertCycle(await mapping());

    // Change an email: old link dies, old address is warned, new address gets the match.
    const pranav = view.participants.find((p) => p.name === "Pranav")!;
    const oldTok = tokens.get("pranav@x.test")!;
    mails.length = 0;
    await api.handle("admin.editParticipant", { adminToken, participantId: pranav.id, email: "krishna@x.test" });
    await expectStatus(api.handle("me", { token: oldTok }), 404);
    expect(mails.map((m) => m.to).sort()).toEqual(["krishna@x.test", "pranav@x.test"]);
    tokens.delete("pranav@x.test");
    tokens.set("krishna@x.test", tokenIn(mails.find((m) => m.to === "krishna@x.test")!)!);

    // Reveal locked, then admin reveals.
    const locked = (await api.handle("reveal", { eventId })) as { locked: boolean };
    expect(locked.locked).toBe(true);
    const final = await mapping();
    mails.length = 0;
    await api.handle("admin.reveal", { adminToken });
    expect(mails).toHaveLength(5);
    const rev = (await api.handle("reveal", { eventId })) as { chain: { santa: string; giftee: string }[] };
    expect(rev.chain).toHaveLength(5);
    for (const { santa, giftee } of rev.chain) expect(final.get(santa)).toBe(giftee);
    const steveRev = (await api.handle("me", { token: steveTok })) as { reveal: { mySanta: string } };
    expect(final.get(steveRev.reveal.mySanta)).toBe("Steve");
    await expectStatus(api.handle("admin.addParticipant", { adminToken, name: "Late", email: "late@x.test" }), 409);
  });

  it("auto-reveals at reveal time via cron", async () => {
    const ctx = await setup();
    const { adminToken, eventId } = await createEvent(ctx.api);
    await ctx.api.handle("admin.draw", { adminToken });
    ctx.clock.ms = Date.parse("2026-12-24T14:31:00Z"); // 20:01 IST on the day
    const r = await ctx.api.cron();
    expect(r.reveals).toBe(1);
    expect(((await ctx.api.handle("reveal", { eventId })) as { locked: boolean }).locked).toBe(false);
  });

  it("marks failed emails and lets the organiser resend", async () => {
    const ctx = await setup();
    const { adminToken } = await createEvent(ctx.api);
    ctx.failNext("noel@x.test");
    const r = (await ctx.api.handle("admin.draw", { adminToken })) as { sent: number; failed: number };
    expect(r).toEqual({ sent: 4, failed: 1 });
    let view = (await ctx.api.handle("admin.get", { adminToken })) as { participants: { id: string; name: string; emailStatus: string }[] };
    const noel = view.participants.find((p) => p.name === "Noel")!;
    expect(noel.emailStatus).toBe("failed");
    ctx.failNext(null);
    await ctx.api.handle("admin.resend", { adminToken, participantId: noel.id });
    view = (await ctx.api.handle("admin.get", { adminToken })) as typeof view;
    expect(view.participants.find((p) => p.name === "Noel")!.emailStatus).toBe("sent");
  });

  it("lost link re-mails existing links (and the admin link) without leaking", async () => {
    const ctx = await setup();
    const { adminToken } = await createEvent(ctx.api);
    ctx.mails.length = 0;
    expect(await ctx.api.handle("lost", { email: "nobody@x.test" })).toEqual({ ok: true });
    expect(ctx.mails).toHaveLength(0);
    await ctx.api.handle("lost", { email: "JEET@x.test" });
    expect(ctx.mails).toHaveLength(1);
    expect(adminTokenIn(ctx.mails[0])).toBe(adminToken);
    expect(tokenIn(ctx.mails[0])).toBeTruthy();
    await ctx.api.handle("lost", { email: "jeet@x.test" }); // throttled
    expect(ctx.mails).toHaveLength(1);
  });
});
