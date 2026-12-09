// All Secret Santa API logic, independent of the runtime. index.ts wires it to
// Deno + postgres.js + Gmail; tests wire it to PGlite + a capture mailer.
//
// Secrecy rules enforced here:
//  * no response ever contains who gives to whom, except the reveal (after the
//    reveal time) and a participant's own giftee;
//  * chat responses never contain participant ids, only "mine" / "theirs";
//  * tokens are only looked up by hash.

import type { Db, Mailer } from "./db.ts";
import { cycleOrder, drawCycle, type Pairs, spliceIn, spliceOut } from "./draw.ts";
import { type Keys, open, randomToken, seal, sha256Hex, threadId } from "./crypto.ts";
import * as T from "./templates.ts";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface Deps {
  db: Db;
  mailer: Mailer;
  keys: Keys;
  siteUrl: string; // e.g. https://jeetrix-ux.github.io/secret-santa
  createPasscode: string;
  now?: () => Date;
  /** Run work after the response (EdgeRuntime.waitUntil). Defaults to awaiting it. */
  defer?: (work: Promise<unknown>) => void | Promise<unknown>;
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
  reminder_sent_at: unknown;
  admin_token_enc: string;
}

interface PRow {
  id: string;
  event_id: string;
  name: string;
  email: string;
  is_organizer: boolean;
  token_enc: string;
  bought: boolean;
  email_status: string;
  email_error: string | null;
  last_emailed_ms: number | null;
  wishlist_pinged_ms: number | null;
}

const EVENT_COLS = `id, name, exchange_date::text as exchange_date,
  (extract(epoch from reveal_at) * 1000)::float8 as reveal_ms, budget, location, message,
  reminder_days, status, reminder_sent_at, admin_token_enc`;
const P_COLS = `id, event_id, name, email, is_organizer, token_enc, bought, email_status, email_error,
  (extract(epoch from last_emailed_at) * 1000)::float8 as last_emailed_ms,
  (extract(epoch from wishlist_pinged_at) * 1000)::float8 as wishlist_pinged_ms`;

const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const IST_MS = 5.5 * 3600 * 1000;
const CHAT_NOTIFY_MS = 10 * 60 * 1000;
const WISHLIST_PING_MS = 12 * 3600 * 1000;
const LOST_THROTTLE_MS = 2 * 60 * 1000;
const MAX_PARTICIPANTS = 100;
const MAX_WISHLIST = 30;

// ---------- validation helpers ----------

function str(v: unknown, field: string, max: number, required = true): string | null {
  if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) {
    if (required) throw new ApiError(400, `${field} is required`);
    return null;
  }
  if (typeof v !== "string") throw new ApiError(400, `${field} must be text`);
  const s = v.trim();
  if (s.length > max) throw new ApiError(400, `${field} is too long (max ${max})`);
  return s;
}

function email(v: unknown, field = "email"): string {
  const s = str(v, field, 254)!.toLowerCase();
  if (!EMAIL_RE.test(s)) throw new ApiError(400, `"${s}" doesn't look like an email`);
  return s;
}

function uuid(v: unknown, field: string): string {
  if (typeof v !== "string" || !UUID_RE.test(v)) throw new ApiError(400, `bad ${field}`);
  return v.toLowerCase();
}

function token(v: unknown): string {
  if (typeof v !== "string" || !/^[A-Za-z0-9_-]{20,100}$/.test(v)) throw new ApiError(404, "link not found");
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

// ---------- the API ----------

export function createApi(deps: Deps) {
  const { db, mailer, keys, siteUrl, createPasscode } = deps;
  const now = deps.now ?? (() => new Date());
  const defer = deps.defer ?? ((w: Promise<unknown>) => w);
  const stamp = () => now().toISOString();
  const base = siteUrl.replace(/\/+$/, "");
  const participantUrl = (t: string) => `${base}/#/p/${t}`;
  const adminUrl = (t: string) => `${base}/#/admin/${t}`;
  const revealUrl = (id: string) => `${base}/#/reveal/${id}`;

  const info = (ev: EventRow): T.EventInfo => ({
    name: ev.name,
    exchangeDate: ev.exchange_date,
    budget: ev.budget,
    location: ev.location,
    message: ev.message,
  });
  const revealed = (ev: EventRow) =>
    ev.status === "revealed" || (ev.status === "drawn" && now().getTime() >= ev.reveal_ms);

  const pToken = (p: PRow) => open(keys, p.token_enc, `token:${p.id}`);

  async function newTokenFor(id: string) {
    const t = randomToken();
    return { token: t, hash: await sha256Hex(t), enc: await seal(keys, t, `token:${id}`) };
  }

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
    return await q.query<PRow>(`select ${P_COLS} from participants where event_id = $1 order by is_organizer desc, created_at, name`, [
      eventId,
    ]);
  }

  async function getEvent(q: Db, id: string, lock = false): Promise<EventRow> {
    const [ev] = await q.query<EventRow>(`select ${EVENT_COLS} from events where id = $1${lock ? " for update" : ""}`, [id]);
    if (!ev) throw new ApiError(404, "event not found");
    return ev;
  }

  /** Send and record the outcome on the participant row. Never throws. */
  async function mailParticipant(p: PRow, mail: Omit<import("./db.ts").Mail, "to">, to = p.email): Promise<boolean> {
    try {
      await mailer.send({ ...mail, to });
      await db.query(
        `update participants set email_status = 'sent', email_error = null, last_emailed_at = $2::timestamptz where id = $1`,
        [p.id, stamp()],
      );
      return true;
    } catch (e) {
      await db.query(`update participants set email_status = 'failed', email_error = $2 where id = $1`, [
        p.id,
        String((e as Error)?.message ?? e).slice(0, 300),
      ]);
      return false;
    }
  }

  async function mailQuiet(to: string, mail: Omit<import("./db.ts").Mail, "to">) {
    try {
      await mailer.send({ ...mail, to });
    } catch (e) {
      console.error("mail failed", to.replace(/^(.).*@/, "$1***@"), (e as Error)?.message);
    }
  }

  async function sendMatch(ev: EventRow, p: PRow, pairs: Pairs, byId: Map<string, PRow>, changed = false) {
    const giftee = byId.get(pairs.get(p.id)!)!;
    const url = participantUrl(await pToken(p));
    const mail = changed
      ? T.assignmentChanged(info(ev), p.name, giftee.name, url)
      : T.assignment(info(ev), p.name, giftee.name, url);
    return await mailParticipant(p, mail);
  }

  async function adminEvent(body: Body): Promise<EventRow> {
    const hash = await sha256Hex(token(body.adminToken));
    const [row] = await db.query<{ id: string }>(`select id from events where admin_token_hash = $1`, [hash]);
    if (!row) throw new ApiError(404, "link not found");
    return await getEvent(db, row.id);
  }

  async function me(body: Body): Promise<{ p: PRow; ev: EventRow }> {
    const hash = await sha256Hex(token(body.token));
    const [p] = await db.query<PRow>(`select ${P_COLS} from participants where token_hash = $1`, [hash]);
    if (!p) throw new ApiError(404, "link not found");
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
    const rows = await q.query<{
      id: string;
      title: string;
      url: string | null;
      note: string | null;
      price: string | null;
      priority: number;
    }>(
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

  async function pingSantaAboutWishlist(ev: EventRow, p: PRow) {
    if (ev.status !== "drawn" || revealed(ev)) return;
    if (p.wishlist_pinged_ms && now().getTime() - p.wishlist_pinged_ms < WISHLIST_PING_MS) return;
    await db.query(`update participants set wishlist_pinged_at = $2::timestamptz where id = $1`, [p.id, stamp()]);
    const pairs = await loadPairs(db, ev.id);
    const santaId = santaOf(pairs, p.id);
    if (!santaId) return;
    const [santa] = await db.query<PRow>(`select ${P_COLS} from participants where id = $1`, [santaId]);
    if (!santa) return;
    await defer(mailQuiet(santa.email, T.wishlistUpdated(info(ev), santa.name, p.name, participantUrl(await pToken(santa)))));
  }

  // ----- handlers -----

  const actions: Record<string, (b: Body) => Promise<unknown>> = {
    async create(b) {
      if (typeof b.passcode !== "string" || b.passcode !== createPasscode) {
        throw new ApiError(403, "wrong passcode");
      }
      const ev = (b.event ?? {}) as Body;
      const name = str(ev.name, "event name", 80)!;
      const date = exchangeDate(ev.exchangeDate);
      const revealAt = parseRevealAt(ev.revealAt, date);
      const budget = str(ev.budget, "budget", 40, false);
      const location = str(ev.location, "location", 120, false);
      const message = str(ev.message, "message", 1000, false);
      const remind = reminderDays(ev.reminderDays);

      const org = (b.organizer ?? {}) as Body;
      const people: { name: string; email: string; organizer: boolean }[] = [
        { name: str(org.name, "your name", 40)!, email: email(org.email, "your email"), organizer: true },
      ];
      if (!Array.isArray(b.participants)) throw new ApiError(400, "participants missing");
      for (const raw of b.participants as Body[]) {
        const n = typeof raw?.name === "string" ? raw.name.trim() : "";
        const e = typeof raw?.email === "string" ? raw.email.trim() : "";
        if (!n && !e) continue; // blank row
        if (!n) throw new ApiError(400, `name missing for ${e}`);
        if (!e) throw new ApiError(400, `email missing for ${n}`);
        people.push({ name: str(n, "name", 40)!, email: email(e), organizer: false });
      }
      const seen = new Set<string>();
      for (const x of people) {
        if (seen.has(x.email)) throw new ApiError(400, `${x.email} is listed twice`);
        seen.add(x.email);
      }
      if (people.length < 3) throw new ApiError(400, "you need at least 3 people (you included)");
      if (people.length > MAX_PARTICIPANTS) throw new ApiError(400, `max ${MAX_PARTICIPANTS} people`);

      const adminToken = randomToken();
      const eventId = crypto.randomUUID();
      await db.tx(async (t) => {
        await t.query(
          `insert into events (id, name, exchange_date, reveal_at, budget, location, message, reminder_days, admin_token_hash, admin_token_enc)
           values ($1, $2, $3::date, $4::timestamptz, $5, $6, $7, $8, $9, $10)`,
          [eventId, name, date, revealAt, budget, location, message, remind, await sha256Hex(adminToken), await seal(keys, adminToken, `admin:${eventId}`)],
        );
        for (const x of people) {
          const id = crypto.randomUUID();
          const tk = await newTokenFor(id);
          await t.query(
            `insert into participants (id, event_id, name, email, is_organizer, token_hash, token_enc) values ($1, $2, $3, $4, $5, $6, $7)`,
            [id, eventId, x.name, x.email, x.organizer, tk.hash, tk.enc],
          );
        }
      });
      const evRow = await getEvent(db, eventId);
      await mailQuiet(people[0].email, T.adminWelcome(info(evRow), people[0].name, adminUrl(adminToken)));
      return { eventId, adminToken };
    },

    async "admin.get"(b) {
      const ev = await adminEvent(b);
      const ps = await participants(db, ev.id);
      const counts = await db.query<{ participant_id: string; n: number }>(
        `select participant_id, count(*)::int as n from wishlist_items w join participants p on p.id = w.participant_id
         where p.event_id = $1 group by participant_id`,
        [ev.id],
      );
      const wl = new Map(counts.map((c) => [c.participant_id, Number(c.n)]));
      const organizer = ps.find((p) => p.is_organizer);
      return {
        event: publicEvent(ev),
        participants: ps.map((p) => ({
          id: p.id,
          name: p.name,
          email: p.email,
          isOrganizer: p.is_organizer,
          bought: p.bought,
          emailStatus: p.email_status,
          emailError: p.email_error,
          lastEmailedAt: p.last_emailed_ms ? new Date(p.last_emailed_ms).toISOString() : null,
          wishlistCount: wl.get(p.id) ?? 0,
        })),
        boughtCount: ps.filter((p) => p.bought).length,
        myPageUrl: organizer ? participantUrl(await pToken(organizer)) : null,
        revealUrl: revealUrl(ev.id),
      };
    },

    async "admin.update"(b) {
      const ev = await adminEvent(b);
      const e = (b.event ?? {}) as Body;
      const name = str(e.name, "event name", 80)!;
      const date = exchangeDate(e.exchangeDate);
      const revealAt = parseRevealAt(e.revealAt, date);
      await db.query(
        `update events set name = $2, exchange_date = $3::date, reveal_at = $4::timestamptz, budget = $5, location = $6,
           message = $7, reminder_days = $8,
           reminder_sent_at = case when exchange_date = $3::date and reminder_days = $8 then reminder_sent_at else null end
         where id = $1`,
        [ev.id, name, date, revealAt, str(e.budget, "budget", 40, false), str(e.location, "location", 120, false), str(e.message, "message", 1000, false), reminderDays(e.reminderDays)],
      );
      return { ok: true };
    },

    async "admin.invite"(b) {
      const ev = await adminEvent(b);
      if (ev.status !== "draft") throw new ApiError(409, "the draw already happened; use resend instead");
      const only = b.participantId ? uuid(b.participantId, "participant") : null;
      const ps = (await participants(db, ev.id)).filter((p) => (only ? p.id === only : p.last_emailed_ms === null));
      let sent = 0;
      for (const p of ps) if (await mailParticipant(p, T.invite(info(ev), p.name, participantUrl(await pToken(p))))) sent++;
      return { sent, failed: ps.length - sent };
    },

    async "admin.draw"(b) {
      const ev0 = await adminEvent(b);
      const { ev, pairs, ps } = await db.tx(async (t) => {
        const ev = await getEvent(t, ev0.id, true);
        if (ev.status !== "draft") throw new ApiError(409, "names were already drawn");
        const ps = await participants(t, ev.id);
        if (ps.length < 3) throw new ApiError(400, "you need at least 3 people");
        const pairs = drawCycle(ps.map((p) => p.id));
        await writePairs(t, ev.id, pairs);
        await t.query(`update events set status = 'drawn', drawn_at = now() where id = $1`, [ev.id]);
        return { ev, pairs, ps };
      });
      const byId = new Map(ps.map((p) => [p.id, p]));
      let sent = 0;
      for (const p of ps) if (await sendMatch(ev, p, pairs, byId)) sent++;
      return { sent, failed: ps.length - sent };
    },

    async "admin.resend"(b) {
      const ev = await adminEvent(b);
      const pid = uuid(b.participantId, "participant");
      const ps = await participants(db, ev.id);
      const p = ps.find((x) => x.id === pid);
      if (!p) throw new ApiError(404, "participant not found");
      let ok: boolean;
      if (ev.status === "draft") ok = await mailParticipant(p, T.invite(info(ev), p.name, participantUrl(await pToken(p))));
      else ok = await sendMatch(ev, p, await loadPairs(db, ev.id), new Map(ps.map((x) => [x.id, x])));
      return { ok };
    },

    async "admin.editParticipant"(b) {
      const ev = await adminEvent(b);
      const pid = uuid(b.participantId, "participant");
      const ps = await participants(db, ev.id);
      const p = ps.find((x) => x.id === pid);
      if (!p) throw new ApiError(404, "participant not found");
      const newName = b.name === undefined ? p.name : str(b.name, "name", 40)!;
      const newEmail = b.email === undefined ? p.email : email(b.email);
      if (newEmail !== p.email && ps.some((x) => x.email === newEmail)) throw new ApiError(400, `${newEmail} is already in the group`);
      if (newEmail === p.email) {
        await db.query(`update participants set name = $2 where id = $1`, [p.id, newName]);
        return { ok: true, emailed: false };
      }
      // Email changed: rotate the link so the old address can't use it, warn the
      // old address (so a peeking organiser is visible), mail the new one.
      const tk = await newTokenFor(p.id);
      await db.query(
        `update participants set name = $2, email = $3, token_hash = $4, token_enc = $5, email_status = 'pending', email_error = null where id = $1`,
        [p.id, newName, newEmail, tk.hash, tk.enc],
      );
      await mailQuiet(p.email, T.emailChanged(info(ev), p.name, newEmail));
      const updated: PRow = { ...p, name: newName, email: newEmail, token_enc: tk.enc };
      let emailed = false;
      if (ev.status === "draft") {
        if (p.last_emailed_ms !== null) emailed = await mailParticipant(updated, T.invite(info(ev), newName, participantUrl(tk.token)));
      } else {
        const fresh = new Map(ps.map((x) => [x.id, x.id === p.id ? updated : x]));
        emailed = await sendMatch(ev, updated, await loadPairs(db, ev.id), fresh);
      }
      return { ok: true, emailed };
    },

    async "admin.addParticipant"(b) {
      const ev0 = await adminEvent(b);
      const name = str(b.name, "name", 40)!;
      const mail = email(b.email);
      const id = crypto.randomUUID();
      const tk = await newTokenFor(id);
      const res = await db.tx(async (t) => {
        const ev = await getEvent(t, ev0.id, true);
        if (revealed(ev)) throw new ApiError(409, "the reveal already happened");
        const ps = await participants(t, ev.id);
        if (ps.some((x) => x.email === mail)) throw new ApiError(400, `${mail} is already in the group`);
        if (ps.length >= MAX_PARTICIPANTS) throw new ApiError(400, `max ${MAX_PARTICIPANTS} people`);
        await t.query(
          `insert into participants (id, event_id, name, email, token_hash, token_enc) values ($1, $2, $3, $4, $5, $6)`,
          [id, ev.id, name, mail, tk.hash, tk.enc],
        );
        if (ev.status !== "drawn") return { ev, changed: null as null | { pairs: Pairs; giver: string } };
        const { pairs, changedGiver } = spliceIn(await loadPairs(t, ev.id), id);
        await writePairs(t, ev.id, pairs);
        return { ev, changed: { pairs, giver: changedGiver } };
      });
      if (res.changed) {
        const ps = await participants(db, res.ev.id);
        const byId = new Map(ps.map((p) => [p.id, p]));
        await sendMatch(res.ev, byId.get(id)!, res.changed.pairs, byId);
        await sendMatch(res.ev, byId.get(res.changed.giver)!, res.changed.pairs, byId, true);
      }
      return { id };
    },

    async "admin.removeParticipant"(b) {
      const ev0 = await adminEvent(b);
      const pid = uuid(b.participantId, "participant");
      const res = await db.tx(async (t) => {
        const ev = await getEvent(t, ev0.id, true);
        if (revealed(ev)) throw new ApiError(409, "the reveal already happened");
        const ps = await participants(t, ev.id);
        const p = ps.find((x) => x.id === pid);
        if (!p) throw new ApiError(404, "participant not found");
        if (p.is_organizer) throw new ApiError(400, "the organiser can't be removed");
        if (ev.status === "draft") {
          await t.query(`delete from participants where id = $1`, [pid]);
          return null;
        }
        if (ps.length - 1 < 3) throw new ApiError(400, "you need at least 3 people");
        const before = await loadPairs(t, ev.id);
        const santa = santaOf(before, pid)!;
        const doomed = [await threadId(keys, pid, before.get(pid)!), await threadId(keys, santa, pid)];
        const { pairs, changedGiver } = spliceOut(before, pid);
        await t.query(`delete from messages where thread_id = any($1::text[])`, [doomed]);
        await t.query(`delete from participants where id = $1`, [pid]);
        await writePairs(t, ev.id, pairs);
        return { ev, pairs, giver: changedGiver };
      });
      if (res) {
        const ps = await participants(db, res.ev.id);
        const byId = new Map(ps.map((p) => [p.id, p]));
        await sendMatch(res.ev, byId.get(res.giver)!, res.pairs, byId, true);
      }
      return { ok: true };
    },

    async "admin.reveal"(b) {
      const ev = await adminEvent(b);
      if (ev.status !== "drawn") throw new ApiError(409, ev.status === "draft" ? "draw the names first" : "already revealed");
      await revealEvent(ev);
      return { ok: true };
    },

    async "admin.delete"(b) {
      const ev = await adminEvent(b);
      if (b.confirm !== ev.name) throw new ApiError(400, "type the event name to confirm");
      await db.query(`delete from events where id = $1`, [ev.id]);
      return { ok: true };
    },

    async me(b) {
      const { p, ev } = await me(b);
      const ps = await participants(db, ev.id);
      const byId = new Map(ps.map((x) => [x.id, x]));
      const out: Record<string, unknown> = {
        event: publicEvent(ev),
        me: { name: p.name, bought: p.bought, isOrganizer: p.is_organizer },
        myWishlist: await wishlist(db, p.id),
        groupSize: ps.length,
        boughtCount: ps.filter((x) => x.bought).length,
      };
      if (ev.status === "draft") return out;
      const pairs = await loadPairs(db, ev.id);
      const gifteeId = pairs.get(p.id);
      const santaId = santaOf(pairs, p.id);
      if (gifteeId) {
        out.giftee = { name: byId.get(gifteeId)?.name, wishlist: await wishlist(db, gifteeId) };
        out.toGiftee = await thread(p.id, gifteeId, "santa");
      }
      if (santaId) out.fromSanta = await thread(santaId, p.id, "giftee");
      if (revealed(ev)) {
        out.reveal = { mySanta: santaId ? byId.get(santaId)?.name : null, chain: chain(pairs, byId, p.id) };
      }
      return out;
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
        const id = uuid(it.id, "item");
        const r = await db.query(
          `update wishlist_items set title = $3, url = $4, note = $5, price = $6, priority = $7 where id = $1 and participant_id = $2 returning id`,
          [id, p.id, title, url, note, price, priority],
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
      await pingSantaAboutWishlist(ev, p);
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
        `select count(*)::int as n from messages where thread_id = $1 and created_at > now() - interval '10 minutes'`,
        [tid],
      );
      if (Number(n) >= 30) throw new ApiError(429, "slow down, elf");
      const fromRole = to === "giftee" ? "santa" : "giftee";
      await db.query(`insert into messages (event_id, thread_id, from_role, body) values ($1, $2, $3, $4)`, [ev.id, tid, fromRole, body]);

      // Notify the other side, at most once per 10 minutes per thread direction.
      const [last] = await db.query<{ at: number }>(
        `select (extract(epoch from last_at) * 1000)::float8 as at from thread_notify where thread_id = $1 and to_role = $2`,
        [tid, to],
      );
      if (!last || now().getTime() - last.at >= CHAT_NOTIFY_MS) {
        await db.query(
          `insert into thread_notify (thread_id, to_role, last_at) values ($1, $2, $3::timestamptz)
           on conflict (thread_id, to_role) do update set last_at = excluded.last_at`,
          [tid, to, stamp()],
        );
        const [other] = await db.query<PRow>(`select ${P_COLS} from participants where id = $1`, [otherId]);
        if (other) {
          const mail = T.chatMessage(info(ev), other.name, fromRole, to === "santa" ? p.name : null, participantUrl(await pToken(other)));
          await defer(mailQuiet(other.email, mail));
        }
      }
      return { thread: to === "giftee" ? await thread(giver, giftee, "santa") : await thread(giver, giftee, "giftee") };
    },

    async lost(b) {
      const addr = email(b.email);
      const work = (async () => {
        const ps = await db.query<PRow & { event_name: string }>(
          `select ${P_COLS}, (select e.name from events e where e.id = participants.event_id) as event_name
           from participants
           where email = $1 and event_id in (select id from events where created_at > now() - interval '400 days')
           order by created_at desc`,
          [addr],
        );
        if (!ps.length) return;
        if (ps.some((p) => p.last_emailed_ms && now().getTime() - p.last_emailed_ms < LOST_THROTTLE_MS)) return;
        const links: { eventName: string; url: string; admin: boolean }[] = [];
        for (const p of ps) {
          links.push({ eventName: p.event_name, url: participantUrl(await pToken(p)), admin: false });
          if (p.is_organizer) {
            const ev = await getEvent(db, p.event_id);
            links.push({ eventName: p.event_name, url: adminUrl(await open(keys, ev.admin_token_enc, `admin:${ev.id}`)), admin: true });
          }
        }
        await mailQuiet(addr, T.yourLinks(links));
        await db.query(`update participants set last_emailed_at = $2::timestamptz where id = any($1::uuid[])`, [ps.map((p) => p.id), stamp()]);
      })();
      await defer(work);
      return { ok: true };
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

  async function revealEvent(ev: EventRow) {
    const r = await db.query(`update events set status = 'revealed' where id = $1 and status = 'drawn' returning id`, [ev.id]);
    if (!r.length) return;
    for (const p of await participants(db, ev.id)) {
      await mailQuiet(p.email, T.revealLive(info(ev), p.name, participantUrl(await pToken(p))));
    }
  }

  /** Daily job: reminders + automatic reveal. */
  async function cron() {
    const nowMs = now().getTime();
    const today = istDate(nowMs);
    let reminders = 0;
    let reveals = 0;
    const evs = await db.query<EventRow>(`select ${EVENT_COLS} from events where status = 'drawn'`);
    for (const ev of evs) {
      if (nowMs >= ev.reveal_ms) {
        await revealEvent(ev);
        reveals++;
        continue;
      }
      const daysLeft = daysBetween(today, ev.exchange_date);
      if (ev.reminder_days > 0 && !ev.reminder_sent_at && daysLeft >= 0 && daysLeft <= ev.reminder_days) {
        await db.query(`update events set reminder_sent_at = now() where id = $1`, [ev.id]);
        const ps = await participants(db, ev.id);
        const byId = new Map(ps.map((p) => [p.id, p]));
        const pairs = await loadPairs(db, ev.id);
        for (const p of ps.filter((x) => !x.bought)) {
          const giftee = byId.get(pairs.get(p.id)!);
          if (!giftee) continue;
          await mailQuiet(p.email, T.reminder(info(ev), p.name, giftee.name, participantUrl(await pToken(p)), daysLeft));
          reminders++;
        }
      }
    }
    return { reminders, reveals };
  }

  return {
    async handle(action: string, body: Body): Promise<unknown> {
      const fn = Object.hasOwn(actions, action) ? actions[action] : undefined;
      if (!fn) throw new ApiError(404, "unknown action");
      return await fn(body);
    },
    cron,
  };
}
