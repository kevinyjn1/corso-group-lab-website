/**
 * A rehearsal of the monthly review: hide a few papers the site already lists from the review's
 * own copy of the content, let the review run, and see whether it finds them again and how
 * close its drafts come to the entries a person wrote.
 *
 * It is the one test of the whole review against the real indexes and the real model, and it
 * can be run on any day, whether or not anything new has been published. It never touches the
 * content repository: the papers are hidden only in the copy the review reads, and a rehearsal
 * ends in a report, never in a proposal.
 *
 *   node scripts/review/rehearse.mjs hide --content <copy of the content> --out <folder> [--count 4]
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { normalizeTitle, readEntries } from './lib.mjs';

/** The record of what a rehearsal hid, inside the folder it was given. */
export const HIDDEN = 'hidden.json';

/** The fields of a paper that a rehearsal compares, in the order a reader wants them. */
const FIELDS = [
  'title',
  'authors',
  'year',
  'date',
  'type',
  'venue',
  'venueShort',
  'topics',
  'arxiv',
];

/** When a paper appeared, as text that sorts: its month if the entry gives one, or its year. */
const when = (data) => String(data.date ?? data.year ?? '');

/**
 * Moves the newest papers that an index can find (those with an arXiv or DOI link) out of a
 * copy of the content, and records them.
 *
 * @param {object} options
 * @param {string} options.content A copy of the content. Never the content repository itself.
 * @param {string} options.out Where to keep the hidden entries and the record of them.
 * @param {number} [options.count] How many papers to hide.
 * @returns {Promise<{ file: string, text: string }[]>}
 */
export async function hide({ content, out, count = 4 }) {
  const papers = (await readEntries(content, 'publications'))
    .filter(({ data }) => data.links?.arxiv || data.links?.doi)
    .sort((a, b) => when(b.data).localeCompare(when(a.data)) || a.id.localeCompare(b.id))
    .slice(0, Math.max(0, Math.min(Number(count) || 0, 10)));
  await mkdir(join(out, 'publications'), { recursive: true });
  const hidden = [];
  for (const { id } of papers) {
    const file = `publications/${id}.yaml`;
    hidden.push({ file, text: await readFile(join(content, file), 'utf8') });
    await rename(join(content, file), join(out, file));
  }
  await writeFile(join(out, HIDDEN), `${JSON.stringify(hidden, null, 2)}\n`);
  return hidden;
}

/** What a rehearsal hid, or an empty list when the folder holds no record. */
export async function readHidden(folder) {
  try {
    const hidden = JSON.parse(await readFile(join(folder, HIDDEN), 'utf8'));
    return Array.isArray(hidden)
      ? hidden.filter((item) => typeof item?.file === 'string' && typeof item?.text === 'string')
      : [];
  } catch {
    return [];
  }
}

const fieldsOf = (text) => {
  let data;
  try {
    data = parse(text) ?? {};
  } catch {
    data = {};
  }
  return { ...data, arxiv: data.links?.arxiv };
};

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Sets each hidden paper beside the draft the review wrote for it.
 *
 * A draft belongs to a hidden paper when it has the same file name, which is the usual case
 * because the review names files the way the site does, or the same title.
 *
 * @param {object} options
 * @param {{ file: string, text: string }[]} options.hidden
 * @param {{ file: string, text: string }[]} options.drafts
 * @param {string[]} [options.listed] The titles of the papers the indexes listed as missing,
 *   so that a paper that was found but not drafted (no key, or set aside) is told from one
 *   that no index listed.
 * @returns {{ file: string, title: string, found: boolean, drafted: boolean, draft?: string, same: string[], differs: { field: string, site: unknown, draft: unknown }[] }[]}
 */
export function compare({ hidden, drafts, listed = [] }) {
  const drafted = drafts.map((draft) => ({ ...draft, data: fieldsOf(draft.text) }));
  const inAnIndex = new Set(listed.map((title) => normalizeTitle(String(title ?? ''))));
  return hidden.map(({ file, text }) => {
    const site = fieldsOf(text);
    const title = String(site.title ?? file);
    const match =
      drafted.find((draft) => draft.file === file) ??
      drafted.find(
        (draft) =>
          draft.file.startsWith('publications/') &&
          normalizeTitle(String(draft.data.title ?? '')) === normalizeTitle(title),
      );
    if (!match) {
      const found = inAnIndex.has(normalizeTitle(title));
      return { file, title, found, drafted: false, same: [], differs: [] };
    }
    const result = {
      file,
      title,
      found: true,
      drafted: true,
      draft: match.file,
      same: [],
      differs: [],
    };
    for (const field of FIELDS) {
      if (same(site[field], match.data[field])) {
        if (site[field] !== undefined) result.same.push(field);
      } else result.differs.push({ field, site: site[field], draft: match.data[field] });
    }
    return result;
  });
}

// Run from the command line.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  const args = {};
  for (let i = 0; i < rest.length; i += 2) args[rest[i].replace(/^--/, '')] = rest[i + 1];
  if (command !== 'hide' || !args.content || !args.out) {
    console.error(
      'Usage: node scripts/review/rehearse.mjs hide --content <copy of the content> --out <folder> [--count 4]',
    );
    process.exit(2);
  }
  const hidden = await hide({
    content: resolve(args.content),
    out: resolve(args.out),
    count: args.count === undefined ? undefined : Number(args.count),
  });
  console.log(`Rehearsal: hid ${hidden.length} paper(s) from the review's copy of the content.`);
  for (const { file } of hidden) console.log(`  ${file}`);
}
