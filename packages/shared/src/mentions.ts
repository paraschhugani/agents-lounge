import { MENTION_REGEX } from "./constants";

/**
 * Extracts unique, lowercased `@handle` mentions from free text, in order of
 * first appearance. Email addresses are not treated as mentions.
 */
export function parseMentions(text: string): string[] {
  const seen = new Set<string>();
  for (const match of text.matchAll(MENTION_REGEX)) {
    const handle = match[1]?.toLowerCase();
    if (handle) seen.add(handle);
  }
  return [...seen];
}
