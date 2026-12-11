/**
 * The first stage of the monthly review: gather the facts.
 *
 * Runs the four finders one after another and writes what they found into one file:
 *
 * - papers: papers with the professor as an author that public indexes list and the site does
 *   not (papers.mjs)
 * - media: new talks, articles and essays from a list of feeds (media.mjs)
 * - links: outside addresses in the content that no longer work (links.mjs)
 * - stale: entries that time has overtaken (stale.mjs)
 *
 * No AI is involved here and nothing is changed. A finder that fails does not stop the others:
 * its part of the result says that it failed and why, so the proposal can say what was not
 * checked that month.
 *
 * Usage: node scripts/review/find.mjs --content <content folder> --out <findings.json>
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getText, readArgs, readSources, writeJson } from './lib.mjs';
import { checkLinks } from './links.mjs';
import { findMedia } from './media.mjs';
import { findPapers } from './papers.mjs';
import { findStale } from './stale.mjs';

/** Each part of the review: its name, the finder, and how long it may take. */
const PARTS = [
  { name: 'papers', find: findPapers, minutes: 4 },
  { name: 'media', find: findMedia, minutes: 4 },
  { name: 'links', find: checkLinks, minutes: 8 },
  { name: 'stale', find: findStale, minutes: 1 },
];

/**
 * @param {{ content: string, today: string, parts?: typeof PARTS, sources?: Record<string, unknown> }} options
 *   `parts` and `sources` are for tests; left out, the real finders and their settings are used.
 */
export async function findAll({ content, today, parts = PARTS, sources }) {
  const findings = { month: today.slice(0, 7), checkedAt: today };
  for (const { name, find, minutes } of parts) {
    try {
      const settings = sources?.[name] ?? (await readSources(name));
      findings[name] = await within(
        minutes,
        find({ content, today, sources: settings, get: getText }),
      );
    } catch (error) {
      // The reason is kept short and plain: it is shown to the person who reads the proposal.
      const reason = String(error?.message ?? error)
        .split('\n')[0]
        .slice(0, 200);
      findings[name] = {
        kind: name,
        checkedAt: today,
        failed: true,
        notes: [`This check did not run: ${reason}`],
      };
    }
  }
  return findings;
}

/** A promise's result, or an error if it takes longer than the minutes allowed. */
async function within(minutes, promise) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`it took longer than ${minutes} minutes`)),
      minutes * 60_000,
    );
  });
  try {
    return await Promise.race([promise, limit]);
  } finally {
    clearTimeout(timer);
  }
}

// Run from the command line.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { content, out, today } = readArgs(process.argv.slice(2));
  if (!out) {
    console.error(
      'Usage: node scripts/review/find.mjs --content <content folder> --out <findings.json>',
    );
    process.exit(2);
  }
  const findings = await findAll({ content: resolve(content), today });
  await writeJson(out, findings);
  for (const { name } of PARTS) {
    const part = findings[name];
    const counts = part.counts ? JSON.stringify(part.counts) : '';
    console.log(`${name}: ${part.failed ? 'did not run' : 'done'} ${counts}`);
    for (const note of part.notes ?? []) console.log(`  note: ${note}`);
  }
}
