/**
 * The name of a quote card: one per (paragraph, words), so a shared `?h=` link
 * previews with a card showing exactly the words it names (reportsthatmatter-f2e).
 *
 * The key is computed from what the Worker sees in the link: the `?h=` exact,
 * which a long selection carries abbreviated ("opening⋯closing"), with
 * whitespace and typographic variants folded the way `locate` folds them. The
 * build (`pnpm cards`, from the editor's highlights) and the route compute it
 * the same way, so a link that names the same words finds the same card. A
 * synchronous hash, because `shareImage` runs inside a synchronous render.
 */
import { decodeAnchor, encodeAnchor, foldText, normalise } from "../../assets/anchor.js";

/** FNV-1a, 32-bit, as 8 hex digits. Collisions only cost a wrong-but-real card at this scale; none today. */
export function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** `exact` as a `?h=` link carries it: abbreviated past MAX_EXACT, exactly as share.js and citationHref do. */
export function linkExact(exact: string): string {
  return decodeAnchor(encodeAnchor({ prefix: "", exact, suffix: "" }))?.exact ?? exact;
}

/** The card id for these words in this paragraph: `q-<8 hex>`, the file name under assets/cards/<report>/. */
export function quoteCardId(paragraph: string, exact: string): string {
  return `q-${fnv1a(`${paragraph}\n${foldText(normalise(linkExact(exact)))}`)}`;
}

/**
 * The longest quote a card carries whole. `scripts/cards.mjs` (`fitToCard`) cuts a longer one at a sentence, so a card of
 * it no longer shows the words the post links to; at this length `quoteSize` is already at its 34px floor and the text
 * still fits one 630px screen (`assertFits` in cards.mjs fails a card that does not).
 */
export const CARD_QUOTE_LIMIT = 420;

/** A card has one screenful; trim to a sentence boundary rather than mid-word. */
export function fitToCard(text: string, limit: number = CARD_QUOTE_LIMIT): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  if (sentence > limit * 0.5) return cut.slice(0, sentence + 1);
  return `${cut.slice(0, cut.lastIndexOf(" "))}…`;
}
