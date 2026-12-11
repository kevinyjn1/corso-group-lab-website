/**
 * Tests of the link check: which addresses it collects from the content, how it sorts what the
 * sites answer, and how it treats the sites while it asks.
 * Run with `node --test scripts/review/links.test.mjs`.
 *
 * No test reaches the outside world. The check is handed a made-up `ask`, except where the real
 * one is tried against a small site that the test itself starts on this machine, and names are
 * resolved by a made-up name server.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { FOLDERS } from '../content-gate.mjs';
import { USER_AGENT } from './lib.mjs';
import { askAddress, checkLinks, isPrivateAddress, isPrivateHost } from './links.mjs';

/**
 * A small content folder: a few entries as the site keeps them, and files the check must leave
 * alone.
 */
const FIXTURE = fileURLToPath(new URL('./fixtures/links/content/', import.meta.url));
const SCRIPT = fileURLToPath(new URL('./links.mjs', import.meta.url));
const TODAY = '2026-12-10';

/** The addresses in the small content folder. */
const BITBUCKET = 'https://bitbucket.org/surenkum/bimodal_sparse';
const DOI_XU = 'https://doi.org/10.1109/CVPR.2015.7298839';
const DOI_KUMAR = 'https://doi.org/10.1109/TPAMI.2017.2693987';
const REPO = 'https://github.com/yayuanli-org/awesome-physical-ai';
const PEGGY = 'https://peggysmedleyshow.com/the-academic-side-of-ai';
const TIME =
  'https://time.com/article/2026/08/26/why-i-stopped-fighting-ai-in-my-classroom-and-started-teaching-with-it/';
const A2D_PAPER = 'https://web.eecs.umich.edu/~jjcorso/pubs/xu_corso_CVPR2015_A2D.pdf';
const A2D_DATA = 'https://web.eecs.umich.edu/~jjcorso/r/a2d';
const A2D_SITE = 'https://web.eecs.umich.edu/~jjcorso/r/a2d/';
const LINKEDIN =
  'https://www.linkedin.com/posts/jason-corso_arpah-paradigm-aiinhealthcare-ugcPost-7399133694583529472-7GUC/';
const HUB = 'https://yayuanli-org.github.io/awesome-physical-ai/';
/** All of them, in the order the check asks and reports them. */
const EVERY_ADDRESS = [
  BITBUCKET,
  DOI_XU,
  DOI_KUMAR,
  REPO,
  PEGGY,
  TIME,
  A2D_PAPER,
  A2D_DATA,
  A2D_SITE,
  LINKEDIN,
  HUB,
];

/** A copy of the small content folder, to add to and to spoil. */
async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'review-links-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const content = join(root, 'content');
  await cp(FIXTURE, content, { recursive: true });
  return { root, content };
}

/** A content folder with every folder of the site and no entries, for a test to fill. */
async function emptyWorkspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'review-links-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const content = join(root, 'content');
  for (const folder of Object.keys(FOLDERS))
    await mkdir(join(content, folder), { recursive: true });
  return { root, content };
}

/** Write an entry that holds the given addresses, the way a release lists its links. */
async function entryWith(content, file, addresses) {
  const links = addresses.map((href) => `  - label: A link\n    href: ${href}\n`).join('');
  await writeFile(join(content, file), `name: An entry\nlinks:\n${links}`);
}

/**
 * A made-up `ask`. `answers` gives, for an address, the status it answers with, the error it
 * fails with, or a list of those to go through one try at a time (the last one repeats).
 * Every other address answers 200. `asked` records each try, in order.
 */
function fakeAsk(answers = {}) {
  const asked = [];
  const ask = async (url) => {
    const tries = asked.filter((earlier) => earlier === url).length;
    asked.push(url);
    const script = [answers[url] ?? 200].flat();
    const answer = script[Math.min(tries, script.length - 1)];
    if (answer instanceof Error) throw answer;
    return { status: answer };
  };
  return { ask, asked };
}

/** A failed request, shaped like the error Node's fetch gives, with Node's name for the fault. */
const failure = (code) =>
  Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error(`connect ${code}`), { code }),
  });
/** An address the real ask gave up on by its own rules: the error carries a code and no more. */
const gaveUp = (code) => Object.assign(new Error('gave up'), { code });
/** A request that ran out of time, as Node's fetch reports it. */
const timedOut = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError');

/** How many times an address was asked. */
const times = (asked, url) => asked.filter((one) => one === url).length;

test('every outside address in the entries is asked once, and a working one is not reported', async (t) => {
  const { content } = await workspace(t);
  const { ask, asked } = fakeAsk();
  const result = await checkLinks({ content, today: TODAY, sources: {}, ask });
  // Top-level fields, fields of a named group, and fields of a list of links are all found.
  assert.deepEqual(asked.toSorted(), EVERY_ADDRESS);
  assert.deepEqual(result, {
    kind: 'links',
    checkedAt: TODAY,
    asked: [],
    notes: [],
    counts: { addresses: 11, ok: 11, dead: 0, refused: 0, unreachable: 0, ignored: 0, notAsked: 0 },
    dead: [],
    unreachable: [],
    refusedHosts: [],
    notAsked: [],
  });
});

test('a settings file, the README, and unknown folders are not read', async (t) => {
  const { content } = await workspace(t);
  // The small content folder already has .tool.yml, README.md and drafts/, each with an address.
  await writeFile(join(content, 'publications', 'notes.txt'), 'https://example.org/a-text-file\n');
  await writeFile(join(content, 'publications', 'old.yml'), 'url: https://example.org/not-yaml\n');
  const { ask, asked } = fakeAsk();
  const result = await checkLinks({ content, today: TODAY, sources: {}, ask });
  assert.equal(result.counts.addresses, 11);
  assert.deepEqual(
    asked.filter((url) => /example\.org/.test(url)),
    [],
  );
});

test('an address is found at any depth, and only a value that is an address counts', async (t) => {
  const { content } = await emptyWorkspace(t);
  await writeFile(
    join(content, 'media', 'deep.yaml'),
    [
      'title: Deep',
      'url: https://one.example/top',
      'links:',
      '  - label: In a list',
      '    href: https://two.example/in-a-list',
      '  - more:',
      '      - - https://three.example/three-levels-down',
      '        - HTTP://FOUR.example/Upper-Case',
      'summary: Read more at https://prose.example/a-sentence-is-not-an-address today.',
      'note: https://prose.example/page is where a sentence starts with an address.',
      'files: ftp://files.example/not-http',
      'mail: mailto:someone@example.org',
      'https://key.example/a-field-name-is-not-a-value: text',
      'broken: https://',
      "empty: ''",
      'missing: null',
      'year: 2026',
      '',
    ].join('\n'),
  );
  const { ask, asked } = fakeAsk();
  const result = await checkLinks({ content, today: TODAY, sources: {}, ask });
  assert.deepEqual(asked, [
    'HTTP://FOUR.example/Upper-Case',
    'https://one.example/top',
    'https://three.example/three-levels-down',
    'https://two.example/in-a-list',
  ]);
  assert.equal(result.counts.addresses, 4);
});

test('a value that holds itself is walked once', async (t) => {
  const { content } = await emptyWorkspace(t);
  await writeFile(
    join(content, 'people', 'loop.yaml'),
    'name: Loop\nself: &me\n  again: *me\n  url: https://loop.example/once\n',
  );
  const { ask, asked } = fakeAsk();
  await checkLinks({ content, today: TODAY, sources: {}, ask });
  assert.deepEqual(asked, ['https://loop.example/once']);
});

test('an address used by two entries is asked once and reported with both', async (t) => {
  const { content } = await workspace(t);
  const { ask, asked } = fakeAsk({ [A2D_PAPER]: 404 });
  const result = await checkLinks({ content, today: TODAY, sources: {}, ask });
  assert.equal(times(asked, A2D_PAPER), 1);
  assert.deepEqual(result.dead, [
    { url: A2D_PAPER, status: 404, in: ['publications/xu2015humans.yaml', 'resources/a2d.yaml'] },
  ]);
  assert.equal(result.counts.addresses, 11);
  assert.equal(result.counts.dead, 1);
});

test('every answer is sorted into one of four groups', async (t) => {
  const { content } = await workspace(t);
  const { ask } = fakeAsk({
    // ok: the page, or a redirect that was not followed further. Everything not named is 200.
    [A2D_SITE]: 304,
    // dead: not found, and gone.
    [A2D_PAPER]: 404,
    [BITBUCKET]: 410,
    // refused: the site answers, but not to an automatic visitor.
    [DOI_XU]: 401,
    [DOI_KUMAR]: 429,
    [TIME]: 403,
    [LINKEDIN]: 999,
    // unreachable: no such name, no answer in time, and a server in trouble.
    [PEGGY]: failure('ENOTFOUND'),
    [REPO]: timedOut(),
    [HUB]: 503,
  });
  const result = await checkLinks({ content, today: TODAY, sources: {}, ask });
  assert.deepEqual(result, {
    kind: 'links',
    checkedAt: TODAY,
    asked: [],
    notes: [],
    counts: { addresses: 11, ok: 2, dead: 2, refused: 4, unreachable: 3, ignored: 0, notAsked: 0 },
    dead: [
      { url: BITBUCKET, status: 410, in: ['publications/kumar2018learning.yaml'] },
      { url: A2D_PAPER, status: 404, in: ['publications/xu2015humans.yaml', 'resources/a2d.yaml'] },
    ],
    unreachable: [
      { url: REPO, reason: 'no answer in 20 seconds', in: ['resources/awesome-physical-ai.yaml'] },
      {
        url: PEGGY,
        reason: 'the name does not resolve',
        in: ['media/peggy-smedley-show-the-academic-side-of-ai.yaml'],
      },
      { url: HUB, reason: 'the server answered 503', in: ['resources/awesome-physical-ai.yaml'] },
    ],
    refusedHosts: [
      { host: 'doi.org', count: 2 },
      { host: 'time.com', count: 1 },
      { host: 'www.linkedin.com', count: 1 },
    ],
    notAsked: [],
  });
});

test('a 202 is a robot check and not a page: it is refused, and every other 2xx is ok', async (t) => {
  const { content } = await emptyWorkspace(t);
  const pages = [200, 201, 203, 204, 206, 299];
  await entryWith(content, 'publications/papers.yaml', [
    'https://publisher.example/accepted',
    ...pages.map((code) => `https://site.example/${code}`),
  ]);
  const { ask, asked } = fakeAsk({
    'https://publisher.example/accepted': 202,
    ...Object.fromEntries(pages.map((code) => [`https://site.example/${code}`, code])),
  });
  const result = await checkLinks({ content, today: TODAY, sources: {}, ask });
  assert.deepEqual(result.counts, {
    addresses: 7,
    ok: 6,
    dead: 0,
    refused: 1,
    unreachable: 0,
    ignored: 0,
    notAsked: 0,
  });
  assert.deepEqual(result.refusedHosts, [{ host: 'publisher.example', count: 1 }]);
  // A refusal is an answer: it is not asked a second time.
  assert.equal(asked.length, 7);
});

test('each way a request can fail is told in plain words', async (t) => {
  const { content } = await emptyWorkspace(t);
  const failures = {
    'https://a.example/': [failure('ECONNREFUSED'), 'the connection was refused'],
    'https://b.example/': [failure('ECONNRESET'), 'the connection was cut off'],
    'https://c.example/': [failure('UND_ERR_CONNECT_TIMEOUT'), 'the connection timed out'],
    'https://d.example/': [failure('EAI_AGAIN'), 'the name does not resolve'],
    'https://e.example/': [
      failure('CERT_HAS_EXPIRED'),
      'its security certificate could not be verified',
    ],
    'https://f.example/': [new Error('something new'), 'the connection failed'],
    'https://g.example/': [500, 'the server answered 500'],
    'https://h.example/': [timedOut(), 'no answer in 7 seconds'],
    'https://i.example/': [gaveUp('TOO_MANY_REDIRECTS'), 'it redirects more than 3 times'],
    'https://j.example/': [
      gaveUp('PRIVATE_REDIRECT'),
      'it redirects to an address inside a private network',
    ],
    'https://k.example/': [
      gaveUp('REDIRECT_ELSEWHERE'),
      'it redirects to something that is not a web address',
    ],
  };
  await entryWith(content, 'resources/failing.yaml', Object.keys(failures));
  await entryWith(content, 'resources/working.yaml', [
    ...Array.from({ length: 12 }, (_, i) => `https://works.example/${i}`),
  ]);
  const { ask } = fakeAsk(Object.fromEntries(Object.entries(failures).map(([u, [a]]) => [u, a])));
  const sources = { timeoutSeconds: 7, maxRedirects: 3 };
  const result = await checkLinks({ content, today: TODAY, sources, ask });
  assert.deepEqual(
    result.unreachable,
    Object.entries(failures).map(([url, [, reason]]) => ({
      url,
      reason,
      in: ['resources/failing.yaml'],
    })),
  );
  assert.deepEqual(result.notes, []);
});

test('an address that cannot be reached is asked a second time before it is reported', async (t) => {
  const { content } = await workspace(t);
  const { ask, asked } = fakeAsk({
    [PEGGY]: [failure('ENOTFOUND'), 200],
    [HUB]: [503, 404],
    [TIME]: [502, 403],
    [REPO]: [timedOut(), failure('ECONNREFUSED')],
    [BITBUCKET]: 410,
    [DOI_XU]: 403,
  });
  const result = await checkLinks({ content, today: TODAY, sources: {}, ask });

  // The second tries come after everything has been asked once, and only for those four.
  assert.deepEqual(asked.slice(0, 11).toSorted(), EVERY_ADDRESS);
  assert.deepEqual(asked.slice(11).toSorted(), [REPO, PEGGY, TIME, HUB]);

  // Each is sorted by its second answer.
  assert.deepEqual(result.counts, {
    addresses: 11,
    ok: 6,
    dead: 2,
    refused: 2,
    unreachable: 1,
    ignored: 0,
    notAsked: 0,
  });
  assert.deepEqual(
    result.dead.map(({ url, status }) => [url, status]),
    [
      [BITBUCKET, 410],
      [HUB, 404],
    ],
  );
  assert.deepEqual(result.unreachable, [
    {
      url: REPO,
      reason: 'the connection was refused',
      in: ['resources/awesome-physical-ai.yaml'],
    },
  ]);
  assert.deepEqual(result.refusedHosts, [
    { host: 'doi.org', count: 1 },
    { host: 'time.com', count: 1 },
  ]);
});

test('a host on the ignore list is never asked', async (t) => {
  const { content } = await workspace(t);
  const { ask, asked } = fakeAsk({ [LINKEDIN]: 999, [TIME]: 403 });
  const result = await checkLinks({
    content,
    today: TODAY,
    sources: { ignoreHosts: ['linkedin.com', 'WWW.LinkedIn.com', 'time.com'] },
    ask,
  });
  assert.deepEqual(
    asked.toSorted(),
    EVERY_ADDRESS.filter((url) => url !== LINKEDIN && url !== TIME),
  );
  assert.deepEqual(result.counts, {
    addresses: 11,
    ok: 9,
    dead: 0,
    refused: 0,
    unreachable: 0,
    ignored: 2,
    notAsked: 0,
  });
  assert.deepEqual(result.refusedHosts, []);
});

test('never more than perHost at a time to one host, nor more than concurrency in all', async (t) => {
  const { content } = await emptyWorkspace(t);
  await entryWith(content, 'resources/many.yaml', [
    ...Array.from({ length: 8 }, (_, i) => `https://big.example/${i}`),
    ...Array.from({ length: 8 }, (_, i) => `https://large.example/${i}`),
    ...Array.from({ length: 6 }, (_, i) => `https://small-${i}.example/`),
  ]);

  let underWay = 0;
  let most = 0;
  const underWayTo = new Map();
  const mostTo = new Map();
  let asked = 0;
  const ask = async (url) => {
    const { host } = new URL(url);
    asked++;
    underWay++;
    underWayTo.set(host, (underWayTo.get(host) ?? 0) + 1);
    most = Math.max(most, underWay);
    mostTo.set(host, Math.max(mostTo.get(host) ?? 0, underWayTo.get(host)));
    await new Promise((later) => setTimeout(later, 3));
    underWay--;
    underWayTo.set(host, underWayTo.get(host) - 1);
    return { status: 200 };
  };

  const sources = { perHost: 2, concurrency: 5 };
  const result = await checkLinks({ content, today: TODAY, sources, ask });
  assert.equal(asked, 22);
  assert.equal(result.counts.ok, 22);
  // Both limits are reached and neither is passed.
  assert.equal(most, 5);
  assert.equal(mostTo.get('big.example'), 2);
  assert.equal(mostTo.get('large.example'), 2);
  assert.equal(Math.max(...mostTo.values()), 2);
});

test('a limit that makes no sense is replaced by the usual one', async (t) => {
  const { content } = await emptyWorkspace(t);
  await entryWith(
    content,
    'resources/many.yaml',
    Array.from({ length: 6 }, (_, i) => `https://one.example/${i}`),
  );
  let underWay = 0;
  let most = 0;
  const ask = async () => {
    most = Math.max(most, ++underWay);
    await new Promise((later) => setTimeout(later, 3));
    underWay--;
    return { status: 200 };
  };
  // Zero at a time would never finish. The usual two to one host is used.
  const sources = { perHost: 0, concurrency: 'many', minutes: -1, ignoreHosts: 'none' };
  const result = await checkLinks({ content, today: TODAY, sources, ask });
  assert.equal(result.counts.ok, 6);
  assert.equal(most, 2);
});

test('content with no outside address gives an empty result', async (t) => {
  const { content } = await emptyWorkspace(t);
  await writeFile(join(content, 'people', 'jason-corso.yaml'), 'name: Jason J. Corso\nrole: pi\n');
  await writeFile(join(content, 'areas', 'empty.yaml'), '');
  const { ask, asked } = fakeAsk();
  const result = await checkLinks({ content, today: TODAY, sources: {}, ask });
  assert.deepEqual(asked, []);
  assert.deepEqual(result, {
    kind: 'links',
    checkedAt: TODAY,
    asked: [],
    notes: [],
    counts: { addresses: 0, ok: 0, dead: 0, refused: 0, unreachable: 0, ignored: 0, notAsked: 0 },
    dead: [],
    unreachable: [],
    refusedHosts: [],
    notAsked: [],
  });
});

test('when no site can be reached, nothing throws and a note names the likely cause', async (t) => {
  const { content } = await workspace(t);
  const asked = [];
  const ask = async (url) => {
    asked.push(url);
    throw failure('EAI_AGAIN');
  };
  const result = await checkLinks({ content, today: TODAY, sources: {}, ask });
  assert.equal(asked.length, 22);
  assert.equal(result.counts.unreachable, 11);
  assert.deepEqual(result.dead, []);
  assert.equal(result.unreachable.length, 11);
  assert.deepEqual(result.notes, [
    'Most of the addresses asked could not be reached (11 of 11). When most fail together, the fault is more likely the connection of the machine that ran the check than the links.',
  ]);
});

test('a missing folder and a broken entry are noted, and the rest is still checked', async (t) => {
  const { content } = await workspace(t);
  await rm(join(content, 'resources'), { recursive: true });
  await writeFile(join(content, 'media', 'broken.yaml'), 'title: "unclosed\nyear: 2026\n');
  const { ask, asked } = fakeAsk();
  const result = await checkLinks({ content, today: TODAY, sources: {}, ask });
  assert.equal(result.notes.length, 2, result.notes.join('\n'));
  assert.match(
    result.notes[0],
    /^The folder media\/ could not be read, so its addresses were not checked: Missing closing/,
  );
  assert.equal(
    result.notes[1],
    'The content has no resources/ folder, so no addresses were read from it.',
  );
  // What is left is what the papers link to.
  assert.deepEqual(asked, [BITBUCKET, DOI_XU, DOI_KUMAR, A2D_PAPER, A2D_DATA]);
  assert.equal(result.counts.ok, 5);
});

test('nothing a site sends reaches the result but the number of its status', async (t) => {
  const { content } = await emptyWorkspace(t);
  const markup = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  const long = 'x'.repeat(200_000);
  const hostile = {
    'https://a.example/': () => ({ status: markup }),
    'https://b.example/': () => ({ status: 404, statusText: markup, body: long, reason: markup }),
    'https://c.example/': () => {
      throw Object.assign(new Error(markup + long), { code: markup, cause: { code: long } });
    },
    'https://d.example/': () => undefined,
    'https://e.example/': () => ({ status: 200.5 }),
    'https://f.example/': () => ({ status: Number.MAX_SAFE_INTEGER }),
    'https://g.example/': () => {
      throw markup;
    },
    'https://h.example/': () => ({ status: '404' }),
    'https://i.example/': () => {
      throw Object.assign(new Error(markup), { code: 'constructor' });
    },
  };
  await entryWith(content, 'resources/hostile.yaml', Object.keys(hostile));
  const result = await checkLinks({
    content,
    today: TODAY,
    sources: {},
    ask: async (url) => hostile[url](),
  });
  const said = ['resources/hostile.yaml'];
  assert.deepEqual(result.dead, [{ url: 'https://b.example/', status: 404, in: said }]);
  assert.deepEqual(result.unreachable, [
    { url: 'https://a.example/', reason: 'its answer could not be read', in: said },
    { url: 'https://c.example/', reason: 'the connection failed', in: said },
    { url: 'https://d.example/', reason: 'its answer could not be read', in: said },
    { url: 'https://e.example/', reason: 'its answer could not be read', in: said },
    { url: 'https://g.example/', reason: 'the connection failed', in: said },
    { url: 'https://h.example/', reason: 'its answer could not be read', in: said },
    { url: 'https://i.example/', reason: 'the connection failed', in: said },
  ]);
  // A status no site should give is a refusal, not a working link and not a dead one.
  assert.deepEqual(result.refusedHosts, [{ host: 'f.example', count: 1 }]);
  const written = JSON.stringify(result);
  assert.ok(!written.includes('<'), written.slice(0, 300));
  assert.ok(written.length < 2000, `${written.length} characters`);
});

test('when the time allowed is up, the rest is listed as not asked and a note says how many', async (t) => {
  const { content } = await emptyWorkspace(t);
  await entryWith(content, 'resources/slow.yaml', [
    'https://quick.example/',
    ...Array.from({ length: 6 }, (_, i) => `https://slow.example/${i}`),
  ]);
  // A clock that every request moves on by 25 seconds, and one minute for the whole check.
  let clock = 0;
  const asked = [];
  const ask = async (url) => {
    asked.push(url);
    clock += 25_000;
    return { status: url === 'https://quick.example/' ? 503 : 200 };
  };
  const result = await checkLinks({
    content,
    today: TODAY,
    sources: { minutes: 1, concurrency: 1 },
    ask,
    now: () => clock,
  });
  // Three requests fit in the minute. No second try is made once the time is up.
  assert.deepEqual(asked, [
    'https://quick.example/',
    'https://slow.example/0',
    'https://slow.example/1',
  ]);
  assert.deepEqual(result.counts, {
    addresses: 7,
    ok: 2,
    dead: 0,
    refused: 0,
    unreachable: 1,
    ignored: 0,
    notAsked: 4,
  });
  assert.deepEqual(result.unreachable, [
    {
      url: 'https://quick.example/',
      reason: 'the server answered 503',
      in: ['resources/slow.yaml'],
    },
  ]);
  assert.deepEqual(
    result.notAsked,
    [2, 3, 4, 5].map((i) => ({
      url: `https://slow.example/${i}`,
      in: ['resources/slow.yaml'],
      reason: 'the check ran out of time',
    })),
  );
  assert.deepEqual(result.notes, [
    'The check ran out of time with 4 of the addresses not yet asked (4 on slow.example).',
  ]);
});

/**
 * A made-up name server. `names` gives the numbers each name resolves to; any other name does
 * not resolve. `looked` records each name that was looked up.
 */
function fakeLookup(names = {}) {
  const looked = [];
  const lookup = async (host, options) => {
    looked.push(host);
    assert.deepEqual(options, { all: true });
    if (!names[host]) {
      throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND' });
    }
    return names[host].map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
  return { lookup, looked };
}

test('a host inside a private network is known by its name or its number', () => {
  const inside = [
    // By name: this machine, and the names kept for networks that are not the internet.
    'localhost',
    'LOCALHOST',
    'localhost.',
    'app.localhost',
    'printer.local',
    'db.internal',
    'metadata.google.internal',
    'router.home.arpa',
    // Loopback.
    '127.0.0.1',
    '127.255.255.254',
    '::1',
    '[::1]',
    // Private.
    '10.0.0.1',
    '10.255.255.255',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.0.1',
    '192.168.255.255',
    // Link-local, where a cloud keeps the service that hands out its keys.
    '169.254.0.1',
    '169.254.169.254',
    'fe80::1',
    '[fe80::1%25en0]',
    'febf:ffff::1',
    // Carrier-grade NAT.
    '100.64.0.1',
    '100.127.255.255',
    // Unique-local.
    'fc00::1',
    'fd12:3456:789a::1',
    // Unspecified.
    '0.0.0.0',
    '::',
    '[::]',
    // Multicast.
    '224.0.0.1',
    '239.255.255.255',
    'ff02::1',
    // An IPv4 number written as an IPv6 one.
    '::ffff:127.0.0.1',
    '[::ffff:7f00:1]',
    '::ffff:10.1.2.3',
    '[::ffff:c0a8:101]',
  ];
  for (const host of inside) assert.equal(isPrivateHost(host), true, host);

  const outside = [
    'example.org',
    'web.eecs.umich.edu',
    'localhost.example.org',
    'internal.example.org',
    'notlocal',
    'mylocalhost',
    // The numbers on either side of each private range.
    '1.1.1.1',
    '8.8.8.8',
    '9.255.255.255',
    '11.0.0.0',
    '100.63.255.255',
    '100.128.0.0',
    '126.255.255.255',
    '128.0.0.0',
    '169.253.255.255',
    '169.255.0.0',
    '172.15.255.255',
    '172.32.0.0',
    '192.167.255.255',
    '192.169.0.0',
    '223.255.255.255',
    '2606:4700:4700::1111',
    '[2001:4860:4860::8888]',
    'fbff::1',
    'fec0::1',
    '::ffff:8.8.8.8',
    '[::ffff:808:808]',
  ];
  for (const host of outside) assert.equal(isPrivateHost(host), false, host);

  // However a number is written in an address, it is the same number.
  for (const url of [
    'http://2130706433/',
    'http://0x7f.1/',
    'http://0177.0.0.1/',
    'http://127.1/',
  ]) {
    assert.equal(isPrivateHost(new URL(url).hostname), true, url);
  }
});

test('a name is judged by the numbers it resolves to', async () => {
  const { lookup, looked } = fakeLookup({
    'paper.example': ['93.184.216.34', '2606:2800:220:1::1'],
    'intranet.example': ['192.168.1.20'],
    'both.example': ['93.184.216.34', '10.0.0.7'],
    'six.example': ['fd00::20'],
    'mapped.example': ['::ffff:127.0.0.1'],
  });
  assert.equal(await isPrivateAddress('https://paper.example/a.pdf', { lookup }), false);
  assert.equal(await isPrivateAddress('https://intranet.example/wiki', { lookup }), true);
  // One private number among public ones is enough.
  assert.equal(await isPrivateAddress('https://both.example/', { lookup }), true);
  assert.equal(await isPrivateAddress('https://six.example/', { lookup }), true);
  assert.equal(await isPrivateAddress('https://mapped.example/', { lookup }), true);
  assert.deepEqual(looked, [
    'paper.example',
    'intranet.example',
    'both.example',
    'six.example',
    'mapped.example',
  ]);

  // A number and a private name need no name server.
  looked.length = 0;
  assert.equal(await isPrivateAddress('https://8.8.8.8/', { lookup }), false);
  assert.equal(await isPrivateAddress('https://[2606:4700:4700::1111]/', { lookup }), false);
  assert.equal(await isPrivateAddress('http://10.0.0.5:8080/admin', { lookup }), true);
  assert.equal(await isPrivateAddress('http://[::1]:3000/', { lookup }), true);
  assert.equal(await isPrivateAddress('http://localhost:3000/', { lookup }), true);
  assert.equal(await isPrivateAddress('http://user@printer.local/', { lookup }), true);
  assert.deepEqual(looked, []);

  // A name that does not resolve fails as the request itself would.
  await assert.rejects(isPrivateAddress('https://nowhere.example/', { lookup }), {
    code: 'ENOTFOUND',
  });
});

test('an address inside a private network is not asked, and is listed with the reason', async (t) => {
  const { content } = await emptyWorkspace(t);
  const inside = [
    'http://10.0.0.5/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]:8080/',
    'http://localhost:3000/draft',
    'https://intranet.example/wiki',
  ];
  await entryWith(content, 'resources/inside.yaml', [...inside, 'https://public.example/paper']);
  await entryWith(content, 'media/inside.yaml', ['https://intranet.example/wiki']);

  // The real ask, with a made-up name server. It makes no request: every address it is given is
  // refused first. Were one let through, the short time allowed would fail the test.
  const { lookup } = fakeLookup({ 'intranet.example': ['192.168.1.20'] });
  const asked = [];
  const ask = async (url) => {
    asked.push(url);
    if (url === 'https://public.example/paper') return { status: 200 };
    return askAddress(url, { lookup, timeout: 500 });
  };
  const result = await checkLinks({ content, today: TODAY, sources: {}, ask });
  assert.deepEqual(result, {
    kind: 'links',
    checkedAt: TODAY,
    asked: [],
    notes: [
      '5 addresses point inside a private network and were not asked. No page of a public website should link there.',
    ],
    counts: { addresses: 6, ok: 1, dead: 0, refused: 0, unreachable: 0, ignored: 0, notAsked: 5 },
    dead: [],
    unreachable: [],
    refusedHosts: [],
    notAsked: inside.map((url) => ({
      url,
      in:
        url === 'https://intranet.example/wiki'
          ? ['media/inside.yaml', 'resources/inside.yaml']
          : ['resources/inside.yaml'],
      reason: 'it points inside a private network',
    })),
  });
  // Not asked means not tried a second time either.
  assert.equal(asked.length, 6);
});

/**
 * A small site on this machine, for trying the real `ask`. `pages` says how each path answers;
 * a path it does not name answers 200. `seen` records every request as "METHOD /path".
 */
async function site(t, pages = {}) {
  const seen = [];
  const agents = new Set();
  const server = createServer((request, response) => {
    seen.push(`${request.method} ${request.url}`);
    agents.add(request.headers['user-agent']);
    (pages[request.url] ?? status(200))(request, response);
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const close = () => {
    server.closeAllConnections();
    return new Promise((closed) => server.close(closed));
  };
  t.after(close);
  const host = `127.0.0.1:${server.address().port}`;
  return { at: `http://${host}`, host, seen, agents, close };
}

/** A test that opens real connections may not hang when something is wrong: it fails. */
const LOCAL = { timeout: 30_000 };

/**
 * Lets the real ask reach the small site on this machine, which it refuses otherwise. Only the
 * number is let through: the same site under the name "localhost" stays refused.
 */
const HERE = { allow: (host) => host === '127.0.0.1' };

/** A page that answers every request with one status. */
const status =
  (code, headers = {}) =>
  (_request, response) =>
    response.writeHead(code, headers).end();
/** A page that sends the visitor on to another address. */
const moved = (to, code = 302) => status(code, { Location: to });
/**
 * Pages "/hop/1" to "/hop/<count>". Each sends the visitor one step down and the last step is to
 * the paper, so "/hop/6" is six redirects away from it.
 */
const hops = (count) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      `/hop/${i + 1}`,
      moved(i === 0 ? '/paper' : `/hop/${i}`),
    ]),
  );
/** The requests that asking "/hop/<from>" makes, down to "/hop/<to>". */
const hopsSeen = (from, to = 1) =>
  Array.from({ length: from - to + 1 }, (_, i) => `HEAD /hop/${from - i}`);
/** A page that answers HEAD one way and GET another. */
const headThenGet = (head, get) => (request, response) =>
  (request.method === 'HEAD' ? head : get)(request, response);
/** A page that cuts the connection without a word. */
const hangUp = (request) => request.socket.destroy();
/** A page that never answers. */
const silence = () => {};

test('the real ask: one HEAD request, under the name of the review', LOCAL, async (t) => {
  const { at, seen, agents } = await site(t);
  assert.deepEqual(await askAddress(`${at}/paper`, HERE), { status: 200 });
  assert.deepEqual(seen, ['HEAD /paper']);
  assert.deepEqual([...agents], [USER_AGENT]);
});

test('the real ask: a site that refuses HEAD is asked once more with GET', LOCAL, async (t) => {
  const refusals = [400, 403, 404, 405, 501];
  const { at, seen } = await site(t, {
    ...Object.fromEntries(
      refusals.map((code) => [`/${code}`, headThenGet(status(code), status(200))]),
    ),
    '/gone': status(404),
    '/busy': headThenGet(status(503), status(200)),
    '/slow-down': headThenGet(status(429), status(200)),
    '/robot-check': headThenGet(status(202), status(200)),
  });
  for (const code of refusals) {
    assert.deepEqual(
      await askAddress(`${at}/${code}`, HERE),
      { status: 200 },
      `HEAD answered ${code}`,
    );
  }
  assert.deepEqual(
    seen,
    refusals.flatMap((code) => [`HEAD /${code}`, `GET /${code}`]),
  );

  // A page that is really gone says so twice.
  seen.length = 0;
  assert.deepEqual(await askAddress(`${at}/gone`, HERE), { status: 404 });
  assert.deepEqual(seen, ['HEAD /gone', 'GET /gone']);

  // Any other answer to HEAD stands: a busy server, a rate limit and a robot check are not
  // pressed further.
  seen.length = 0;
  assert.deepEqual(await askAddress(`${at}/busy`, HERE), { status: 503 });
  assert.deepEqual(await askAddress(`${at}/slow-down`, HERE), { status: 429 });
  assert.deepEqual(await askAddress(`${at}/robot-check`, HERE), { status: 202 });
  assert.deepEqual(seen, ['HEAD /busy', 'HEAD /slow-down', 'HEAD /robot-check']);
});

test('the real ask: a HEAD request that fails is followed by one GET', LOCAL, async (t) => {
  const { at, seen, close } = await site(t, {
    '/no-head': headThenGet(hangUp, status(200)),
    '/no-one-home': hangUp,
    '/silent': silence,
  });
  assert.deepEqual(await askAddress(`${at}/no-head`, HERE), { status: 200 });
  assert.deepEqual(seen, ['HEAD /no-head', 'GET /no-head']);

  // When the GET fails too, that is the end of it: the error says what went wrong.
  seen.length = 0;
  await assert.rejects(askAddress(`${at}/no-one-home`, HERE), (error) => {
    assert.equal(error.cause?.code, 'UND_ERR_SOCKET');
    return true;
  });
  assert.deepEqual(seen, ['HEAD /no-one-home', 'GET /no-one-home']);

  // A site that never answers is given up on after the time allowed, for each request.
  seen.length = 0;
  const before = Date.now();
  await assert.rejects(askAddress(`${at}/silent`, { ...HERE, timeout: 150 }), {
    name: 'TimeoutError',
  });
  assert.ok(Date.now() - before < 5000);
  assert.deepEqual(seen, ['HEAD /silent', 'GET /silent']);

  // And so is one where nothing listens at all.
  await close();
  await assert.rejects(askAddress(`${at}/paper`, HERE), (error) => {
    assert.equal(error.cause?.code, 'ECONNREFUSED');
    return true;
  });
});

test('the real ask: a page is never read, however long it is', LOCAL, async (t) => {
  let sent = 0;
  let stopped;
  const hungUp = new Promise((resolve) => (stopped = resolve));
  const endless = (_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' });
    const pump = setInterval(() => {
      sent += 65_536;
      response.write('<p>'.padEnd(65_536, 'x'));
    }, 2);
    response.on('close', () => {
      clearInterval(pump);
      stopped();
    });
  };
  const { at, seen } = await site(t, { '/endless': headThenGet(status(405), endless) });
  assert.deepEqual(await askAddress(`${at}/endless`, HERE), { status: 200 });
  assert.deepEqual(seen, ['HEAD /endless', 'GET /endless']);
  // The connection is closed from this side at once, while the site is still sending. Left
  // alone, it would stay open until many megabytes had come.
  await hungUp;
  assert.ok(sent <= 1024 * 1024, `${sent} bytes were sent before the connection closed`);
});

test('the real ask: redirects are followed one step at a time, up to ten', LOCAL, async (t) => {
  const pages = {
    ...hops(11),
    // Each kind of redirect, one after the other.
    '/five': moved('/four', 301),
    '/four': moved('/three', 302),
    '/three': moved('/two', 303),
    '/two': moved('/one', 307),
    '/one': moved('/paper', 308),
    // The next address is read against the one that sent it.
    '/a/b/beside': moved('other'),
    '/a/b/above': moved('../c/paper?v=2'),
    '/a/b/root': moved('/paper'),
    // A redirect that names no address is an answer like any other.
    '/nowhere': status(302),
    '/unchanged': status(304),
    // Only the web is followed.
    '/to-ftp': moved('ftp://files.example/paper.pdf'),
    '/to-mail': moved('mailto:someone@example.org'),
    '/to-nonsense': moved('http://'),
    // A site that redirects GET only.
    '/get-moves': headThenGet(status(405), moved('/paper')),
    '/circle': moved('/circle'),
  };
  const { at, seen } = await site(t, pages);
  pages['/full'] = moved(`${at}/paper`);
  // An address that starts with "//" keeps the scheme and names the host anew.
  pages['/same-scheme'] = moved(`//${new URL(at).host}/paper`);

  assert.deepEqual(await askAddress(`${at}/five`, HERE), { status: 200 });
  assert.deepEqual(seen, [
    'HEAD /five',
    'HEAD /four',
    'HEAD /three',
    'HEAD /two',
    'HEAD /one',
    'HEAD /paper',
  ]);

  // Six redirects is what a DOI can take, and ten is the most that is followed.
  seen.length = 0;
  assert.deepEqual(await askAddress(`${at}/hop/6`, HERE), { status: 200 });
  assert.deepEqual(seen, [...hopsSeen(6), 'HEAD /paper']);
  seen.length = 0;
  assert.deepEqual(await askAddress(`${at}/hop/10`, HERE), { status: 200 });
  assert.deepEqual(seen, [...hopsSeen(10), 'HEAD /paper']);

  // An eleventh is one too many. The address is given up on, and not tried again with GET.
  seen.length = 0;
  await assert.rejects(askAddress(`${at}/hop/11`, HERE), { code: 'TOO_MANY_REDIRECTS' });
  assert.deepEqual(seen, hopsSeen(11));
  seen.length = 0;
  await assert.rejects(askAddress(`${at}/circle`, HERE), { code: 'TOO_MANY_REDIRECTS' });
  assert.deepEqual(seen, Array(11).fill('HEAD /circle'));

  // The limit can be set lower or higher.
  seen.length = 0;
  assert.deepEqual(await askAddress(`${at}/hop/2`, { ...HERE, maxRedirects: 2 }), { status: 200 });
  await assert.rejects(askAddress(`${at}/hop/3`, { ...HERE, maxRedirects: 2 }), {
    code: 'TOO_MANY_REDIRECTS',
  });
  assert.deepEqual(seen, [...hopsSeen(2), 'HEAD /paper', ...hopsSeen(3)]);
  assert.deepEqual(await askAddress(`${at}/hop/11`, { ...HERE, maxRedirects: 11 }), {
    status: 200,
  });

  seen.length = 0;
  assert.deepEqual(await askAddress(`${at}/a/b/beside`, HERE), { status: 200 });
  assert.deepEqual(await askAddress(`${at}/a/b/above`, HERE), { status: 200 });
  assert.deepEqual(await askAddress(`${at}/a/b/root`, HERE), { status: 200 });
  assert.deepEqual(await askAddress(`${at}/full`, HERE), { status: 200 });
  assert.deepEqual(await askAddress(`${at}/same-scheme`, HERE), { status: 200 });
  assert.deepEqual(seen, [
    'HEAD /a/b/beside',
    'HEAD /a/b/other',
    'HEAD /a/b/above',
    'HEAD /a/c/paper?v=2',
    'HEAD /a/b/root',
    'HEAD /paper',
    'HEAD /full',
    'HEAD /paper',
    'HEAD /same-scheme',
    'HEAD /paper',
  ]);

  seen.length = 0;
  assert.deepEqual(await askAddress(`${at}/nowhere`, HERE), { status: 302 });
  assert.deepEqual(await askAddress(`${at}/unchanged`, HERE), { status: 304 });
  assert.deepEqual(seen, ['HEAD /nowhere', 'HEAD /unchanged']);

  seen.length = 0;
  for (const path of ['/to-ftp', '/to-mail', '/to-nonsense']) {
    await assert.rejects(askAddress(`${at}${path}`, HERE), { code: 'REDIRECT_ELSEWHERE' }, path);
  }
  assert.deepEqual(seen, ['HEAD /to-ftp', 'HEAD /to-mail', 'HEAD /to-nonsense']);

  seen.length = 0;
  assert.deepEqual(await askAddress(`${at}/get-moves`, HERE), { status: 200 });
  assert.deepEqual(seen, ['HEAD /get-moves', 'GET /get-moves', 'GET /paper']);
});

test(
  'the real ask: an address inside a private network is refused before any request',
  LOCAL,
  async (t) => {
    const { at, seen } = await site(t);
    const port = new URL(at).port;

    // The small site is on this machine. Without the test's own exception, it is never reached.
    await assert.rejects(askAddress(`${at}/paper`), { code: 'PRIVATE_ADDRESS' });
    await assert.rejects(askAddress(`http://localhost:${port}/paper`), { code: 'PRIVATE_ADDRESS' });
    await assert.rejects(askAddress(`http://localhost:${port}/paper`, HERE), {
      code: 'PRIVATE_ADDRESS',
    });
    await assert.rejects(askAddress(`http://[::ffff:127.0.0.1]:${port}/paper`, HERE), {
      code: 'PRIVATE_ADDRESS',
    });
    await assert.rejects(askAddress(`http://2130706433:${port}/paper`), {
      code: 'PRIVATE_ADDRESS',
    });
    assert.deepEqual(seen, []);

    // A name that resolves to a private number is refused, and looked up only once: no GET follows.
    const { lookup, looked } = fakeLookup({ 'intranet.example': ['192.168.1.20'] });
    await assert.rejects(askAddress('https://intranet.example/wiki', { lookup }), {
      code: 'PRIVATE_ADDRESS',
    });
    assert.deepEqual(looked, ['intranet.example']);

    // A name that does not resolve fails as it always did, after the HEAD and the GET.
    looked.length = 0;
    await assert.rejects(askAddress('https://nowhere.example/', { lookup }), { code: 'ENOTFOUND' });
    assert.deepEqual(looked, ['nowhere.example', 'nowhere.example']);

    // A name server that never answers does not outlast the time the request is allowed.
    const before = Date.now();
    await assert.rejects(
      askAddress('https://slow-names.example/', {
        lookup: () => new Promise(() => {}),
        timeout: 100,
      }),
      { name: 'TimeoutError' },
    );
    assert.ok(Date.now() - before < 5000);
  },
);

test('the real ask: a redirect into a private network is not followed', LOCAL, async (t) => {
  const pages = {
    '/to-number': moved('http://10.0.0.5/admin'),
    '/to-keys': moved('http://169.254.169.254/latest/meta-data/'),
    '/to-name': moved('https://intranet.example/wiki'),
    '/first': moved('/second'),
    '/second': moved('http://[fd00::20]/'),
    '/get-only': headThenGet(status(405), moved('http://192.168.0.1/')),
  };
  const { at, seen } = await site(t, pages);
  // The same small site under its name, which the test's exception does not cover.
  pages['/to-this-machine'] = moved(`http://localhost:${new URL(at).port}/secret`);

  const { lookup, looked } = fakeLookup({ 'intranet.example': ['192.168.1.20'] });
  const options = { ...HERE, lookup };
  for (const path of ['/to-number', '/to-keys', '/to-name', '/first', '/to-this-machine']) {
    await assert.rejects(askAddress(`${at}${path}`, options), { code: 'PRIVATE_REDIRECT' }, path);
  }
  await assert.rejects(askAddress(`${at}/get-only`, options), { code: 'PRIVATE_REDIRECT' });
  // Each address was asked with HEAD alone, and the page behind the redirect never was.
  assert.deepEqual(seen, [
    'HEAD /to-number',
    'HEAD /to-keys',
    'HEAD /to-name',
    'HEAD /first',
    'HEAD /second',
    'HEAD /to-this-machine',
    'HEAD /get-only',
    'GET /get-only',
  ]);
  assert.deepEqual(looked, ['intranet.example']);
});

test('with no ask given, the check asks for real and sorts what it hears', LOCAL, async (t) => {
  const { at, host, seen } = await site(t, {
    '/gone': status(404),
    '/wall': status(403),
    '/robot-check': status(202),
    '/busy': status(503),
    '/no-head': headThenGet(status(405), status(200)),
    '/moved': moved('/paper'),
    '/to-private': moved('http://10.0.0.5/admin'),
  });
  const nobody = await site(t);
  await nobody.close();
  const byName = `http://localhost:${new URL(at).port}/paper`;

  const { content } = await emptyWorkspace(t);
  await entryWith(content, 'resources/local.yaml', [
    `${at}/paper`,
    `${at}/gone`,
    `${at}/wall`,
    `${at}/robot-check`,
    `${at}/busy`,
    `${at}/no-head`,
    `${at}/moved`,
    `${at}/to-private`,
    `${nobody.at}/paper`,
    byName,
  ]);
  await entryWith(content, 'publications/local.yaml', [`${at}/gone`, `${at}/busy`]);

  const result = await checkLinks({
    content,
    today: TODAY,
    sources: { timeoutSeconds: 5 },
    ...HERE,
  });
  const both = ['publications/local.yaml', 'resources/local.yaml'];
  const one = ['resources/local.yaml'];
  assert.deepEqual(result, {
    kind: 'links',
    checkedAt: TODAY,
    asked: [],
    notes: [
      'One address points inside a private network and was not asked. No page of a public website should link there.',
    ],
    counts: { addresses: 10, ok: 3, dead: 1, refused: 2, unreachable: 3, ignored: 0, notAsked: 1 },
    dead: [{ url: `${at}/gone`, status: 404, in: both }],
    unreachable: [
      { url: `${at}/busy`, reason: 'the server answered 503', in: both },
      {
        url: `${at}/to-private`,
        reason: 'it redirects to an address inside a private network',
        in: one,
      },
      { url: `${nobody.at}/paper`, reason: 'the connection was refused', in: one },
    ].toSorted((a, b) => (a.url < b.url ? -1 : 1)),
    refusedHosts: [{ host, count: 2 }],
    notAsked: [{ url: byName, in: one, reason: 'it points inside a private network' }],
  });
  // What could not be reached was asked a second time, and every other page once.
  assert.deepEqual(seen.toSorted(), [
    'GET /gone',
    'GET /no-head',
    'GET /wall',
    'HEAD /busy',
    'HEAD /busy',
    'HEAD /gone',
    'HEAD /moved',
    'HEAD /no-head',
    'HEAD /paper',
    'HEAD /paper',
    'HEAD /robot-check',
    'HEAD /to-private',
    'HEAD /to-private',
    'HEAD /wall',
  ]);
});

test(
  'the number of redirects followed is a setting, ten when it is not given',
  LOCAL,
  async (t) => {
    const { at, seen } = await site(t, hops(11));
    const { content } = await emptyWorkspace(t);
    const addresses = [3, 4, 6, 11].map((count) => `${at}/hop/${count}`);
    await entryWith(content, 'publications/moved.yaml', addresses);
    const said = ['publications/moved.yaml'];

    // A chain of six is followed to its paper. A chain of eleven is reported.
    const usual = await checkLinks({ content, today: TODAY, sources: {}, ...HERE });
    assert.deepEqual(usual.counts, {
      addresses: 4,
      ok: 3,
      dead: 0,
      refused: 0,
      unreachable: 1,
      ignored: 0,
      notAsked: 0,
    });
    assert.deepEqual(usual.unreachable, [
      { url: `${at}/hop/11`, reason: 'it redirects more than 10 times', in: said },
    ]);
    // The long chain was walked twice, eleven requests each time, and never reached the paper.
    assert.equal(seen.filter((request) => request === 'HEAD /hop/11').length, 2);
    assert.equal(seen.filter((request) => request === 'HEAD /paper').length, 3);

    const strict = await checkLinks({
      content,
      today: TODAY,
      sources: { maxRedirects: 3 },
      ...HERE,
    });
    assert.equal(strict.counts.ok, 1);
    assert.deepEqual(
      strict.unreachable,
      [4, 6, 11]
        .map((count) => ({
          url: `${at}/hop/${count}`,
          reason: 'it redirects more than 3 times',
          in: said,
        }))
        .toSorted((a, b) => (a.url < b.url ? -1 : 1)),
    );
  },
);

test(
  'the command line asks no address on this machine, writes the result and says so',
  LOCAL,
  async (t) => {
    // The command line has no exception for tests: the small site here is a private address to it.
    const { at, seen } = await site(t);
    const { root, content } = await emptyWorkspace(t);
    await entryWith(content, 'media/local.yaml', [`${at}/talk`]);
    const out = join(root, 'results', 'links.json');

    const run = promisify(execFile);
    const { stdout } = await run(process.execPath, [
      SCRIPT,
      '--content',
      content,
      '--out',
      out,
      '--today',
      TODAY,
    ]);
    const note =
      'One address points inside a private network and was not asked. No page of a public website should link there.';
    assert.equal(
      stdout,
      [
        'Links: asked 0 of 1 address. 0 ok, 0 dead, 0 refused, 0 unreachable.',
        `- not asked: ${at}/talk (it points inside a private network)`,
        `Note: ${note}`,
        '',
      ].join('\n'),
    );
    assert.deepEqual(seen, []);

    assert.deepEqual(JSON.parse(await readFile(out, 'utf8')), {
      kind: 'links',
      checkedAt: TODAY,
      asked: [],
      notes: [note],
      counts: { addresses: 1, ok: 0, dead: 0, refused: 0, unreachable: 0, ignored: 0, notAsked: 1 },
      dead: [],
      unreachable: [],
      refusedHosts: [],
      notAsked: [
        {
          url: `${at}/talk`,
          in: ['media/local.yaml'],
          reason: 'it points inside a private network',
        },
      ],
    });

    // Without a place to write to, it explains itself and does nothing.
    await assert.rejects(run(process.execPath, [SCRIPT, '--content', content]), (error) => {
      assert.equal(error.code, 2);
      assert.match(error.stderr, /^Usage: node scripts\/review\/links\.mjs --content/);
      return true;
    });
  },
);
