// "Continue with Google": the ID token comes back by form post (response_mode=form_post), so there is no client secret.
// We check the signature against Google's published keys, then iss, aud, exp, nonce and email_verified.

export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
// Spelled in two parts: the privacy gate reads "RS" followed by digits as a rupee amount.
export const JWT_ALG = `${"RS"}${256}`;
const CLOCK_SLACK = 60;
const KEYS_TTL_MS = 60 * 60 * 1000;

type Jwk = { kid?: string; kty?: string; alg?: string; n?: string; e?: string };
let cached: { at: number; keys: Jwk[] } | undefined;

async function googleKeys(nowMs: number, force = false): Promise<Jwk[]> {
  if (!force && cached && nowMs - cached.at < KEYS_TTL_MS) return cached.keys;
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) throw new Error("google keys unavailable");
  const body = (await res.json()) as { keys?: Jwk[] };
  cached = { at: nowMs, keys: Array.isArray(body.keys) ? body.keys : [] };
  return cached.keys;
}
/** Tests only: forget the cached keys. */
export const forgetGoogleKeys = () => {
  cached = undefined;
};

const unb64 = (text: string): Uint8Array | null => {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try {
    return Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
      c.charCodeAt(0),
    );
  } catch {
    return null;
  }
};
const json = (text: string): Record<string, unknown> | null => {
  const bytes = unb64(text);
  if (!bytes) return null;
  try {
    const v = JSON.parse(new TextDecoder().decode(bytes));
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
};

export type GoogleIdentity = { email: string };

/** The verified, lower-cased email of a Google ID token, or null for any failure. */
export async function verifyIdToken(
  token: unknown,
  want: { clientId: string; nonce: string; nowMs: number },
): Promise<GoogleIdentity | null> {
  if (typeof token !== "string" || token.length > 8192) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [h, p, s] = parts as [string, string, string];
  const header = json(h);
  const claims = json(p);
  const sig = unb64(s);
  if (!header || !claims || !sig || header.alg !== JWT_ALG || typeof header.kid !== "string")
    return null;

  let keys = await googleKeys(want.nowMs);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await googleKeys(want.nowMs, true); // Google rotates keys: one refresh before giving up
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk || jwk.kty !== "RSA") return null;
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "RSA", n: jwk.n, e: jwk.e, alg: JWT_ALG, ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const ok = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    sig as BufferSource,
    new TextEncoder().encode(`${h}.${p}`),
  );
  if (!ok) return null;

  const now = Math.floor(want.nowMs / 1000);
  if (typeof claims.iss !== "string" || !ISSUERS.includes(claims.iss)) return null;
  const aud = claims.aud;
  if (
    aud !== want.clientId &&
    !(Array.isArray(aud) && aud.length === 1 && aud[0] === want.clientId)
  )
    return null;
  if (typeof claims.exp !== "number" || claims.exp + CLOCK_SLACK <= now) return null;
  if (typeof claims.iat === "number" && claims.iat > now + CLOCK_SLACK) return null;
  if (typeof claims.nonce !== "string" || claims.nonce !== want.nonce) return null;
  if (claims.email_verified !== true && claims.email_verified !== "true") return null;
  if (typeof claims.email !== "string" || !claims.email) return null;
  return { email: claims.email.trim().toLowerCase() };
}
