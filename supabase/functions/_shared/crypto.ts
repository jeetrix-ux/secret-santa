// Tokens, hashes and at-rest encryption. Web Crypto only, so this runs
// unchanged in Deno (Edge Functions) and Node (tests).

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64urlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(text: string): Uint8Array<ArrayBuffer> {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const s = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** 32 random bytes, URL-safe: what goes in a magic link. */
export function randomToken(): string {
  return b64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export interface Keys {
  aes: CryptoKey;
  hmac: CryptoKey;
}

/** ASSIGNMENT_KEY is 32 random bytes, base64url. Generate with `generateKeyB64()`. */
export async function importKeys(keyB64: string): Promise<Keys> {
  const raw = b64urlDecode(keyB64.trim());
  if (raw.length !== 32) throw new Error("ASSIGNMENT_KEY must be 32 bytes (base64url)");
  const aes = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  const hmac = await crypto.subtle.importKey(
    "raw",
    raw,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return { aes, hmac };
}

export function generateKeyB64(): string {
  return b64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
}

/** AES-GCM with associated data; output = base64url(iv || ciphertext). */
export async function seal(keys: Keys, plaintext: string, aad: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: enc.encode(aad) },
      keys.aes,
      enc.encode(plaintext),
    ),
  );
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return b64urlEncode(out);
}

export async function open(keys: Keys, sealed: string, aad: string): Promise<string> {
  const raw = b64urlDecode(sealed);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: raw.slice(0, 12), additionalData: enc.encode(aad) },
    keys.aes,
    raw.slice(12),
  );
  return dec.decode(pt);
}

/** Opaque chat thread id for the (giver, giftee) pair. */
export async function threadId(keys: Keys, giverId: string, gifteeId: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", keys.hmac, enc.encode(`thread:${giverId}:${gifteeId}`));
  return b64urlEncode(new Uint8Array(sig)).slice(0, 32);
}

/** Short unguessable code for the group join link. */
export function randomCode(): string {
  return b64urlEncode(crypto.getRandomValues(new Uint8Array(9)));
}

const PIN_ITER = 60_000;

/** PBKDF2-SHA256 PIN hash, stored as "pbkdf2$iter$salt$hash". */
export async function hashPin(pin: string, saltB64?: string, iter = PIN_ITER): Promise<string> {
  const salt = saltB64 ? b64urlDecode(saltB64) : crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const base = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, base, 256);
  return `pbkdf2$${iter}$${b64urlEncode(salt)}$${b64urlEncode(new Uint8Array(bits))}`;
}

export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  const [scheme, iter, salt, want] = stored.split("$");
  if (scheme !== "pbkdf2" || !iter || !salt || !want) return false;
  const got = (await hashPin(pin, salt, Number(iter))).split("$")[3];
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}
