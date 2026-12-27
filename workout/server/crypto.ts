import { scrypt, randomBytes, timingSafeEqual, createHash, createHmac } from "node:crypto";

// ---------------------------------------------------------------------------
// Password hashing: scrypt (memory-hard, built into Node, recommended by OWASP).
// N=2^17, r=8, p=1 uses 128 MiB per hash. Format: scrypt$N$r$p$salt$hash
// ---------------------------------------------------------------------------
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, keylen: 64 };
const MAXMEM = 256 * 1024 * 1024;

function scryptAsync(pw: string, salt: Buffer, N: number, r: number, p: number, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(pw.normalize("NFKC"), salt, keylen, { N, r, p, maxmem: MAXMEM }, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

// At most two hashes run at once so a burst of logins can't exhaust memory.
let active = 0;
const waiting: Array<() => void> = [];
async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= 2) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await limited(() => scryptAsync(password, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p, SCRYPT.keylen));
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, "base64");
  const key = await limited(() =>
    scryptAsync(password, Buffer.from(saltB64, "base64"), Number(N), Number(r), Number(p), expected.length),
  );
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** Hash of a random password, used so unknown usernames take as long as real ones. */
let dummy: Promise<string> | null = null;
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword(randomBytes(32).toString("hex"));
  return dummy;
}

// Short list of passwords that pass the length rule but are still terrible.
const COMMON = new Set([
  "password1234", "123456789012", "qwertyuiopas", "letmeinletmein", "iloveyou1234",
  "passwordpassword", "aaaaaaaaaaaa", "workoutworkout", "changemechangeme",
]);

export function passwordProblem(password: string, username?: string): string | null {
  if (password.length < 12) return "Use at least 12 characters.";
  if (password.length > 128) return "Use 128 characters or fewer.";
  if (username && password.toLowerCase().includes(username.toLowerCase())) return "Don't include the username.";
  if (COMMON.has(password.toLowerCase())) return "That password is too common.";
  if (new Set(password).size < 5) return "Use more varied characters.";
  return null;
}

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

// ---------------------------------------------------------------------------
// TOTP (RFC 6238): 30-second steps, 6 digits, SHA-1 (what authenticator apps expect).
// ---------------------------------------------------------------------------
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.replace(/=+$/, "").toUpperCase();
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error("bad base32");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const newTotpSecret = () => base32Encode(randomBytes(20));

export function totpAt(secret: string, step: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", base32Decode(secret)).update(msg).digest();
  const off = h[h.length - 1] & 0xf;
  const code = ((h.readUInt32BE(off) & 0x7fffffff) % 1_000_000).toString();
  return code.padStart(6, "0");
}

/**
 * Checks a code against the current step ±1. Returns the matched step so the
 * caller can reject replays (a step may only be used once), or null.
 */
export function verifyTotp(secret: string, code: string, lastUsedStep: number, nowMs = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const step = Math.floor(nowMs / 30_000);
  for (const s of [step - 1, step, step + 1]) {
    if (s <= lastUsedStep) continue;
    if (safeEqual(totpAt(secret, s), code)) return s;
  }
  return null;
}
