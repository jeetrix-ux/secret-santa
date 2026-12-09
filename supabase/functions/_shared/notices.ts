// In-site inbox messages. Plain text only: the site renders them as text.

export interface Notice {
  kind: string;
  title: string;
  body: string;
  tab: "inbox" | "theirs" | "ask" | "mine" | "santa" | "reveal" | null;
}

export interface EventInfo {
  name: string;
  exchangeDate: string; // YYYY-MM-DD
  budget: string | null;
  location: string | null;
  message: string | null;
}

export function prettyDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}

function details(ev: EventInfo): string {
  const lines = [`When: ${prettyDate(ev.exchangeDate)}`];
  if (ev.budget) lines.push(`Budget: ${ev.budget}`);
  if (ev.location) lines.push(`Where: ${ev.location}`);
  if (ev.message) lines.push("", `From the organiser: "${ev.message}"`);
  return lines.join("\n");
}

export const welcome = (ev: EventInfo): Notice => ({
  kind: "welcome",
  title: "You're in 🎄",
  body: `Welcome to ${ev.name}. Start your wishlist so your Secret Santa has ideas. You'll get a message here as soon as names are drawn.\n\n${details(ev)}`,
  tab: "mine",
});

export const organizerLinks = (adminUrl: string, joinUrl: string): Notice => ({
  kind: "organizer",
  title: "Your organiser links",
  body: `Organiser page (keep this to yourself):\n${adminUrl}\n\nGroup join link (post this in the group chat):\n${joinUrl}\n\nThe organiser page never shows who got whom, so you can play too.`,
  tab: null,
});

export const assignment = (ev: EventInfo, giftee: string): Notice => ({
  kind: "assignment",
  title: "🎅 Names are drawn",
  body: `You are the Secret Santa for ${giftee}.\n\nShh, don't tell anyone. Check their wishlist, ask them questions anonymously, and tick "Gift bought" once it's sorted.\n\n${details(ev)}`,
  tab: "theirs",
});

export const assignmentChanged = (giftee: string): Notice => ({
  kind: "assignment",
  title: "🎅 Your match changed",
  body: `The group changed after the draw, so you have a new person to buy for: ${giftee}.\n\nYour earlier match no longer applies.`,
  tab: "theirs",
});

export const santaWrote = (): Notice => ({
  kind: "chat-santa",
  title: "🤫 Your Secret Santa sent you a message",
  body: "Open My Santa to read it and reply. They won't see your reply's sender, but they know it's you.",
  tab: "santa",
});

export const gifteeReplied = (giftee: string): Notice => ({
  kind: "chat-giftee",
  title: `💬 ${giftee} replied`,
  body: `${giftee} answered your message. Open Ask ${giftee} to read it.`,
  tab: "ask",
});

export const wishlistUpdated = (giftee: string): Notice => ({
  kind: "wishlist",
  title: `📝 ${giftee} updated their wishlist`,
  body: `Have a look before you shop.`,
  tab: "theirs",
});

export const reminder = (giftee: string, daysLeft: number): Notice => {
  const when = daysLeft <= 0 ? "today" : daysLeft === 1 ? "tomorrow" : `in ${daysLeft} days`;
  return {
    kind: "reminder",
    title: `⏰ The exchange is ${when}`,
    body: `You haven't marked ${giftee}'s gift as bought yet. Already sorted? Tick "Gift bought" so the organiser stops worrying.`,
    tab: "theirs",
  };
};

export const revealLive = (): Notice => ({
  kind: "reveal",
  title: "🎉 The reveal is live",
  body: "The secret's out. See who your Santa was, and the whole chain.",
  tab: "reveal",
});

export const pinReset = (): Notice => ({
  kind: "pin-reset",
  title: "🔑 Your PIN was reset",
  body: "The organiser reset your PIN, and you set a new one when you came back. If you didn't ask for this, tell the group.",
  tab: null,
});
