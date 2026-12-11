/**
 * The preview of a draft on the admin page (src/pages/admin.astro): what the draft would add,
 * change or remove, in plain words, and each entry drawn the way its page shows it.
 *
 * A draft is a pull request on the content repository. GitHub's public record says which files
 * it changes and how; that is read here, in the visitor's browser, without a sign-in. Everything
 * read is treated as text from a stranger: it is parsed as data, set as text, and never run or
 * read as markup. Links to GitHub are built from the repository's name, the draft's number and
 * a file's name.
 */
import { parse } from 'yaml';
import type { EntryDrawing } from './draw/index';

/** A file a draft changes, as GitHub lists it. */
interface ChangedFile {
  filename: string;
  status: string;
  sha?: string;
  patch?: string;
}

type Entry = Record<string, unknown>;
type Action = 'add' | 'change' | 'remove';

/** One entry of a draft: what it is now, and what it would be. */
interface Change {
  file: string;
  kind: string;
  id: string;
  action: Action;
  before?: Entry;
  after?: Entry;
}

/** What the automation wrote about an entry in the draft's description. */
interface Note {
  why?: string;
  /** What the review says of a venue the site has not named before (scripts/review/draft.mjs). */
  venue?: string;
  source?: URL;
  /** The automation said that it has no source for the entry. */
  unsourced?: boolean;
}

/** GitHub lists this many files at a time. A draft with more shows its first ones here. */
const FILES_AT_A_TIME = 100;
/** A changed entry costs one more question to GitHub. Past this many, the rest are left to it. */
const MOST_ASKED = 20;
/** A file longer than this is not an entry. */
const MOST_TEXT = 200_000;

const text = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

/** The six kinds of entry, named as their folders are, and how each is spoken of. */
const KINDS: Record<
  string,
  { one: string; many: string; page: string; title: (entry: Entry) => string | undefined }
> = {
  publications: {
    one: 'paper',
    many: 'papers',
    page: 'Publications',
    title: (entry) => text(entry.title),
  },
  people: { one: 'person', many: 'people', page: 'People', title: (entry) => text(entry.name) },
  media: {
    one: 'media item',
    many: 'media items',
    page: 'Media',
    title: (entry) => text(entry.title),
  },
  resources: {
    one: 'release',
    many: 'releases',
    page: 'Code & Data',
    title: (entry) => text(entry.name),
  },
  courses: {
    one: 'course',
    many: 'courses',
    page: 'Teaching',
    title: (entry) => [text(entry.code), text(entry.title)].filter(Boolean).join(': ') || undefined,
  },
  areas: {
    one: 'research area',
    many: 'research areas',
    page: 'Research',
    title: (entry) => text(entry.title),
  },
};

/** An entry's file: a folder of one of the six kinds, and a plain name ending in ".yaml". */
const ENTRY = /^([a-z]+)\/([a-z0-9][a-z0-9-]*)\.yaml$/;

/*
 * Reading a change.
 *
 * GitHub gives a file's change as a patch: the lines taken out and put in, with a few lines
 * around them. For a file that is new or removed, the patch is the whole file. For a file that
 * is changed, the text after the change is asked for once, and the text before it is worked out
 * from the two.
 */

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** The lines of a patch that carry one mark ("+" for put in, "-" for taken out), as text. */
function linesMarked(patch: string, mark: '+' | '-'): string {
  return patch
    .split('\n')
    .filter((line) => line.startsWith(mark))
    .map((line) => line.slice(1))
    .join('\n');
}

/**
 * A file's text before a change, from its text after the change and the patch between the two.
 * Returns undefined when the patch does not fit the text, so that nothing is ever guessed.
 */
function textBefore(after: string, patch: string): string | undefined {
  const lines = after.split('\n');
  const out: string[] = [];
  let at = 0;
  let inHunk = false;
  for (const line of patch.split('\n')) {
    const hunk = HUNK.exec(line);
    if (hunk) {
      // A hunk that puts nothing in names the line it follows; any other names its first line.
      const start = Number(hunk[4] ?? 1) === 0 ? Number(hunk[3]) : Number(hunk[3]) - 1;
      if (start < at || start > lines.length) return undefined;
      out.push(...lines.slice(at, start));
      at = start;
      inHunk = true;
    } else if (!inHunk || line.startsWith('\\')) {
      // Before the first hunk, or the note that a file does not end in a new line.
      continue;
    } else if (line.startsWith('-')) {
      out.push(line.slice(1));
    } else if (line.startsWith('+') || line.startsWith(' ')) {
      if (lines[at] !== line.slice(1)) return undefined;
      if (line.startsWith(' ')) out.push(lines[at]);
      at += 1;
    } else if (line !== '') {
      return undefined;
    }
  }
  if (!inHunk) return undefined;
  return [...out, ...lines.slice(at)].join('\n');
}

/** An entry's YAML as data, or undefined when it is not one entry's worth of plain data. */
function entryOf(source: string | undefined): Entry | undefined {
  if (source === undefined || source.length > MOST_TEXT) return undefined;
  try {
    const data: unknown = parse(source, { maxAliasCount: 20 });
    return typeof data === 'object' && data !== null && !Array.isArray(data)
      ? (data as Entry)
      : undefined;
  } catch {
    return undefined;
  }
}

async function ask(url: string, accept: string) {
  const response = await fetch(url, { headers: { Accept: accept } });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  return response;
}

/** What a draft changes: its entries, and the files in it that are not entries. */
async function read(repo: string, number: number) {
  const api = `https://api.github.com/repos/${repo}`;
  const response = await ask(
    `${api}/pulls/${number}/files?per_page=${FILES_AT_A_TIME}`,
    'application/vnd.github+json',
  );
  const answer: unknown = await response.json();
  if (!Array.isArray(answer)) throw new Error('GitHub did not answer with a list');
  const files = answer.filter(
    (file): file is ChangedFile =>
      typeof file?.filename === 'string' && typeof file?.status === 'string',
  );

  const changes: Change[] = [];
  const others: string[] = [];
  let asked = 0;
  for (const file of files) {
    const [, kind, id] = ENTRY.exec(file.filename) ?? [];
    const patch = typeof file.patch === 'string' ? file.patch : undefined;
    if (!kind || !Object.hasOwn(KINDS, kind)) {
      others.push(file.filename);
      continue;
    }
    const change: Change = { file: file.filename, kind, id, action: 'change' };
    if (file.status === 'added') {
      change.action = 'add';
      change.after = entryOf(patch && linesMarked(patch, '+'));
    } else if (file.status === 'removed') {
      change.action = 'remove';
      change.before = entryOf(patch && linesMarked(patch, '-'));
    } else if (
      file.status === 'modified' &&
      patch &&
      /^[0-9a-f]{40}$/.test(file.sha ?? '') &&
      asked < MOST_ASKED
    ) {
      asked += 1;
      const after = await (
        await ask(`${api}/git/blobs/${file.sha}`, 'application/vnd.github.raw+json')
      ).text();
      change.after = entryOf(after);
      change.before = entryOf(textBefore(after, patch));
    }
    changes.push(change);
  }
  // GitHub says in a header whether there are more files than it listed.
  const more = /rel="next"/.test(response.headers.get('link') ?? '');
  return { changes, others, more };
}

/*
 * What the automation wrote about each entry.
 *
 * A draft's description lists its entries, each with the file it is in and, on the lines under
 * it, where it was found and the AI model's reason (scripts/review/propose.mjs and request.mjs
 * write them). They are read here as text. A description in another form simply yields nothing.
 */

/** Undoes what those scripts do to keep GitHub from reading a title or a reason as markup. */
const unguarded = (words: string) =>
  words
    .replace(/[\u200B-\u200F\u2060\uFEFF]/g, '')
    .replace(/\\([\\`*_{}[\]()<>#+|!~])/g, '$1')
    .trim();

/** A web address a visitor can follow, or undefined. */
function webAddress(address: string): URL | undefined {
  try {
    const url = new URL(address);
    return ['http:', 'https:'].includes(url.protocol) ? url : undefined;
  } catch {
    return undefined;
  }
}

function notesIn(body: string) {
  const notes = new Map<string, Note>();
  for (const item of body.split(/\n(?=- )/)) {
    const [first, ...rest] = item.split('\n');
    const file = /`([a-z]+\/[a-z0-9][a-z0-9-]*\.yaml)`/.exec(first)?.[1];
    if (!first.startsWith('- ') || !file) continue;
    const note: Note = {};
    for (const line of rest) {
      if (!line.startsWith('  ')) break;
      const why = /^\s+The model's reason: (.+?)\s*$/.exec(line)?.[1];
      if (why) note.why = unguarded(why);
      const venue = /^\s+The venue: (.+?)\s*$/.exec(line)?.[1];
      if (venue) note.venue = unguarded(venue);
      const source = /^\s+Source: \[[^\]]*\]\((https?:\/\/[^\s)]+)\)\s*$/.exec(line)?.[1];
      if (source) note.source = webAddress(source);
      if (/^\s+Source: not given/.test(line)) note.unsourced = true;
    }
    notes.set(file, note);
  }
  return notes;
}

/*
 * Saying it.
 */

const inWords = (items: string[]) =>
  new Intl.ListFormat('en', { type: 'conjunction' }).format(items);

/** What a group of entries is, in a sentence: "19 new papers for the Publications page." */
function groupName(action: Action, kind: string, count: number) {
  const { one, many, page } = KINDS[kind];
  const a = /^[aeiou]/.test(one) ? 'an' : 'a';
  if (action === 'add') {
    return count === 1
      ? `A new ${one} for the ${page} page.`
      : `${count} new ${many} for the ${page} page.`;
  }
  if (action === 'change') {
    return count === 1
      ? `A change to ${a} ${one} on the ${page} page.`
      : `Changes to ${count} ${many} on the ${page} page.`;
  }
  return count === 1
    ? `Takes ${a} ${one} off the ${page} page.`
    : `Takes ${count} ${many} off the ${page} page.`;
}

/** Fields whose names do not read as words by themselves. */
const FIELD_NAMES: Record<string, string> = {
  venueShort: 'Short name of the venue',
  youtubeId: 'YouTube id',
  url: 'Link',
  urlTerm: 'Term the link is for',
};
const LINK_NAMES: Record<string, string> = { pdf: 'PDF', doi: 'DOI', arxiv: 'arXiv' };

/** A field's name as words: "firstPosition" is "First position", "links.code" is "Code link". */
function fieldName(path: string) {
  if (Object.hasOwn(FIELD_NAMES, path)) return FIELD_NAMES[path];
  const capital = (words: string) => words.replace(/^./, (letter) => letter.toUpperCase());
  const [group, kind, ...rest] = path.split('.');
  if (group === 'links' && kind && rest.length === 0) {
    return `${Object.hasOwn(LINK_NAMES, kind) ? LINK_NAMES[kind] : capital(kind)} link`;
  }
  return capital(
    path
      .split('.')
      .map((part) => part.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase())
      .join(', '),
  );
}

/** An entry's fields, one to a row of the table: a group of fields is opened up, a list is not. */
function fields(entry: Entry | undefined, path = ''): Map<string, unknown> {
  const flat = new Map<string, unknown>();
  for (const [key, value] of Object.entries(entry ?? {})) {
    const name = path ? `${path}.${key}` : key;
    if (value === '' || value === null || value === undefined) continue;
    if (typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
      for (const [inner, innerValue] of fields(value as Entry, name)) flat.set(inner, innerValue);
    } else {
      flat.set(name, value);
    }
  }
  return flat;
}

/** One item of a list as text: a phrase as it is, a group of fields as "label: address". */
const itemText = (item: unknown) =>
  typeof item === 'object' && item !== null
    ? Object.values(item as Entry)
        .map((value) => String(value))
        .join(': ')
    : String(item);

/** Short phrases (names, topics) read as one line; longer ones (paragraphs) get a line each. */
const isLong = (items: string[]) => items.some((item) => item.length > 40);

/** A field's value as text. */
function shown(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (Array.isArray(value)) {
    const items = value.map(itemText);
    return isLong(items) ? items.join('\n\n') : items.join(', ');
  }
  return String(value);
}

/*
 * Drawing it. The panel is built from the <template>s the page holds, so that the page's styles
 * reach it, and every word from a draft is set as text.
 */

function part(root: ParentNode, name: string) {
  const made = root.querySelector<HTMLTemplateElement>(`template[data-panel="${name}"]`)!;
  return document.importNode(made.content, true).firstElementChild as HTMLElement;
}

const slot = <T extends HTMLElement = HTMLElement>(root: ParentNode, name: string) =>
  (root as Element).matches?.(`[data-put="${name}"]`)
    ? (root as unknown as T)
    : root.querySelector<T>(`[data-put="${name}"]`)!;

/** A file's place on the draft's "Files changed" page: GitHub names it by a digest of its path. */
async function placeOf(file: string) {
  if (!globalThis.crypto?.subtle) return '';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(file));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0'));
  return `#diff-${hex.join('')}`;
}

/** Where a web address may be broken at the end of a line: before these, as in print. */
const BREAKS_BEFORE = new Set('/._~,?#%=&-');

/**
 * Sets a cell's text. A web address in it may break where addresses are broken in print, so a
 * narrow column does not cut one in the middle of a word. Only places to break are added: the
 * text, copied from the page, is the text of the entry.
 */
function put(cell: HTMLElement, words: string) {
  cell.replaceChildren(
    ...words.split(/(https?:\/\/\S+)/).flatMap((piece, index): (string | Node)[] => {
      if (index % 2 === 0) return [piece];
      const start = piece.indexOf('://') + 3;
      const parts = [piece.slice(0, start)];
      for (const letter of piece.slice(start)) {
        if (BREAKS_BEFORE.has(letter)) parts.push(letter);
        else parts[parts.length - 1] += letter;
      }
      return parts.flatMap((part, at) => (at > 0 ? [document.createElement('wbr'), part] : [part]));
    }),
  );
}

/** The table of an entry's fields: only what changes, or for a new entry all that it holds. */
function table(root: ParentNode, change: Change) {
  const now = fields(change.before);
  const then = fields(change.after);
  const changed = change.action === 'change';
  const names = changed
    ? [...new Set([...now.keys(), ...then.keys()])].filter(
        (name) => JSON.stringify(now.get(name)) !== JSON.stringify(then.get(name)),
      )
    : [...(change.action === 'add' ? then : now).keys()];
  if (names.length === 0) return part(root, 'same');

  const made = part(root, changed ? 'changed-fields' : 'fields');
  const rows = made.querySelector('tbody')!;
  for (const name of names) {
    const row = part(root, changed ? 'changed-row' : 'row');
    let [before, after] = [now.get(name), then.get(name)];
    let field = fieldName(name);
    if (!changed) {
      put(slot(row, 'value'), shown(after ?? before));
    } else {
      // Of a list of paragraphs, only the ones that change are shown.
      if (Array.isArray(before) && Array.isArray(after)) {
        const [was, is] = [before.map(itemText), after.map(itemText)];
        if (isLong([...was, ...is])) {
          field += ', the parts that change';
          before = was.filter((item) => !is.includes(item));
          after = is.filter((item) => !was.includes(item));
        }
      }
      const cells = [
        ['now', before, 'Not given'],
        ['then', after, 'Removed'],
      ] as const;
      for (const [side, value, none] of cells) {
        const words = Array.isArray(value) && value.length === 0 ? '' : shown(value);
        put(slot(row, side), words || none);
        slot(row, side).classList.toggle('none', !words);
      }
    }
    slot(row, 'field').textContent = field;
    rows.append(row);
  }
  return made;
}

/** The level of a draft's own heading on the page, and of an entry's own heading under it. */
const DRAFT = 3;
const UNDER_ENTRY = DRAFT + 1;

/**
 * An entry drawn the way its page shows it, or undefined when its kind has no drawing.
 * `under` is the level of the heading the drawing stands under: its own headings follow from it.
 */
function drawing(
  root: ParentNode,
  change: Change,
  entry: Entry | undefined,
  under: number,
  name?: string,
) {
  if (!entry) return undefined;
  const drawn = document.createElement('entry-drawing') as EntryDrawing;
  drawn.setAttribute('under', String(under));
  if (typeof drawn.show !== 'function' || !drawn.show(change.kind, change.id, entry)) {
    return undefined;
  }
  const made = part(root, 'drawing');
  if (name) slot(made, 'name').textContent = name;
  else slot(made, 'name').remove();
  slot(made, 'frame').append(drawn);
  return made;
}

async function entryPart(root: ParentNode, change: Change, note: Note | undefined, files: string) {
  const made = part(root, 'entry');
  const body = slot(made, 'body');
  const entry = change.after ?? change.before;
  const title = slot(made, 'title');
  title.textContent = (entry && KINDS[change.kind].title(entry)) ?? change.id;

  if (change.action === 'change') {
    if (change.before && change.after) {
      body.append(table(root, change));
      const now = drawing(root, change, change.before, UNDER_ENTRY, 'Now on the site');
      const then = drawing(root, change, change.after, UNDER_ENTRY, 'After approval');
      if (now && then && slot(now, 'frame').isEqualNode(slot(then, 'frame'))) {
        // A field the entry's own row or card does not show (its place in a list, say): two
        // pictures would be the same picture twice, and leave the reader looking for a difference.
        slot(then, 'name').textContent = 'Now and after approval';
        body.append(then, part(root, 'same-look'));
      } else {
        body.append(...[now, then].filter((drawn) => drawn !== undefined));
      }
    } else {
      body.append(part(root, 'unread'));
    }
  } else if (!entry) {
    body.append(part(root, 'unread'));
  } else {
    // A new entry is said by its drawing, which holds its title; field by field only when its
    // kind has no drawing.
    // A new entry's drawing takes the place of its heading; a removed one keeps its heading.
    const stands = change.action === 'add';
    const drawn = drawing(root, change, entry, stands ? DRAFT : UNDER_ENTRY);
    if (drawn && stands) title.remove();
    body.append(drawn ?? table(root, change));
  }

  if (note?.unsourced) body.append(part(root, 'unsourced'));
  if (note?.why) {
    const why = part(root, 'why');
    slot(why, 'why').textContent = note.why;
    body.append(why);
  }
  if (note?.venue) {
    const venue = part(root, 'venue');
    slot(venue, 'venue').textContent = note.venue;
    body.append(venue);
  }
  const links = part(root, 'links');
  const source = slot<HTMLAnchorElement>(links, 'source');
  if (note?.source) {
    source.href = note.source.href;
    source.textContent = note.source.host;
  } else {
    source.closest('span')!.remove();
  }
  slot<HTMLAnchorElement>(links, 'file').href = `${files}${await placeOf(change.file)}`;
  body.append(links);
  return made;
}

/** Fills a draft's panel. Throws when GitHub does not answer; the caller says so. */
export async function preview(
  panel: HTMLElement,
  root: ParentNode,
  draft: { repo: string; number: number; body: string },
) {
  const files = `https://github.com/${draft.repo}/pull/${draft.number}/files`;
  const { changes, others, more } = await read(draft.repo, draft.number);
  const notes = notesIn(draft.body);
  const made = part(root, 'panel');

  // Entries of one kind that meet the same fate are said together, new ones first.
  const groups = slot(made, 'groups');
  for (const action of ['add', 'change', 'remove'] as const) {
    for (const kind of Object.keys(KINDS)) {
      const together = changes.filter((c) => c.action === action && c.kind === kind);
      if (together.length === 0) continue;
      const group = part(root, 'group');
      slot(group, 'name').textContent = groupName(action, kind, together.length);
      for (const change of together) {
        slot(group, 'entries').append(await entryPart(root, change, notes.get(change.file), files));
      }
      groups.append(group);
    }
  }
  if (changes.length === 0) groups.append(part(root, 'nothing'));

  const rest = slot(made, 'others');
  if (others.length > 0 || more) {
    const said = [];
    if (others.length === 1)
      said.push(`It also changes a file that is not an entry: ${others[0]}.`);
    if (others.length > 1) {
      said.push(`It also changes ${others.length} files that are not entries: ${inWords(others)}.`);
    }
    if (more) said.push(`Only its first ${FILES_AT_A_TIME} files are shown here.`);
    slot(rest, 'others-text').textContent = said.join(' ');
    rest.querySelector('a')!.href = files;
  } else {
    rest.remove();
  }
  panel.replaceChildren(made);
}
