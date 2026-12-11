/**
 * The last stage of the monthly review: check what was drafted and turn it into a proposal.
 *
 * The first stage gathered facts (find.mjs). The second asked an AI model for the judgment
 * calls and wrote draft entries into a `proposal` folder (draft.mjs). Nothing in that folder is
 * trusted. This script, which has no AI in it:
 *
 * 1. takes from the proposal only what it may hold: entry files for publications and media,
 *    plain files with simple names, a month's worth at most;
 * 2. lays them over a copy of the content and runs the same two checks every publish runs, the
 *    content gate and the content rules, dropping any entry that fails and saying why;
 * 3. writes the files that passed, and the text of the proposal: what is proposed and from
 *    which source, what needs a person's decision, which links no longer work, which entries
 *    may be out of date, and what could not be checked.
 *
 * The workflow then opens a pull request with those files and that text. A person reads it and
 * merges it, or does not. The review never publishes.
 *
 * Usage:
 *   node scripts/review/propose.mjs --content <content> --findings <findings.json> --out <folder>
 *     [--proposal <folder>] [--status <status.json>] [--run <address>]
 */
import { execFile } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gate } from '../content-gate.mjs';
import { compare, readHidden } from './rehearse.mjs';

/** The kinds of entry a draft may hold. People, courses, releases and areas are never drafted. */
const DRAFTED = ['publications', 'media'];
const ENTRY_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*\.yaml$/;
const MAX_ENTRY_BYTES = 64 * 1024;
/** GitHub takes at most 65,536 characters in a pull request or an issue. */
const MAX_BODY = 60_000;
/** More than a month could plausibly bring. Past this, something has gone wrong. */
const MAX_ENTRIES = 25;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/**
 * @param {object} options
 * @param {string} options.content The content as it is today, already through the gate.
 * @param {string} [options.proposal] The folder the drafting stage wrote into.
 * @param {Record<string, any>} options.findings What find.mjs gathered.
 * @param {string} options.out Where to write `files/`, `body.md`, `title.txt` and `kind.txt`.
 * @param {{ drafted: 'yes' | 'none-needed' | 'not-connected' | 'failed', reason?: string, model?: string, tokens?: { read: number, written: number } }} [options.status]
 *   What the drafting stage said of itself (its status.json).
 * @param {string} [options.run] The address of the workflow run, for the reader.
 * @param {string} [options.rehearsal] The folder of a rehearsal (see rehearse.mjs). With papers
 *   hidden there, the result is a report of how the review did, and never a proposal.
 * @param {(dir: string) => Promise<null | { entry?: string, message: string }>} [options.check]
 *   Runs the content rules on a folder: null when every entry passes, or the first failure.
 * @returns {Promise<{ kind: 'pr' | 'issue' | 'none', title: string, body: string, changes: { file: string, action: 'add' | 'update' }[], dropped: { file: string, reason: string }[] }>}
 */
export async function propose({
  content,
  proposal,
  findings,
  out,
  status = { drafted: 'yes' },
  run,
  rehearsal,
  check = contentRules,
}) {
  const work = await mkdtemp(join(tmpdir(), 'review-propose-'));
  try {
    const dropped = [];
    const taken = proposal ? await takeEntries(proposal, dropped) : [];

    // Lay the drafts over a copy of the content, and keep only those both checks accept.
    const merged = join(work, 'merged');
    await cp(content, merged, { recursive: true });
    for (const entry of taken) await writeFile(join(merged, entry.file), entry.text);
    const accepted = await keepSound({
      taken,
      merged,
      content,
      clean: join(work, 'clean'),
      dropped,
      check,
    });

    // What would actually change.
    const changes = [];
    for (const entry of accepted) {
      const before = await readFile(join(content, entry.file), 'utf8').catch(() => null);
      if (before === entry.text) continue;
      changes.push({
        file: entry.file,
        action: before === null ? 'add' : 'update',
        text: entry.text,
      });
    }

    const report = proposal ? await readReport(proposal) : emptyReport();
    const month = monthName(findings.month ?? findings.checkedAt ?? '');
    const hidden = rehearsal ? await readHidden(rehearsal) : [];
    const rehearsed =
      hidden.length > 0
        ? compare({
            hidden,
            drafts: accepted,
            listed: (findings.papers?.found ?? []).map((paper) => paper?.title),
          })
        : null;
    const sections = bodySections({ changes, report, findings, dropped, status, run, rehearsed });
    const toDecide = sections.attention;
    const kind = rehearsed ? 'issue' : changes.length > 0 ? 'pr' : toDecide > 0 ? 'issue' : 'none';
    const foundAgain = rehearsed?.filter((paper) => paper.found).length;
    const title = rehearsed
      ? `Rehearsal of the monthly review, ${month}: found ${foundAgain} of ${count(rehearsed.length, 'hidden paper')}`
      : [
          `Monthly review, ${month}:`,
          changes.length > 0
            ? `${count(changes.length, 'entry', 'entries')} to approve`
            : 'nothing to add',
          toDecide > 0 ? `, ${count(toDecide, 'thing')} to look at` : '',
        ]
          .filter(Boolean)
          .join(' ')
          .replace(' ,', ',');
    const whole = [
      rehearsed
        ? `This is a rehearsal of the monthly review, run in ${month}. ${count(rehearsed.length, 'paper')} that the site already lists ${rehearsed.length === 1 ? 'was' : 'were'} hidden from the review's own copy of the content, to see whether it finds them again and how close its drafts come to the entries a person wrote. **There is nothing to approve, and nothing on the website changes.**`
        : `This is the monthly review of the website's content for ${month}, put together automatically. **Nothing in it is published until a person approves it.**`,
      ...sections.text,
    ].join('\n\n');
    const body =
      whole.length > MAX_BODY
        ? `${whole.slice(0, MAX_BODY)}\n\n(The rest of this review was cut, because it is too long for one page. All of it is in this run's files.)`
        : whole;

    await rm(out, { recursive: true, force: true });
    await mkdir(join(out, 'files'), { recursive: true });
    for (const change of rehearsed ? [] : changes) {
      await mkdir(join(out, 'files', change.file, '..'), { recursive: true });
      await writeFile(join(out, 'files', change.file), change.text);
    }
    await writeFile(join(out, 'body.md'), `${body}\n`);
    await writeFile(join(out, 'title.txt'), `${title}\n`);
    await writeFile(join(out, 'kind.txt'), `${kind}\n`);
    return {
      kind,
      title,
      body,
      changes: changes.map(({ file, action }) => ({ file, action })),
      dropped,
    };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** The entry files in the proposal that are of a kind, a name, and a size it may hold. */
async function takeEntries(proposal, dropped) {
  const taken = [];
  for (const folder of DRAFTED) {
    const dir = join(proposal, folder);
    const info = await lstat(dir).catch(() => null);
    if (!info?.isDirectory()) continue;
    for (const name of (await readdir(dir)).sort()) {
      const file = `${folder}/${name}`;
      const stat = await lstat(join(dir, name));
      if (!stat.isFile()) dropped.push({ file, reason: 'It is not an ordinary file.' });
      else if (!ENTRY_NAME.test(name)) {
        dropped.push({
          file,
          reason: 'Its name is not lower-case letters, digits and hyphens ending in .yaml.',
        });
      } else if (stat.size > MAX_ENTRY_BYTES)
        dropped.push({ file, reason: 'It is too large for one entry.' });
      else if (taken.length >= MAX_ENTRIES) {
        dropped.push({
          file,
          reason: `More than ${MAX_ENTRIES} entries were drafted; this one was left for next time.`,
        });
      } else taken.push({ file, text: await readFile(join(dir, name), 'utf8') });
    }
  }
  return taken;
}

/**
 * Run the gate and the rules on the merged content. An entry that fails either is taken back
 * out (the content's own version is put back, if there was one) and the checks run again, until
 * what is left passes. A failure that is not one of the drafts means the content itself is
 * broken, which is not this script's to fix: it stops.
 */
async function keepSound({ taken, merged, content, clean, dropped, check }) {
  const remaining = new Map(taken.map((entry) => [entry.file, entry]));
  const takeBack = async (file, reason) => {
    remaining.delete(file);
    dropped.push({ file, reason });
    const original = await readFile(join(content, file), 'utf8').catch(() => null);
    if (original === null) await rm(join(merged, file), { force: true });
    else await writeFile(join(merged, file), original);
  };

  for (let round = 0; round <= taken.length; round++) {
    const { problems } = await gate(merged, clean);
    const mine = problems
      .map((problem) => ({ problem, file: problem.split(': ')[0] }))
      .filter(({ file }) => remaining.has(file));
    if (problems.length > mine.length) {
      throw new Error(
        `The content itself does not pass the gate: ${problems.find((p) => !remaining.has(p.split(': ')[0]))}`,
      );
    }
    if (mine.length > 0) {
      for (const { problem, file } of mine) await takeBack(file, problem.slice(file.length + 2));
      continue;
    }
    const failure = await check(clean);
    if (failure === null) return [...remaining.values()];
    if (!failure.entry || !remaining.has(failure.entry)) {
      throw new Error(`The content itself does not pass the rules: ${failure.message}`);
    }
    await takeBack(failure.entry, failure.message);
  }
  throw new Error('The checks did not settle.');
}

/**
 * The content rules, as a build applies them: sync the site's content from `dir`.
 * @returns {Promise<null | { entry?: string, message: string }>}
 */
export function contentRules(dir) {
  return new Promise((done) => {
    execFile(
      process.execPath,
      [join(ROOT, 'node_modules/astro/bin/astro.mjs'), 'sync'],
      { cwd: ROOT, env: { ...process.env, CONTENT_DIR: dir, FORCE_COLOR: '0', NO_COLOR: '1' } },
      (error, stdout, stderr) => {
        if (!error) return done(null);
        const output = `${stdout}\n${stderr}`;
        const named = output.match(
          /\] (\w+) → ([\w-]+) data does not match[^\n]*\n([\s\S]*?)\n\s*Hint:/,
        );
        if (!named)
          return done({ message: output.trim().split('\n').slice(-6).join(' ').slice(0, 400) });
        const message = named[3]
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
          .join(' ');
        done({ entry: `${named[1]}/${named[2]}.yaml`, message: message.slice(0, 300) });
      },
    );
  });
}

const emptyReport = () => ({ proposed: [], undecided: [], skipped: [], oddities: [] });

/** The draft's report, read as data: only the lists and text fields it is meant to have. */
async function readReport(proposal) {
  const report = emptyReport();
  try {
    const path = join(proposal, 'report.json');
    if ((await lstat(path)).size > 300 * 1024) return report;
    const raw = JSON.parse(await readFile(path, 'utf8'));
    for (const key of ['proposed', 'undecided', 'skipped']) {
      if (Array.isArray(raw?.[key]))
        report[key] = raw[key].filter((item) => item && typeof item === 'object').slice(0, 60);
    }
    if (Array.isArray(raw?.oddities))
      report.oddities = raw.oddities.filter((item) => typeof item === 'string').slice(0, 20);
  } catch {
    // No report, or one that cannot be read: the proposal then says less, which is safe.
  }
  return report;
}

/**
 * Text from outside (a title, a reason, a note), made safe to print in the proposal: one line,
 * a sane length, and nothing that GitHub would read as markup, a link, or a mention of a person.
 */
export function plain(text, max = 300) {
  const line = String(text ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const cut = line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
  return cut.replace(/([\\`*_{}[\]()<>#+|!~])/g, '\\$1').replace(/@/g, '@\u200b');
}

/** A web address as a link whose words are its host, or nothing if it is not a plain web address. */
export function link(address) {
  try {
    const url = new URL(String(address));
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return `[${plain(url.host, 80)}](${encodeURI(decodeURI(url.href)).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)})`;
  } catch {
    return '';
  }
}

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const monthName = (month) => {
  const [year, number] = String(month).split('-');
  return MONTHS[Number(number) - 1] ? `${MONTHS[Number(number) - 1]} ${year}` : String(month);
};
const code = (file) => `\`${String(file).replace(/[^\w./-]/g, '')}\``;

/** A list as a sentence writes it: "OpenAlex, arXiv, and Crossref". */
const inWords = (items) => new Intl.ListFormat('en', { type: 'conjunction' }).format(items);

/** How a value of an entry reads in a sentence. */
const shown = (value) =>
  value === undefined || value === null
    ? 'nothing'
    : `"${plain(Array.isArray(value) ? value.join(', ') : String(value), 160)}"`;

/** What a rehearsal found: each hidden paper beside the draft the review wrote for it. */
function rehearsalSection(rehearsed) {
  const found = rehearsed.filter((paper) => paper.found).length;
  const lines = rehearsed.map((paper) => {
    if (!paper.found)
      return `- **Not found:** ${plain(paper.title, 200)} (${code(paper.file)}). No index listed it.`;
    if (!paper.drafted)
      return `- **Found again, not drafted:** ${plain(paper.title, 200)} (${code(paper.file)}). The sections below say why.`;
    const differs = paper.differs
      .map(
        ({ field, site, draft }) =>
          `  - \`${field}\`: the site has ${shown(site)}, the draft has ${shown(draft)}.`,
      )
      .join('\n');
    return [
      `- **Found again and drafted:** ${plain(paper.title, 200)} (${code(paper.file)})`,
      paper.same.length > 0
        ? `  - The same as the site's entry: ${paper.same.map((field) => `\`${field}\``).join(', ')}.`
        : '',
      differs,
    ]
      .filter(Boolean)
      .join('\n');
  });
  return `## The rehearsal: found ${found} of ${rehearsed.length}\n\nEach hidden paper, beside the draft the review wrote for it. The site's entry was written by a person and is the one to trust.\n\n${lines.join('\n')}`;
}

/** A list for the proposal, cut where a person would stop reading, and saying how many it left out. */
const listed = (lines, max = 40) =>
  (lines.length > max
    ? [
        ...lines.slice(0, max),
        `- and ${lines.length - max} more. The whole list is in this run's file \`findings.json\`.`,
      ]
    : lines
  ).join('\n');

/** The sections of the proposal, and how many things in them wait on a person. */
function bodySections({ changes, report, findings, dropped, status, run, rehearsed }) {
  const drafted = ['yes', 'none-needed', 'not-connected', 'failed'].includes(status?.drafted)
    ? status.drafted
    : 'failed';
  const text = [];
  let attention = 0;
  if (rehearsed) text.push(rehearsalSection(rehearsed));
  const papers = findings.papers ?? {};
  const media = findings.media ?? {};
  const links = findings.links ?? {};
  const stale = findings.stale ?? {};

  if (changes.length > 0) {
    const notes = new Map(report.proposed.map((item) => [String(item.file), item]));
    const lines = changes.map(({ file, action }) => {
      const note = notes.get(file) ?? {};
      const what =
        action === 'add' ? (file.startsWith('media/') ? 'New item' : 'New paper') : 'Updated entry';
      return [
        `- **${what}:** ${plain(note.title ?? file, 200)} (${code(file)})`,
        link(note.source)
          ? `  Source: ${link(note.source)}`
          : '  Source: not given. Check this entry with extra care.',
        note.why ? `  The model's reason: ${plain(note.why, 400)}` : '',
        // A venue the site has not named before is in the source's words (draft.mjs says how).
        note.venueNote ? `  The venue: ${plain(note.venueNote, 400)}` : '',
      ]
        .filter(Boolean)
        .join('  \n');
    });
    text.push(
      `## ${rehearsed ? 'What a real run would propose' : 'Proposed entries'} (${changes.length})\n\n${rehearsed ? 'In a rehearsal these are only listed. The hidden papers among them are compared with the entries on the site above.' : 'Each is in "Files changed". Read it against its source before approving.'}\n\n${lines.join('\n')}`,
    );
  }

  // Found by the checks but not drafted, because there is no key or the model could not be asked.
  const undrafted = ['not-connected', 'failed'].includes(drafted)
    ? [...(papers.found ?? []), ...(media.found ?? [])]
    : [];
  if (undrafted.length > 0) {
    attention += undrafted.length;
    const why =
      drafted === 'not-connected'
        ? 'The review is not connected to the Claude API'
        : 'The AI model could not be asked';
    const lines = undrafted.map(
      (item) => `- ${plain(item.title, 200)} ${link(item.sourceUrl ?? item.url)}`,
    );
    text.push(
      `## Found, not drafted (${undrafted.length})\n\n${why}, so these were found but no entry was written for them. A person can add them: open an issue that asks for it, in plain words.\n\n${listed(lines)}`,
    );
  }
  if (report.undecided.length > 0) {
    attention += report.undecided.length;
    const lines = report.undecided.map(
      (item) =>
        `- ${plain(item.about, 200)} ${link(item.source)}  \n  Needed: ${plain(item.missing, 300)}`,
    );
    text.push(
      `## For a person to decide (${report.undecided.length})\n\nThe model could not decide these, so no entry was written for them.\n\n${lines.join('\n')}`,
    );
  }

  if ((links.dead ?? []).length > 0) {
    attention += links.dead.length;
    const lines = links.dead.map(
      (item) =>
        `- ${link(item.url) || plain(item.url, 200)} answered ${plain(item.status, 10)}. Used in ${(item.in ?? []).map(code).join(', ')}.`,
    );
    text.push(`## Links that no longer work (${links.dead.length})\n\n${listed(lines)}`);
  }
  if ((links.unreachable ?? []).length > 0) {
    attention += links.unreachable.length;
    const lines = links.unreachable.map(
      (item) =>
        `- ${link(item.url) || plain(item.url, 200)}: ${plain(item.reason, 120)}. Used in ${(item.in ?? []).map(code).join(', ')}.`,
    );
    text.push(
      `## Links that did not answer (${links.unreachable.length})\n\nThese may be down for a day or gone for good. Try each by hand.\n\n${listed(lines)}`,
    );
  }
  const inside = (links.notAsked ?? []).filter((item) => /private network/.test(item.reason ?? ''));
  if (inside.length > 0) {
    attention += inside.length;
    const lines = inside.map(
      (item) =>
        `- ${plain(item.url, 200)}: ${plain(item.reason, 120)}. Used in ${(item.in ?? []).map(code).join(', ')}.`,
    );
    text.push(
      `## Addresses that do not belong on a public site (${inside.length})\n\nThe link check did not ask these. Look at how each got into the entry.\n\n${listed(lines)}`,
    );
  }
  if ((stale.flags ?? []).length > 0) {
    attention += stale.flags.length;
    const lines = stale.flags.map(
      (flag) =>
        `- ${flag.weight === 'likely' ? '**Likely:** ' : ''}${plain(flag.what, 300)} (${code(flag.entry)})`,
    );
    text.push(`## Entries that may be out of date (${stale.flags.length})\n\n${listed(lines)}`);
  }

  const left = [
    ...report.skipped.map(
      (item) => `- Skipped by the model: ${plain(item.about, 160)}. ${plain(item.reason, 240)}`,
    ),
    ...dropped.map(
      (item) => `- Dropped by the checks: ${code(item.file)}. ${plain(item.reason, 300)}`,
    ),
  ];
  if (left.length > 0) text.push(`## Left out (${left.length})\n\n${left.join('\n')}`);
  if (report.oddities.length > 0)
    text.push(
      `## What looked wrong to the model (${report.oddities.length})\n\nThe model's own remarks on what it was given. Each is a reason to look, not a finding.\n\n${report.oddities.map((item) => `- ${plain(item, 400)}`).join('\n')}`,
    );

  // One line for each check, with what it wants a reader to know under it.
  const made = [];
  const said = (part, name, line) => {
    if (part.failed) {
      made.push(`- ${name}: this check did not run this month. ${plain(part.notes?.[0], 240)}`);
      return;
    }
    made.push(`- ${name}: ${line(part.counts ?? {})}`);
    for (const note of (part.notes ?? []).slice(0, 5)) made.push(`  - ${plain(note, 600)}`);
  };
  said(
    papers,
    'Papers',
    (c) =>
      `asked ${inWords((papers.asked ?? []).map((s) => plain(s, 40))) || 'no index'}. They list ${c.asked ?? '?'} recent works, of which the site already has ${c.onSite ?? '?'}.`,
  );
  said(
    media,
    'Talks and press',
    (c) =>
      `${c.answered ?? '?'} of ${c.feeds ?? '?'} feeds answered.${c.notAllowed ? ` ${count(c.notAllowed, 'more was', 'more were')} left unread, because their sites ask robots not to read them.` : ''} This check sees only its feeds, so it misses anything published elsewhere.`,
  );
  said(links, 'Links', (c) =>
    [
      `${c.addresses ?? '?'} addresses.`,
      c.refused
        ? `${count(c.refused, 'address', 'addresses')} answered that robots are not welcome, so ${c.refused === 1 ? 'it was' : 'they were'} not judged.`
        : '',
      c.ignored
        ? `${count(c.ignored, 'more is', 'more are')} on sites known to refuse robots and ${c.ignored === 1 ? 'was' : 'were'} not asked.`
        : '',
    ]
      .filter(Boolean)
      .join(' '),
  );
  said(stale, 'Out-of-date entries', () => 'read from the content and the date alone.');
  const tokens = status?.tokens ?? {};
  const spent =
    Number.isFinite(tokens.read) && Number.isFinite(tokens.written)
      ? ` It read ${Number(tokens.read).toLocaleString('en-US')} tokens and wrote ${Number(tokens.written).toLocaleString('en-US')}.`
      : '';
  made.push(
    {
      yes: `- Drafting: an AI model (${plain(status?.model ?? 'not named', 60)}) chose the research areas, matched each venue to the site's own name for it, judged which items are about the lab, and wrote the one-sentence summaries. It was given this month's findings and had no tools: it cannot open a web page, read a file, or run anything. Every fact in an entry (title, authors, date, links, venue) was copied by a script, not written by the model. A venue the site already names is written as the site writes it. Any other is in its source's own words, of which the model may leave some out and can add none, and a line under the entry says so.${spent}`,
      'none-needed': '- Drafting: nothing new was found, so no AI model was asked this month.',
      'not-connected':
        '- Drafting: the review is not connected to the Claude API (the repository variables `ANTHROPIC_FEDERATION_RULE_ID` and `ANTHROPIC_ORGANIZATION_ID` are not set), so no entries were drafted. The guide in this repository says how to connect it.',
      failed: `- Drafting: the AI model could not be asked, so no entries were drafted. ${plain(status?.reason ?? 'No reason was recorded.', 300)}`,
    }[drafted],
  );
  if (changes.length > 0)
    made.push(
      '- Every proposed entry passed the content gate and the content rules, the same checks every publish runs.',
    );
  if (link(run)) made.push(`- The run: ${link(run)}`);
  text.push(`## How this was put together\n\n${made.join('\n')}`);

  if (rehearsed) {
    text.push(
      '## What to do\n\nNothing. This issue is a record of the rehearsal: close it when it has been read.',
    );
    return { text, attention };
  }
  text.push(
    changes.length > 0
      ? '## To accept\n\nOpen "Files changed", read each entry against its source, and correct what is wrong with the pencil on that file. Then press **Merge pull request**: the site publishes itself within about three minutes. To decline, close the pull request. Nothing is published either way until then.'
      : '## What to do\n\nNothing here changes the site. To fix something, open an issue that says what to change, in plain words, or edit the entry on GitHub. Then close this issue.',
  );
  return { text, attention };
}

// Run from the command line.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, '')] = argv[i + 1];
  if (!args.content || !args.findings || !args.out) {
    console.error(
      'Usage: node scripts/review/propose.mjs --content <content> --findings <findings.json> --out <folder> [--proposal <folder>] [--status <status.json>] [--run <address>] [--rehearsal <folder>]',
    );
    process.exit(2);
  }
  const result = await propose({
    content: resolve(args.content),
    proposal: args.proposal ? resolve(args.proposal) : undefined,
    findings: JSON.parse(await readFile(args.findings, 'utf8')),
    out: resolve(args.out),
    status: args.status ? JSON.parse(await readFile(args.status, 'utf8')) : undefined,
    run: args.run,
    rehearsal: args.rehearsal ? resolve(args.rehearsal) : undefined,
  });
  console.log(`${result.kind}: ${result.title}`);
  for (const change of result.changes) console.log(`  ${change.action} ${change.file}`);
  for (const item of result.dropped) console.log(`  dropped ${item.file}: ${item.reason}`);
}
