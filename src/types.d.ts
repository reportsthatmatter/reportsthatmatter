/**
 * Wrangler bundles `*.md` and `*.yaml` as text modules (see the `rules` block in
 * wrangler.toml), so they import as plain strings.
 */
declare module "*.md" {
  const content: string;
  export default content;
}

declare module "*.yaml" {
  const content: string;
  export default content;
}

/** The PNG codec that quantises share cards (scripts/cards.mjs, src/lib/paragraph-card.ts); it ships no types. */
declare module "upng-js" {
  type Image = { width: number; height: number };
  const UPNG: {
    decode(buffer: ArrayBuffer): Image;
    toRGBA8(image: Image): ArrayBuffer[];
    encode(frames: ArrayBuffer[], width: number, height: number, colours: number): ArrayBuffer;
  };
  export default UPNG;
}
