// Email templates: inline-styled HTML (email clients ignore <style>) plus a
// plain-text twin. Every interpolated value goes through esc().

import type { Mail } from "./db.ts";

export interface EventInfo {
  name: string;
  exchangeDate: string; // YYYY-MM-DD
  budget: string | null;
  location: string | null;
  message: string | null;
}

const C = {
  night: "#0e1626",
  card: "#fffaf0",
  ink: "#1d2333",
  muted: "#6b6f7b",
  red: "#d7263d",
  blue: "#2f7fd6",
  gold: "#e8b54a",
};

export function esc(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function prettyDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function details(ev: EventInfo): { html: string; text: string } {
  const rows: [string, string][] = [["When", prettyDate(ev.exchangeDate)]];
  if (ev.budget) rows.push(["Budget", ev.budget]);
  if (ev.location) rows.push(["Where", ev.location]);
  const html = rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 12px 4px 0;color:${C.muted};font-size:13px;text-transform:uppercase;letter-spacing:.08em">${esc(k)}</td><td style="padding:4px 0;font-size:15px;color:${C.ink}">${esc(v)}</td></tr>`,
    )
    .join("");
  return {
    html: `<table role="presentation" style="margin:18px 0;border-collapse:collapse">${html}</table>`,
    text: rows.map(([k, v]) => `${k}: ${v}`).join("\n"),
  };
}

function button(url: string, label: string): string {
  return `<table role="presentation" style="margin:22px 0"><tr><td style="border-radius:999px;background:${C.red}"><a href="${esc(url)}" style="display:inline-block;padding:13px 26px;font-family:Georgia,serif;font-size:16px;font-weight:bold;color:#fff;text-decoration:none;border-radius:999px">${esc(label)}</a></td></tr></table>`;
}

function layout(ev: { name: string }, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;padding:0;background:${C.night}">
<table role="presentation" width="100%" style="background:${C.night};padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" style="max-width:520px">
<tr><td style="padding:0 6px 14px;font-family:Georgia,serif;color:${C.gold};font-size:13px;letter-spacing:.2em;text-transform:uppercase">&#10052; ${esc(ev.name)}</td></tr>
<tr><td style="background:${C.card};border-radius:18px;padding:30px 28px;font-family:Helvetica,Arial,sans-serif;color:${C.ink};font-size:15px;line-height:1.55;border-top:6px solid ${C.red};border-bottom:6px solid ${C.blue}">
${bodyHtml}
</td></tr>
<tr><td style="padding:16px 6px;font-family:Helvetica,Arial,sans-serif;color:#8c93a6;font-size:12px;line-height:1.5">Sent by the Secret Santa bot. Keep this link to yourself: it opens your private page. Lost it? Use "Lost your link?" on the site.</td></tr>
</table></td></tr></table></body></html>`;
}

const h1 = (t: string) =>
  `<h1 style="margin:0 0 12px;font-family:Georgia,serif;font-size:26px;line-height:1.2;color:${C.ink}">${t}</h1>`;
const p = (t: string) => `<p style="margin:0 0 12px">${t}</p>`;
const big = (t: string) =>
  `<div style="margin:16px 0;padding:18px;border:2px dashed ${C.gold};border-radius:14px;text-align:center;font-family:Georgia,serif;font-size:30px;font-weight:bold;color:${C.red}">${t}</div>`;

function note(ev: EventInfo): { html: string; text: string } {
  if (!ev.message) return { html: "", text: "" };
  return {
    html: `<div style="margin:14px 0;padding:12px 14px;background:#f3ecdd;border-left:4px solid ${C.gold};border-radius:6px;font-style:italic">${esc(ev.message).replace(/\n/g, "<br>")}</div>`,
    text: `\nFrom the organiser:\n${ev.message}\n`,
  };
}

export function adminWelcome(ev: EventInfo, organizer: string, adminUrl: string): Omit<Mail, "to"> {
  const d = details(ev);
  return {
    subject: `Your Secret Santa "${ev.name}" is set up (organiser link)`,
    html: layout(
      ev,
      h1(`Ho ho ho, ${esc(organizer)}!`) +
        p(`Your event <b>${esc(ev.name)}</b> has been created. This is your <b>organiser link</b>. Use it to send invites, start the draw, resend emails and see who has bought their gift.`) +
        d.html +
        button(adminUrl, "Open organiser page") +
        p(`<span style="color:${C.muted};font-size:13px">You're in the draw too, so the organiser page never shows who got whom. You'll get your own giftee by email like everyone else.</span>`),
    ),
    text: `Ho ho ho, ${organizer}!\n\nYour event "${ev.name}" has been created.\n${d.text}\n\nOrganiser page: ${adminUrl}\n\nYou're in the draw too, so this page never shows who got whom.`,
  };
}

export function invite(ev: EventInfo, name: string, url: string): Omit<Mail, "to"> {
  const d = details(ev);
  const n = note(ev);
  return {
    subject: `You're in the ${ev.name} Secret Santa 🎁`,
    html: layout(
      ev,
      h1(`${esc(name)}, you're in!`) +
        p(`You've been added to <b>${esc(ev.name)}</b>. The draw hasn't happened yet. Meanwhile, start your wishlist so your Secret Santa knows what to get you.`) +
        d.html +
        n.html +
        button(url, "Write my wishlist"),
    ),
    text: `${name}, you're in!\n\nYou've been added to "${ev.name}". The draw hasn't happened yet. Start your wishlist meanwhile.\n${d.text}\n${n.text}\nYour page: ${url}`,
  };
}

export function assignment(ev: EventInfo, name: string, giftee: string, url: string): Omit<Mail, "to"> {
  const d = details(ev);
  const n = note(ev);
  return {
    subject: `🎅 ${ev.name}: your Secret Santa match is in`,
    html: layout(
      ev,
      h1(`${esc(name)}, the names are drawn!`) +
        p(`You are the Secret Santa for`) +
        big(esc(giftee)) +
        p(`Shh, don't tell anyone. Open your page to see their wishlist, ask them questions anonymously and tick it off once you've bought the gift.`) +
        d.html +
        n.html +
        button(url, "Open my Santa page"),
    ),
    text: `${name}, the names are drawn!\n\nYou are the Secret Santa for: ${giftee}\n\nShh, don't tell anyone.\n${d.text}\n${n.text}\nYour page (wishlists, anonymous chat): ${url}`,
  };
}

export function assignmentChanged(ev: EventInfo, name: string, giftee: string, url: string): Omit<Mail, "to"> {
  return {
    subject: `🎅 ${ev.name}: your Secret Santa match changed`,
    html: layout(
      ev,
      h1(`Change of plans, ${esc(name)}`) +
        p(`The group changed after the draw, so you have a <b>new</b> person to buy for:`) +
        big(esc(giftee)) +
        p(`Your earlier match no longer applies.`) +
        button(url, "Open my Santa page"),
    ),
    text: `Change of plans, ${name}.\n\nThe group changed after the draw. You now buy for: ${giftee}\nYour earlier match no longer applies.\n\n${url}`,
  };
}

export function chatMessage(ev: EventInfo, name: string, fromRole: "santa" | "giftee", giftee: string | null, url: string): Omit<Mail, "to"> {
  const who = fromRole === "santa" ? "Your Secret Santa" : `${giftee ?? "Your giftee"}`;
  const subject = fromRole === "santa" ? `🤫 Your Secret Santa sent you a message` : `💬 ${giftee ?? "Your giftee"} replied to you, Santa`;
  return {
    subject,
    html: layout(ev, h1(`${esc(who)} wrote to you`) + p(`Hey ${esc(name)}, there's a new message waiting on your page. (Messages are shown there, not in email, to keep things secret.)`) + button(url, "Read it")),
    text: `Hey ${name}, ${who} wrote to you. Read it on your page: ${url}`,
  };
}

export function wishlistUpdated(ev: EventInfo, name: string, giftee: string, url: string): Omit<Mail, "to"> {
  return {
    subject: `📝 ${giftee} updated their wishlist`,
    html: layout(ev, h1(`Psst, ${esc(name)}`) + p(`<b>${esc(giftee)}</b> just updated their wishlist. Have a look before you shop.`) + button(url, "See the wishlist")),
    text: `Psst, ${name}: ${giftee} just updated their wishlist.\n${url}`,
  };
}

export function reminder(ev: EventInfo, name: string, giftee: string, url: string, daysLeft: number): Omit<Mail, "to"> {
  const when = daysLeft <= 0 ? "today" : daysLeft === 1 ? "tomorrow" : `in ${daysLeft} days`;
  return {
    subject: `⏰ ${ev.name} is ${when}. Got ${giftee}'s gift?`,
    html: layout(
      ev,
      h1(`Tick tock, ${esc(name)}`) +
        p(`The gift exchange is <b>${esc(when)}</b> and you haven't marked <b>${esc(giftee)}</b>'s gift as bought yet.`) +
        p(`Already sorted? Tick "Gift bought" on your page so the organiser stops worrying.`) +
        button(url, "Open my Santa page"),
    ),
    text: `Tick tock, ${name}. The gift exchange is ${when} and you haven't marked ${giftee}'s gift as bought.\n${url}`,
  };
}

export function revealLive(ev: EventInfo, name: string, url: string): Omit<Mail, "to"> {
  return {
    subject: `🎉 ${ev.name}: the Secret Santa reveal is live`,
    html: layout(ev, h1(`Time to unmask, ${esc(name)}!`) + p(`The secret's out. Find out who your Santa was and see the whole chain.`) + button(url, "See the reveal")),
    text: `Time to unmask, ${name}! See who your Santa was: ${url}`,
  };
}

export function yourLinks(links: { eventName: string; url: string; admin: boolean }[]): Omit<Mail, "to"> {
  const list = links
    .map((l) => `<li style="margin:0 0 10px"><b>${esc(l.eventName)}</b>${l.admin ? " (organiser)" : ""}<br><a href="${esc(l.url)}" style="color:${C.red}">${esc(l.url)}</a></li>`)
    .join("");
  return {
    subject: "🔑 Your Secret Santa links",
    html: layout({ name: "Secret Santa" }, h1("Here are your links") + `<ul style="padding-left:18px">${list}</ul>` + p(`<span style="color:${C.muted};font-size:13px">Someone (hopefully you) asked for these on the site.</span>`)),
    text: "Here are your Secret Santa links:\n\n" + links.map((l) => `${l.eventName}${l.admin ? " (organiser)" : ""}: ${l.url}`).join("\n"),
  };
}

export function emailChanged(ev: EventInfo, name: string, newEmail: string): Omit<Mail, "to"> {
  return {
    subject: `${ev.name}: your Secret Santa email was changed`,
    html: layout(ev, h1(`Heads up, ${esc(name)}`) + p(`The organiser changed your email for <b>${esc(ev.name)}</b> to <b>${esc(newEmail)}</b>. Your old link no longer works. If you didn't expect this, tell the group.`)),
    text: `Heads up, ${name}: the organiser changed your email for "${ev.name}" to ${newEmail}. Your old link no longer works. If you didn't expect this, tell the group.`,
  };
}
