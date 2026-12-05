import { renderLayout, escapeHtml } from "./layout";
import { decodeAnchor, locate } from "../../assets/anchor.js";
import { cardPath, defaultCardPath, SITE_ORIGIN } from "./card";
import { citationMeta } from "../lib/structured-data";
import { fullTextTitle } from "../lib/titles";
import { quoteCardId } from "../lib/card-key";
import { CARDS } from "../generated/cards";
import { MARKS } from "../generated/marks";

export type ReportMeta = {
  id?: string;
  title: string;
  authors?: string;
  published_at?: string;
  source_url?: string;
  common_name?: string;
  also_known_as?: string[];
  issued_by?: string;
  date_published?: string;
  repo?: string;
  license?: { name: string; url: string };
};

/**
 * Where a report's full text sits as Markdown, on GitHub (`full.md` at the root of its own repo). The repo
 * comes from the registry (`repo`), never from the site id: they differ (litvinenko-inquiry is
 * uk-litvinenko-inquiry). `HEAD` is the repo's default branch, which is `main` in most and `master` in a few.
 * The github.com blob view, not raw.githubusercontent, so it reads as a page.
 */
export function markdownUrl(meta: Pick<ReportMeta, "repo">): string | null {
  return meta.repo ? `https://github.com/reportsthatmatter/${meta.repo}/blob/HEAD/full.md` : null;
}

export const MARKDOWN_LINK_TEXT = "Full text as Markdown (GitHub)";

/** The link, as a fragment of a byline line. Empty where the report has no repo. */
export function markdownLink(meta: Pick<ReportMeta, "repo">): string {
  const url = markdownUrl(meta);
  return url ? `<a href="${escapeHtml(url)}" rel="nofollow">${MARKDOWN_LINK_TEXT} ↗</a>` : "";
}

/**
 * The year a report was published, from its registry date ("13 April 2011",
 * "January 2025"). A reader arriving from a link needs to know at a glance
 * whether they are reading about 1986 or 2025 (reportsthatmatter-wz2).
 */
export function publicationYear(meta: Pick<ReportMeta, "published_at">): string | null {
  return meta.published_at?.match(/\b(1[89]|20)\d{2}\b/)?.[0] ?? null;
}

/**
 * Pulls a paragraph's plain text out of the rendered HTML.
 *
 * Reading it back off the render rather than recomputing it from the markdown
 * means the preview can never disagree with the page — one source of ids.
 */
export function extractParagraph(html: string, id: string): string | null {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = html.match(new RegExp(`<p id="${escaped}"[^>]*>([\\s\\S]*?)</p>`));
  if (!match) return null;

  return match[1]
    // Drop the whole sidenote apparatus — the citation text and the superscript
    // marker. Left in, a quoted passage reads "…delay it.4 In service of…".
    // Any sidenote class: a note over 400 characters is `sidenote long`.
    .replace(/<span class="sidenote(?: [^"]*)?">[\s\S]*?<\/span>/g, "")
    .replace(/<label class="sidenote-toggle"[\s\S]*?<\/label>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/¶/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The passage a share link points at: the words it names if it names words,
 * and the paragraph holding them otherwise.
 *
 * A quote whose words are no longer in the paragraph falls back to the
 * paragraph. Previewing text we could not show the reader would be the same
 * failure as a citation resolving to something else, one step earlier.
 */
export function quotedPassage(
  html: string,
  paragraphId: string,
  anchor?: string
): string | null {
  const paragraph = extractParagraph(html, paragraphId);
  if (!paragraph) return null;

  const selector = decodeAnchor(anchor);
  if (!selector) return paragraph;

  const found = locate(paragraph, selector);
  return found ? paragraph.slice(found.start, found.end) : paragraph;
}

export function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > limit * 0.6 ? lastSpace : limit)}…`;
}

/** The longest meta / og:description we write: link cards cut around 100-200, search results near 160 (reportsthatmatter-ntjx). */
export const MAX_DESCRIPTION = 200;

/** A description no longer than MAX_DESCRIPTION, cut at a word boundary with an ellipsis. */
export function capDescription(text: string): string {
  return truncate(text, MAX_DESCRIPTION - 1);
}

/** The first sentence of a paragraph, capped at MAX_DESCRIPTION. */
export function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const end = flat.search(/[.!?](?=\s|$)/);
  return capDescription(end === -1 ? flat : flat.slice(0, end + 1));
}

/** `“quote” — Title`, with the quote cut so the whole fits in MAX_DESCRIPTION. */
export function quoteDescription(quoted: string, title: string): string {
  const room = Math.max(40, MAX_DESCRIPTION - title.length - 5);
  return capDescription(`“${truncate(quoted, room)}” — ${title}`);
}

/**
 * Only advertise a card that exists — an og:image pointing at a 404 is worse
 * than no image at all.
 *
 * A link that names words (`?h=`) gets the quote card for exactly those words
 * when one was rendered (an editor's `card: true` highlight, f2e), and
 * otherwise the report's default card: never the paragraph's curated card,
 * which shows whatever words it was made from and would caption the link with
 * a quotation it does not make. A link to a whole paragraph gets that
 * paragraph's curated card if it has one, and otherwise the card rendered for
 * it at the edge once that exists (`paragraphCard`, reportsthatmatter-2888;
 * src/lib/paragraph-card.ts). The report's own default card (its
 * title, not a quote) is the floor (reportsthatmatter-obw); `renderLayout`'s
 * site-wide card is the floor below that, for a report with no id at all.
 */
export function shareImage(meta: ReportMeta, highlighted?: string, anchor?: string, paragraphCard?: string): string | undefined {
  if (meta.id && highlighted) {
    const words = decodeAnchor(anchor)?.exact;
    if (words) {
      const id = quoteCardId(highlighted, words);
      if (CARDS.has(`${meta.id}/${id}`)) return cardPath(meta.id, id);
    } else if (CARDS.has(`${meta.id}/${highlighted}`)) {
      return cardPath(meta.id, highlighted);
    } else if (paragraphCard) {
      return paragraphCard;
    }
  }

  const defaultKey = meta.id ? `${meta.id}/default` : null;
  return defaultKey && CARDS.has(defaultKey) ? defaultCardPath(meta.id!) : undefined;
}

/** Words for a share card's `og:image:alt`: the quotation when it has one, else the report's title. */
export function shareImageAlt(meta: ReportMeta, quoted: string | null): string {
  return quoted ? `“${truncate(quoted, 400)}” — ${meta.title}` : meta.title;
}

/**
 * The URL a shared link previews as (`og:url`): the page, plus the `?p=` and
 * `?h=` that name the passage, so two quotes from one section are two
 * previews, not one.
 */
export function sharedUrl(path: string, highlighted?: string, anchor?: string): string {
  if (!highlighted) return `${SITE_ORIGIN}${path}`;
  return `${SITE_ORIGIN}${path}?p=${encodeURIComponent(highlighted)}${anchor ? `&h=${encodeURIComponent(anchor)}` : ""}`;
}

/**
 * The title, description and share image for a report's `/full` page.
 *
 * A link shared into a feed is judged entirely on its preview. When the link
 * points at a passage, the preview should be that passage — not boilerplate
 * about the site.
 *
 * Takes the quoted text rather than deriving it, so that the `?p=` request
 * path can extract it from the *section* holding the paragraph (≤0.7 MB)
 * instead of the whole report (up to 19 MB) — see the content-publishing
 * plan §8 step 1.
 */
export function reportPreview(
  meta: ReportMeta,
  quoted: string | null,
  highlighted?: string,
  anchor?: string,
  paragraphCard?: string
): { title: string; description: string; image?: string; imageAlt: string } {
  const byline = [meta.authors, meta.published_at].filter(Boolean).join(" · ");

  return {
    title: fullTextTitle(meta),
    description: quoted
      ? quoteDescription(quoted, meta.title)
      : capDescription(`${meta.title}${byline ? ` — ${byline}` : ""}. Read the full text with linkable paragraphs.`),
    image: shareImage(meta, highlighted, anchor, paragraphCard),
    imageAlt: shareImageAlt(meta, quoted),
  };
}

/**
 * What the panel a `?p=` link lands on needs to name its source (decision hbnj): the official
 * document and, where the report has them, its processing notes. Data attributes on the report body,
 * the same on every request (tests/head.test.ts), read by assets/passage-panel.js.
 */
export function sourceAttributes(meta: ReportMeta, processingNotes = false): string {
  const edition = processingNotes && meta.id ? `/reports/${meta.id}/processing` : "";
  return `data-source-url="${escapeHtml(meta.source_url ?? "")}"
      data-edition-url="${escapeHtml(edition)}"`;
}

/** The frontispiece slot, in CSS px — a plate of any proportion fits inside. */
const FRONTISPIECE = { width: 300, height: 220 };

/**
 * A report's plate (#99), set above its title the way a frontispiece faces a
 * title page. Empty for a report with no plate — the header then reads exactly
 * as it did before marks existed. Decorative, so no alt: the title is the text.
 */
export function frontispiece(id: string | undefined): string {
  const mark = id ? MARKS[id] : undefined;
  if (!id || !mark) return "";
  const scale = Math.min(FRONTISPIECE.width / mark.width, FRONTISPIECE.height / mark.height);
  return `<div class="frontispiece" aria-hidden="true"><img src="/assets/marks/${escapeHtml(id)}.webp" alt="" width="${Math.round(mark.width * scale)}" height="${Math.round(mark.height * scale)}" decoding="async" /></div>`;
}

/**
 * `/full` for a link-preview fetcher when the real page is too big for it to read (decision 0019):
 * the same head as `renderReport` (title, description, card, canonical), a one-paragraph summary
 * and a link to the contents page. Never served to anyone else.
 */
export function renderReportPreviewOnly(
  meta: ReportMeta,
  summary: string,
  quoted: string | null,
  highlighted?: string,
  anchor?: string,
  /** The paragraph's own share card, when one has been rendered (src/lib/paragraph-card.ts). */
  paragraphCard?: string
): string {
  const byline = [meta.authors, meta.published_at].filter(Boolean).join(" · ");
  const { title, description, image, imageAlt } = reportPreview(meta, quoted, highlighted, anchor, paragraphCard);
  const id = escapeHtml(meta.id ?? "");
  const body = `
<main>
  <article>
    <header class="report-header wrap">
      <div class="measure">
        <p class="kicker mono">Report</p>
        <h1>${escapeHtml(meta.title)}</h1>
        ${byline ? `<p class="byline mono">${escapeHtml(byline)}</p>` : ""}
        ${quoted ? `<blockquote class="serif">“${escapeHtml(truncate(quoted, 400))}”</blockquote>` : ""}
        <p>${escapeHtml(summary)}</p>
        <p class="mono"><a href="/reports/${id}">Read ${escapeHtml(meta.title)}: contents and linkable paragraphs →</a></p>
      </div>
    </header>
  </article>
</main>`;
  return renderLayout(title, body, {
    description,
    image,
    imageAlt,
    url: sharedUrl(`/reports/${meta.id ?? ""}/full`, highlighted, anchor),
    canonical: `${SITE_ORIGIN}/reports/${meta.id ?? ""}/full`,
    extraMeta: citationMeta(meta),
  });
}

export function renderReport(
  meta: ReportMeta,
  html: string,
  /** Paragraph id from `?p=`, used to preview the quoted passage when shared. */
  highlighted?: string,
  /** Quote anchor from `?h=`, naming the words within that paragraph. */
  anchor?: string,
  options: { processingNotes?: boolean; /** The paragraph's own share card, when one has been rendered. */ paragraphCard?: string } = {}
): string {
  const byline = [meta.authors, meta.published_at].filter(Boolean).join(" · ");
  const quoted = highlighted ? quotedPassage(html, highlighted, anchor) : null;
  const { title, description, image, imageAlt } = reportPreview(meta, quoted, highlighted, anchor, options.paragraphCard);

  const body = `
<main>
  <article>
    <header class="report-header wrap">
      <div class="measure">
        ${frontispiece(meta.id)}
        <p class="kicker mono">Report</p>
        <h1>${escapeHtml(meta.title)}</h1>
        ${byline ? `<p class="byline mono">${escapeHtml(byline)}</p>` : ""}
        ${
          meta.source_url
            ? `<p class="byline mono"><a href="${escapeHtml(meta.source_url)}" rel="nofollow">Original document ↗</a></p>`
            : ""
        }
      </div>
    </header>
    <div class="prose wrap measure" id="report-body"
      data-report="${escapeHtml(meta.id ?? "")}"
      data-report-title="${escapeHtml(meta.title)}"
      data-section=""
      data-section-title=""
      ${sourceAttributes(meta, options.processingNotes)}>
      ${html}
    </div>
  </article>
</main>
<div class="share-pop" id="share-pop" role="dialog" aria-label="Share selection">
  <button type="button" data-action="share" hidden>Share</button>
  <button type="button" data-action="copy-link">Copy link</button>
  <button type="button" data-action="copy-quote">Copy quote</button>
  <button type="button" data-action="save">Save</button>
</div>`;

  return renderLayout(title, body, {
    description,
    scripts: ["/assets/share.js", "/assets/highlight.js", "/assets/social-proof.js", "/assets/tables.js"],
    image,
    imageAlt,
    url: sharedUrl(`/reports/${meta.id ?? ""}/full`, highlighted, anchor),
    canonical: `${SITE_ORIGIN}/reports/${meta.id ?? ""}/full`,
    extraMeta: citationMeta(meta),
  });
}
