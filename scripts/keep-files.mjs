#!/usr/bin/env node
/**
 * Keeps the files of earlier publishes online for a while.
 *
 * A built page names its style sheets, pictures and clips by a fingerprint of their contents
 * (`_astro/Base.12fckLUV.css`). When a file changes, its name changes, and a publish replaces
 * the whole site, so the file under its old name is gone. But a browser may show a page it kept
 * from before the publish: the host lets it keep one for ten minutes, and the Back button or a
 * restored tab can bring back an older one still. That page asks for its files by their old
 * names, and without them it is drawn with no styles. This was seen on the live site on
 * 2026-12-11.
 *
 * So each publish runs this after the build:
 *
 * 1. It reads the record the live site carries of its own files (`kept-files.json`).
 * 2. It fetches from the live site the files that the new build no longer has, and puts them
 *    beside the new ones.
 * 3. It writes the record for the next publish: the new build's files, and the earlier files
 *    still served, each with the time a publish replaced it.
 *
 * A file is kept for KEEP_DAYS after the publish that replaced it, and the kept files together
 * stay under KEEP_BYTES.
 *
 * Nothing the live site says can stop a publish or reach outside the folder of fingerprinted
 * files: if the record cannot be read, or a file cannot be fetched, the build goes out without
 * it and this says so. Run as a program, a fault of its own does not stop a publish either: the
 * build goes out as it was built, with a warning.
 *
 * Usage: node scripts/keep-files.mjs <folder of the built site> <address of the live site>
 */
import { createWriteStream, realpathSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

/** The folder of a built site whose files are named by a fingerprint of their contents. */
export const FOLDER = '_astro';
/** The record a publish carries, at the top of the site. */
export const RECORD = 'kept-files.json';
/** How long a file stays online after the publish that replaced it. */
export const KEEP_DAYS = 30;
/** The most the kept files may weigh together. GitHub Pages allows a site 1 GB. */
export const KEEP_BYTES = 200 * 1024 * 1024;

const DAY = 24 * 60 * 60 * 1000;
/** No record of a real site comes near this many files. */
const MOST_FILES = 10_000;

/**
 * A file's place in the site, as the record names it: inside the fingerprinted folder, in plain
 * characters, with no step that could lead out of it.
 */
const SAFE = /^_astro(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$/;
export const isSafe = (path) => typeof path === 'string' && path.length <= 300 && SAFE.test(path);

/** Every file in the fingerprinted folder of a built site, as the record names it, in order. */
export async function listFiles(site) {
  const found = [];
  const walk = async (folder, name) => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = `${name}/${entry.name}`;
      if (entry.isDirectory()) await walk(join(folder, entry.name), path);
      else if (entry.isFile()) found.push(path);
    }
  };
  try {
    await walk(join(site, FOLDER), FOLDER);
  } catch (error) {
    // A build with no such folder has no such files.
    if (error?.code !== 'ENOENT') throw error;
  }
  return found.sort();
}

/**
 * Reads a record. Whatever it holds that is not a plain file name with a plain date is left
 * out. Returns null if it is not a record at all.
 */
export function readRecord(text, now = Date.now()) {
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    return null;
  }
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  if (!Array.isArray(record.files)) return null;
  const files = record.files.slice(0, MOST_FILES).filter(isSafe);
  const kept = {};
  const earlier = record.kept && typeof record.kept === 'object' ? record.kept : {};
  for (const [path, since] of Object.entries(earlier).slice(0, MOST_FILES)) {
    const when = typeof since === 'string' ? Date.parse(since) : NaN;
    if (!isSafe(path) || Number.isNaN(when)) continue;
    // A date in the future would keep a file for ever.
    kept[path] = new Date(Math.min(when, now)).toISOString();
  }
  return { files, kept };
}

/**
 * Decides which earlier files the new publish still serves.
 *
 * @param {object} given
 * @param {{ files: string[], kept: Record<string, string> } | null} given.previous The live
 *   site's record, or null if it has none.
 * @param {string[]} given.current The new build's own files.
 * @param {number} given.now
 * @returns {{ wanted: Map<string, string>, expired: string[] }} The files to keep, each with
 *   the time a publish replaced it, and the files whose time is up.
 */
export function plan({ previous, current, now, keepDays = KEEP_DAYS }) {
  const mine = new Set(current);
  const wanted = new Map();
  const expired = [];
  if (!previous) return { wanted, expired };

  for (const [path, since] of Object.entries(previous.kept)) {
    // The build has a file of this name again: it needs no keeping.
    if (mine.has(path)) continue;
    if (now - Date.parse(since) > keepDays * DAY) expired.push(path);
    else wanted.set(path, since);
  }
  // What the live site has of its own and the new build does not: replaced by this publish.
  const replaced = new Date(now).toISOString();
  for (const path of previous.files) {
    if (!mine.has(path) && !wanted.has(path) && !expired.includes(path)) wanted.set(path, replaced);
  }
  return { wanted, expired };
}

const exists = (file) =>
  stat(file).then(
    (found) => found.size,
    () => null,
  );

/** Tries again after a pause, for an answer that may be a passing fault. */
async function persist(action, { tries, pause }) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await action();
    } catch (error) {
      if (attempt >= tries || error?.final) throw error;
      await new Promise((done) => setTimeout(done, pause * attempt));
    }
  }
}

/** On one line, so that nothing in a message can pass for a line of its own in a run's log. */
const plain = (text) => String(text).replace(/\s+/g, ' ').trim();

/** An answer that asking again would not change. */
const final = (message) => Object.assign(new Error(message), { final: true });

/**
 * Keeps the files of earlier publishes in a newly built site.
 *
 * @param {string} site The folder of the built site.
 * @param {string} live The address of the site as it is online.
 * @param {object} [options]
 * @param {number} [options.now]
 * @param {typeof fetch} [options.fetch]
 * @param {number} [options.keepDays]
 * @param {number} [options.keepBytes]
 * @param {number} [options.tries] How many times to ask the live site for one thing.
 * @param {number} [options.pause] Milliseconds to wait before asking again.
 */
export async function keepFiles(site, live, options = {}) {
  const {
    now = Date.now(),
    fetch: ask = fetch,
    keepDays = KEEP_DAYS,
    keepBytes = KEEP_BYTES,
    tries = 3,
    pause = 2000,
  } = options;
  const root = resolve(site);
  const folder = resolve(root, FOLDER);
  const base = new URL(live.endsWith('/') ? live : `${live}/`);
  const warnings = [];

  // Nothing is made where there is no build: a folder with only earlier files in it must never
  // be mistaken for a site to publish.
  const there = await stat(root).catch(() => null);
  if (!there?.isDirectory()) throw new Error(`there is no built site at ${site}`);

  // The new build's own files. A file this put here on an earlier run is not one of them.
  const before = await readFile(join(root, RECORD), 'utf8').then(
    (text) => readRecord(text, now),
    () => null,
  );
  const present = await listFiles(root);
  const own = present.filter((path) => !(before && path in before.kept));
  const current = own.filter(isSafe);
  if (current.length < own.length) {
    const odd = own.filter((path) => !isSafe(path));
    warnings.push(
      `${odd.length} file(s) have names this does not keep, so they are not in the record: ${odd.slice(0, 5).join(', ')}`,
    );
  }

  // The live site's record.
  let previous = null;
  let first = false;
  try {
    const answer = await persist(
      async () => {
        // The question mark makes the host fetch the record afresh, not answer from its cache.
        const response = await ask(new URL(`${RECORD}?at=${now}`, base), {
          signal: AbortSignal.timeout(30_000),
        });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`the live site answered ${response.status}`);
        return response.text();
      },
      { tries, pause },
    );
    if (answer === null) first = true;
    else {
      previous = readRecord(answer, now);
      if (!previous) warnings.push('The record on the live site could not be read.');
    }
  } catch (error) {
    warnings.push(`The live site's record could not be fetched (${error.message}).`);
  }
  if (!previous && !first) {
    warnings.push('This publish keeps no earlier files. The next one starts from this one.');
  }

  const { wanted, expired } = plan({ previous, current, now, keepDays });

  // Fetch what is wanted, the most recently replaced first, until the limit is reached.
  const kept = {};
  const dropped = [];
  let bytes = 0;
  const newestFirst = [...wanted].sort(
    ([a, since], [b, other]) => Date.parse(other) - Date.parse(since) || a.localeCompare(b),
  );
  for (const [path, since] of newestFirst) {
    const file = resolve(root, path);
    try {
      if (!file.startsWith(`${folder}${sep}`)) throw final('its name leads out of the folder');
      let size = await exists(file);
      if (size === null) {
        size = await persist(() => fetchFile(new URL(path, base), file), { tries, pause });
      }
      if (bytes + size > keepBytes) {
        await rm(file, { force: true });
        throw final('the kept files would weigh more than the limit');
      }
      bytes += size;
      kept[path] = since;
    } catch (error) {
      dropped.push(path);
      warnings.push(`Not kept: ${path} (${error.message}).`);
    }
  }

  /** Fetches one file of the live site into the build. */
  async function fetchFile(url, file) {
    const response = await ask(url, { signal: AbortSignal.timeout(120_000) });
    if (response.status === 404) throw final('the live site no longer has it');
    if (!response.ok || !response.body)
      throw new Error(`the live site answered ${response.status}`);
    if (response.url && new URL(response.url).origin !== base.origin) {
      throw final('the live site sent the request elsewhere');
    }
    const length = Number(response.headers.get('content-length') ?? 0);
    if (bytes + length > keepBytes) {
      await response.body.cancel();
      throw final('the kept files would weigh more than the limit');
    }
    await mkdir(dirname(file), { recursive: true });
    // Under another name until it is whole, so a fetch cut short leaves no half file.
    const part = `${file}.part`;
    try {
      await pipeline(Readable.fromWeb(response.body), createWriteStream(part));
      const { size } = await stat(part);
      if (size === 0) throw new Error('it arrived empty');
      await rename(part, file);
      return size;
    } finally {
      await rm(part, { force: true });
    }
  }

  // A file an earlier run put here and this one does not want is taken out again.
  for (const path of Object.keys(before?.kept ?? {})) {
    if (!(path in kept) && !current.includes(path)) await rm(resolve(root, path), { force: true });
  }

  const sorted = Object.fromEntries(Object.entries(kept).sort(([a], [b]) => a.localeCompare(b)));
  const record = {
    about:
      'The files of this publish, and the files of earlier publishes that it still serves, each with the time a publish replaced it. Written by scripts/keep-files.mjs in the code of the website, so that a page a browser kept from before a publish still finds its files.',
    published: new Date(now).toISOString(),
    files: current,
    kept: sorted,
  };
  await writeFile(join(root, RECORD), `${JSON.stringify(record, null, 2)}\n`);

  return {
    first,
    files: current.length,
    kept: sorted,
    bytes,
    expired,
    dropped,
    warnings: warnings.map(plain),
  };
}

/** What happened, in plain words. */
export function report({ first, files, kept, bytes, expired, warnings }) {
  const lines = [];
  const names = Object.keys(kept);
  if (first) {
    lines.push(
      `The live site carries no record yet. This publish starts one, with its ${files} files.`,
    );
  } else if (names.length === 0) {
    lines.push(`No earlier file needs keeping. The record lists this publish's ${files} files.`);
  } else {
    const size =
      bytes < 1024 * 1024
        ? `${Math.ceil(bytes / 1024)} KB`
        : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    lines.push(`Kept ${names.length} file(s) of earlier publishes online (${size}):`);
    for (const name of names) lines.push(`  ${name}, replaced ${kept[name].slice(0, 10)}`);
  }
  if (expired.length > 0) {
    lines.push(`Let go of ${expired.length} file(s) replaced more than ${KEEP_DAYS} days ago.`);
  }
  for (const warning of warnings) lines.push(`Warning: ${warning}`);
  return lines;
}

/**
 * The program. It says what it did, and returns the code to exit with: 0 unless it was not told
 * which build and which site, because keeping earlier files is never a reason to stop a publish.
 */
export async function main([site, live] = [], say = console.log) {
  if (!site || !live) {
    say('Usage: node scripts/keep-files.mjs <folder of the built site> <address of the live site>');
    return 2;
  }
  const lines = [];
  const warnings = [];
  try {
    const result = await keepFiles(site, live);
    lines.push(...report(result));
    warnings.push(...result.warnings);
  } catch (error) {
    const warning = `Earlier files were not kept, because this step failed (${plain(error?.message ?? error)}). The build goes out as it was built.`;
    lines.push(`Warning: ${warning}`);
    warnings.push(warning);
  }
  for (const line of lines) say(line);
  // On GitHub, a warning is also shown at the top of the run.
  if (process.env.GITHUB_ACTIONS) {
    for (const warning of warnings) say(`::warning title=Earlier files::${warning}`);
  }
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
