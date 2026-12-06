/* Card videos: a report's quote cards as a 60 to 90 second narrated video (reportsthatmatter-y2y8.15).
 *
 *   pnpm video <report-id>…           # both formats for each report's story
 *   pnpm video --all                  # every story in marketing/videos/
 *   --dry                             # check the quotes, print the script and its character count; no audio,
 *                                     # no rendering, no network
 *   --voice eleven|say                # eleven (default): Rufus's cloned ElevenLabs voice. say: macOS `say`
 *   --format vertical|wide            # only one format (default both: 1080x1920 and 1920x1080)
 *   --tempo 1.04                      # speed the narration up or down, pitch unchanged (default 1)
 *   --stills 4                        # also write a frame every 4 seconds to out/video/stills/<name>/, for review
 *
 * A story is marketing/videos/<report-id>.yaml: an `intro` line, then `scenes`, each a queue item's id
 * (marketing/queue.yaml, read only) with the `line` narrated before its quote, then an `outro`. The video shows the
 * report's default card for the intro and outro and each scene's quote card (assets/cards/) while its line and then
 * its quote are read. Captions are burnt in: our lines in sans, the report's words in serif with quotation marks.
 *
 * Every quote is checked verbatim against the pre-rendered report with the same `placeQuote` the editorial and queue
 * checks use (src/lib/editorial.ts), so run `pnpm prerender` first; a quote that does not match its paragraph stops
 * the run before anything is narrated. The check table is printed and kept in out/video/<report-id>.json.
 *
 * What is spoken can differ from what is shown only in spelling for the voice: square brackets are dropped
 * ("[balance sheet]" is read "balance sheet"), "[sic]" is not read, and the story's `pronounce:` map and a scene's
 * `say:` respell a word ("Repo 105" as "Repo one-oh-five"). The words on screen are always the report's.
 *
 * Narration: ElevenLabs, voice, model and settings as life-itself/content's scripts/narrate.py and
 * docs/voice-narration.md set them. Needs ELEVENLABS_API_KEY:
 *   dotenvx run --quiet --strict -f ~/src/rufuspollock/secrets/.env -- pnpm video <report-id>
 * Each scene is one request, kept in out/video/.cache/ by a hash of its text, so a rerun spends no characters
 * unless a line changed. A story over 2,000 spoken characters is refused. If the key is missing or a request
 * fails, the whole video is narrated with macOS `say` instead and the run says so (and the json records it).
 * A video narrated with the clone must say so where it is published: the end frame carries the line.
 *
 * Writes out/video/<report-id>-vertical.mp4 and -wide.mp4 (git-ignored). Exits 1 when a video is not 60 to 90
 * seconds long. Needs ffmpeg and Playwright's chromium. Posts nothing, writes nothing outside out/video/.
 */
import "./lib/help.mjs";
import { chromium } from "playwright";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { placeQuote, pageOf } from "../src/lib/editorial.ts";
import { wrapInQuotes } from "../src/templates/card.ts";

const root = join(import.meta.dirname, "..");
const outDir = join(root, "out/video");
const cacheDir = join(outDir, ".cache");

// ElevenLabs: Rufus's Professional Voice Clone, as scripts/narrate.py in life-itself/content sets it (2026-12-04).
const VOICE_ID = "bSejVudMAWpp0CYSD7co";
const MODEL_ID = "eleven_v4";
const VOICE_SETTINGS = { stability: 0.75, similarity_boost: 0.8, style: 0.0, use_speaker_boost: true };
const CLONE_NOTICE = "Narrated with an AI clone of Rufus Pollock's voice";

/** Spoken characters a story may hold: three videos stay under the 6,000 the brief allows. */
const MAX_CHARS = 2000;
const MIN_SECONDS = 60;
const MAX_SECONDS = 90;
/** Silence after each scene's narration, in seconds. */
const GAP = 0.4;
const FPS = 30;

/** Words docs/brand-voice.md rules out of our own lines (adjectives about findings, hype, decoration). */
const BANNED = /\b(damning|shocking|explosive|chilling|bombshell|must-read|devastating|excited|thrilled|game-changer|revolutionary|unlock|empower|finally|introducing)\b|!/i;

const FORMATS = {
  vertical: { width: 1080, height: 1920, captionChars: 26 * 3 },
  wide: { width: 1920, height: 1080, captionChars: 52 * 2 },
};

// ---------- arguments ----------

const args = process.argv.slice(2);
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const dry = args.includes("--dry");
const tempo = Number(valueOf("--tempo") ?? 1);
const stillsEvery = args.includes("--stills") ? Number(valueOf("--stills")) : 0;
const wantedVoice = valueOf("--voice") ?? "eleven";
const formats = valueOf("--format") ? [valueOf("--format")] : Object.keys(FORMATS);
const storyDir = join(root, "marketing/videos");
const valued = new Set(["--tempo", "--stills", "--voice", "--format"]);
const ids = args.includes("--all")
  ? readdirSync(storyDir).filter((n) => n.endsWith(".yaml")).map((n) => n.slice(0, -5)).sort()
  : args.filter((a, i) => !a.startsWith("--") && !valued.has(args[i - 1]));

if (!ids.length || !["eleven", "say"].includes(wantedVoice) || formats.some((f) => !FORMATS[f]) || !(tempo > 0) || Number.isNaN(stillsEvery)) {
  console.error("usage: pnpm video <report-id>… | --all  [--dry] [--voice eleven|say] [--format vertical|wide] [--tempo n] [--stills seconds]");
  process.exit(2);
}

// ---------- the story, checked ----------

const registry = parse(readFileSync(join(root, "reports/registry.yaml"), "utf8"));
const queue = parse(readFileSync(join(root, "marketing/queue.yaml"), "utf8")).items;

/** What the voice is given for a passage: the report's words, without the marks a voice cannot read. */
function speakable(text, pronounce = {}) {
  let spoken = text
    .replace(/\s*\[sic\]/gi, "")
    .replace(/[[\]]/g, "")
    .replace(/[‐‑]/g, "-")
    .replace(/\s*(\. \. \.|…)\s*/g, "… ")
    .replace(/\s+/g, " ")
    .trim();
  for (const [word, say] of Object.entries(pronounce)) spoken = spoken.replaceAll(word, say);
  return spoken;
}

/**
 * A story file as the parts a video is made of: per scene a card and its narrated parts (ours, then the report's),
 * each with the text shown and the text spoken. Returns the problems that stop a run alongside.
 */
function loadStory(id) {
  const path = join(storyDir, `${id}.yaml`);
  if (!existsSync(path)) return { problems: [`no story file marketing/videos/${id}.yaml`] };
  const story = parse(readFileSync(path, "utf8"));
  const report = registry.reports.find((r) => r.id === id);
  if (!report) return { problems: [`${id}: not in reports/registry.yaml`] };
  const htmlPath = join(root, `assets/generated/reports/${id}/full-body.html`);
  if (!existsSync(htmlPath)) return { problems: [`${id}: no pre-rendered text. Run pnpm prerender first`] };
  const html = readFileSync(htmlPath, "utf8");
  const problems = [];
  const checks = [];
  const ours = (text) => ({ kind: "ours", shown: text, spoken: speakable(text, story.pronounce) });
  const defaultCard = `assets/cards/${id}/default.png`;
  if (!existsSync(join(root, defaultCard))) problems.push(`${id}: no ${defaultCard}`);

  const scenes = [{ card: defaultCard, parts: [ours(story.intro)] }];
  for (const scene of story.scenes ?? []) {
    const item = queue.find((q) => q.id === scene.item);
    if (!item || item.report !== id) {
      problems.push(`${id}: no queue item "${scene.item}" for this report`);
      continue;
    }
    const placed = placeQuote(html, item.paragraph, item.quote);
    const page = pageOf(html, item.paragraph);
    checks.push({ paragraph: item.paragraph, page, quote: item.quote, verbatim: placed.ok, card: item.card });
    if (!placed.ok) problems.push(`${id}/${item.paragraph}: ${placed.reason}`);
    if (!item.card || !existsSync(join(root, item.card))) problems.push(`${id}/${item.paragraph}: no card image ${item.card}`);
    const shown = wrapInQuotes(item.quote.trim());
    scenes.push({
      card: item.card,
      paragraph: item.paragraph,
      parts: [ours(scene.line), { kind: "report", shown, spoken: scene.say ?? speakable(shown, story.pronounce), said: scene.say }],
    });
  }
  scenes.push({ card: defaultCard, end: true, parts: [ours(story.outro)] });

  for (const scene of scenes) {
    for (const part of scene.parts) {
      if (!part.shown?.trim()) problems.push(`${id}: a scene has an empty line`);
      else if (part.kind === "ours" && BANNED.test(part.shown)) problems.push(`${id}: "${part.shown}" uses a word docs/brand-voice.md rules out`);
    }
    scene.text = scene.parts.map((p) => p.spoken).join("\n\n");
  }
  const chars = scenes.reduce((n, s) => n + s.text.length, 0);
  if (chars > MAX_CHARS) problems.push(`${id}: ${chars} spoken characters, over the ${MAX_CHARS} a story may hold`);
  if (scenes.length < 7) problems.push(`${id}: ${scenes.length - 2} cards; a story needs at least five`);
  return { id, report, scenes, checks, chars, problems };
}

function printStory(story) {
  console.log(`\n${story.id}: ${story.scenes.length - 2} cards, ${story.chars} spoken characters`);
  for (const c of story.checks) console.log(`  ${c.verbatim ? "verbatim" : "MISMATCH"}  p. ${c.page ?? "?"}  ${c.paragraph}  ${c.card}`);
  for (const scene of story.scenes) {
    for (const part of scene.parts) {
      console.log(`  ${part.kind === "ours" ? "  " : "  ¶ "}${part.shown}`);
      if (part.spoken !== part.shown) console.log(`      spoken: ${part.spoken}`);
    }
  }
}

// ---------- narration ----------

const ffmpeg = (...a) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a], { stdio: ["ignore", "ignore", "inherit"] });
const secondsOf = (file) =>
  Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" }));

/** One scene in the cloned voice: the mp3 and, when the service returns them, each character's start time. */
async function eleven(text, before, after) {
  const key = createHash("sha1").update(JSON.stringify([VOICE_ID, MODEL_ID, VOICE_SETTINGS, text])).digest("hex").slice(0, 16);
  const mp3 = join(cacheDir, `${key}.mp3`);
  const timing = join(cacheDir, `${key}.json`);
  if (existsSync(mp3)) return { audio: mp3, starts: existsSync(timing) ? JSON.parse(readFileSync(timing, "utf8")) : null, cached: true };
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error("ELEVENLABS_API_KEY not set (run through dotenvx; see --help)");
  const body = { text, model_id: MODEL_ID, voice_settings: VOICE_SETTINGS };
  if (before) body.previous_text = before.slice(-500);
  if (after) body.next_text = after.slice(0, 500);
  const call = (path) =>
    fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICE_ID}${path}?output_format=mp3_44100_192`, {
      method: "POST",
      headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  // With character timings where the model gives them (captions follow the voice); the plain endpoint otherwise.
  let response = await call("/with-timestamps");
  let starts = null;
  if (response.ok) {
    const json = await response.json();
    writeFileSync(mp3, Buffer.from(json.audio_base64, "base64"));
    const a = json.alignment;
    if (a?.characters?.join("") === text) starts = a.character_start_times_seconds;
  } else {
    response = await call("");
    if (!response.ok) throw new Error(`ElevenLabs answered ${response.status}: ${(await response.text()).slice(0, 200)}`);
    writeFileSync(mp3, Buffer.from(await response.arrayBuffer()));
  }
  if (starts) writeFileSync(timing, JSON.stringify(starts));
  return { audio: mp3, starts, cached: false };
}

function say(text) {
  const key = createHash("sha1").update(`say:${text}`).digest("hex").slice(0, 16);
  const aiff = join(cacheDir, `${key}.aiff`);
  if (!existsSync(aiff)) execFileSync("say", ["-o", aiff, text]);
  return { audio: aiff, starts: null, cached: true };
}

/** Narrates every scene; returns the voice used. Any failure of the cloned voice redoes the whole video with `say`. */
async function narrate(story, work) {
  let voice = wantedVoice;
  let spent = 0;
  let takes = [];
  if (voice === "eleven") {
    try {
      for (const [i, scene] of story.scenes.entries()) {
        const take = await eleven(scene.text, story.scenes[i - 1]?.text, story.scenes[i + 1]?.text);
        if (!take.cached) spent += scene.text.length;
        takes.push(take);
      }
    } catch (error) {
      console.error(`\n  CLONED VOICE FAILED for ${story.id}: ${error.message}\n  Narrating this video with macOS say instead.\n`);
      voice = "say";
    }
  }
  if (voice === "say") takes = story.scenes.map((scene) => say(scene.text));

  let at = 0;
  for (const [i, scene] of story.scenes.entries()) {
    scene.wav = join(work, `scene-${i}.wav`);
    ffmpeg("-i", takes[i].audio, "-af", `atempo=${tempo},apad=pad_dur=${GAP}`, "-ar", "48000", "-ac", "1", scene.wav);
    scene.seconds = secondsOf(scene.wav);
    scene.starts = takes[i].starts?.map((t) => t / tempo) ?? null;
    scene.at = at;
    at += scene.seconds;
  }
  const list = join(work, "audio.txt");
  writeFileSync(list, story.scenes.map((s) => `file '${s.wav}'\n`).join(""));
  const audio = join(work, "narration.wav");
  ffmpeg("-f", "concat", "-safe", "0", "-i", list, "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", "48000", audio);
  return { voice, spent, audio, seconds: at };
}

// ---------- captions ----------

/**
 * A part's shown text in caption-sized pieces, each with where it starts as a fraction of the part. Sentences stay
 * whole where they fit (short ones share a caption); a longer one is cut into pieces of about equal length, so no
 * caption is a stray word or two.
 */
function chunks(shown, limit) {
  // A spaced ellipsis (". . .") is one mark: no-break spaces keep it out of the sentence and word splits.
  shown = shown.replace(/\s+/g, " ").replace(/\.(?: \.)+/g, (dots) => dots.replaceAll(" ", "\u00a0"));
  const groups = [];
  for (const sentence of shown.split(/(?<=[.?!:]["”']?) +/)) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.length + 1 + sentence.length <= limit) groups[groups.length - 1] = `${last} ${sentence}`;
    else groups.push(sentence);
  }
  const out = [];
  let offset = 0;
  for (const group of groups) {
    const pieces = Math.ceil(group.length / limit);
    let current = [];
    let start = 0;
    let at = 0;
    let made = 0;
    const flush = () => out.push({ text: current.join(" "), from: (offset + start) / shown.length });
    for (const word of group.split(/ +/)) {
      // Cut before this word when that ends the piece nearer its equal share of the sentence than after it.
      const share = (group.length * (made + 1)) / pieces;
      if (current.length && made + 1 < pieces && Math.abs(share - (at - 1)) <= Math.abs(at + word.length - share)) {
        flush();
        made += 1;
        current = [];
        start = at;
      }
      current.push(word);
      at += word.length + 1;
    }
    flush();
    offset += group.length + 1;
  }
  return out;
}

/** Every caption of a scene with its start, in seconds from the scene's start. */
function captions(scene, limit) {
  const spokenSeconds = scene.seconds - GAP;
  const timeAt = (index) => (scene.starts ? scene.starts[Math.min(index, scene.starts.length - 1)] : (index / scene.text.length) * spokenSeconds);
  const out = [];
  let offset = 0;
  for (const part of scene.parts) {
    for (const chunk of chunks(part.shown, limit)) {
      out.push({ kind: part.kind, text: chunk.text, start: timeAt(offset + Math.round(chunk.from * part.spoken.length)) });
    }
    offset += part.spoken.length + 2;
  }
  out[0].start = 0;
  return out;
}

// ---------- frames ----------

const dataUri = (path, type) => `data:${type};base64,${readFileSync(join(root, path)).toString("base64")}`;
const font = (family, file, weight) =>
  `@font-face { font-family: "${family}"; font-weight: ${weight}; src: url("${dataUri(`assets/fonts/${file}`, "font/woff2")}") format("woff2"); }`;
const FONTS = [font("EB Garamond", "eb-garamond-latin.woff2", "400 500"), font("Inter", "inter-latin.woff2", "400 600"), font("IBM Plex Mono", "ibm-plex-mono-latin.woff2", "400")].join("\n");

/** The page every frame of one format is a state of: the card, the caption under it, the site and the progress. */
function framePage(format, story) {
  const { width, height } = FORMATS[format];
  const vertical = format === "vertical";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><style>
  ${FONTS}
  * { box-sizing: border-box; margin: 0; }
  html, body { width: ${width}px; height: ${height}px; overflow: hidden; }
  body { background: #f7f7f7; color: #252525; font-family: "IBM Plex Mono", monospace; display: flex; flex-direction: column; align-items: center; }
  .chrome { width: 100%; display: flex; justify-content: space-between; font-size: ${vertical ? 26 : 20}px; letter-spacing: 0.07em; text-transform: uppercase; color: #8a8a8c; padding: ${vertical ? "330px 60px 0" : "36px 64px 0"}; }
  img { display: block; width: ${vertical ? 1000 : 1280}px; margin-top: ${vertical ? 70 : 28}px; border: 1px solid #d4d4d2; }
  .caption { flex: 1; width: ${vertical ? 920 : 1500}px; display: flex; align-items: center; justify-content: center; text-align: center; text-wrap: balance; }
  .caption.ours { font-family: "Inter", sans-serif; font-size: ${vertical ? 56 : 44}px; line-height: 1.3; color: #575657; }
  .caption.report { font-family: "EB Garamond", serif; font-size: ${vertical ? 72 : 56}px; line-height: 1.17; letter-spacing: -0.01em; }
  .foot { width: 100%; text-align: center; font-size: ${vertical ? 24 : 18}px; line-height: 1.6; letter-spacing: 0.04em; white-space: pre-line; color: #8a8a8c; padding: ${vertical ? "0 60px 0" : "0 64px 30px"}; height: ${vertical ? 420 : 84}px; }
</style></head><body>
  <div class="chrome"><span>${story.report.common_name ?? story.report.title}</span><span id="count"></span></div>
  <img id="card" alt="" />
  <div id="caption" class="caption"></div>
  <div id="foot" class="foot"></div>
</body></html>`;
}

/** Renders one format's frames: a PNG per caption, and the list ffmpeg's concat demuxer plays them from. */
async function renderFrames(browser, story, format, voice, work) {
  const { width, height, captionChars } = FORMATS[format];
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(framePage(format, story));
  const cards = story.scenes.length - 2;
  const lines = [];
  let n = 0;
  for (const [i, scene] of story.scenes.entries()) {
    const caps = captions(scene, captionChars);
    await page.evaluate(
      async ({ src, count, foot }) => {
        const img = document.getElementById("card");
        img.src = src;
        await img.decode();
        document.getElementById("count").textContent = count;
        document.getElementById("foot").textContent = foot;
      },
      {
        src: dataUri(scene.card, "image/png"),
        count: i > 0 && !scene.end ? `${i} / ${cards}` : "",
        foot: scene.end ? `reportsthatmatter.org/reports/${story.id}${voice === "eleven" ? `\n${CLONE_NOTICE}` : ""}` : "",
      },
    );
    for (const [k, cap] of caps.entries()) {
      await page.evaluate(({ text, kind }) => {
        const el = document.getElementById("caption");
        el.className = `caption ${kind}`;
        el.textContent = text;
      }, cap);
      await page.evaluate(() => document.fonts.ready);
      const file = join(work, `${format}-${String(n++).padStart(3, "0")}.png`);
      await page.screenshot({ path: file });
      const end = k + 1 < caps.length ? caps[k + 1].start : scene.seconds;
      lines.push(`file '${file}'\nduration ${(end - cap.start).toFixed(3)}\n`);
      if (i === story.scenes.length - 1 && k === caps.length - 1) lines.push(`file '${file}'\n`);
    }
  }
  await page.close();
  const list = join(work, `${format}.txt`);
  writeFileSync(list, lines.join(""));
  return list;
}

// ---------- run ----------

const stories = ids.map(loadStory);
const problems = stories.flatMap((s) => s.problems);
for (const story of stories) if (story.scenes) printStory(story);
if (problems.length) {
  console.error(`\n${problems.length} problem(s); nothing narrated or rendered:\n${problems.map((p) => `  ${p}`).join("\n")}`);
  process.exit(1);
}
console.log(`\n${stories.reduce((n, s) => n + s.chars, 0)} spoken characters in ${stories.length} stor${stories.length === 1 ? "y" : "ies"}; every quote verbatim in its paragraph.`);
if (dry) process.exit(0);

mkdirSync(cacheDir, { recursive: true });
const browser = await chromium.launch();
let failed = false;
for (const story of stories) {
  const work = join(outDir, ".work", story.id);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const { voice, spent, audio, seconds } = await narrate(story, work);
  const files = [];
  for (const format of formats) {
    const list = await renderFrames(browser, story, format, voice, work);
    const file = join(outDir, `${story.id}-${format}.mp4`);
    ffmpeg("-f", "concat", "-safe", "0", "-i", list, "-i", audio, "-vf", `fps=${FPS},format=yuv420p`, "-c:v", "libx264", "-crf", "18", "-c:a", "aac", "-b:a", "160k", "-t", seconds.toFixed(3), "-movflags", "+faststart", file);
    files.push(`out/video/${story.id}-${format}.mp4`);
    if (stillsEvery > 0) {
      const stills = join(outDir, "stills", `${story.id}-${format}`);
      rmSync(stills, { recursive: true, force: true });
      mkdirSync(stills, { recursive: true });
      ffmpeg("-i", file, "-vf", `fps=1/${stillsEvery}`, join(stills, "%03d.png"));
    }
  }
  const inRange = seconds >= MIN_SECONDS && seconds <= MAX_SECONDS;
  if (!inRange) failed = true;
  writeFileSync(
    join(outDir, `${story.id}.json`),
    JSON.stringify({ report: story.id, voice: voice === "eleven" ? `ElevenLabs ${VOICE_ID} (${MODEL_ID})` : "macOS say", tempo, seconds: Number(seconds.toFixed(2)), spokenCharacters: story.chars, charactersSpentThisRun: spent, files, quotes: story.checks, scenes: story.scenes.map((s) => ({ at: Number(s.at.toFixed(2)), seconds: Number(s.seconds.toFixed(2)), card: s.card, timedByVoice: Boolean(s.starts), parts: s.parts.map(({ kind, shown, spoken }) => ({ kind, shown, spoken })) })) }, null, 2) + "\n",
  );
  console.log(`${story.id}: ${seconds.toFixed(1)}s, voice ${voice === "eleven" ? "ElevenLabs clone" : "macOS say"}, ${spent} characters spent${inRange ? "" : `  NOT ${MIN_SECONDS} to ${MAX_SECONDS} SECONDS`}`);
  for (const file of files) console.log(`  ${file}`);
}
await browser.close();
process.exit(failed ? 1 : 0);
