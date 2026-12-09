import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { createApi } from "../supabase/functions/_shared/handler.ts";
import type { Db } from "../supabase/functions/_shared/db.ts";
import { generateKeyB64, hashPin, importKeys, verifyPin } from "../supabase/functions/_shared/crypto.ts";

const MIGRATION = readFileSync(new URL("../supabase/migrations/20261209000000_init.sql", import.meta.url), "utf8");

type Q = { query: (t: string, p?: unknown[]) => Promise<{ rows: unknown[] }> };
const adapt = (q: Q): Db => ({
  query: async <T>(t: string, p?: unknown[]) => (await q.query(t, p)).rows as T[],
  tx: () => {
    throw new Error("nested tx");
  },
});

async function setup() {
  const pg = new PGlite();
  await pg.exec(MIGRATION);
  const clock = { ms: Date.parse("2026-12-10T06:00:00Z") };
  const db: Db = { ...adapt(pg), tx: (fn) => pg.transaction((t) => fn(adapt(t))) };
  const api = createApi({ db, keys: await importKeys(generateKeyB64()), siteUrl: "https://x.test/santa", now: () => new Date(clock.ms) });
  const call = <T = any>(action: string, body: Record<string, unknown> = {}) => api.handle(action, body) as Promise<T>;
  return { api, call, pg, clock };
}

type Ctx = Awaited<ReturnType<typeof setup>>;
const NAMES = ["Abiram", "Steve", "Pranav", "Noel"];

async function createEvent(ctx: Ctx) {
  return await ctx.call<{ eventId: string; adminToken: string; joinCode: string; session: string }>("create", {
    event: { name: "54 Bikinis Xmas", exchangeDate: "2026-12-24", budget: "₹500", location: "Room 3131", message: "No socks." },
    organizer: { name: "Jeet", pin: "1234" },
    participants: [...NAMES, "", "  "],
  });
}

async function joinAll(ctx: Ctx, code: string) {
  const { people } = await ctx.call<{ people: { id: string; name: string; joined: boolean }[] }>("join.get", { code });
  const sessions = new Map<string, string>();
  for (const p of people.filter((x) => !x.joined)) {
    const { session } = await ctx.call("join.claim", { code, participantId: p.id, pin: "0000" });
    sessions.set(p.name, session);
  }
  return { people, sessions };
}

async function rejects(p: Promise<unknown>, status: number) {
  await expect(p).rejects.toMatchObject({ status });
}

describe("PIN hashing", () => {
  it("verifies the right PIN only", async () => {
    const h = await hashPin("4821");
    expect(await verifyPin("4821", h)).toBe(true);
    expect(await verifyPin("4822", h)).toBe(false);
    expect(h).not.toContain("4821");
  });
});

describe("create + join", () => {
  it("validates names and PIN", async () => {
    const ctx = await setup();
    const base = { event: { name: "X", exchangeDate: "2026-12-24" }, organizer: { name: "J", pin: "1234" } };
    await rejects(ctx.call("create", { ...base, participants: ["A"] }), 400);
    await rejects(ctx.call("create", { ...base, participants: ["A", "a"] }), 400);
    await rejects(ctx.call("create", { ...base, organizer: { name: "J", pin: "12" }, participants: ["A", "B"] }), 400);
  });

  it("organiser is joined and gets their links in the inbox", async () => {
    const ctx = await setup();
    const ev = await createEvent(ctx);
    const me = await ctx.call("me", { session: ev.session });
    expect(me.me).toMatchObject({ name: "Jeet", isOrganizer: true });
    const links = me.inbox.find((m: any) => m.kind === "organizer");
    expect(links.body).toContain(`#/admin/${ev.adminToken}`);
    expect(links.body).toContain(`#/join/${ev.joinCode}`);
    // Inbox text is encrypted at rest.
    const raw = await ctx.pg.query<{ body_enc: string }>("select body_enc from inbox");
    expect(raw.rows.some((r) => r.body_enc.includes("admin"))).toBe(false);
  });

  it("claim once, then log in with the PIN; lockout after 5 misses", async () => {
    const ctx = await setup();
    const ev = await createEvent(ctx);
    const { people } = await ctx.call("join.get", { code: ev.joinCode });
    expect(people.map((p: any) => [p.name, p.joined])).toEqual([["Jeet", true], ...NAMES.map((n) => [n, false])]);
    const steve = people.find((p: any) => p.name === "Steve");
    const { session } = await ctx.call("join.claim", { code: ev.joinCode, participantId: steve.id, pin: "4821" });
    expect((await ctx.call("me", { session })).me.name).toBe("Steve");
    await rejects(ctx.call("join.claim", { code: ev.joinCode, participantId: steve.id, pin: "9999" }), 409);

    for (let i = 0; i < 4; i++) await rejects(ctx.call("join.login", { code: ev.joinCode, participantId: steve.id, pin: "0000" }), 403);
    await rejects(ctx.call("join.login", { code: ev.joinCode, participantId: steve.id, pin: "0000" }), 429);
    await rejects(ctx.call("join.login", { code: ev.joinCode, participantId: steve.id, pin: "4821" }), 429); // locked
    ctx.clock.ms += 16 * 60 * 1000;
    const again = await ctx.call("join.login", { code: ev.joinCode, participantId: steve.id, pin: "4821" });
    expect((await ctx.call("me", { session: again.session })).me.name).toBe("Steve");

    await ctx.call("logout", { session });
    await rejects(ctx.call("me", { session }), 401);
  });

  it("rejects bad links and sessions", async () => {
    const ctx = await setup();
    await createEvent(ctx);
    await rejects(ctx.call("admin.get", { adminToken: "x".repeat(43) }), 404);
    await rejects(ctx.call("join.get", { code: "nope-nope-nope" }), 404);
    await rejects(ctx.call("me", { session: "y".repeat(43) }), 401);
    await rejects(ctx.call("me", { session: "<script>" }), 404);
  });
});

describe("full flow", () => {
  it("draw, inbox, wishlist, chat, reminders, add/remove, PIN reset, reveal", async () => {
    const ctx = await setup();
    const ev = await createEvent(ctx);
    const { sessions } = await joinAll(ctx, ev.joinCode);
    sessions.set("Jeet", ev.session);

    // Wishlist before the draw.
    const steve = sessions.get("Steve")!;
    await rejects(ctx.call("wishlist.save", { session: steve, item: { title: "Hack", url: "javascript:alert(1)" } }), 400);
    const saved = await ctx.call("wishlist.save", { session: steve, item: { title: "Hoodie", url: "amazon.in/hoodie", priority: 1 } });
    expect(saved.wishlist[0].url).toBe("https://amazon.in/hoodie");
    await rejects(ctx.call("bought", { session: steve, value: true }), 409);

    // Admin view never has pairings.
    const draw = await ctx.call("admin.draw", { adminToken: ev.adminToken });
    expect(draw).toEqual({ drawn: 5, notJoined: 0 });
    await rejects(ctx.call("admin.draw", { adminToken: ev.adminToken }), 409);
    const adminView = await ctx.call("admin.get", { adminToken: ev.adminToken });
    expect(JSON.stringify(adminView)).not.toMatch(/giftee|santa"|assignment|pin_hash|pbkdf2/i);

    const mapping = async () => {
      const m = new Map<string, string>();
      for (const [, s] of sessions) {
        const r = await ctx.call("me", { session: s });
        m.set(r.me.name, r.giftee.name);
      }
      return m;
    };
    const assertCycle = (m: Map<string, string>) => {
      const start = [...m.keys()][0];
      let cur = start;
      const seen = new Set<string>();
      for (let i = 0; i < m.size; i++) {
        seen.add(cur);
        expect(m.get(cur)).not.toBe(cur);
        cur = m.get(cur)!;
      }
      expect(seen.size).toBe(m.size);
      expect(cur).toBe(start);
    };
    const pairs = await mapping();
    assertCycle(pairs);

    // Inbox has the assignment, matching the page.
    for (const [name, s] of sessions) {
      const r = await ctx.call("me", { session: s });
      const a = r.inbox.find((m: any) => m.kind === "assignment");
      expect(a.body).toContain(`Secret Santa for ${pairs.get(name)}.`);
      expect(a.read).toBe(false);
    }

    // Santa sees Steve's wishlist; Steve's edits nudge the Santa once until read.
    const steveSanta = [...pairs].find(([, r]) => r === "Steve")![0];
    const santa = sessions.get(steveSanta)!;
    expect((await ctx.call("me", { session: santa })).giftee.wishlist[0].title).toBe("Hoodie");
    await ctx.call("wishlist.save", { session: steve, item: { title: "Book" } });
    await ctx.call("wishlist.save", { session: steve, item: { title: "Coffee" } });
    let santaInbox = (await ctx.call("me", { session: santa })).inbox;
    expect(santaInbox.filter((m: any) => m.kind === "wishlist")).toHaveLength(1);
    await ctx.call("inbox.read", { session: santa, all: true });
    await ctx.call("wishlist.save", { session: steve, item: { title: "Socks (jk)" } });
    santaInbox = (await ctx.call("me", { session: santa })).inbox;
    expect(santaInbox.filter((m: any) => m.kind === "wishlist")).toHaveLength(2);
    expect(santaInbox.filter((m: any) => !m.read)).toHaveLength(1);

    // Anonymous chat.
    const sent = await ctx.call("chat.send", { session: santa, to: "giftee", body: "What size hoodie?" });
    expect(sent.thread).toEqual([{ mine: true, body: "What size hoodie?", at: expect.any(String) }]);
    const steveView = await ctx.call("me", { session: steve });
    expect(steveView.fromSanta.map((x: any) => [x.mine, x.body])).toEqual([[false, "What size hoodie?"]]);
    expect(steveView.inbox[0].kind).toBe("chat-santa");
    expect(JSON.stringify(steveView)).not.toContain(`"${steveSanta}"`);
    await ctx.call("chat.send", { session: steve, to: "santa", body: "L, black" });
    const santaView = await ctx.call("me", { session: santa });
    expect(santaView.toGiftee.map((x: any) => x.mine)).toEqual([true, false]);
    expect(santaView.inbox[0].title).toContain("Steve replied");

    // Reminder appears lazily inside the window, once, and not for buyers.
    await ctx.call("bought", { session: steve, value: true });
    ctx.clock.ms = Date.parse("2026-12-22T05:00:00Z");
    const remind = async (s: string) => (await ctx.call("me", { session: s })).inbox.filter((m: any) => m.kind === "reminder").length;
    expect(await remind(steve)).toBe(0);
    expect(await remind(santa)).toBe(1);
    expect(await remind(santa)).toBe(1);

    // Add after the draw: newcomer joins and has a match; one giver is told.
    await ctx.call("admin.add", { adminToken: ev.adminToken, name: "Tarun" });
    const after = await ctx.call("join.get", { code: ev.joinCode });
    const tarun = after.people.find((p: any) => p.name === "Tarun");
    expect(tarun.joined).toBe(false);
    sessions.set("Tarun", (await ctx.call("join.claim", { code: ev.joinCode, participantId: tarun.id, pin: "5555" })).session);
    const m2 = await mapping();
    assertCycle(m2);
    const changed = [...m2].filter(([g, r]) => pairs.get(g) !== undefined && pairs.get(g) !== r).map(([g]) => g);
    expect(changed).toHaveLength(1);
    const changedInbox = (await ctx.call("me", { session: sessions.get(changed[0])! })).inbox;
    expect(changedInbox.some((m: any) => m.title.includes("match changed") && !m.read)).toBe(true);

    // Remove someone.
    const admin = await ctx.call("admin.get", { adminToken: ev.adminToken });
    const jeetId = admin.participants.find((p: any) => p.isOrganizer).id;
    await rejects(ctx.call("admin.remove", { adminToken: ev.adminToken, participantId: jeetId }), 400);
    const noel = admin.participants.find((p: any) => p.name === "Noel");
    await ctx.call("admin.remove", { adminToken: ev.adminToken, participantId: noel.id });
    await rejects(ctx.call("me", { session: sessions.get("Noel")! }), 401);
    sessions.delete("Noel");
    assertCycle(await mapping());

    // PIN reset: old session dies, the next claimer is told it happened.
    const pranav = admin.participants.find((p: any) => p.name === "Pranav");
    await ctx.call("admin.resetPin", { adminToken: ev.adminToken, participantId: pranav.id });
    await rejects(ctx.call("me", { session: sessions.get("Pranav")! }), 401);
    const ps = (await ctx.call("join.claim", { code: ev.joinCode, participantId: pranav.id, pin: "7777" })).session;
    sessions.set("Pranav", ps);
    expect((await ctx.call("me", { session: ps })).inbox.some((m: any) => m.kind === "pin-reset")).toBe(true);

    // Reveal.
    expect((await ctx.call("reveal", { eventId: ev.eventId })).locked).toBe(true);
    const final = await mapping();
    await ctx.call("admin.reveal", { adminToken: ev.adminToken });
    const rev = await ctx.call("reveal", { eventId: ev.eventId });
    expect(rev.chain).toHaveLength(5);
    for (const { santa: s, giftee } of rev.chain) expect(final.get(s)).toBe(giftee);
    const steveRev = await ctx.call("me", { session: steve });
    expect(final.get(steveRev.reveal.mySanta)).toBe("Steve");
    expect(steveRev.inbox[0].kind).toBe("reveal");
    await rejects(ctx.call("admin.add", { adminToken: ev.adminToken, name: "Late" }), 409);
  });

  it("auto-reveals at the reveal time without any job", async () => {
    const ctx = await setup();
    const ev = await createEvent(ctx);
    await ctx.call("admin.draw", { adminToken: ev.adminToken });
    expect((await ctx.call("reveal", { eventId: ev.eventId })).locked).toBe(true);
    ctx.clock.ms = Date.parse("2026-12-24T14:31:00Z"); // 20:01 IST
    expect((await ctx.call("reveal", { eventId: ev.eventId })).locked).toBe(false);
  });

  it("people who join after the draw find their match waiting", async () => {
    const ctx = await setup();
    const ev = await createEvent(ctx);
    expect(await ctx.call("admin.draw", { adminToken: ev.adminToken })).toEqual({ drawn: 5, notJoined: 4 });
    const { sessions } = await joinAll(ctx, ev.joinCode);
    const r = await ctx.call("me", { session: sessions.get("Abiram")! });
    expect(r.giftee.name).toBeTruthy();
    expect(r.inbox.find((m: any) => m.kind === "assignment").body).toContain(r.giftee.name);
  });
});
