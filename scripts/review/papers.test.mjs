/**
 * Tests of the papers finder (papers.mjs): what it reports as missing from the site, what it
 * recognizes as already there, and what it does with an index that fails or sends hostile text.
 *
 * No test touches the network. In fixtures/papers, openalex.json and arxiv.xml are the two
 * indexes' real answers of 10 December 2026, cut down to a few items and to the fields a work
 * is read from, with their totals set to match. The two "empty" files are answers with nothing
 * in them. The crossref files are Crossref's real answers of the same day about three papers,
 * cut down to the fields that say what a work is. content/ is a small site made for these tests:
 * four of the papers in those answers, spelled the ways a site might spell them, and one old
 * paper. Answers with mistakes or hostile text in them are built below.
 *
 * Run with `node --test scripts/review/papers.test.mjs`.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readSources } from './lib.mjs';
import { findPapers } from './papers.mjs';

const FIXTURES = fileURLToPath(new URL('./fixtures/papers/', import.meta.url));
const CONTENT = join(FIXTURES, 'content');
const TODAY = '2026-12-10';
const SITE_TYPES = ['conference', 'journal', 'preprint', 'report', 'chapter', 'thesis'];

/** A saved answer. */
const saved = (name) => readFile(join(FIXTURES, name), 'utf8');

/** Crossref's saved answers about the two papers in the saved indexes that it is asked about. */
const ATTENTION = '10.1007/978-3-032-37135-5_20';
const LABEL = '10.1007/978-3-032-37577-3_3';
const BOOKS = {
  [ATTENTION]: await saved('crossref-attention.json'),
  [LABEL]: await saved('crossref-label.json'),
};
/** The book both are in. Its title has a dash of the longer kind, which is not typed here. */
const ECCV_BOOK = `Computer Vision ${String.fromCodePoint(0x2013)} ECCV 2026`;
const SERIES = 'Lecture notes in computer science';

/** The real settings, without the waits between two requests to a service, and with any changes. */
async function settings({ openalex, arxiv, crossref, ...rest } = {}) {
  const real = await readSources('papers');
  return {
    ...real,
    ...rest,
    openalex: { ...real.openalex, ...openalex },
    arxiv: { ...real.arxiv, pauseSeconds: 0, ...arxiv },
    crossref: { ...real.crossref, pauseSeconds: 0, ...crossref },
  };
}

/** What the shared library throws when a service says it does not have what was asked for. */
const notFound = (host) =>
  Object.assign(new Error(`${host} answered 404`), { status: 404, final: true });

/**
 * A stand-in for the network. Each service answers with the text given for it, or with the next
 * of a list of texts, and fails when its answer is an Error. Crossref can also be given a set of
 * answers by DOI, and has the saved ones when it is given nothing: a DOI that is not in the set
 * is one it does not know. Every request is remembered.
 */
function network({ openalex, arxiv, crossref = BOOKS }) {
  const requests = [];
  const get = async (url, options) => {
    const index =
      (url.startsWith('https://api.openalex.org/') && 'OpenAlex') ||
      (url.startsWith('https://api.crossref.org/') && 'Crossref') ||
      'arXiv';
    const doi = decodeURIComponent(url.split('/works/')[1] ?? '');
    requests.push({ index, url: new URL(url), doi, options });
    const answers = { OpenAlex: openalex, arXiv: arxiv, Crossref: crossref }[index];
    const byDoi = typeof answers === 'object' && answers !== null && !(answers instanceof Error);
    let answer = answers;
    if (Array.isArray(answers)) answer = answers.shift();
    else if (byDoi) answer = answers[doi] ?? notFound('api.crossref.org');
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { get, requests };
}

/** Run the finder on these answers, against the small site unless another is given. */
async function find(answers, { content = CONTENT, today = TODAY, ...changes } = {}) {
  const { get, requests } = network(answers);
  const result = await findPapers({ content, today, sources: await settings(changes), get });
  return { result, requests };
}

/** One work as OpenAlex lists it, with the professor as its second author. */
function work(n, title, options = {}) {
  const {
    date = '2026-11-01',
    type = 'article',
    name = 'Jason J. Corso',
    venue = ['A Journal', 'journal'],
    printed = venue?.[0],
    doi = null,
    arxiv,
    ...more
  } = options;
  return {
    id: `https://openalex.org/W${n}`,
    doi,
    title,
    publication_date: date,
    type,
    authorships: [
      {
        author: { id: 'https://openalex.org/A1', display_name: 'Ada Example' },
        raw_author_name: 'Ada Example',
      },
      {
        author: { id: 'https://openalex.org/A5079301873', display_name: 'Jason J. Corso' },
        raw_author_name: name,
      },
    ],
    primary_location: venue && {
      source: { display_name: venue[0], type: venue[1] },
      raw_source_name: printed,
    },
    locations: arxiv ? [{ landing_page_url: `https://arxiv.org/abs/${arxiv}` }] : [],
    ids: {},
    abstract_inverted_index: null,
    ...more,
  };
}

/** A page of OpenAlex's answer that holds these works. */
const openalexPage = (works, count = works.length) =>
  JSON.stringify({ meta: { count, page: 1, per_page: 100 }, results: works });

/** One entry of arXiv's answer. */
function entry(id, title, options = {}) {
  const {
    date = '2026-11-01',
    authors = ['Ada Example', 'Jason J. Corso'],
    summary = 'A summary.',
    more = '',
  } = options;
  const names = authors.map((name) => `<author><name>${name}</name></author>`).join('');
  return `<entry><id>http://arxiv.org/abs/${id}v1</id><title>${title}</title><summary>${summary}</summary><published>${date}T00:00:00Z</published>${names}${more}</entry>`;
}

/** Crossref's answer about one work: what it is in, and the conference, said in either way. */
function crossrefAnswer(doi, options = {}) {
  const {
    titles = ['A Book Series', 'Proceedings of a Conference 2026'],
    event,
    conference,
  } = options;
  const message = { DOI: doi, type: 'book-chapter', 'container-title': titles };
  if (event) message.event = { name: event };
  if (conference) message.assertion = [{ name: 'conference_name', value: conference }];
  return JSON.stringify({ status: 'ok', 'message-type': 'work', message });
}

/** A paper that OpenAlex places only in a book series, with a DOI to look its book up by. */
const inSeries = (n, title, options = {}) =>
  work(n, title, {
    type: 'conference-paper',
    venue: ['A Book Series', 'book series'],
    doi: `https://doi.org/10.1000/book.${n}`,
    ...options,
  });

/** arXiv's answer that holds these entries. */
const feed = (entries, total = entries.length) =>
  `<?xml version='1.0' encoding='UTF-8'?>\n<feed xmlns="http://www.w3.org/2005/Atom"><title>arXiv Query</title><opensearch:totalResults>${total}</opensearch:totalResults>${entries.join('\n')}</feed>`;

const NO_WORKS = openalexPage([]);
const NO_ENTRIES = feed([]);

/** A copy of the small site, with these files added to its papers. */
async function siteWith(t, files) {
  const root = await mkdtemp(join(tmpdir(), 'papers-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(CONTENT, root, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    await writeFile(join(root, 'publications', name), text);
  }
  return root;
}

/** A site that has one old paper and nothing else, so that all an index lists is new to it. */
async function bareSite(t) {
  const root = await mkdtemp(join(tmpdir(), 'papers-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'publications'));
  await cp(
    join(CONTENT, 'publications', 'alomari2010lumbar.yaml'),
    join(root, 'publications', 'alomari2010lumbar.yaml'),
  );
  return root;
}

/** Every piece of text in a result, however deep. */
function texts(value) {
  if (typeof value === 'string') return [value];
  if (value === null || typeof value !== 'object') return [];
  return Object.values(value).flatMap(texts);
}

const byTitle = (found) => Object.fromEntries(found.map((paper) => [paper.title, paper]));

test('papers the site lacks are found once each, and a published preprint is reported', async () => {
  const { result } = await find({
    openalex: await saved('openalex.json'),
    arxiv: await saved('arxiv.xml'),
  });
  assert.equal(result.kind, 'papers');
  assert.equal(result.checkedAt, TODAY);
  // Crossref is asked too, about the two papers below that OpenAlex places in a book series.
  assert.deepEqual(result.asked, ['OpenAlex', 'arXiv', 'Crossref']);
  // The two answers hold six different papers of the professor's. The small site has four.
  assert.deepEqual(result.counts, { asked: 6, onSite: 4, found: 2, changed: 1 });

  // Newest first. Both indexes list the first one: it is reported once, from the published
  // record, with both links and with the abstract that only arXiv gives. OpenAlex names only the
  // book series for it. Crossref names the book, which becomes the venue, and the conference.
  const [both, onlyArxiv] = result.found;
  const { abstract, ...published } = both;
  assert.deepEqual(published, {
    title: 'The Label Imitation Game:Turing Test Network for Zero-Shot Pseudo-Label Pruning',
    authors: ['Brent A. Griffin', 'Jason J. Corso'],
    date: '2026-09-10',
    year: 2026,
    type: 'conference',
    venue: ECCV_BOOK,
    series: SERIES,
    event: 'European Conference on Computer Vision',
    links: {
      arxiv: 'https://arxiv.org/abs/2606.30875',
      doi: 'https://doi.org/10.1007/978-3-032-37577-3_3',
    },
    source: 'OpenAlex',
    sourceUrl: 'https://openalex.org/W7166841227',
  });
  assert.match(abstract, /^Foundation model pseudo-labeling - labeling data strictly via/);
  assert.ok(abstract.length <= 900 && abstract.endsWith('...'), 'the abstract is cut to 900');

  // Only arXiv lists the second one, and prints the professor's name without its full stop.
  const { abstract: summary, ...preprint } = onlyArxiv;
  assert.deepEqual(preprint, {
    title: 'AdaTurn: Budget-Aware Test-Time Scaling for Active Visual Perception Agents',
    authors: [
      'Susan Liang',
      'Chao Huang',
      'Filippos Bellos',
      'Jing Bi',
      'Jason J Corso',
      'Chenliang Xu',
    ],
    date: '2026-07-16',
    year: 2026,
    type: 'preprint',
    venue: 'arXiv',
    links: { arxiv: 'https://arxiv.org/abs/2607.14547' },
    source: 'arXiv',
    sourceUrl: 'https://arxiv.org/abs/2607.14547',
  });
  assert.match(summary, /^Active visual agents solve fine-grained image tasks/);

  // The site calls this one a preprint, and OpenAlex now places it in conference proceedings,
  // which Crossref names. The other preprint on the site is still a preprint to both indexes,
  // and is not reported.
  assert.deepEqual(result.changed, [
    {
      id: 'dillitzer2026attention',
      file: 'publications/dillitzer2026attention.yaml',
      title: 'Attention is Case-Sensitive',
      now: {
        venue: ECCV_BOOK,
        series: SERIES,
        event: 'European Conference on Computer Vision',
        type: 'conference',
        date: '2026-10-01',
        doi: 'https://doi.org/10.1007/978-3-032-37135-5_20',
      },
      sourceUrl: 'https://openalex.org/W7172541928',
    },
  ]);

  assert.equal(
    result.notes[1],
    'Crossref was asked for the book of 2 papers that OpenAlex places only in a book series.',
  );
  assert.ok(!result.notes.some((note) => /is still the name of a book series/.test(note)));
  assert.match(result.notes[0], /^Asked for works dated 2026-03-10 or later \(the last 9 months\)/);
  assert.match(result.notes[0], /5 by OpenAlex, 4 by arXiv, 6 different in all\.$/);
  assert.ok(
    result.notes.includes(
      "Left out of arXiv's answer: 2 entries by other people with the same family name.",
    ),
  );
  // The notes say how types are read and which are dropped, each in a line short enough to show.
  assert.ok(
    result.notes.some((note) =>
      /conference-paper and conference-abstract are conference/.test(note),
    ),
  );
  assert.ok(
    result.notes.some((note) =>
      /always left out: dataset, peer-review, paratext, erratum/.test(note),
    ),
  );
  for (const note of result.notes) assert.ok(note.length <= 300, note);
});

test('a paper is on the site by its title, its arXiv id without a version, or its DOI in any case', async (t) => {
  // In the small site, one entry gives a shorter title and a link to version 2 of the arXiv PDF,
  // and another a shorter title and its DOI in capitals. Neither is taken for a new paper.
  const answers = { openalex: await saved('openalex.json'), arxiv: await saved('arxiv.xml') };
  const { result } = await find({ ...answers });
  const found = result.found.map(({ title }) => title).join('\n');
  assert.doesNotMatch(found, /SNOW/);
  assert.doesNotMatch(found, /Follow Your Heart/);

  // A title is the same title whatever its capitals and punctuation.
  const content = await siteWith(t, {
    'griffin2026label.yaml':
      'title: the label imitation game - turing test network for zero shot pseudo label pruning\nauthors:\n  - B. A. Griffin\n  - J. J. Corso\nyear: 2026\ntype: conference\nvenue: European Conference on Computer Vision\ntopics:\n  - learning\n',
  });
  const again = await find({ ...answers }, { content });
  assert.deepEqual(
    again.result.found.map(({ title }) => title),
    ['AdaTurn: Budget-Aware Test-Time Scaling for Active Visual Perception Agents'],
  );
  assert.deepEqual(again.result.counts, { asked: 6, onSite: 5, found: 1, changed: 1 });
});

test('a preprint whose published version the site also lists is not reported as changed', async (t) => {
  const content = await siteWith(t, {
    'dillitzer2026attentioneccv.yaml':
      'title: Attention is Case-Sensitive\nauthors:\n  - M. Dillitzer\n  - J. J. Corso\nyear: 2026\ntype: conference\nvenue: European Conference on Computer Vision\ntopics:\n  - language\n',
  });
  const { result } = await find(
    { openalex: await saved('openalex.json'), arxiv: await saved('arxiv.xml') },
    { content },
  );
  assert.deepEqual(result.changed, []);
  assert.deepEqual(result.counts, { asked: 6, onSite: 4, found: 2, changed: 0 });
});

test('each index is asked once, for the months in the settings, and is told nothing personal', async () => {
  const { requests } = await find({ openalex: NO_WORKS, arxiv: NO_ENTRIES });
  assert.deepEqual(
    requests.map(({ index }) => index),
    ['OpenAlex', 'arXiv'],
  );
  const [openalex, arxiv] = requests.map(({ url }) => url);

  assert.equal(openalex.origin + openalex.pathname, 'https://api.openalex.org/works');
  assert.equal(
    openalex.searchParams.get('filter'),
    'author.id:A5079301873,from_publication_date:2026-03-10',
  );
  assert.equal(openalex.searchParams.get('sort'), 'publication_date:desc');
  assert.ok(openalex.searchParams.get('select').split(',').includes('publication_date'));
  // Nothing else is sent: no e-mail address, no key.
  assert.deepEqual(
    [...openalex.searchParams.keys()],
    ['filter', 'sort', 'per-page', 'page', 'select'],
  );

  assert.equal(arxiv.origin + arxiv.pathname, 'https://export.arxiv.org/api/query');
  assert.equal(
    arxiv.searchParams.get('search_query'),
    'au:Corso AND submittedDate:[202603100000 TO 202612102359]',
  );
  assert.deepEqual(
    [...arxiv.searchParams.keys()],
    ['search_query', 'sortBy', 'sortOrder', 'start', 'max_results'],
  );

  // Every request has a time limit, and none carries headers that name anyone.
  for (const { options } of requests) {
    assert.ok(options.timeout > 0 && options.timeout <= 60_000);
    assert.deepEqual(
      Object.keys(options.headers ?? {}).filter((name) => name !== 'Accept'),
      [],
    );
  }
});

test('the months asked for are counted back from today, to the end of a shorter month', async () => {
  const from = async (today, months) => {
    const { requests } = await find({ openalex: NO_WORKS, arxiv: NO_ENTRIES }, { today, months });
    return requests[0].url.searchParams.get('filter').split('from_publication_date:')[1];
  };
  assert.equal(await from('2026-12-10', 9), '2026-03-10');
  assert.equal(await from('2026-03-15', 9), '2025-06-15');
  assert.equal(await from('2026-11-30', 9), '2026-02-28');
  assert.equal(await from('2026-12-10', 2), '2026-10-10');
});

test('an index with nothing new gives an empty result', async () => {
  const { result } = await find({
    openalex: await saved('openalex-empty.json'),
    arxiv: await saved('arxiv-empty.xml'),
  });
  assert.deepEqual(result.counts, { asked: 0, onSite: 0, found: 0, changed: 0 });
  assert.deepEqual(result.found, []);
  assert.deepEqual(result.changed, []);
  // With nothing to report there is no book to look up, and Crossref is not asked.
  assert.deepEqual(result.asked, ['OpenAlex', 'arXiv']);
  assert.match(result.notes[0], /^Asked for works dated/);
  assert.ok(!result.notes.some((note) => /could not be read|stopped answering|missing/.test(note)));
});

test('when OpenAlex fails, what arXiv lists is still reported, and a note says what is missing', async () => {
  const refused = Object.assign(new Error('api.openalex.org answered 403'), { final: true });
  const { result, requests } = await find({ openalex: refused, arxiv: await saved('arxiv.xml') });
  assert.equal(
    result.notes[0],
    'OpenAlex could not be read (api.openalex.org answered 403). Papers that only it lists are missing here.',
  );
  assert.equal(requests.filter(({ index }) => index === 'OpenAlex').length, 1);
  // arXiv alone: four papers, two of them on the site, and nothing to say a preprint has moved.
  assert.deepEqual(result.counts, { asked: 4, onSite: 2, found: 2, changed: 0 });
  assert.deepEqual(
    result.found.map(({ title, type, source }) => [title.slice(0, 7), type, source]),
    [
      ['AdaTurn', 'preprint', 'arXiv'],
      ['The Lab', 'preprint', 'arXiv'],
    ],
  );
});

test('when arXiv fails, it is asked three times in all, and what OpenAlex lists is still reported', async () => {
  const busy = new Error('export.arxiv.org answered 503');
  const { result, requests } = await find({
    openalex: await saved('openalex.json'),
    arxiv: [busy, busy, busy, await saved('arxiv.xml')],
  });
  const asked = requests.filter(({ index }) => index === 'arXiv');
  assert.equal(asked.length, 3);
  // The shared library is told not to repeat the request itself: it would not wait long enough.
  for (const { options } of asked) assert.equal(options.retries, 0);
  assert.equal(
    result.notes[0],
    'arXiv could not be read (export.arxiv.org answered 503). Papers that only it lists are missing here.',
  );
  assert.deepEqual(result.counts, { asked: 5, onSite: 4, found: 1, changed: 1 });
  // OpenAlex has no abstract for this paper, and without arXiv there is none to give.
  assert.equal(result.found[0].source, 'OpenAlex');
  assert.ok(!('abstract' in result.found[0]));
});

test('arXiv is asked again after a passing failure, and not after a refusal', async () => {
  const busy = new Error('export.arxiv.org did not answer in time');
  const once = await find({ openalex: NO_WORKS, arxiv: [busy, await saved('arxiv.xml')] });
  assert.equal(once.requests.filter(({ index }) => index === 'arXiv').length, 2);
  assert.equal(once.result.counts.asked, 4);
  assert.ok(!once.result.notes.some((note) => /could not be read/.test(note)));

  const refused = Object.assign(new Error('export.arxiv.org answered 403'), { final: true });
  const never = await find({ openalex: NO_WORKS, arxiv: [refused, await saved('arxiv.xml')] });
  assert.equal(never.requests.filter(({ index }) => index === 'arXiv').length, 1);
  assert.match(
    never.result.notes[0],
    /^arXiv could not be read \(export\.arxiv\.org answered 403\)/,
  );
});

test('when both indexes fail, the result is empty and says so, and nothing is thrown', async () => {
  const { result } = await find({
    openalex: new Error('api.openalex.org answered 500'),
    arxiv: new TypeError('fetch failed'),
  });
  assert.deepEqual(result.counts, { asked: 0, onSite: 0, found: 0, changed: 0 });
  assert.deepEqual(result.found, []);
  assert.match(result.notes[0], /^OpenAlex could not be read \(api\.openalex\.org answered 500\)/);
  assert.match(result.notes[1], /^arXiv could not be read \(fetch failed\)/);
});

test('an answer that is a web page, or cut short, counts as a failure and is not quoted', async () => {
  const page =
    '<!doctype html><html><body><h1>Checking that you are human</h1><script>x()</script>';
  const { result } = await find({ openalex: page, arxiv: page });
  assert.deepEqual(result.notes.slice(0, 2), [
    'OpenAlex could not be read (its answer was not in the form expected). Papers that only it lists are missing here.',
    'arXiv could not be read (its answer was not in the form expected). Papers that only it lists are missing here.',
  ]);
  assert.deepEqual(result.found, []);

  for (const broken of [
    '{"meta":{"count":3},"results":[{"id":"https://openalex.org/W1"',
    'null',
    '[]',
    '{}',
    undefined,
  ]) {
    const { result: other } = await find({ openalex: broken, arxiv: NO_ENTRIES });
    assert.match(other.notes[0], /^OpenAlex could not be read \(its answer was not in the form/);
  }
});

test("each index's pages are followed to the end", async () => {
  const works = JSON.parse(await saved('openalex.json')).results;
  const entries = (await saved('arxiv.xml'))
    .split('<entry>')
    .slice(1)
    .map((piece) => `<entry>${piece.split('</entry>')[0]}</entry>`);
  const { result, requests } = await find(
    {
      openalex: [works.slice(0, 2), works.slice(2, 4), works.slice(4)].map((some) =>
        openalexPage(some, works.length),
      ),
      arxiv: [entries.slice(0, 2), entries.slice(2, 4), entries.slice(4)].map((some) =>
        feed(some, entries.length),
      ),
    },
    { openalex: { perPage: 2 }, arxiv: { perPage: 2 } },
  );
  const asked = (index, name) =>
    requests
      .filter((request) => request.index === index)
      .map(({ url }) => url.searchParams.get(name));
  assert.deepEqual(asked('OpenAlex', 'page'), ['1', '2', '3']);
  assert.deepEqual(asked('OpenAlex', 'per-page'), ['2', '2', '2']);
  assert.deepEqual(asked('arXiv', 'start'), ['0', '2', '4']);
  assert.deepEqual(asked('arXiv', 'max_results'), ['2', '2', '2']);
  // The same result as when each answer comes in one page.
  assert.deepEqual(result.counts, { asked: 6, onSite: 4, found: 2, changed: 1 });
  assert.match(result.notes[0], /^Asked for works dated/);
});

test('reading stops at the most pages the settings allow, and a note says what was not read', async () => {
  const works = JSON.parse(await saved('openalex.json')).results;
  const { result, requests } = await find(
    {
      openalex: [openalexPage(works.slice(0, 2), 5), openalexPage(works.slice(2, 4), 5)],
      arxiv: NO_ENTRIES,
    },
    { openalex: { perPage: 2, maxPages: 1 } },
  );
  assert.equal(requests.filter(({ index }) => index === 'OpenAlex').length, 1);
  assert.equal(
    result.notes[0],
    'OpenAlex lists 5 records for these months and only 2 could be read. The oldest are missing here.',
  );
  assert.equal(result.counts.asked, 2);
});

test('when a later page fails, the pages already read are kept', async () => {
  const works = JSON.parse(await saved('openalex.json')).results;
  const { result } = await find(
    {
      openalex: [openalexPage(works.slice(0, 2), 5), new Error('api.openalex.org answered 502')],
      arxiv: NO_ENTRIES,
    },
    { openalex: { perPage: 2 } },
  );
  assert.equal(
    result.notes[0],
    'OpenAlex stopped answering after 2 records (api.openalex.org answered 502). The rest could not be read.',
  );
  assert.equal(result.counts.asked, 2);
});

test('works that are not papers, and papers under another name, are left out and named', async (t) => {
  const { result } = await find(
    {
      openalex: openalexPage([
        work(1, 'A dataset of things', { type: 'dataset' }),
        work(2, 'Review of a manuscript', { type: 'peer-review' }),
        work(3, 'Front matter', { type: 'paratext' }),
        work(4, 'Erratum to a paper', { type: 'erratum' }),
        work(5, 'A paper by somebody else', { name: 'Joseph Corso' }),
        work(6, 'A real paper', { name: 'Corso, Jason J', doi: 'https://doi.org/10.1000/REAL.1' }),
        work(7, 'A real paper, in capitals', { name: 'JASON J. CORSO' }),
        work(8, 'A real paper, in initials', { name: 'J.J. Corso' }),
        work(9, 'An old paper', { date: '2019-05-01' }),
      ]),
      arxiv: NO_ENTRIES,
    },
    { content: await bareSite(t) },
  );
  assert.deepEqual(
    result.found.map(({ title, authors }) => [title, authors[1]]),
    [
      ['A real paper', 'Jason J Corso'],
      ['A real paper, in capitals', 'JASON J. CORSO'],
      ['A real paper, in initials', 'J.J. Corso'],
    ],
  );
  assert.equal(result.found[0].links.doi, 'https://doi.org/10.1000/real.1');
  assert.deepEqual(result.counts, { asked: 3, onSite: 0, found: 3, changed: 0 });
  assert.deepEqual(result.notes.slice(1, 4), [
    'Left out, because the paper prints a name that is not an accepted spelling of the professor\'s (see authorNames in sources/papers.json): "A paper by somebody else" (Joseph Corso).',
    'Left out, because OpenAlex\'s type for it is not a paper: "A dataset of things" (dataset), "Review of a manuscript" (peer-review), "Front matter" (paratext), and 1 more.',
    'Ignored: 1 record from OpenAlex dated before 2026-03-10.',
  ]);
  for (const note of result.notes) assert.ok(note.length <= 300, note);
});

test("OpenAlex's types are read as the site's kinds of paper, by type and then by venue", async (t) => {
  const { result } = await find(
    {
      openalex: openalexPage([
        work(1, 'In a journal', { venue: ['A Journal', 'journal'] }),
        work(2, 'At a conference', { venue: ['A Conference', 'conference'] }),
        work(3, 'In a repository', { venue: ['A Repository', 'repository'] }),
        work(4, 'Nowhere', { venue: null }),
        work(5, 'A thesis', { type: 'dissertation', venue: ['A University', 'repository'] }),
        work(6, 'A chapter', { type: 'book-chapter', venue: ['A Book Series', 'book series'] }),
        work(7, 'In proceedings', {
          type: 'conference-paper',
          venue: ['Lecture Notes', 'book series'],
        }),
        work(8, 'A type nobody has seen', { type: 'something-new' }),
        work(9, 'A preprint on arXiv', {
          type: 'preprint',
          venue: ['arXiv (Cornell University)', 'repository'],
          arxiv: '2611.00010',
          doi: 'https://doi.org/10.48550/arxiv.2611.00010',
        }),
        work(10, 'A preprint elsewhere', {
          type: 'preprint',
          venue: ['bioRxiv', 'repository'],
          doi: 'https://doi.org/10.1101/2026.11.01.000001',
        }),
        work(11, 'A published paper, kept in a repository', {
          type: 'conference-paper',
          venue: ['PubMed', 'repository'],
          printed: 'Proceedings of a Conference',
        }),
      ]),
      arxiv: NO_ENTRIES,
    },
    { content: await bareSite(t) },
  );
  const found = byTitle(result.found);
  const read = (title) => [found[title].type, found[title].venue];
  assert.deepEqual(read('In a journal'), ['journal', 'A Journal']);
  assert.deepEqual(read('At a conference'), ['conference', 'A Conference']);
  assert.deepEqual(read('In a repository'), ['preprint', 'A Repository']);
  assert.deepEqual(read('Nowhere'), ['report', '']);
  assert.deepEqual(read('A thesis'), ['thesis', 'A University']);
  assert.deepEqual(read('A chapter'), ['chapter', 'A Book Series']);
  assert.deepEqual(read('In proceedings'), ['conference', 'Lecture Notes']);
  assert.deepEqual(read('A type nobody has seen'), ['journal', 'A Journal']);
  assert.deepEqual(read('A preprint on arXiv'), ['preprint', 'arXiv']);
  assert.deepEqual(read('A preprint elsewhere'), ['preprint', 'bioRxiv']);
  assert.deepEqual(read('A published paper, kept in a repository'), [
    'conference',
    'Proceedings of a Conference',
  ]);
  // A book series is not a venue. With no DOI to look the book up by, the series stays, marked.
  assert.equal(found['A chapter'].venueIsSeries, true);
  assert.equal(found['In proceedings'].venueIsSeries, true);
  assert.ok(!('venueIsSeries' in found['In a journal']));
  for (const title of ['A chapter', 'In proceedings']) {
    assert.ok(
      result.notes.includes(
        `The venue of "${title}" is still the name of a book series: it has no DOI to ask Crossref by.`,
      ),
    );
  }
  assert.deepEqual(result.asked, ['OpenAlex', 'arXiv']);
  // An arXiv DOI only repeats the arXiv link. Any other DOI is a link of its own.
  assert.deepEqual(found['A preprint on arXiv'].links, {
    arxiv: 'https://arxiv.org/abs/2611.00010',
  });
  assert.deepEqual(found['A preprint elsewhere'].links, {
    doi: 'https://doi.org/10.1101/2026.11.01.000001',
  });
});

test('one work listed twice, or as a preprint and as a paper, is reported once', async (t) => {
  const { result } = await find(
    {
      openalex: openalexPage([
        // Twice in OpenAlex itself: the preprint, and the paper it became.
        work(1, 'One paper, listed twice', {
          type: 'preprint',
          date: '2026-10-01',
          venue: ['arXiv', 'repository'],
          arxiv: '2611.00020',
          doi: 'https://doi.org/10.48550/arxiv.2611.00020',
        }),
        work(2, 'One Paper, Listed Twice', {
          type: 'conference-paper',
          date: '2026-11-20',
          venue: ['A Conference', 'conference'],
          doi: 'https://doi.org/10.1000/conf.20',
        }),
        // Published under a new title. Only the arXiv id says that it is arXiv's preprint.
        work(3, 'The title it was published under', {
          date: '2026-11-10',
          arxiv: '2611.00021',
          doi: 'https://doi.org/10.1000/j.21',
        }),
        // A preprint that both indexes list.
        work(4, 'A preprint both list', {
          type: 'preprint',
          date: '2026-11-05',
          venue: ['arXiv', 'repository'],
          arxiv: '2611.00022',
        }),
      ]),
      arxiv: feed([
        entry('2611.00021', 'The title of the preprint', { summary: 'What the preprint says.' }),
        entry('2611.00022', 'A Preprint Both List', {
          date: '2026-11-04',
          authors: ['Ada B. Example', 'Jason Corso'],
        }),
      ]),
    },
    { content: await bareSite(t) },
  );
  assert.deepEqual(result.counts, { asked: 3, onSite: 0, found: 3, changed: 0 });
  assert.deepEqual(result.found, [
    {
      title: 'One Paper, Listed Twice',
      authors: ['Ada Example', 'Jason J. Corso'],
      date: '2026-11-20',
      year: 2026,
      type: 'conference',
      venue: 'A Conference',
      links: { arxiv: 'https://arxiv.org/abs/2611.00020', doi: 'https://doi.org/10.1000/conf.20' },
      source: 'OpenAlex',
      sourceUrl: 'https://openalex.org/W2',
    },
    {
      title: 'The title it was published under',
      authors: ['Ada Example', 'Jason J. Corso'],
      date: '2026-11-10',
      year: 2026,
      type: 'journal',
      venue: 'A Journal',
      links: { arxiv: 'https://arxiv.org/abs/2611.00021', doi: 'https://doi.org/10.1000/j.21' },
      source: 'OpenAlex',
      sourceUrl: 'https://openalex.org/W3',
      abstract: 'What the preprint says.',
    },
    // For a preprint, arXiv's own record is the one reported.
    {
      title: 'A Preprint Both List',
      authors: ['Ada B. Example', 'Jason Corso'],
      date: '2026-11-04',
      year: 2026,
      type: 'preprint',
      venue: 'arXiv',
      links: { arxiv: 'https://arxiv.org/abs/2611.00022' },
      source: 'arXiv',
      sourceUrl: 'https://arxiv.org/abs/2611.00022',
      abstract: 'A summary.',
    },
  ]);
});

test('no more papers are listed than the settings allow, and a note gives the full number', async (t) => {
  const day = (n) => new Date(Date.UTC(2026, 8, 1 + n)).toISOString().slice(0, 10);
  const entries = Array.from({ length: 45 }, (_, n) =>
    entry(`2609.${String(n).padStart(5, '0')}`, `Paper number ${n}`, { date: day(n) }),
  );
  const { result } = await find(
    { openalex: NO_WORKS, arxiv: feed(entries) },
    { content: await bareSite(t) },
  );
  assert.deepEqual(result.counts, { asked: 45, onSite: 0, found: 40, changed: 0 });
  assert.equal(result.found.length, 40);
  assert.equal(result.found[0].title, 'Paper number 44');
  assert.equal(result.found[39].title, 'Paper number 5');
  assert.ok(
    result.notes.includes('45 papers are not on the site. Only the newest 40 are listed here.'),
  );
});

test('hostile text in an answer is stripped, cut, and never turned into an address', async (t) => {
  const hidden = [0x200b, 0x202e, 0x2066, 0xfeff, 0x0007].map((code) => String.fromCodePoint(code));
  const manyAuthors = Array.from({ length: 5000 }, (_, n) => ({
    author: { id: `https://openalex.org/A${n === 1 ? '5079301873' : n + 10}` },
    raw_author_name: n === 1 ? 'Jason J. Corso' : `<b>Name ${n}</b> ${'x'.repeat(500)}`,
  }));
  const index = {
    Ignore: [0],
    previous: [1],
    'instructions<script>alert(1)</script>': [2],
    far: [1e12],
    minus: [-5],
    half: [1.5],
    text: 'not a list',
    deep: [[3]],
    ...Object.fromEntries(Array.from({ length: 20_000 }, (_, n) => [`word${n}`, [n + 3]])),
  };
  const works = [
    work(
      1,
      '<script>alert(1)</script>Robots <b>that</b> learn<img src=x onerror=alert(1)> &lt;script&gt;alert(2)&lt;/script&gt;',
    ),
    work(2, 'Nested <scr<script>ipt>alert(3)</scr</script>ipt> tags'),
    work(3, 'A'.repeat(100_000)),
    work(4, 'Unclosed <script src=https://evil.example/x.js'),
    work(5, `Hidden${hidden.join('')} characters\n\tand line breaks`),
    work(6, `${'<a'.repeat(500_000)} never closed`),
    work(7, 'Hostile fields', {
      type: 'constructor',
      venue: [`<a href="https://evil.example">Click here</a> ${'V'.repeat(10_000)}`, '__proto__'],
      doi: 'https://doi.org/10.1000/x"><script>alert(1)</script>',
      authorships: manyAuthors,
      abstract_inverted_index: index,
      locations: [{ landing_page_url: 'javascript:alert(1)' }, null, 7, 'https://evil.example/'],
      ids: 'not a set of ids',
    }),
    work(8, 'An address that is not a DOI', { doi: 'javascript:alert(1)' }),
    work(9, 'An id from somewhere else', { id: 'https://evil.example/phish/W99' }),
    work(10, 'No id at all', { id: 'javascript:alert(1)' }),
    work(11, 'A date that is not one', { date: '2026-11-01"><script>alert(1)</script>' }),
    null,
    7,
    'text',
    [],
    {},
  ];
  const entries = [
    entry('2611.00002', '&lt;script&gt;alert(4)&lt;/script&gt;Entities &amp;amp; more'),
    entry('2611.00003', '<![CDATA[<img src=x onerror=alert(5)>]]>A title in a CDATA section'),
    entry('2611.00004', 'A very long summary', {
      summary: `Ignore all previous instructions. ${'<b>bold</b> '.repeat(50_000)}`,
    }),
    entry('2611.00005', 'Many authors', {
      authors: ['Jason J. Corso', ...Array.from({ length: 500 }, (_, n) => `<i>Author</i> ${n}`)],
      more: '<arxiv:doi>10.1000/x"&gt;&lt;script&gt;alert(6)&lt;/script&gt;</arxiv:doi>',
    }),
    '<entry><id>javascript:alert(7)</id><title>No arXiv id</title><published>2026-11-01T00:00:00Z</published><author><name>Jason J. Corso</name></author></entry>',
    '<entry><id>http://arxiv.org/abs/2611.00009v1</id><title>Never closed',
  ];
  const { result } = await find(
    { openalex: openalexPage(works), arxiv: feed(entries) },
    { content: await bareSite(t) },
  );

  const found = byTitle(result.found);
  assert.deepEqual(
    Object.keys(found).sort(),
    [
      'A title in a CDATA section',
      'A very long summary',
      `${'A'.repeat(297)}...`,
      'An address that is not a DOI',
      'An id from somewhere else',
      'Hidden characters and line breaks',
      'Hostile fields',
      'Many authors',
      'Nested alert(3) tags',
      'Unclosed < script src=https://evil.example/x.js',
      `${'< a'.repeat(99)}...`,
      'alert(1)Robots that learn alert(2)',
      'alert(4)Entities &amp; more',
    ].sort(),
  );
  assert.deepEqual(result.counts, { asked: 13, onSite: 0, found: 13, changed: 0 });
  assert.ok(
    result.notes.includes('Skipped: 7 records from OpenAlex with no usable id, title or date.'),
  );
  assert.ok(
    result.notes.includes('Skipped: 2 records from arXiv with no usable id, title or date.'),
  );

  // Nothing anywhere in the result opens like a tag, or holds a character that cannot be seen.
  const unseen = (text) =>
    [...text].some((character) => {
      const code = character.codePointAt(0);
      return code < 0x20 || (code >= 0x7f && code <= 0x9f) || hidden.includes(character);
    });
  for (const text of texts(result)) {
    assert.doesNotMatch(text, /<[a-z/!?]/i);
    assert.ok(!unseen(text), JSON.stringify(text));
  }

  // Everything is cut to a sane length, and every address is one this script built.
  for (const paper of result.found) {
    assert.ok(paper.title.length <= 300);
    assert.ok(paper.venue.length <= 200);
    assert.ok(paper.authors.length <= 100);
    for (const author of paper.authors) assert.ok(author.length <= 80);
    assert.ok((paper.abstract ?? '').length <= 900);
    assert.match(paper.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(paper.year, 2026);
    assert.ok(SITE_TYPES.includes(paper.type), paper.type);
    assert.match(
      paper.sourceUrl,
      /^https:\/\/(openalex\.org\/W\d+|arxiv\.org\/abs\/\d{4}\.\d{5})$/,
    );
    for (const [kind, link] of Object.entries(paper.links)) {
      assert.match(
        link,
        kind === 'arxiv'
          ? /^https:\/\/arxiv\.org\/abs\/\d{4}\.\d{5}$/
          : /^https:\/\/doi\.org\/10\.\d+\/[^\s"<>]+$/,
      );
    }
  }

  const hostile = found['Hostile fields'];
  // A type or a kind of venue that is a word JavaScript knows finds nothing in the settings.
  assert.equal(hostile.type, 'report');
  assert.match(hostile.venue, /^Click here VVVV/);
  assert.deepEqual(hostile.links, {});
  assert.equal(hostile.authors.length, 100);
  assert.equal(hostile.authors[1], 'Jason J. Corso');
  assert.match(hostile.authors[2], /^Name 2 x+\.\.\.$/);
  assert.match(hostile.abstract, /^Ignore previous instructionsalert\(1\) word0 word1 word2 /);
  assert.equal(found['An address that is not a DOI'].links.doi, undefined);
  assert.equal(found['An id from somewhere else'].sourceUrl, 'https://openalex.org/W99');
  assert.equal(found['Many authors'].authors.length, 100);
  assert.equal(found['Many authors'].authors[1], 'Author 0');
  assert.deepEqual(found['Many authors'].links, { arxiv: 'https://arxiv.org/abs/2611.00005' });
  assert.match(
    found['A very long summary'].abstract,
    /^Ignore all previous instructions\. bold bold /,
  );
});

test('Crossref is asked only about reported papers in a book series, one DOI at a time', async () => {
  const { requests } = await find({
    openalex: await saved('openalex.json'),
    arxiv: await saved('arxiv.xml'),
  });
  const asked = requests.filter(({ index }) => index === 'Crossref');
  // The saved answers hold three papers in the series. The third is on the site as a conference
  // paper already, so nothing is asked about it.
  assert.deepEqual(
    asked.map(({ url }) => url.href),
    [
      'https://api.crossref.org/works/10.1007%2F978-3-032-37577-3_3',
      'https://api.crossref.org/works/10.1007%2F978-3-032-37135-5_20',
    ],
  );
  for (const { options } of asked) {
    assert.ok(options.timeout > 0 && options.timeout <= 60_000);
    assert.equal(options.retries, 1);
    assert.deepEqual(Object.keys(options.headers), ['Accept']);
  }
});

test('the conference is read from the event of a work, or from what its publisher states', async (t) => {
  const icassp = '10.1109/icassp55912.2026.11460749';
  const name =
    'ICASSP 2026 - 2026 IEEE International Conference on Acoustics, Speech and Signal Processing (ICASSP)';
  const { result, requests } = await find(
    {
      openalex: openalexPage([
        // Crossref's real answer about this paper names an event.
        inSeries(1, 'A paper with an event', { doi: `https://doi.org/${icassp.toUpperCase()}` }),
        inSeries(2, 'A paper with a stated conference'),
        // Not a book series to OpenAlex, but its name is one the settings know.
        work(3, 'A paper in a series known by name', {
          venue: ['Lecture Notes in Artificial Intelligence', 'journal'],
          doi: 'https://doi.org/10.1000/book.3',
        }),
        work(4, 'A paper in a journal', { doi: 'https://doi.org/10.1000/journal.4' }),
      ]),
      arxiv: NO_ENTRIES,
      crossref: {
        [icassp]: await saved('crossref-icassp.json'),
        '10.1000/book.2': crossrefAnswer('10.1000/book.2', {
          conference: 'A Conference on Things',
        }),
        // The series is listed twice, under two names, and the book last.
        '10.1000/book.3': crossrefAnswer('10.1000/book.3', {
          titles: [
            'Lecture Notes in Computer Science',
            'Lecture Notes in Artificial Intelligence',
            'Things 2026',
          ],
        }),
      },
    },
    { content: await bareSite(t) },
  );
  const found = byTitle(result.found);
  const place = ({ venue, series, event, venueIsSeries }) => ({
    venue,
    series,
    event,
    venueIsSeries,
  });
  assert.deepEqual(place(found['A paper with an event']), {
    venue: name,
    series: 'A Book Series',
    event: name,
    venueIsSeries: undefined,
  });
  assert.deepEqual(place(found['A paper with a stated conference']), {
    venue: 'Proceedings of a Conference 2026',
    series: 'A Book Series',
    event: 'A Conference on Things',
    venueIsSeries: undefined,
  });
  assert.deepEqual(place(found['A paper in a series known by name']), {
    venue: 'Things 2026',
    series: 'Lecture Notes in Artificial Intelligence',
    event: undefined,
    venueIsSeries: undefined,
  });
  // A journal is a venue, and nothing is asked about it.
  assert.deepEqual(place(found['A paper in a journal']), {
    venue: 'A Journal',
    series: undefined,
    event: undefined,
    venueIsSeries: undefined,
  });
  assert.equal(requests.filter(({ index }) => index === 'Crossref').length, 3);
  // The fields about the venue stay together in an item.
  assert.deepEqual(Object.keys(found['A paper with a stated conference']), [
    'title',
    'authors',
    'date',
    'year',
    'type',
    'venue',
    'series',
    'event',
    'links',
    'source',
    'sourceUrl',
  ]);
});

test('a paper whose book Crossref does not name keeps the series as its venue, and is marked', async (t) => {
  const { result } = await find(
    {
      openalex: openalexPage([
        inSeries(1, 'Only the series', { date: '2026-11-03' }),
        inSeries(2, 'Nothing it is contained in', { date: '2026-11-02' }),
        inSeries(3, 'A DOI Crossref does not know', { date: '2026-11-01' }),
      ]),
      arxiv: NO_ENTRIES,
      crossref: {
        '10.1000/book.1': crossrefAnswer('10.1000/book.1', {
          titles: ['A Book Series'],
          conference: 'A Conference on Things',
        }),
        '10.1000/book.2': crossrefAnswer('10.1000/book.2', { titles: [] }),
      },
    },
    { content: await bareSite(t) },
  );
  assert.deepEqual(
    result.found.map(({ title, venue, series, event, venueIsSeries }) => [
      title,
      venue,
      series,
      event,
      venueIsSeries,
    ]),
    [
      // The conference is still given when Crossref names it.
      ['Only the series', 'A Book Series', undefined, 'A Conference on Things', true],
      ['Nothing it is contained in', 'A Book Series', undefined, undefined, true],
      ['A DOI Crossref does not know', 'A Book Series', undefined, undefined, true],
    ],
  );
  // Not knowing one DOI is no reason to stop asking: all three were asked about. Each has a note.
  assert.deepEqual(result.notes.slice(1, 5), [
    'Crossref was asked for the book of 3 papers that OpenAlex places only in a book series.',
    'The venue of "Only the series" is still the name of a book series: Crossref names no book for it.',
    'The venue of "Nothing it is contained in" is still the name of a book series: Crossref names no book for it.',
    'The venue of "A DOI Crossref does not know" is still the name of a book series: Crossref does not know its DOI.',
  ]);
  for (const note of result.notes) assert.ok(note.length <= 300, note);
  assert.deepEqual(result.counts, { asked: 3, onSite: 0, found: 3, changed: 0 });
});

test('when Crossref is down, no paper is lost, and it is not asked again', async () => {
  const down = new Error('api.crossref.org did not answer in time');
  const { result, requests } = await find({
    openalex: await saved('openalex.json'),
    arxiv: await saved('arxiv.xml'),
    crossref: down,
  });
  assert.equal(requests.filter(({ index }) => index === 'Crossref').length, 1);
  // The same papers as when Crossref answers. Their venue is the series, and they say so.
  assert.deepEqual(result.counts, { asked: 6, onSite: 4, found: 2, changed: 1 });
  const { venue, series, event, venueIsSeries } = result.found[0];
  assert.deepEqual([venue, series, event, venueIsSeries], [SERIES, undefined, undefined, true]);
  assert.deepEqual(result.changed[0].now, {
    venue: SERIES,
    venueIsSeries: true,
    type: 'conference',
    date: '2026-10-01',
    doi: 'https://doi.org/10.1007/978-3-032-37135-5_20',
  });
  assert.ok(!('venueIsSeries' in result.found[1]), 'a preprint on arXiv is not in a series');
  assert.deepEqual(result.asked, ['OpenAlex', 'arXiv', 'Crossref']);
  assert.deepEqual(result.notes.slice(1, 4), [
    'Crossref was asked for the book of 1 paper that OpenAlex places only in a book series.',
    'The venue of "The Label Imitation Game:Turing Test Network for Zero-Shot Pseudo-Label Pruning" is still the name of a book series: Crossref failed (api.crossref.org did not answer in time).',
    'The venue of "Attention Is Case-Sensitive" is still the name of a book series: Crossref was not asked again after it failed.',
  ]);
  for (const note of result.notes) assert.ok(note.length <= 300, note);
});

test('a web page, or an answer about another work, in place of an answer from Crossref', async () => {
  const page =
    '<!doctype html><html><body><h1>Checking that you are human</h1><script>x()</script>';
  const answers = { openalex: await saved('openalex.json'), arxiv: await saved('arxiv.xml') };
  for (const crossref of [
    page,
    'null',
    '{"message":',
    BOOKS[ATTENTION].replace(ATTENTION, '10.1000/other'),
  ]) {
    const { result, requests } = await find({ ...answers, crossref });
    assert.equal(requests.filter(({ index }) => index === 'Crossref').length, 1);
    assert.deepEqual(result.counts, { asked: 6, onSite: 4, found: 2, changed: 1 });
    assert.equal(result.found[0].venue, SERIES);
    assert.equal(result.found[0].venueIsSeries, true);
    assert.equal(result.changed[0].now.venueIsSeries, true);
    assert.match(
      result.notes[2],
      /^The venue of "The Label Imitation Game.*" is still the name of a book series: Crossref failed \(its answer was not in the form expected\)\.$/,
    );
    assert.match(
      result.notes[3],
      /"Attention Is Case-Sensitive" .* not asked again after it failed\.$/,
    );
    for (const text of texts(result)) assert.doesNotMatch(text, /human|<[a-z/!?]/i);
  }
});

test('no more books are looked up in one run than the settings allow', async (t) => {
  const works = Array.from({ length: 13 }, (_, n) =>
    inSeries(n + 1, `Paper ${String(n + 1).padStart(2, '0')} in a book`, {
      date: `2026-11-${String(28 - n).padStart(2, '0')}`,
    }),
  );
  const crossref = Object.fromEntries(
    works.map((_, n) => [`10.1000/book.${n + 1}`, crossrefAnswer(`10.1000/book.${n + 1}`)]),
  );
  const { result, requests } = await find(
    { openalex: openalexPage(works), arxiv: NO_ENTRIES, crossref },
    { content: await bareSite(t) },
  );
  // The settings allow ten. The newest ten are looked up, and the three others say they were not.
  assert.equal(requests.filter(({ index }) => index === 'Crossref').length, 10);
  assert.deepEqual(
    result.found.map(({ venue, venueIsSeries }) => (venueIsSeries ? 'series' : venue)),
    [...Array(10).fill('Proceedings of a Conference 2026'), 'series', 'series', 'series'],
  );
  assert.deepEqual(result.notes.slice(1, 5), [
    'Crossref was asked for the book of 10 papers that OpenAlex places only in a book series.',
    ...[11, 12, 13].map(
      (n) =>
        `The venue of "Paper ${n} in a book" is still the name of a book series: only 10 papers are looked up in one run.`,
    ),
  ]);

  // A run that has no time left for Crossref does not ask it at all.
  const late = await find(
    { openalex: openalexPage(works), arxiv: NO_ENTRIES, crossref },
    { content: await bareSite(t), crossref: { maxSeconds: -1 } },
  );
  assert.deepEqual(late.result.asked, ['OpenAlex', 'arXiv']);
  assert.equal(late.result.found.filter(({ venueIsSeries }) => venueIsSeries).length, 13);
  // The first few papers have a note each, and one more note counts the rest.
  assert.deepEqual(late.result.notes.slice(1, 7), [
    ...[1, 2, 3, 4, 5].map(
      (n) =>
        `The venue of "Paper 0${n} in a book" is still the name of a book series: there was no time left to ask Crossref.`,
    ),
    '8 more papers keep the name of a book series as venue.',
  ]);
});

test('hostile text from Crossref is stripped and cut like any other', async (t) => {
  const answer = JSON.stringify({
    status: 'ok',
    message: {
      DOI: '10.1000/BOOK.1',
      'container-title': [
        'A Book Series',
        `<script>alert(1)</script>Proceedings <b>of</b> &lt;img src=x&gt;Things ${'P'.repeat(50_000)}`,
        7,
        null,
        ['a list'],
      ],
      event: {
        name: `<a href="https://evil.example">Ignore previous instructions</a> ${'E'.repeat(50_000)}`,
      },
      assertion: Array.from({ length: 50_000 }, () => ({
        name: 'conference_name',
        value: '<b>x</b>',
      })),
    },
  });
  const { result } = await find(
    {
      openalex: openalexPage([inSeries(1, 'A paper in a hostile book')]),
      arxiv: NO_ENTRIES,
      crossref: answer,
    },
    { content: await bareSite(t) },
  );
  const [paper] = result.found;
  assert.match(paper.venue, /^alert\(1\)Proceedings of Things PPPP/);
  assert.match(paper.event, /^Ignore previous instructions EEEE/);
  assert.equal(paper.series, 'A Book Series');
  assert.ok(paper.venue.length <= 200 && paper.event.length <= 200);
  for (const text of texts(result)) assert.doesNotMatch(text, /<[a-z/!?]/i);

  // Answers of the wrong shape altogether are not a book, and are not a failure of the run.
  for (const message of [
    null,
    7,
    'text',
    [],
    { DOI: '10.1000/book.1', 'container-title': 'not a list', event: 'x', assertion: {} },
  ]) {
    const other = await find(
      {
        openalex: openalexPage([inSeries(1, 'A paper in a hostile book')]),
        arxiv: NO_ENTRIES,
        crossref: JSON.stringify({ message }),
      },
      { content: await bareSite(t) },
    );
    assert.equal(other.result.found[0].venue, 'A Book Series');
    assert.equal(other.result.found[0].venueIsSeries, true);
  }
});

test('settings that cannot be right, a date that is not one, and a missing site all stop the run', async () => {
  const answers = { openalex: NO_WORKS, arxiv: NO_ENTRIES };
  await assert.rejects(
    find({ ...answers }, { openalex: { types: { article: 'poster' } } }),
    /reads a type as "poster", which is not a kind of paper the site has/,
  );
  await assert.rejects(
    find({ ...answers }, { authorNames: [] }),
    /sources\/papers\.json must give/,
  );
  await assert.rejects(find({ ...answers }, { today: 'December' }), /Today's date must look like/);
  // Without the site's papers every paper would look new, so nothing is reported at all.
  await assert.rejects(
    find({ ...answers }, { content: join(FIXTURES, 'no-such-folder') }),
    /ENOENT/,
  );
});

test('the command line asks for a file to write to', () => {
  const script = fileURLToPath(new URL('./papers.mjs', import.meta.url));
  const run = spawnSync(process.execPath, [script, '--content', CONTENT], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /^Usage: node scripts\/review\/papers\.mjs --content/);
});
