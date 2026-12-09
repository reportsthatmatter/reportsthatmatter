import { describe, expect, it } from "vitest";
import { exportRows, fitPost, platformLength, platformLink, toCsv, X_URL_WEIGHT } from "../scripts/lib/posts-export";
import type { QueueEntry, QueueItem, QueueThread } from "../src/lib/posts";

const LINK = "https://reportsthatmatter.org/reports/r?p=para&h=|some%20words|&src=bsky";
const item = (id: string, scheduled: string, extra: Partial<QueueItem> = {}): QueueItem => ({
  id,
  report: "r",
  paragraph: "para",
  quote: "Q",
  text: `Hook for ${id}.\n\n— Report, p. 1`,
  link: `${LINK}&n=${id}`,
  card: `assets/cards/r/${id}.png`,
  scheduled,
  posted_url: null,
  ...extra,
});

describe("platform lengths (y2y8.17)", () => {
  it("counts graphemes, not code points or UTF-16 units", () => {
    const decomposed = "é".repeat(10); // é as e + combining acute: 20 code points, 10 graphemes
    expect(platformLength(decomposed, "linkedin")).toBe(10);
    expect(platformLength("🇬🇧", "linkedin")).toBe(1); // a flag is two code points, four UTF-16 units
    expect(platformLength(decomposed, "x")).toBe(10); // NFC first, as X does
  });

  it("counts as X does: any address 23, an emoji 2, “ ” and — 1, CJK 2", () => {
    expect(platformLength(`a ${LINK}`, "x")).toBe(2 + X_URL_WEIGHT);
    expect(platformLength("👍🏽", "x")).toBe(2);
    expect(platformLength("“a”—", "x")).toBe(4);
    expect(platformLength("日本", "x")).toBe(4);
    expect(platformLength(`a ${LINK}`, "linkedin")).toBe(2 + LINK.length);
  });

  it("swaps src=bsky for the platform and leaves the rest of the link alone", () => {
    expect(platformLink(`${LINK}&thread=t`, "x")).toBe(LINK.replace("src=bsky", "src=x") + "&thread=t");
    expect(platformLink(LINK, "linkedin")).toMatch(/&src=linkedin$/);
  });
});

describe("fitPost", () => {
  const long = "Fact one is stated here in plain words. ".repeat(6).trim(); // 239 characters

  it("keeps a post that fits whole, with the link after a blank line", () => {
    const f = fitPost("A hook.\n\n— Report, p. 2", LINK, "x");
    expect(f).toMatchObject({ fit: "whole", fits: true });
    expect(f.text).toBe(`A hook.\n\n— Report, p. 2\n\n${platformLink(LINK, "x")}`);
  });

  it("leaves out the source line first, keeping the hook and any context line whole", () => {
    const f = fitPost(`${long}\n\n— A Long Report Name, p. 12\n\nContext.`, LINK, "x");
    expect(f.fit).toBe("no-source-line");
    expect(f.text).toBe(`${long}\n\nContext.\n\n${platformLink(LINK, "x")}`);
    expect(f.length).toBeLessThanOrEqual(280);
  });

  it("only then cuts the opening at a word, never past the limit, and marks a quotation as elided", () => {
    for (const n of [7, 9, 20]) {
      const hook = "Word ".repeat(n * 10).trim();
      const f = fitPost(`${hook}\n\n— Report, p. 1`, LINK, "x");
      expect(f.fits).toBe(true);
      expect(f.length).toBeLessThanOrEqual(280);
      expect(f.length).toBe(platformLength(f.text, "x"));
      expect(f.fit).toBe("shortened");
      expect(f.text).toMatch(/^Word( Word)* …\n\n/);
    }
    const quote = `“${"verbatim ".repeat(40).trim()}”`;
    const q = fitPost(`${quote}\n\n— Report, p. 1`, LINK, "x");
    expect(q.text).toMatch(/^“verbatim( verbatim)* …”\n\n/);
    expect(quote.startsWith(q.text.split(" …”")[0])).toBe(true); // what is kept is the quote's own words
  });

  it("counts an emoji-heavy hook by X's weights when cutting", () => {
    const f = fitPost(`${"🔥 ".repeat(150).trim()}\n\n— Report, p. 1`, LINK, "x");
    expect(f.fits).toBe(true);
    expect(f.length).toBeLessThanOrEqual(280);
    expect(f.text.split("\n\n")[0].match(/🔥/g)!.length).toBeLessThan(130);
  });

  it("does not cut what fits LinkedIn's 3000", () => {
    const f = fitPost(`${long}\n\n— Report, p. 1`, LINK, "linkedin");
    expect(f.fit).toBe("whole");
  });

  it("reports a post that cannot fit (the link and context line alone are over)", () => {
    const f = fitPost(`Hook.\n\n${"context ".repeat(40)}`, LINK, "x");
    expect(f.fits).toBe(false);
  });
});

describe("exportRows", () => {
  const thread: QueueThread = {
    id: "thread:r:t",
    report: "r",
    scheduled: "2026-12-11",
    posted_url: null,
    thread: [1, 2, 3].map((n) => ({ paragraph: `p${n}`, text: `Post ${n}.\n\n— Report, p. ${n}`, link: `${LINK}&thread=t${n}`, card: `assets/cards/r/t${n}.png`, posted_url: n === 1 ? "https://bsky.app/x" : null })),
  };
  const queue: QueueEntry[] = [
    item("posted", "2026-12-01", { posted_url: "https://bsky.app/p" }),
    item("late", "2026-12-12"),
    thread,
    item("early", "2026-12-10"),
    item("waits", "2026-12-10", { needs_hook: true }),
    item("covered", "2026-12-13", { card: "assets/cards/r/t2.png" }),
    item("same-day", "2026-12-12"),
  ];

  it("exports unposted posts in posting order, a thread's remaining posts together and in order", () => {
    const { rows } = exportRows(queue);
    expect(rows.map((r) => r.id)).toEqual(["early", "thread:r:t#2", "thread:r:t#3", "late", "same-day"]);
    expect(rows.map((r) => r.thread && `${r.thread.part}/${r.thread.of}`)).toEqual([null, "2/3", "3/3", null, null]);
    expect(rows.map((r) => r.folder)).toEqual(["001-2026-12-10-r", "002-2026-12-11-r-part2", "003-2026-12-11-r-part3", "004-2026-12-12-r", "005-2026-12-12-r"]);
  });

  it("leaves out what the posters leave out, saying why", () => {
    expect(exportRows(queue).skipped).toEqual([
      { id: "waits", reason: "waiting for its hook (needs_hook)" },
      { id: "covered", reason: "its card is posted by a thread" },
    ]);
  });

  it("writes a CSV a spreadsheet reads back: quoted line breaks and quotes, one row per post", () => {
    const { rows } = exportRows([item("a", "2026-12-10", { text: 'He said "no", then left.\n\n— Report, p. 1' })]);
    const csv = toCsv(rows);
    expect(csv.split("\r\n")[0]).toMatch(/^seq,folder,scheduled,report,id,thread,thread_part,card,x_text/);
    expect(csv).toContain('"He said ""no"", then left.\n\n— Report, p. 1\n\nhttps://');
    expect(csv).toContain(",001-2026-12-10-r/card.png,");
  });
});
