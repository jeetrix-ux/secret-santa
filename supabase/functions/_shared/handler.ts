// All Secret Santa API logic, independent of the runtime. index.ts wires it to
// Deno + postgres.js; tests and the site's local mode wire it to PGlite.
//
// Identity: one group join link per event. Each person taps their name and
// sets a PIN; that gives a session token kept on their device.
//
// Secrecy rules enforced here:
//  * no response contains who gives to whom, except a participant's own giftee
//    and the reveal (after the reveal time);
//  * chat responses never contain participant ids, only "mine" / theirs;
//  * pairings and inbox text are encrypted at rest; tokens are stored hashed.

import type { Db } from "./db.ts";
import { cycleOrder, drawCycle, type Pairs, spliceIn, spliceOut } from "./draw.ts";
import { hashPin, type Keys, open, randomCode, randomToken, seal, sha256Hex, threadId, verifyPin } from "./crypto.ts";
import * as N from "./notices.ts";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface Deps {
  db: Db;
  keys: Keys;
  siteUrl: string; // e.g. https://jeetrix-ux.github.io/secret-santa
  now?: () => Date;
}

type Body = Record<string, unknown>;

interface EventRow {
  id: string;
  name: string;
  exchange_date: string;
  reveal_ms: number;
  budget: string | null;
  location: string | null;
  message: string | null;
  reminder_days: number;
  status: "draft" | "drawn" | "revealed";
  join_code: string;
}

interface PRow {
  id: string;
  event_id: string;
  name: string;
  is_organizer: boolean;
  pin_hash: string | null;
  failed_pins: number;
  locked_ms: number | null;
  last_seen_ms: number | null;
  bought: boolean;
}

const EVENT_COLS = `id, name, exchange_date::text as exchange_date,
  (extract(epoch from reveal_at) * 1000)::float8 as reveal_ms, budget, location, message,
  reminder_days, status, join_code`;
const P_COLS = `id, event_id, name, is_organizer, pin_hash, failed_pins, bought,
  (extract(epoch from locked_until) * 1000)::float8 as locked_ms,
  (extract(epoch from last_seen_at) * 1000)::float8 as last_seen_ms`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PIN_RE = /^\d{4,8}$/;
const IST_MS = 5.5 * 3600 * 1000;
const MAX_PARTICIPANTS = 100;
const MAX_WISHLIST = 30;
const MAX_PIN_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;

// ---------- validation helpers ----------

function str(v: unknown, field: string, max: number, required = true): string | null {
  if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) {
    if (required) throw new ApiError(400, `${field} is required`);
    return null;
  }
  if (typeof v !== "string") throw new ApiError(400, `${field} must be text`);
  const s = v.trim().replace(/\s+/g, " ");
  if (s.length > max) throw new ApiError(400, `${field} is too long (max ${max})`);
  return s;
}

function uuid(v: unknown, field: string): string {
  if (typeof v !== "string" || !UUID_RE.test(v)) throw new ApiError(400, `bad ${field}`);
  return v.toLowerCase();
}

function token(v: unknown, what = "link"): string {
  if (typeof v !== "string" || !/^[A-Za-z0-9_-]{10,100}$/.test(v)) throw new ApiError(404, `${what} not found`);
  return v;
}

function pin(v: unknown): string {
  if (typeof v !== "string" || !PIN_RE.test(v)) throw new ApiError(400, "PIN must be 4 to 8 digits");
  return v;
}

export function safeUrl(v: unknown): string | null {
  const s = str(v, "link", 600, false);
  if (!s) return null;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`);
  } catch {
    throw new ApiError(400, "that link doesn't look right");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new ApiError(400, "links must start with http(s)");
  return u.toString();
}

function istDate(ms: number): string {
  return new Date(ms + IST_MS).toISOString().slice(0, 10);
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86400000);
}

function parseRevealAt(v: unknown, exchangeDate: string): string {
  if (v === undefined || v === null || v === "") return `${exchangeDate}T20:00:00+05:30`;
  if (typeof v !== "string" || Number.isNaN(Date.parse(v))) throw new ApiError(400, "bad reveal time");
  return new Date(v).toISOString();
}

function exchangeDate(v: unknown): string {
  const s = str(v, "exchange date", 10)!;
  if (!DATE_RE.test(s) || Number.isNaN(Date.parse(s))) throw new ApiError(400, "bad exchange date");
  return s;
}

function reminderDays(v: unknown): number {
  if (v === undefined || v === null || v === "") return 3;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 30) throw new ApiError(400, "reminder days must be 0 to 30");
  return n;
}

function eventFields(e: Body) {
  const date = exchangeDate(e.exchangeDate);
  return {
    name: str(e.name, "event name", 80)!,
    date,
    revealAt: parseRevealAt(e.revealAt, date),
    budget: str(e.budget, "budget", 40, false),
    location: str(e.location, "location", 120, false),
    message: str(e.message, "message", 1000, false),
    remind: reminderDays(e.reminderDays),
  };
}

// ---------- the API ----------

export function createApi(deps: Deps) {
  const { db, keys, siteUrl } = deps;
  const now = deps.now ?? (() => new Date());
  const stamp = () => now().toISOString();
  const base = siteUrl.replace(/\/+$/, "");
  const joinUrl = (code: string) => `${base}/#/join/${code}`;
  const adminUrl = (t: string) => `${base}/#/admin/${t}`;

  const info = (ev: EventRow): N.EventInfo => ({
    name: ev.name,
    exchangeDate: ev.exchange_date,
    budget: ev.budget,
    location: ev.location,
    message: ev.message,
  });
  const revealed = (ev: EventRow) =>
    ev.status === "revealed" || (ev.status === "drawn" && now().getTime() >= ev.reveal_ms);

  async function loadPairs(q: Db, eventId: string): Promise<Pairs> {
    const rows = await q.query<{ giver_id: string; giftee_enc: string }>(
      `select giver_id, giftee_enc from assignments where event_id = $1`,
      [eventId],
    );
    const pairs: Pairs = new Map();
    for (const r of rows) pairs.set(r.giver_id, await open(keys, r.giftee_enc, `giftee:${r.giver_id}`));
    return pairs;
  }

  async function writePairs(q: Db, eventId: string, pairs: Pairs) {
    await q.query(`delete from assignments where event_id = $1`, [eventId]);
    for (const [giver, giftee] of pairs) {
      await q.query(`insert into assignments (giver_id, event_id, giftee_enc) values ($1, $2, $3)`, [
        giver,
        eventId,
        await seal(keys, giftee, `giftee:${giver}`),
      ]);
    }
  }

  async function participants(q: Db, eventId: string): Promise<PRow[]> {
    return await q.query<PRow>(
      `select ${P_COLS} from participants where event_id = $1 order by is_organizer desc, created_at, name`,
      [eventId],
    );
  }

  async function getEvent(q: Db, id: string, lock = false): Promise<EventRow> {
    const [ev] = await q.query<EventRow>(`select ${EVENT_COLS} from events where id = $1${lock ? " for update" : ""}`, [id]);
    if (!ev) throw new ApiError(404, "event not found");
    return ev;
  }

  async function notify(q: Db, participantId: string, n: N.Notice) {
    await q.query(
      `insert into inbox (participant_id, kind, title_enc, body_enc, tab, created_at) values ($1, $2, $3, $4, $5, $6::timestamptz)`,
      [
        participantId,
        n.kind,
        await seal(keys, n.title, `inbox:${participantId}`),
        await seal(keys, n.body, `inbox:${participantId}`),
        n.tab,
        stamp(),
      ],
    );
  }

  /** Notify unless an unread item of the same kind is already waiting. */
  async function notifyOnce(q: Db, participantId: string, n: N.Notice, anyRead = false) {
    const [{ c }] = await q.query<{ c: number }>(
      `select count(*)::int as c from inbox where participant_id = $1 and kind = $2 ${anyRead ? "" : "and read_at is null"}`,
      [participantId, n.kind],
    );
    if (Number(c) === 0) await notify(q, participantId, n);
  }

  async function inbox(participantId: string) {
    const rows = await db.query<{ id: string; kind: string; title_enc: string; body_enc: string; tab: string | null; read: boolean; at: number }>(
      `select id, kind, title_enc, body_enc, tab, read_at is not null as read, (extract(epoch from created_at) * 1000)::float8 as at
       from inbox where participant_id = $1 order by created_at desc, seq desc limit 60`,
      [participantId],
    );
    const out = [];
    for (const r of rows) {
      out.push({
        id: r.id,
        kind: r.kind,
        title: await open(keys, r.title_enc, `inbox:${participantId}`),
        body: await open(keys, r.body_enc, `inbox:${participantId}`),
        tab: r.tab,
        read: r.read,
        at: new Date(r.at).toISOString(),
      });
    }
    return out;
  }

  async function newSession(q: Db, participantId: string): Promise<string> {
    const t = randomToken();
    await q.query(`insert into sessions (token_hash, participant_id) values ($1, $2)`, [await sha256Hex(t), participantId]);
    await q.query(`update participants set last_seen_at = $2::timestamptz where id = $1`, [participantId, stamp()]);
    return t;
  }

  async function adminEvent(body: Body): Promise<EventRow> {
    const hash = await sha256Hex(token(body.adminToken, "organiser link"));
    const [row] = await db.query<{ id: string }>(`select id from events where admin_token_hash = $1`, [hash]);
    if (!row) throw new ApiError(404, "organiser link not found");
    return await getEvent(db, row.id);
  }

  async function joinEvent(code: unknown): Promise<EventRow> {
    const c = token(code, "group link");
    const [row] = await db.query<{ id: string }>(`select id from events where join_code = $1`, [c]);
    if (!row) throw new ApiError(404, "group link not found");
    return await getEvent(db, row.id);
  }

  async function me(body: Body): Promise<{ p: PRow; ev: EventRow }> {
    const hash = await sha256Hex(token(body.session, "session"));
    const [p] = await db.query<PRow>(
      `select ${P_COLS} from participants where id = (select participant_id from sessions where token_hash = $1)`,
      [hash],
    );
    if (!p) throw new ApiError(401, "you've been signed out");
    if (!p.last_seen_ms || now().getTime() - p.last_seen_ms > 60_000) {
      await db.query(`update participants set last_seen_at = $2::timestamptz where id = $1`, [p.id, stamp()]);
    }
    return { p, ev: await getEvent(db, p.event_id) };
  }

  function publicEvent(ev: EventRow) {
    return {
      id: ev.id,
      name: ev.name,
      exchangeDate: ev.exchange_date,
      revealAt: new Date(ev.reveal_ms).toISOString(),
      budget: ev.budget,
      location: ev.location,
      message: ev.message,
      reminderDays: ev.reminder_days,
      status: ev.status,
      revealed: revealed(ev),
    };
  }

  async function wishlist(q: Db, participantId: string) {
    const rows = await q.query<{ id: string; title: string; url: string | null; note: string | null; price: string | null; priority: number }>(
      `select id, title, url, note, price, priority from wishlist_items where participant_id = $1 order by position, created_at`,
      [participantId],
    );
    return rows.map((r) => ({ ...r, priority: Number(r.priority) }));
  }

  async function thread(giverId: string, gifteeId: string, viewer: "santa" | "giftee") {
    const tid = await threadId(keys, giverId, gifteeId);
    const rows = await db.query<{ from_role: string; body: string; at: number }>(
      `select from_role, body, (extract(epoch from created_at) * 1000)::float8 as at from messages where thread_id = $1 order by created_at limit 300`,
      [tid],
    );
    return rows.map((r) => ({ mine: r.from_role === viewer, body: r.body, at: new Date(r.at).toISOString() }));
  }

  function santaOf(pairs: Pairs, id: string): string | undefined {
    for (const [g, r] of pairs) if (r === id) return g;
    return undefined;
  }

  function chain(pairs: Pairs, byId: Map<string, PRow>, startId?: string) {
    return cycleOrder(pairs, startId).map((g) => ({
      santa: byId.get(g)?.name ?? "?",
      giftee: byId.get(pairs.get(g)!)?.name ?? "?",
    }));
  }

  function cleanNames(raw: unknown): string[] {
    if (!Array.isArray(raw)) throw new ApiError(400, "names missing");
    return raw.map((n) => (typeof n === "string" ? n.trim().replace(/\s+/g, " ") : "")).filter(Boolean);
  }

  function assertUnique(names: string[]) {
    const seen = new Set<string>();
    for (const n of names) {
      if (n.length > 40) throw new ApiError(400, `"${n.slice(0, 20)}…" is too long (max 40)`);
      const k = n.toLowerCase();
      if (seen.has(k)) throw new ApiError(400, `${n} is listed twice. Add a surname or initial to tell them apart.`);
      seen.add(k);
    }
  }

  // ----- handlers -----

  const actions: Record<string, (b: Body) => Promise<unknown>> = {
    async create(b) {
      const e = eventFields((b.event ?? {}) as Body);
      const org = (b.organizer ?? {}) as Body;
      const orgName = str(org.name, "your name", 40)!;
      const orgPin = pin(org.pin);
      const others = cleanNames(b.participants);
      const names = [orgName, ...others];
      assertUnique(names);
      if (names.length < 3) throw new ApiError(400, "you need at least 3 people (you included)");
      if (names.length > MAX_PARTICIPANTS) throw new ApiError(400, `max ${MAX_PARTICIPANTS} people`);

      const adminToken = randomToken();
      const joinCode = randomCode();
      const eventId = crypto.randomUUID();
      const session = await db.tx(async (t) => {
        await t.query(
          `insert into events (id, name, exchange_date, reveal_at, budget, location, message, reminder_days, admin_token_hash, join_code)
           values ($1, $2, $3::date, $4::timestamptz, $5, $6, $7, $8, $9, $10)`,
          [eventId, e.name, e.date, e.revealAt, e.budget, e.location, e.message, e.remind, await sha256Hex(adminToken), joinCode],
        );
        let orgId = "";
        for (const [i, n] of names.entries()) {
          const id = crypto.randomUUID();
          if (i === 0) orgId = id;
          await t.query(
            `insert into participants (id, event_id, name, is_organizer, pin_hash, claimed_at, created_at)
             values ($1, $2, $3, $4, $5, $6::timestamptz, $7::timestamptz)`,
            [id, eventId, n, i === 0, i === 0 ? await hashPin(orgPin) : null, i === 0 ? stamp() : null, new Date(now().getTime() + i).toISOString()],
          );
        }
        const ev = await getEvent(t, eventId);
        await notify(t, orgId, N.welcome(info(ev)));
        await notify(t, orgId, N.organizerLinks(adminUrl(adminToken), joinUrl(joinCode)));
        return await newSession(t, orgId);
      });
      return { eventId, adminToken, joinCode, session };
    },

    // ----- joining -----

    async "join.get"(b) {
      const ev = await joinEvent(b.code);
      const ps = await participants(db, ev.id);
      return {
        event: publicEvent(ev),
        people: ps.map((p) => ({ id: p.id, name: p.name, joined: p.pin_hash !== null, isOrganizer: p.is_organizer })),
      };
    },

    async "join.claim"(b) {
      const ev = await joinEvent(b.code);
      const pid = uuid(b.participantId, "person");
      const thePin = pin(b.pin);
      const hash = await hashPin(thePin);
      return await db.tx(async (t) => {
        const r = await t.query<{ id: string }>(
          `update participants set pin_hash = $3, claimed_at = $4::timestamptz, failed_pins = 0, locked_until = null
           where id = $1 and event_id = $2 and pin_hash is null returning id`,
          [pid, ev.id, hash, stamp()],
        );
        if (!r.length) throw new ApiError(409, "someone already joined as that name. If that wasn't you, ask the organiser to reset it.");
        await notifyOnce(t, pid, N.welcome(info(ev)), true);
        return { session: await newSession(t, pid) };
      });
    },

    async "join.login"(b) {
      const ev = await joinEvent(b.code);
      const pid = uuid(b.participantId, "person");
      const thePin = typeof b.pin === "string" ? b.pin : "";
      const [p] = await db.query<PRow>(`select ${P_COLS} from participants where id = $1 and event_id = $2`, [pid, ev.id]);
      if (!p) throw new ApiError(404, "person not found");
      if (!p.pin_hash) throw new ApiError(409, "that name hasn't joined yet");
      const nowMs = now().getTime();
      if (p.locked_ms && p.locked_ms > nowMs) {
        const mins = Math.ceil((p.locked_ms - nowMs) / 60000);
        throw new ApiError(429, `Too many wrong PINs. Try again in ${mins} minute${mins > 1 ? "s" : ""}, or ask the organiser to reset it.`);
      }
      if (!PIN_RE.test(thePin) || !(await verifyPin(thePin, p.pin_hash))) {
        const fails = p.failed_pins + 1;
        if (fails >= MAX_PIN_FAILS) {
          await db.query(`update participants set failed_pins = 0, locked_until = $2::timestamptz where id = $1`, [
            p.id,
            new Date(nowMs + LOCK_MS).toISOString(),
          ]);
          throw new ApiError(429, "Too many wrong PINs. Try again in 15 minutes, or ask the organiser to reset it.");
        }
        await db.query(`update participants set failed_pins = $2 where id = $1`, [p.id, fails]);
        throw new ApiError(403, `Wrong PIN. ${MAX_PIN_FAILS - fails} tr${MAX_PIN_FAILS - fails === 1 ? "y" : "ies"} left.`);
      }
      await db.query(`update participants set failed_pins = 0, locked_until = null where id = $1`, [p.id]);
      return { session: await newSession(db, p.id) };
    },

    async logout(b) {
      await db.query(`delete from sessions where token_hash = $1`, [await sha256Hex(token(b.session, "session"))]);
      return { ok: true };
    },

    // ----- organiser -----

    async "admin.get"(b) {
      const ev = await adminEvent(b);
      const ps = await participants(db, ev.id);
      const counts = await db.query<{ participant_id: string; n: number }>(
        `select participant_id, count(*)::int as n from wishlist_items w join participants p on p.id = w.participant_id
         where p.event_id = $1 group by participant_id`,
        [ev.id],
      );
      const wl = new Map(counts.map((c) => [c.participant_id, Number(c.n)]));
      return {
        event: publicEvent(ev),
        joinUrl: joinUrl(ev.join_code),
        joinCode: ev.join_code,
        participants: ps.map((p) => ({
          id: p.id,
          name: p.name,
          isOrganizer: p.is_organizer,
          joined: p.pin_hash !== null,
          lastSeenAt: p.last_seen_ms ? new Date(p.last_seen_ms).toISOString() : null,
          bought: p.bought,
          wishlistCount: wl.get(p.id) ?? 0,
        })),
        joinedCount: ps.filter((p) => p.pin_hash !== null).length,
        boughtCount: ps.filter((p) => p.bought).length,
      };
    },

    async "admin.update"(b) {
      const ev = await adminEvent(b);
      const e = eventFields((b.event ?? {}) as Body);
      await db.query(
        `update events set name = $2, exchange_date = $3::date, reveal_at = $4::timestamptz, budget = $5, location = $6,
           message = $7, reminder_days = $8 where id = $1`,
        [ev.id, e.name, e.date, e.revealAt, e.budget, e.location, e.message, e.remind],
      );
      return { ok: true };
    },

    async "admin.draw"(b) {
      const ev0 = await adminEvent(b);
      return await db.tx(async (t) => {
        const ev = await getEvent(t, ev0.id, true);
        if (ev.status !== "draft") throw new ApiError(409, "names were already drawn");
        const ps = await participants(t, ev.id);
        if (ps.length < 3) throw new ApiError(400, "you need at least 3 people");
        const pairs = drawCycle(ps.map((p) => p.id));
        await writePairs(t, ev.id, pairs);
        await t.query(`update events set status = 'drawn', drawn_at = $2::timestamptz where id = $1`, [ev.id, stamp()]);
        const byId = new Map(ps.map((p) => [p.id, p]));
        for (const p of ps) await notify(t, p.id, N.assignment(info(ev), byId.get(pairs.get(p.id)!)!.name));
        return { drawn: ps.length, notJoined: ps.filter((p) => !p.pin_hash).length };
      });
    },

    async "admin.rename"(b) {
      const ev = await adminEvent(b);
      const pid = uuid(b.participantId, "person");
      const name = str(b.name, "name", 40)!;
      const ps = await participants(db, ev.id);
      if (!ps.some((p) => p.id === pid)) throw new ApiError(404, "person not found");
      if (ps.some((p) => p.id !== pid && p.name.toLowerCase() === name.toLowerCase())) throw new ApiError(400, `${name} is already in the group`);
      await db.query(`update participants set name = $2 where id = $1`, [pid, name]);
      return { ok: true };
    },

    async "admin.resetPin"(b) {
      const ev = await adminEvent(b);
      const pid = uuid(b.participantId, "person");
      await db.tx(async (t) => {
        const r = await t.query(
          `update participants set pin_hash = null, failed_pins = 0, locked_until = null, claimed_at = null
           where id = $1 and event_id = $2 and pin_hash is not null returning id`,
          [pid, ev.id],
        );
        if (!r.length) throw new ApiError(409, "they haven't joined yet, so there's no PIN to reset");
        await t.query(`delete from sessions where participant_id = $1`, [pid]);
        // Whoever claims the name next sees this, so a reset can't happen quietly.
        await notify(t, pid, N.pinReset());
      });
      return { ok: true };
    },

    async "admin.add"(b) {
      const ev0 = await adminEvent(b);
      const name = str(b.name, "name", 40)!;
      const id = crypto.randomUUID();
      await db.tx(async (t) => {
        const ev = await getEvent(t, ev0.id, true);
        if (revealed(ev)) throw new ApiError(409, "the reveal already happened");
        const ps = await participants(t, ev.id);
        if (ps.some((x) => x.name.toLowerCase() === name.toLowerCase())) throw new ApiError(400, `${name} is already in the group`);
        if (ps.length >= MAX_PARTICIPANTS) throw new ApiError(400, `max ${MAX_PARTICIPANTS} people`);
        await t.query(`insert into participants (id, event_id, name, created_at) values ($1, $2, $3, $4::timestamptz)`, [id, ev.id, name, stamp()]);
        if (ev.status !== "drawn") return;
        const { pairs, changedGiver } = spliceIn(await loadPairs(t, ev.id), id);
        await writePairs(t, ev.id, pairs);
        const names = new Map([...ps.map((p) => [p.id, p.name] as [string, string]), [id, name]]);
        await notify(t, id, N.assignment(info(ev), names.get(pairs.get(id)!)!));
        await notify(t, changedGiver, N.assignmentChanged(name));
      });
      return { id };
    },

    async "admin.remove"(b) {
      const ev0 = await adminEvent(b);
      const pid = uuid(b.participantId, "person");
      await db.tx(async (t) => {
        const ev = await getEvent(t, ev0.id, true);
        if (revealed(ev)) throw new ApiError(409, "the reveal already happened");
        const ps = await participants(t, ev.id);
        const p = ps.find((x) => x.id === pid);
        if (!p) throw new ApiError(404, "person not found");
        if (p.is_organizer) throw new ApiError(400, "the organiser can't be removed");
        if (ev.status === "draft") {
          await t.query(`delete from participants where id = $1`, [pid]);
          return;
        }
        if (ps.length - 1 < 3) throw new ApiError(400, "you need at least 3 people");
        const before = await loadPairs(t, ev.id);
        const santa = santaOf(before, pid)!;
        const doomed = [await threadId(keys, pid, before.get(pid)!), await threadId(keys, santa, pid)];
        const { pairs, changedGiver } = spliceOut(before, pid);
        await t.query(`delete from messages where thread_id = any($1::text[])`, [doomed]);
        await t.query(`delete from participants where id = $1`, [pid]);
        await writePairs(t, ev.id, pairs);
        await notify(t, changedGiver, N.assignmentChanged(ps.find((x) => x.id === pairs.get(changedGiver))!.name));
      });
      return { ok: true };
    },

    async "admin.reveal"(b) {
      const ev = await adminEvent(b);
      if (ev.status !== "drawn") throw new ApiError(409, ev.status === "draft" ? "draw the names first" : "already revealed");
      await db.query(`update events set status = 'revealed' where id = $1`, [ev.id]);
      return { ok: true };
    },

    async "admin.delete"(b) {
      const ev = await adminEvent(b);
      if (b.confirm !== ev.name) throw new ApiError(400, "type the event name to confirm");
      await db.query(`delete from events where id = $1`, [ev.id]);
      return { ok: true };
    },

    // ----- participant -----

    async me(b) {
      const { p, ev } = await me(b);
      const ps = await participants(db, ev.id);
      const byId = new Map(ps.map((x) => [x.id, x]));
      const out: Record<string, unknown> = {
        event: publicEvent(ev),
        joinCode: ev.join_code,
        me: { name: p.name, bought: p.bought, isOrganizer: p.is_organizer },
        myWishlist: await wishlist(db, p.id),
        groupSize: ps.length,
        joinedCount: ps.filter((x) => x.pin_hash !== null).length,
        boughtCount: ps.filter((x) => x.bought).length,
      };
      if (ev.status !== "draft") {
        const pairs = await loadPairs(db, ev.id);
        const gifteeId = pairs.get(p.id);
        const santaId = santaOf(pairs, p.id);
        const giftee = gifteeId ? byId.get(gifteeId) : undefined;
        if (giftee) {
          out.giftee = { name: giftee.name, wishlist: await wishlist(db, giftee.id) };
          out.toGiftee = await thread(p.id, giftee.id, "santa");
        }
        if (santaId) out.fromSanta = await thread(santaId, p.id, "giftee");
        if (revealed(ev)) {
          out.reveal = { mySanta: santaId ? byId.get(santaId)?.name : null, chain: chain(pairs, byId, p.id) };
          await notifyOnce(db, p.id, N.revealLive(), true);
        } else if (giftee && !p.bought && ev.reminder_days > 0) {
          // Reminders are created lazily, the first time the person opens the site in the window.
          const daysLeft = daysBetween(istDate(now().getTime()), ev.exchange_date);
          if (daysLeft >= 0 && daysLeft <= ev.reminder_days) await notifyOnce(db, p.id, N.reminder(giftee.name, daysLeft), true);
        }
      }
      out.inbox = await inbox(p.id);
      return out;
    },

    async "inbox.read"(b) {
      const { p } = await me(b);
      if (b.all === true) {
        await db.query(`update inbox set read_at = $2::timestamptz where participant_id = $1 and read_at is null`, [p.id, stamp()]);
      } else {
        await db.query(`update inbox set read_at = $3::timestamptz where participant_id = $1 and id = $2 and read_at is null`, [
          p.id,
          uuid(b.id, "message"),
          stamp(),
        ]);
      }
      return { ok: true };
    },

    async "wishlist.save"(b) {
      const { p, ev } = await me(b);
      const it = (b.item ?? {}) as Body;
      const title = str(it.title, "item", 120)!;
      const url = safeUrl(it.url);
      const note = str(it.note, "note", 300, false);
      const price = str(it.price, "price", 30, false);
      const priority = it.priority === undefined ? 2 : Number(it.priority);
      if (![1, 2, 3].includes(priority)) throw new ApiError(400, "bad priority");
      if (it.id) {
        const r = await db.query(
          `update wishlist_items set title = $3, url = $4, note = $5, price = $6, priority = $7 where id = $1 and participant_id = $2 returning id`,
          [uuid(it.id, "item"), p.id, title, url, note, price, priority],
        );
        if (!r.length) throw new ApiError(404, "item not found");
      } else {
        const [{ n }] = await db.query<{ n: number }>(`select count(*)::int as n from wishlist_items where participant_id = $1`, [p.id]);
        if (Number(n) >= MAX_WISHLIST) throw new ApiError(400, `max ${MAX_WISHLIST} wishes. Santa has limits.`);
        await db.query(
          `insert into wishlist_items (participant_id, title, url, note, price, priority, position) values ($1, $2, $3, $4, $5, $6, $7)`,
          [p.id, title, url, note, price, priority, Number(n)],
        );
      }
      if (ev.status === "drawn" && !revealed(ev)) {
        const santa = santaOf(await loadPairs(db, ev.id), p.id);
        if (santa) await notifyOnce(db, santa, N.wishlistUpdated(p.name));
      }
      return { wishlist: await wishlist(db, p.id) };
    },

    async "wishlist.delete"(b) {
      const { p } = await me(b);
      await db.query(`delete from wishlist_items where id = $1 and participant_id = $2`, [uuid(b.id, "item"), p.id]);
      return { wishlist: await wishlist(db, p.id) };
    },

    async "wishlist.reorder"(b) {
      const { p } = await me(b);
      if (!Array.isArray(b.ids)) throw new ApiError(400, "ids missing");
      const ids = (b.ids as unknown[]).map((x) => uuid(x, "item"));
      await db.tx(async (t) => {
        for (let i = 0; i < ids.length; i++) {
          await t.query(`update wishlist_items set position = $3 where id = $1 and participant_id = $2`, [ids[i], p.id, i]);
        }
      });
      return { wishlist: await wishlist(db, p.id) };
    },

    async bought(b) {
      const { p, ev } = await me(b);
      if (ev.status === "draft") throw new ApiError(409, "names haven't been drawn yet");
      await db.query(`update participants set bought = $2 where id = $1`, [p.id, b.value === true]);
      return { bought: b.value === true };
    },

    async "chat.send"(b) {
      const { p, ev } = await me(b);
      if (ev.status === "draft") throw new ApiError(409, "names haven't been drawn yet");
      const body = str(b.body, "message", 1000)!;
      const to = b.to === "santa" ? "santa" : b.to === "giftee" ? "giftee" : null;
      if (!to) throw new ApiError(400, "bad recipient");
      const pairs = await loadPairs(db, ev.id);
      const otherId = to === "giftee" ? pairs.get(p.id) : santaOf(pairs, p.id);
      if (!otherId) throw new ApiError(409, "no one to send to");
      const [giver, giftee] = to === "giftee" ? [p.id, otherId] : [otherId, p.id];
      const tid = await threadId(keys, giver, giftee);
      const [{ n }] = await db.query<{ n: number }>(
        `select count(*)::int as n from messages where thread_id = $1 and created_at > $2::timestamptz`,
        [tid, new Date(now().getTime() - 10 * 60 * 1000).toISOString()],
      );
      if (Number(n) >= 30) throw new ApiError(429, "slow down, elf");
      const fromRole = to === "giftee" ? "santa" : "giftee";
      await db.query(`insert into messages (event_id, thread_id, from_role, body, created_at) values ($1, $2, $3, $4, $5::timestamptz)`, [
        ev.id,
        tid,
        fromRole,
        body,
        stamp(),
      ]);
      await notifyOnce(db, otherId, to === "giftee" ? N.santaWrote() : N.gifteeReplied(p.name));
      return { thread: await thread(giver, giftee, fromRole) };
    },

    async reveal(b) {
      const ev = await getEvent(db, uuid(b.eventId, "event"));
      if (!revealed(ev)) return { name: ev.name, locked: true, revealAt: new Date(ev.reveal_ms).toISOString(), status: ev.status };
      const ps = await participants(db, ev.id);
      const byId = new Map(ps.map((p) => [p.id, p]));
      return {
        name: ev.name,
        locked: false,
        chain: chain(await loadPairs(db, ev.id), byId),
        boughtCount: ps.filter((p) => p.bought).length,
        groupSize: ps.length,
      };
    },
  };

  return {
    async handle(action: string, body: Body): Promise<unknown> {
      const fn = Object.hasOwn(actions, action) ? actions[action] : undefined;
      if (!fn) throw new ApiError(404, "unknown action");
      return await fn(body);
    },
  };
}
