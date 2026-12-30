import { scrypt, randomBytes, timingSafeEqual } from "node:crypto";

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

