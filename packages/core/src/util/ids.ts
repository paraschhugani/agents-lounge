import { createHash, randomBytes } from "node:crypto";

const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz"; // Crockford base32, lowercase

function base32(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += ALPHABET[b & 31];
  return out;
}

/** Entity id prefixes. */
export type IdPrefix = "ws" | "ag" | "key" | "ses" | "lt" | "bt" | "msg" | "ch" | "ev";

/**
 * Roughly time-sortable random ids, e.g. `bt_0kz3m9q2xa7fh3n8cw5tr`.
 * 9 chars of millisecond timestamp + 12 random chars.
 */
export function newId(prefix: IdPrefix, now: Date = new Date()): string {
  const time = now.getTime().toString(32).padStart(9, "0");
  return `${prefix}_${time}${base32(randomBytes(12))}`;
}

/** URL-safe random secret. */
export const randomSecret = (bytes = 32): string => randomBytes(bytes).toString("base64url");

export const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");
