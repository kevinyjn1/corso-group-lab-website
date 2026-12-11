/**
 * Tests of the monthly review's last stage (propose.mjs): what it takes from an agent's draft,
 * what it refuses, and what the proposal it writes says.
 * Run with `npm run test:content`.
 */
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findAll } from './find.mjs';
import { link, plain, propose } from './propose.mjs';
import { compare, hide, readHidden } from './rehearse.mjs';

const SAMPLE = fileURLToPath(new URL('../../sample-content/', import.meta.url));

const paper =
  'title: A new paper\nauthors:\n  - J. J. Corso\nyear: 2026\ntype: preprint\nvenue: arXiv\ntopics:\n  - video\n';
const talk =
  'title: A new talk\nkind: video\noutlet: A Channel\ndate: 2026-11-10\nurl: https://example.org/talk\n';

const findings = {
  month: '2026-12',
  checkedAt: '2026-12-01',
  papers: {
    kind: 'papers',
    asked: ['OpenAlex', 'arXiv'],
    counts: { asked: 18, onSite: 17, found: 1, changed: 0 },
    found: [],
    notes: [],
  },
  media: {
    kind: 'media',
    asked: ['A Channel'],
    counts: { feeds: 3, answered: 2 },
    found: [],
    notes: ['One feed did not answer.'],
  },
  links: {
    kind: 'links',
    counts: { addresses: 453, refused: 13 },
    dead: [
      { url: 'https://example.org/gone', status: 410, in: ['publications/kumar2018learning.yaml'] },
    ],
    unreachable: [],
    notes: [],
  },
  stale: {
    kind: 'stale',
    flags: [
      {
        rule: 'student',
        entry: 'people/a-student.yaml',
        what: 'A Student expected to finish in 2025.',
        weight: 'likely',
      },
    ],
    notes: [],
  },
};

/** A content folder, a proposal folder to fill, and somewhere for the result. */
async function workspace(t, files = {}) {
  const root = await mkdtemp(join(tmpdir(), 'review-propose-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const content = join(root, 'content');
  await cp(SAMPLE, content, { recursive: true });
  const proposal = join(root, 'proposal');
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(proposal, path, '..'), { recursive: true });
    await writeFile(join(proposal, path), text);
  }
  return { root, content, proposal, out: join(root, 'out') };
}

/** The rules, standing in for a build: every entry passes unless its text says "BAD". */
const passes = async (dir) => {
  for (const folder of ['publications', 'media']) {
    for (const name of await readdir(join(dir, folder))) {
      if ((await readFile(join(dir, folder, name), 'utf8')).includes('BAD')) {
        return { entry: `${folder}/${name}`, message: 'year: Expected number, received string' };
      }
    }
  }
  return null;
};

test('sound drafts become a pull request that lists each entry with its source', async (t) => {
  const report = {
    proposed: [
      {
        file: 'publications/corso2026new.yaml',
        action: 'add',
        title: 'A new paper',
        source: 'https://openalex.org/W1',
        why: 'Video, from "video segmentation" in the abstract.',
        venueNote:
          'Not one the site already names. In full: "Proceedings of the 2026 Workshop on [Video]".',
      },
      {
        file: 'media/a-new-talk.yaml',
        action: 'add',
        title: 'A new talk',
        source: 'https://example.org/talk',
      },
    ],
    undecided: [
      { about: 'A paper with no venue', source: 'https://openalex.org/W2', missing: 'The venue.' },
    ],
    skipped: [],
    oddities: [],
  };
  const { content, proposal, out } = await workspace(t, {
    'publications/corso2026new.yaml': paper,
    'media/a-new-talk.yaml': talk,
    'report.json': JSON.stringify(report),
  });
  const result = await propose({
    content,
    proposal,
    findings,
    out,
    check: passes,
    status: { drafted: 'yes', model: 'claude-opus-5-5', tokens: { read: 18204, written: 2310 } },
    run: 'https://github.com/o/r/actions/runs/1',
  });

  assert.equal(result.kind, 'pr');
  assert.deepEqual(result.changes, [
    { file: 'publications/corso2026new.yaml', action: 'add' },
    { file: 'media/a-new-talk.yaml', action: 'add' },
  ]);
  assert.equal(await readFile(join(out, 'files/publications/corso2026new.yaml'), 'utf8'), paper);
  // Two entries to approve; one undecided item, one dead link and one stale entry to look at.
  assert.equal(
    result.title,
    'Monthly review, December 2026: 2 entries to approve, 3 things to look at',
  );
  assert.equal((await readFile(join(out, 'title.txt'), 'utf8')).trim(), result.title);
  assert.equal((await readFile(join(out, 'kind.txt'), 'utf8')).trim(), 'pr');

  const body = await readFile(join(out, 'body.md'), 'utf8');
  assert.match(body, /Nothing in it is published until a person approves it/);
  assert.match(body, /\*\*New paper:\*\* A new paper \(`publications\/corso2026new\.yaml`\)/);
  assert.match(body, /Source: \[openalex\.org\]\(https:\/\/openalex\.org\/W1\)/);
  // What the draft says of a venue is one more line under its entry, printed as plain text.
  assert.match(
    body,
    /The model's reason: [^\n]*\n {2}The venue: Not one the site already names\. In full: "Proceedings of the 2026 Workshop on \\\[Video\\\]"\.\n- \*\*New item:\*\* A new talk/,
  );
  assert.equal(body.match(/^ {2}The venue: /gm).length, 1);
  assert.match(body, /\*\*New item:\*\* A new talk/);
  assert.match(body, /## For a person to decide \(1\)/);
  assert.match(
    body,
    /## Links that no longer work \(1\)[\s\S]*answered 410[\s\S]*`publications\/kumar2018learning\.yaml`/,
  );
  assert.match(
    body,
    /## Entries that may be out of date \(1\)[\s\S]*\*\*Likely:\*\* A Student expected to finish in 2025/,
  );
  assert.match(body, /They list 18 recent works, of which the site already has 17/);
  assert.match(body, /One feed did not answer/);
  assert.match(body, /an AI model \(claude-opus-5-5\) chose the research areas/);
  assert.match(body, /had no tools: it cannot open a web page, read a file, or run anything/);
  assert.match(body, /It read 18,204 tokens and wrote 2,310\./);
  assert.match(body, /Merge pull request/);
});

test('an update to an existing entry is an update, and an unchanged draft is nothing', async (t) => {
  const [existing, untouched] = await readdir(join(SAMPLE, 'publications'));
  const before = await readFile(join(SAMPLE, 'publications', existing), 'utf8');
  const { content, proposal, out } = await workspace(t, {
    [`publications/${existing}`]: before.replace(/^type: .*$/m, 'type: journal'),
    [`publications/${untouched}`]: await readFile(join(SAMPLE, 'publications', untouched), 'utf8'),
  });
  const result = await propose({ content, proposal, findings, out, check: passes });
  assert.deepEqual(result.changes, [{ file: `publications/${existing}`, action: 'update' }]);
  assert.match(result.body, /\*\*Updated entry:\*\*/);
});

test('only publications and media are taken, and only plain files with entry names', async (t) => {
  const { root, content, proposal, out } = await workspace(t, {
    'publications/corso2026new.yaml': paper,
    'publications/Bad Name.yaml': paper,
    'publications/script.js': 'process.exit(1)',
    'people/an-invented-person.yaml': 'name: Invented\nrole: phd\nstatus: current\n',
    'areas/video.yaml': 'title: Rewritten\n',
    'package.json': '{"scripts":{"postinstall":"echo owned"}}',
    '.github/workflows/evil.yml': 'on: push',
    'media/huge.yaml': `title: ${'x'.repeat(70 * 1024)}\n`,
  });
  await writeFile(join(root, 'secret.yaml'), 'title: not a draft\n');
  await symlink(join(root, 'secret.yaml'), join(proposal, 'media', 'linked.yaml'));

  const result = await propose({ content, proposal, findings, out, check: passes });
  assert.deepEqual(result.changes, [{ file: 'publications/corso2026new.yaml', action: 'add' }]);
  assert.deepEqual(await readdir(join(out, 'files')), ['publications']);
  assert.deepEqual(await readdir(join(out, 'files/publications')), ['corso2026new.yaml']);
  const droppedFiles = result.dropped.map((item) => item.file).sort();
  assert.deepEqual(droppedFiles, [
    'media/huge.yaml',
    'media/linked.yaml',
    'publications/Bad Name.yaml',
    'publications/script.js',
  ]);
  // The people and areas folders were never looked at, so the content's own files stand.
  assert.equal(
    await readFile(join(content, 'areas/video.yaml'), 'utf8'),
    await readFile(join(SAMPLE, 'areas/video.yaml'), 'utf8'),
  );
});

test('a draft the gate or the rules refuse is dropped with the reason, and the rest go through', async (t) => {
  const { content, proposal, out } = await workspace(t, {
    'publications/corso2026new.yaml': paper,
    'publications/not-yaml.yaml': 'title: "unclosed\nyear: 2026\n',
    'media/wrong-value.yaml': `${talk}summary: BAD\n`,
  });
  const result = await propose({ content, proposal, findings, out, check: passes });
  assert.deepEqual(result.changes, [{ file: 'publications/corso2026new.yaml', action: 'add' }]);
  const reasons = Object.fromEntries(result.dropped.map((item) => [item.file, item.reason]));
  assert.match(reasons['publications/not-yaml.yaml'], /not valid YAML/);
  assert.match(reasons['media/wrong-value.yaml'], /Expected number/);
  assert.match(result.body, /Dropped by the checks: `publications\/not-yaml\.yaml`/);
});

test('more than a month of entries is cut off', async (t) => {
  const many = Object.fromEntries(
    Array.from({ length: 30 }, (_, i) => [
      `publications/corso2026paper${i}.yaml`,
      paper.replace('A new paper', `Paper ${i}`),
    ]),
  );
  const { content, proposal, out } = await workspace(t, many);
  const result = await propose({ content, proposal, findings, out, check: passes });
  assert.equal(result.changes.length, 25);
  assert.equal(result.dropped.length, 5);
  assert.match(result.dropped[0].reason, /left for next time/);
});

test('when not connected to the model, what was found is listed for a person, as an issue', async (t) => {
  const { content, out } = await workspace(t);
  const found = {
    ...findings,
    papers: {
      ...findings.papers,
      found: [{ title: 'A paper nobody drafted', sourceUrl: 'https://openalex.org/W9' }],
    },
  };
  const result = await propose({
    content,
    findings: found,
    out,
    status: { drafted: 'not-connected' },
    check: passes,
  });
  assert.equal(result.kind, 'issue');
  assert.deepEqual(result.changes, []);
  assert.equal(result.title, 'Monthly review, December 2026: nothing to add, 3 things to look at');
  assert.match(result.body, /The review is not connected to the Claude API, so these were found/);
  assert.match(result.body, /A paper nobody drafted \[openalex\.org\]/);
  assert.match(
    result.body,
    /`ANTHROPIC_ORGANIZATION_ID` are not set\), so no entries were drafted/,
  );
  assert.match(result.body, /Nothing here changes the site/);
});

test('a month with nothing to say opens nothing', async (t) => {
  const { content, out } = await workspace(t);
  const quiet = {
    ...findings,
    links: { ...findings.links, dead: [] },
    stale: { ...findings.stale, flags: [] },
  };
  const result = await propose({ content, findings: quiet, out, check: passes });
  assert.equal(result.kind, 'none');
  assert.equal(result.title, 'Monthly review, December 2026: nothing to add');
});

test('a check that did not run is said plainly', async (t) => {
  const { content, out } = await workspace(t);
  const partial = {
    ...findings,
    papers: {
      kind: 'papers',
      failed: true,
      notes: ['This check did not run: api.openalex.org did not answer in time'],
    },
  };
  const result = await propose({ content, findings: partial, out, check: passes });
  assert.match(
    result.body,
    /Papers: this check did not run this month\. This check did not run: api\\?\.openalex\\?\.org did not answer in time/,
  );
});

test('text from outside cannot become markup, a link, or a mention in the proposal', async (t) => {
  const hostile =
    '<script>alert(1)</script> [click](https://evil.example) @someone **bold** `code` \n\n# heading';
  const report = {
    proposed: [
      {
        file: 'publications/corso2026new.yaml',
        action: 'add',
        title: hostile,
        source: 'javascript:alert(1)',
        why: hostile,
      },
    ],
    undecided: [{ about: hostile, source: 'https://ok.example/a b)c', missing: hostile }],
    skipped: [{ about: hostile, reason: hostile }],
    oddities: [hostile],
  };
  const { content, proposal, out } = await workspace(t, {
    'publications/corso2026new.yaml': paper,
    'report.json': JSON.stringify(report),
  });
  const nasty = {
    ...findings,
    links: {
      ...findings.links,
      dead: [
        {
          url: 'https://example.org/x)[y](https://evil.example)',
          status: '410 <b>',
          in: ['publications/a.yaml`; rm -rf'],
        },
      ],
    },
    stale: {
      ...findings.stale,
      flags: [{ entry: 'people/x.yaml', what: hostile, weight: 'check' }],
    },
  };
  const { body } = await propose({ content, proposal, findings: nasty, out, check: passes });
  // No raw tag, no live link to the planted address, no mention, no heading, no code span of its own.
  assert.ok(!body.includes('<script>'));
  assert.ok(!/\]\(https:\/\/evil\.example\)/.test(body));
  assert.ok(!/(^|[^\\])@someone/.test(body.replace(/@​/g, '')));
  assert.ok(!/^# heading/m.test(body));
  assert.ok(!body.includes('javascript:'));
  assert.match(body, /Source: not given\. Check this entry with extra care\./);
  assert.ok(!body.includes('rm -rf`'));
});

test('a long list is cut and says so, and the whole proposal fits in one page', async (t) => {
  const { content, out } = await workspace(t);
  const many = {
    ...findings,
    links: {
      ...findings.links,
      dead: Array.from({ length: 55 }, (_, i) => ({
        url: `https://example.org/gone-${i}`,
        status: 404,
        in: ['media/a.yaml'],
      })),
      notAsked: [
        {
          url: 'http://10.0.0.5/admin',
          reason: 'it points inside a private network',
          in: ['media/b.yaml'],
        },
      ],
    },
  };
  const result = await propose({ content, findings: many, out, check: passes });
  assert.match(result.body, /## Links that no longer work \(55\)/);
  assert.match(result.body, /gone-39\b/);
  assert.ok(!/gone-40\b/.test(result.body));
  assert.match(
    result.body,
    /- and 15 more\. The whole list is in this run's file `findings\.json`\./,
  );
  // An address inside a private network is shown as text, never as a link.
  assert.match(result.body, /## Addresses that do not belong on a public site \(1\)/);
  assert.match(
    result.body,
    /- http:\/\/10\.0\.0\.5\/admin: it points inside a private network\. Used in `media\/b\.yaml`\./,
  );
  assert.ok(!result.body.includes('](http://10.0.0.5'));
  // 55 dead links, one private address and one stale entry.
  assert.equal(result.title, 'Monthly review, December 2026: nothing to add, 57 things to look at');

  const huge = {
    ...findings,
    stale: {
      ...findings.stale,
      flags: Array.from({ length: 40 }, (_, i) => ({
        entry: `people/p${i}.yaml`,
        what: 'x'.repeat(4000),
        weight: 'check',
      })),
    },
  };
  huge.papers = { ...findings.papers, notes: Array.from({ length: 5 }, () => 'n'.repeat(20000)) };
  huge.links = {
    ...findings.links,
    unreachable: Array.from({ length: 40 }, (_, i) => ({
      url: `https://example.org/${'u'.repeat(1500)}${i}`,
      reason: 'timeout',
      in: ['media/a.yaml'],
    })),
  };
  const cut = await propose({ content, findings: huge, out, check: passes });
  assert.ok(cut.body.length < 65536);
  assert.match(cut.body, /The rest of this review was cut/);
});

test('a rehearsal hides papers from a copy, and ends in a report, never a proposal', async (t) => {
  const { content, out } = await workspace(t);
  const folder = join(out, '..', 'hidden');
  const before = (await readdir(join(content, 'publications'))).length;
  const hidden = await hide({ content, out: folder, count: 2 });
  assert.equal(hidden.length, 2);
  assert.equal((await readdir(join(content, 'publications'))).length, before - 2);
  assert.deepEqual(await readHidden(folder), hidden);
  assert.deepEqual(await readHidden(join(folder, 'nowhere')), []);

  // The review drafts the first again, with another venue, and misses the second.
  const [first, second] = hidden;
  const proposal = join(out, '..', 'proposal');
  await mkdir(join(proposal, 'publications'), { recursive: true });
  const draft = first.text.replace(/^venue: .*$/m, 'venue: Lecture notes in computer science');
  assert.notEqual(draft, first.text);
  await writeFile(join(proposal, first.file), draft);

  const result = await propose({
    content,
    proposal,
    findings,
    out,
    rehearsal: folder,
    check: passes,
  });
  assert.equal(result.kind, 'issue');
  assert.match(
    result.title,
    /^Rehearsal of the monthly review, December 2026: found 1 of 2 hidden papers$/,
  );
  assert.match(result.body, /^This is a rehearsal of the monthly review/);
  assert.match(result.body, /There is nothing to approve, and nothing on the website changes/);
  assert.match(result.body, /## The rehearsal: found 1 of 2/);
  assert.match(result.body, /\*\*Found again and drafted:\*\*/);
  assert.match(
    result.body,
    /`venue`: the site has "[^"]+", the draft has "Lecture notes in computer science"\./,
  );
  assert.match(result.body, /The same as the site's entry: `title`, `authors`, `year`/);
  assert.ok(result.body.includes(`**Not found:**`) && result.body.includes(second.file));
  assert.match(result.body, /## What a real run would propose \(1\)/);
  assert.ok(!result.body.includes('Merge pull request'));
  // Nothing is written for the workflow to commit.
  assert.deepEqual(await readdir(join(out, 'files')), []);

  // A paper the indexes listed but nobody drafted (no key, say) still counts as found.
  const secondTitle = /^title: ['"]?(.*?)['"]?$/m.exec(second.text)[1];
  const listed = structuredClone(findings);
  listed.papers.found = [...(listed.papers.found ?? []), { title: secondTitle.toUpperCase() }];
  const both = await propose({
    content,
    proposal,
    findings: listed,
    out,
    rehearsal: folder,
    check: passes,
  });
  assert.match(both.title, /found 2 of 2 hidden papers$/);
  assert.match(both.body, /\*\*Found again, not drafted:\*\*/);
  assert.ok(!both.body.includes('**Not found:**'));

  // The comparison by itself: a draft under another file name is matched by its title.
  const renamed = compare({
    hidden: [first],
    drafts: [{ file: 'publications/other2026name.yaml', text: first.text }],
  });
  assert.equal(renamed[0].found, true);
  assert.deepEqual(renamed[0].differs, []);
});

test('plain() and link() on their own', () => {
  assert.equal(plain('a  b\n\nc'), 'a b c');
  assert.equal(plain('x'.repeat(400)).length, 300);
  assert.equal(plain('@team [x](y) <b>'), '@​team \\[x\\]\\(y\\) \\<b\\>');
  assert.equal(
    link('https://arxiv.org/abs/2511.20525'),
    '[arxiv.org](https://arxiv.org/abs/2511.20525)',
  );
  assert.equal(link('javascript:alert(1)'), '');
  assert.equal(link('not an address'), '');
  assert.ok(!link('https://example.org/a)b').includes(')b'));
});

test('find.mjs: a finder that fails or hangs does not stop the others', async () => {
  const parts = [
    { name: 'papers', minutes: 1, find: async () => ({ kind: 'papers', found: [], notes: [] }) },
    {
      name: 'media',
      minutes: 1,
      find: async () => {
        throw new Error('medium.com answered 503\n    at somewhere');
      },
    },
    { name: 'links', minutes: 0.0005, find: () => new Promise(() => {}) },
    {
      name: 'stale',
      minutes: 1,
      find: async ({ today }) => ({ kind: 'stale', flags: [], checkedAt: today }),
    },
  ];
  const all = await findAll({
    content: SAMPLE,
    today: '2026-12-01',
    parts,
    sources: { papers: {}, media: {}, links: {}, stale: {} },
  });
  assert.equal(all.month, '2026-12');
  assert.deepEqual(all.papers, { kind: 'papers', found: [], notes: [] });
  assert.deepEqual(all.media, {
    kind: 'media',
    checkedAt: '2026-12-01',
    failed: true,
    notes: ['This check did not run: medium.com answered 503'],
  });
  assert.equal(all.links.failed, true);
  assert.match(all.links.notes[0], /it took longer than/);
  assert.equal(all.stale.checkedAt, '2026-12-01');
});
