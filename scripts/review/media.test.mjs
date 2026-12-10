/**
 * Tests of the media finder: which items of a feed it reports as new, and what it does with a
 * feed that fails, with an answer that is not a feed, and with hostile text. Then how it reads a
 * site's robots.txt, and that it never asks a feed which that file closes to robots.
 *
 * Nothing here touches the network. Each test hands the finder its own answers, most of them
 * saved from the real feeds and the real robots.txt files, and trimmed to a few items or lines
 * (scripts/review/fixtures/media).
 * Run with `node --test scripts/review/media.test.mjs`.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { stringify } from 'yaml';
import { findMedia, robotsAllow, robotsRules } from './media.mjs';

const FIXTURES = new URL('./fixtures/media/', import.meta.url);

/** A response saved from a real feed, or written by hand to be hostile. */
const saved = (name) => readFile(new URL(name, FIXTURES), 'utf8');

/* The feeds the tests name. None is ever asked: every test answers them itself. */
const MEDIUM = 'https://medium.com/feed/@jasoncorso';
const ROBOTICS = 'https://robotics.umich.edu/rss.xml';
const MIDAS = 'https://midas.umich.edu/feed/';
const VOXEL51 = 'https://www.youtube.com/feeds/videos.xml?channel_id=UC9GWqiVDwPdQrW70_v4VtlQ';
const CHANNEL = 'https://www.youtube.com/feeds/videos.xml?channel_id=UCBz9ZuNBEvTBZOn7p04fRMg';
const NEWS = 'https://news.example.edu/feed/';

/* The robots.txt of the sites those feeds are on. A site has one only when a test gives it one. */
const ROBOTS = {
  medium: 'https://medium.com/robots.txt',
  youtube: 'https://www.youtube.com/robots.txt',
  robotics: 'https://robotics.umich.edu/robots.txt',
  umichNews: 'https://news.umich.edu/robots.txt',
  example: 'https://news.example.edu/robots.txt',
};

const essays = { outlet: 'Jason Corso on Medium', kind: 'essay', url: MEDIUM, match: 'all' };
const channel = { outlet: 'Jason Corso on YouTube', kind: 'video', url: CHANNEL, match: 'all' };
const voxel51 = { outlet: 'Voxel51', kind: 'video', url: VOXEL51, match: 'Corso' };
const robotics = { outlet: 'Michigan Robotics News', kind: 'press', url: ROBOTICS, match: 'Corso' };
const news = { outlet: 'Example News', kind: 'press', url: NEWS, match: 'Corso' };

/** A content folder whose Media page lists these items, and nothing else. */
async function siteWith(t, items = []) {
  const root = await mkdtemp(join(tmpdir(), 'review-media-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'media'));
  for (const [index, item] of items.entries()) {
    const entry = { kind: 'essay', outlet: 'Somewhere', ...item };
    await writeFile(join(root, 'media', `item-${index + 1}.yaml`), stringify(entry));
  }
  return root;
}

/**
 * The error of a site that answers with a status that says no, as the shared `getText` throws
 * it: the status is on the error. A site that fails (5xx) is an error without one.
 */
const refusal = (url, status) =>
  Object.assign(new Error(`${new URL(url).host} answered ${status}`), { status, final: true });

/**
 * A stand-in for the network: it answers each address with the text given for it, throws the
 * error given for it, and answers "not found" for an address it was given nothing for. So a site
 * that a test gives no robots.txt has none, and all of it may be read. It keeps what it was
 * asked in `calls`.
 */
function answering(answers) {
  const calls = [];
  const get = async (url, options) => {
    calls.push({ url, options });
    const answer = answers[url];
    if (answer === undefined) throw refusal(url, 404);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return Object.assign(get, { calls });
}

/**
 * A small RSS feed made of these items, for the cases no saved feed has. Each field is put in
 * as it is given, so a test can write markup and entities exactly as a feed would.
 */
function rss(items) {
  const body = items
    .map(
      ({ title = '', link = '', date = '', creator = '', description = '' }) =>
        `<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate><dc:creator>${creator}</dc:creator><description>${description}</description></item>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>Example News</title>\n${body}\n</channel></rss>\n`;
}

/** What one feed, answered with one text, is found to hold. */
async function find(t, feed, answer, { today = '2026-12-10', site = [], ...settings } = {}) {
  return findMedia({
    content: await siteWith(t, site),
    today,
    sources: { feeds: [feed], ...settings },
    get: answering({ [feed.url]: answer }),
  });
}

const titles = (result) => result.found.map(({ title }) => title);

/** Whether a robots.txt lets a robot read a path: this robot, when no other is named. */
const lets = (file, path, robot) => robotsAllow(robotsRules(file, robot), path);

/** A robots.txt with one group, for every robot, made of these rules. */
const forAll = (rules) => `User-agent: *\n${rules.join('\n')}\n`;

test('new essays are reported newest first, each with a clean address and a plain excerpt', async (t) => {
  const get = answering({ [MEDIUM]: await saved('medium.xml') });
  const result = await findMedia({
    content: await siteWith(t),
    today: '2026-07-20',
    sources: { feeds: [essays], outletsBySite: { 'blog.startupstash.com': 'Startup Stash' } },
    get,
  });
  assert.deepEqual(result, {
    kind: 'media',
    checkedAt: '2026-07-20',
    asked: ['Jason Corso on Medium'],
    notes: [],
    found: [
      {
        title: 'The Great Data Delusion',
        kind: 'essay',
        outlet: 'Jason Corso on Medium',
        date: '2026-07-08',
        url: 'https://medium.com/@jasoncorso/the-great-data-delusion-3ea55677d723',
        excerpt:
          'Why More Data Is No Longer the Simple Answer to Better AI; and What Actually Replaces It Why More Data Is No Longer the Simple Answer to Better AI; and What Actually Replaces It (Gemini Created) Back when we were first spinning up early deep networks in our labs, the mantra was data.',
        feed: MEDIUM,
      },
      {
        title: 'Constructive Confrontation: The Language of Trust in Startups',
        kind: 'essay',
        // The essay came in his own feed, and its address is on another site, which has a name.
        outlet: 'Startup Stash',
        date: '2026-05-13',
        url: 'https://blog.startupstash.com/constructive-confrontation-f697fd67dd9d',
        excerpt:
          'TAF Series #17: Tales from an operator \u2014 decision-making best practices How Technical Academic Founders Can Navigate Decision-Making Under Uncertainty Using Constructive Confrontation When we were initially getting started with FiftyOne, we argued a lot.',
        feed: MEDIUM,
      },
      {
        title: 'Measure What Matters \u2014 A Lesson in Scaling Focus',
        kind: 'essay',
        outlet: 'Jason Corso on Medium',
        date: '2026-05-06',
        url: 'https://medium.com/@jasoncorso/taf16-measure-62f3b4e8984f',
        excerpt:
          'TAF Series #16: A Practical Review of John Doerr\u2019s \u201cMeasure What Matters\u201d Why OKRs can be a trap for early-stage startups and how to find your North Star. As an academic, I often look to books and articles to provide guidance.',
        feed: MEDIUM,
      },
    ],
    counts: { feeds: 1, answered: 1, notAllowed: 0, items: 3, onSite: 0, found: 3 },
  });
  // The site's robots.txt is asked first, and then the feed: each once, with a timeout and a
  // small number of retries.
  assert.deepEqual(get.calls, [
    { url: ROBOTS.medium, options: { timeout: 15_000, retries: 1 } },
    { url: MEDIUM, options: { timeout: 15_000, retries: 1 } },
  ]);
});

test('an item the site lists is not reported again: by address, by video id, or by title', async (t) => {
  const site = [
    // The same address, written another way: scheme, "www.", a slash at the end, a query string.
    {
      title: 'An essay under other words',
      url: 'http://www.medium.com/@jasoncorso/the-great-data-delusion-3ea55677d723/?ref=home',
    },
    // The same title, with a hyphen where the feed has a long dash, at another address.
    {
      title: 'Measure What Matters - A Lesson in Scaling Focus',
      url: 'https://www.linkedin.com/pulse/measure-what-matters',
    },
    // The same video, by the id in a short address, and by the id the entry states.
    { title: 'A seminar at Penn', kind: 'video', url: 'https://youtu.be/Ck3ma6L4lug?t=90' },
    {
      title: 'A leg scan, guided',
      kind: 'video',
      url: 'https://example.com/elsewhere',
      youtubeId: 'qL46iG-To-I',
    },
  ];
  const result = await findMedia({
    content: await siteWith(t, site),
    today: '2026-07-20',
    sources: { months: 24, feeds: [essays, channel] },
    get: answering({
      [MEDIUM]: await saved('medium.xml'),
      [CHANNEL]: await saved('jason-corso-videos.xml'),
    }),
  });
  assert.deepEqual(titles(result), [
    'Constructive Confrontation: The Language of Trust in Startups',
    'VIGIL AI in Rural Healthcare Outreach Project --- Nov 2025 Intelligent Task Guidance',
  ]);
  assert.deepEqual(result.counts, {
    feeds: 2,
    answered: 2,
    notAllowed: 0,
    items: 6,
    onSite: 4,
    found: 2,
  });
  assert.deepEqual(result.asked, ['Jason Corso on Medium', 'Jason Corso on YouTube']);
});

test('a feed filtered by a word reports only the items that mention it', async (t) => {
  const result = await findMedia({
    content: await siteWith(t),
    today: '2026-12-10',
    sources: { months: 12, feeds: [voxel51, robotics] },
    get: answering({
      [VOXEL51]: await saved('voxel51-videos.xml'),
      [ROBOTICS]: await saved('robotics-news.xml'),
    }),
  });
  // Each feed has an item of the same months that does not name him, and it is not here.
  assert.equal(result.found.length, 2);
  const [video, story] = result.found;
  assert.deepEqual(
    { ...video, excerpt: '' },
    {
      title: 'Voxel51 x Nebius Physical AI Roadshow: 2026 Recap',
      kind: 'video',
      outlet: 'Voxel51',
      date: '2026-11-17',
      url: 'https://www.youtube.com/watch?v=kwRKQKKe9m0',
      youtubeId: 'kwRKQKKe9m0',
      excerpt: '',
      feed: VOXEL51,
    },
  );
  assert.match(video.excerpt, /^Voxel51 x Nebius Physical AI Roadshow 2026 recap: hands-on/);
  assert.match(video.excerpt, /Jason Corso explains why robotics data is so expensive/);
  assert.deepEqual(story, {
    title: 'Jason Corso named Toyota Professor of Artificial Intelligence',
    kind: 'press',
    outlet: 'Michigan Robotics News',
    date: '2026-01-30',
    url: 'https://robotics.umich.edu/news/2026/jason-corso-named-toyota-professor-of-artificial-intelligence/',
    excerpt:
      'Jason Corso is recognized for his contributions to computer vision, multimodal learning, and AI for societal impact with this professorship.',
    feed: ROBOTICS,
  });
  assert.deepEqual(result.counts, {
    feeds: 2,
    answered: 2,
    notAllowed: 0,
    items: 2,
    onSite: 0,
    found: 2,
  });
});

test('the word is matched whole, in any case, and in the name of the author', async (t) => {
  const item = (day, title, more = {}) => ({
    title,
    link: `https://news.example.edu/2026/11/${day}/`,
    date: `${day} Nov 2026 09:00:00 +0000`,
    ...more,
  });
  const feed = rss([
    item('02', 'A visit to Corsolini Hall'),
    item('03', 'CORSO SPEAKS'),
    item('04', 'On teaching with AI', { creator: 'Jason J. Corso' }),
    item('05', 'Robots at work', { description: 'With comments from Prof. Corso&#8217;s group.' }),
    item('06', 'Elcorso opens downtown', { description: 'A restaurant, not a professor.' }),
    item('07', 'Nothing about him at all'),
  ]);
  const result = await find(t, news, feed);
  assert.deepEqual(titles(result), ['Robots at work', 'On teaching with AI', 'CORSO SPEAKS']);
});

test('only items dated inside the window are reported', async (t) => {
  const medium = await saved('medium.xml');
  const from = async (today, settings = {}) =>
    titles(await find(t, essays, medium, { today, ...settings }));

  // Six months back from 10 December is 10 June. The essays of May are too old.
  assert.deepEqual(await from('2026-12-10'), ['The Great Data Delusion']);
  // The first day of the window is inside it.
  assert.deepEqual(await from('2026-11-13'), [
    'The Great Data Delusion',
    'Constructive Confrontation: The Language of Trust in Startups',
  ]);
  // An item dated after today waits for a later month.
  assert.deepEqual(await from('2026-06-01'), [
    'Constructive Confrontation: The Language of Trust in Startups',
    'Measure What Matters \u2014 A Lesson in Scaling Focus',
  ]);
  // The number of months is a setting.
  assert.deepEqual(await from('2026-12-10', { months: 1 }), []);
  assert.equal((await from('2026-12-10', { months: 8 })).length, 3);

  // Six months before the 31st of August is the last day of February.
  const winter = rss([
    {
      title: 'Inside',
      link: 'https://news.example.edu/in/',
      date: 'Sat, 28 Feb 2026 08:00:00 GMT',
    },
    {
      title: 'Outside',
      link: 'https://news.example.edu/out/',
      date: 'Fri, 27 Feb 2026 08:00:00 GMT',
    },
  ]);
  const result = await find(t, { ...news, match: 'all' }, winter, { today: '2026-08-31' });
  assert.deepEqual(titles(result), ['Inside']);
});

test('tracking parameters are removed from an address, and nothing else is', async (t) => {
  const midas = { outlet: 'MIDAS', kind: 'press', url: MIDAS, match: 'all' };
  const result = await find(t, midas, await saved('midas-news.xml'));
  assert.deepEqual(
    result.found.map(({ title, url, excerpt }) => ({ title, url, excerpt })),
    [
      {
        title: 'U-M conference weighs promise and risks of AI in mental health care',
        url: 'https://midas.umich.edu/u-m-conference-weighs-promise-and-risks-of-ai-in-mental-health-care/',
        excerpt:
          'ANN ARBOR, Mich. \u2014 As more Americans turn to artificial intelligence for emotional support, the University of Michigan brought researchers, clinicians and neighbors together Oct. 5 to ask: What is AI doing to mental health, and what should ... Read more',
      },
      {
        // This feed writes its parameters after the "#" of the address, and has no text.
        title:
          'MIDAS AI DIGEST: AI Sandbox Kiosks | AI Agents Biological Discovery | Vision AI Models | More',
        url: 'https://mailchi.mp/umich/midas-ai-digest-ai-sandbox-kiosks-ai-agents-biological-discovery-vision-ai-models-more#asenha_ep',
        excerpt: '',
      },
    ],
  );

  const day = 'Mon, 02 Nov 2026 09:00:00 +0000';
  const feed = rss([
    {
      title: 'Parameters that say which page are kept',
      link: 'https://news.example.edu/story?id=7&amp;utm_campaign=x&amp;source=rss-abc&amp;source2=keep#part-2',
      date: day,
    },
    {
      title: 'An address with nothing to remove stays as it was written',
      link: 'https://news.example.edu/a%20b/?q=x%20y&amp;source=search',
      date: day,
    },
  ]);
  const plain = await find(t, { ...news, match: 'all' }, feed);
  assert.deepEqual(
    plain.found.map(({ url }) => url),
    [
      'https://news.example.edu/story?id=7&source2=keep#part-2',
      'https://news.example.edu/a%20b/?q=x%20y&source=search',
    ],
  );
  // The list of parameters is a setting.
  const other = await find(t, { ...news, match: 'all' }, feed, { tracking: ['id', 'q'] });
  assert.deepEqual(
    other.found.map(({ url }) => url),
    [
      'https://news.example.edu/story?utm_campaign=x&source=rss-abc&source2=keep#part-2',
      'https://news.example.edu/a%20b/?source=search',
    ],
  );
});

test('markup, scripts and hidden text in a feed come out as plain text', async (t) => {
  const result = await find(t, { ...news, outlet: 'Hostile News' }, await saved('hostile.xml'));
  assert.deepEqual(result.found, [
    {
      // The item that its description tried to slip in, with an address elsewhere, is only text.
      title: 'Corso and a feed inside a feed',
      kind: 'press',
      outlet: 'Hostile News',
      date: '2026-11-04',
      url: 'https://news.example.edu/2026/11/a-feed-inside-a-feed/',
      excerpt:
        'Real text. Injected Corso item https://evil.example/injected Thu, 05 Nov 2026 09:00:00 +0000 Injected.',
      feed: NEWS,
    },
    {
      // Tags are gone whether written plainly, as entities, as entities twice, or split in two.
      // The script, the style and the comment are gone with what they held.
      title: 'Corso on robots & safety script evil() /script',
      kind: 'press',
      outlet: 'Hostile News',
      // The day is the one the feed writes (23:30 at -0500), not the day it was in London.
      date: '2026-11-02',
      url: 'https://news.example.edu/2026/11/corso-on-robots/?page=2',
      // An entity that names no character stays as it was written ("&constructor;", and a
      // number too long to be one). A number that no character has ("&#0;") is dropped.
      excerpt:
        'A talk by Jason Corso. It was well attended & recorded. &constructor; &toString; &#99999999;',
      feed: NEWS,
    },
  ]);
  for (const item of result.found) {
    for (const value of Object.values(item)) assert.doesNotMatch(value, /[<>\u200b\u202e]/);
  }
  // An address that runs code, one that hides its real host, and a date that does not exist.
  assert.deepEqual(result.notes, [
    `Left out of the feed of Hostile News (${NEWS}): 3 matching items with no title, date or web address that could be used.`,
  ]);
  assert.deepEqual(result.counts, {
    feeds: 1,
    answered: 1,
    notAllowed: 0,
    items: 2,
    onSite: 0,
    found: 2,
  });
});

// The time allowed is far more than the search needs, and far less than a reader that tries every
// opener against the whole text would take.
test(
  'a very long field is cut, and a wall of broken markup does not stall the search',
  { timeout: 20_000 },
  async (t) => {
    const day = 'Mon, 02 Nov 2026 09:00:00 +0000';
    const item = (number, more) => ({
      title: `Corso, item ${number}`,
      link: `https://news.example.edu/${number}/`,
      date: day,
      ...more,
    });
    const feed = rss([
      item(1, { title: `Corso ${'and more '.repeat(20_000)}` }),
      item(2, { description: 'Lorem ipsum dolor sit amet. '.repeat(5_000) }),
      item(3, { description: '&lt;'.repeat(45_000) }),
      item(4, { description: '&lt;a href='.repeat(15_000) }),
      item(5, { description: '&lt;script&gt;'.repeat(12_000) }),
      item(6, { description: '&amp;'.repeat(30_000) }),
      item(7, { description: `Seen. ${'\u{1F600}'.repeat(1_000)}` }),
    ]);
    const { found } = await find(t, news, feed);
    assert.equal(found.length, 7);
    const [long, wordy, ...walls] = found;
    assert.equal(long.title.length <= 300, true);
    assert.match(long.title, /^Corso and more and more .* and more\.\.\.$/);
    assert.equal(wordy.excerpt.length <= 800, true);
    // The cut falls between two words.
    assert.match(
      wordy.excerpt,
      /^Lorem ipsum dolor sit amet\. .* (Lorem|ipsum|dolor|sit|amet\.)\.\.\.$/,
    );
    assert.deepEqual(
      walls.map(({ excerpt }) => excerpt.slice(0, 12)),
      ['', '', '', '&&&&&&&&&&&&', 'Seen. \u{1F600}\u{1F600}\u{1F600}'],
    );
    for (const { excerpt } of walls) assert.equal(excerpt.length <= 800, true);
    // A cut never leaves half of a character that takes two units.
    assert.doesNotMatch(walls[4].excerpt, /[\ud800-\udbff](?![\udc00-\udfff])/);

    // A response that opens half a million items, or sections, and closes none.
    for (const opener of ['<item>', '<entry>', '<![CDATA[', '<!--']) {
      const endless = `<rss version="2.0"><channel>${opener.repeat(500_000)}`;
      const result = await find(t, news, endless);
      assert.deepEqual(result.found, []);
      assert.deepEqual(result.notes, [
        `The feed of Example News (${NEWS}) answered with no items.`,
      ]);
    }

    // A response far longer than any feed: its first part is read, and a note says so.
    const endless = `${feed.replace('</channel></rss>', '')}${'<item><title>x</title></item>\n'.repeat(200_000)}`;
    const result = await find(t, news, endless);
    assert.equal(result.found.length, 7);
    assert.deepEqual(result.notes.slice(0, 1), [
      `The feed of Example News (${NEWS}) is longer than this search reads. Only its first 500 items were read.`,
    ]);
  },
);

test('no more than the limit is listed, and a note says how many there were', async (t) => {
  const items = Array.from({ length: 35 }, (_, index) => {
    const day = String(index + 1).padStart(2, '0');
    return {
      title: `Corso, talk ${index + 1}`,
      link: `https://news.example.edu/2026/10/talk-${index + 1}/`,
      // Thirty-one days of October, then four of November.
      date: index < 31 ? `${day} Oct 2026 12:00:00 GMT` : `0${index - 30} Nov 2026 12:00:00 GMT`,
    };
  });
  const result = await find(t, news, rss(items));
  assert.equal(result.found.length, 30);
  assert.equal(result.found[0].title, 'Corso, talk 35');
  assert.equal(result.found[29].title, 'Corso, talk 6');
  assert.deepEqual(result.counts, {
    feeds: 1,
    answered: 1,
    notAllowed: 0,
    items: 35,
    onSite: 0,
    found: 30,
  });
  assert.equal(result.notes[0], '35 new items were found. Only the newest 30 are listed.');

  const fewer = await find(t, news, rss(items), { limit: 2 });
  assert.deepEqual(titles(fewer), ['Corso, talk 35', 'Corso, talk 34']);
});

test('a feed that fails is named in the notes, and the other feeds are still read', async (t) => {
  const blog = {
    outlet: 'Voxel51 blog',
    kind: 'essay',
    url: 'https://voxel51.com/blog/rss.xml',
    match: 'Corso',
  };
  const result = await findMedia({
    content: await siteWith(t),
    today: '2026-07-20',
    sources: { feeds: [blog, robotics, essays] },
    get: answering({
      // Nothing is given for the blog, so it answers "not found".
      [ROBOTICS]: new Error('robotics.umich.edu did not answer in time'),
      [MEDIUM]: await saved('medium.xml'),
    }),
  });
  assert.deepEqual(result.asked, ['Jason Corso on Medium']);
  assert.deepEqual(result.counts, {
    feeds: 3,
    answered: 1,
    notAllowed: 0,
    items: 3,
    onSite: 0,
    found: 3,
  });
  assert.deepEqual(result.notes.slice(0, 2), [
    'The feed of Voxel51 blog (https://voxel51.com/blog/rss.xml) did not answer: voxel51.com answered 404.',
    `The feed of Michigan Robotics News (${ROBOTICS}) did not answer: robotics.umich.edu did not answer in time.`,
  ]);

  // When every feed fails, the answer is still a whole result, with nothing found.
  const nothing = await findMedia({
    content: await siteWith(t),
    today: '2026-07-20',
    sources: { feeds: [blog, robotics] },
    get: async (url) => {
      if (url.endsWith('/robots.txt')) throw refusal(url, 404);
      throw new TypeError(
        `fetch failed\n    at a line of a stack that no one needs\n${'x'.repeat(900)}`,
      );
    },
  });
  assert.deepEqual(
    { ...nothing, notes: [] },
    {
      kind: 'media',
      checkedAt: '2026-07-20',
      asked: [],
      notes: [],
      found: [],
      counts: { feeds: 2, answered: 0, notAllowed: 0, items: 0, onSite: 0, found: 0 },
    },
  );
  assert.equal(nothing.notes.length, 2);
  for (const note of nothing.notes) assert.equal(note.length < 300, true);
});

test('an answer that is not a feed is named, whatever it is', async (t) => {
  const page = await find(t, voxel51, await saved('not-a-feed.html'));
  assert.deepEqual(page.notes, [
    `The address for Voxel51 (${VOXEL51}) answered with a web page, not a feed.`,
  ]);
  assert.deepEqual(page.asked, []);
  assert.deepEqual(page.counts, {
    feeds: 1,
    answered: 0,
    notAllowed: 0,
    items: 0,
    onSite: 0,
    found: 0,
  });

  const json = await find(t, voxel51, '{"error":"<rss> is not served here"}');
  assert.deepEqual(json.notes, [
    `The address for Voxel51 (${VOXEL51}) answered with text that is not a feed.`,
  ]);
  const blank = await find(t, voxel51, ' \n');
  assert.deepEqual(blank.notes, [`The address for Voxel51 (${VOXEL51}) answered with nothing.`]);
});

test('a feed with no items is an answer, and is said to be empty', async (t) => {
  const ece = {
    outlet: 'Michigan ECE News',
    kind: 'press',
    url: 'https://ece.engin.umich.edu/feed/',
    match: 'Corso',
  };
  const result = await find(t, ece, await saved('empty.xml'));
  assert.deepEqual(result, {
    kind: 'media',
    checkedAt: '2026-12-10',
    asked: ['Michigan ECE News'],
    notes: [
      'The feed of Michigan ECE News (https://ece.engin.umich.edu/feed/) answered with no items.',
    ],
    found: [],
    counts: { feeds: 1, answered: 1, notAllowed: 0, items: 0, onSite: 0, found: 0 },
  });
});

test('one story in two feeds is reported once, under the name the site has for its address', async (t) => {
  const copy = { ...robotics, outlet: 'A second copy', url: 'https://robotics.umich.edu/copy.xml' };
  const result = await findMedia({
    content: await siteWith(t),
    today: '2026-12-10',
    sources: {
      feeds: [
        { ...robotics, match: 'robotic' },
        { ...copy, match: 'robotic' },
      ],
      outletsBySite: { 'news.engin.umich.edu': 'Michigan Engineering News' },
    },
    get: answering({
      [ROBOTICS]: await saved('robotics-news.xml'),
      [copy.url]: await saved('robotics-news.xml'),
    }),
  });
  assert.deepEqual(result.found, [
    {
      title: 'PRISM: A neural network component for better robotic motor control',
      kind: 'press',
      // The robotics feed lists a story that the college's news site published.
      outlet: 'Michigan Engineering News',
      date: '2026-11-10',
      url: 'https://news.engin.umich.edu/2026/11/prism-a-neural-network-component-for-better-robotic-motor-control/',
      excerpt:
        'Learning physical interactions helps robots move more reliably, handle objects and adapt to unfamiliar conditions.',
      feed: ROBOTICS,
    },
  ]);
  assert.deepEqual(result.counts, {
    feeds: 2,
    answered: 2,
    notAllowed: 0,
    items: 1,
    onSite: 0,
    found: 1,
  });
  assert.deepEqual(result.asked, ['Michigan Robotics News', 'A second copy']);
});

test('when the word is deep in an article, the excerpt shows the passage around it', async (t) => {
  const article = `Opening sentence of a long story. ${'Filler words. '.repeat(120)}Later, Jason Corso said something worth quoting. ${'Closing words. '.repeat(120)}`;
  const feed = rss([
    {
      title: 'A long story about a lab',
      link: 'https://news.example.edu/2026/11/a-long-story/',
      date: 'Mon, 02 Nov 2026 09:00:00 +0000',
      description: `&lt;p&gt;${article}&lt;/p&gt;`,
    },
  ]);
  const [{ excerpt }] = (await find(t, news, feed)).found;
  assert.equal(excerpt.length <= 800, true);
  assert.match(
    excerpt,
    /^Opening sentence of a long story\. Filler words\. .*\.\.\. \[\.\.\.\] .*Filler words\. Later, Jason Corso said something worth quoting\. Closing words\. .*\.\.\.$/,
  );

  // A feed that takes every item has no word to show, and gives the opening alone.
  const [whole] = (await find(t, { ...news, match: 'all' }, feed)).found;
  assert.equal(whole.excerpt.length <= 800, true);
  assert.doesNotMatch(whole.excerpt, /Corso|\[\.\.\.\]/);
});

test('a feed that does not reach back a month is named, the pages of one outlet counted together', async (t) => {
  const page = (number, days) => ({
    feed: { ...news, url: `${NEWS}?paged=${number}` },
    answer: rss(
      days.map((day) => ({
        title: `Story of ${day}`,
        link: `https://news.example.edu/2026/${day.replace(' ', '-')}/`,
        date: `${day} 2026 09:00:00 +0000`,
      })),
    ),
  });
  // Today is 10 December, so a month back is 10 November.
  const first = page(1, ['08 Dec', '20 Nov']);
  const second = page(2, ['19 Nov', '01 Nov']);
  const record = { outlet: 'A busy paper', kind: 'press', url: 'https://paper.example.com/feed/' };
  const sources = { feeds: [voxel51, first.feed, second.feed, { ...record, match: 'Corso' }] };
  const result = await findMedia({
    content: await siteWith(t),
    today: '2026-12-10',
    sources,
    get: answering({
      [VOXEL51]: await saved('voxel51-videos.xml'),
      [first.feed.url]: first.answer,
      [second.feed.url]: second.answer,
      [record.url]: rss([
        { title: 'Today', link: 'https://paper.example.com/1', date: '01 Dec 2026' },
      ]),
    }),
  });
  // The two pages of Example News reach back to 1 November together, so it is not named.
  assert.deepEqual(result.notes, [
    'These feeds do not reach back a month, to 2026-11-10, so a search made once a month can miss their items: A busy paper (press, from 2026-12-01), Voxel51 (video, from 2026-11-17).',
  ]);
  assert.deepEqual(result.asked, ['Voxel51', 'Example News', 'A busy paper']);
});

test('settings: an incomplete feed is skipped, outlets without a feed are named, time can run out', async (t) => {
  const get = answering({ [MEDIUM]: await saved('medium.xml') });
  const content = await siteWith(t);
  const result = await findMedia({
    content,
    today: '2026-12-10',
    sources: {
      feeds: [
        { outlet: 'No address', kind: 'press', match: 'Corso' },
        { outlet: 'No such kind', kind: 'blog', url: NEWS, match: 'all' },
        essays,
      ],
      withoutFeed: [
        { outlet: 'Michigan ECE News', why: 'Its feed is empty.' },
        { outlet: 'Voxel51 blog' },
      ],
    },
    get,
  });
  assert.deepEqual(result.notes, [
    'A feed in the settings was skipped, because its outlet, kind, url or match is missing or wrong: {"outlet":"No address","kind":"press","match":"Corso"}.',
    `A feed in the settings was skipped, because its outlet, kind, url or match is missing or wrong: {"outlet":"No such kind","kind":"blog","url":"${NEWS}","match":"all"}.`,
    'These outlets have no feed that this search can read, so they were not checked: Michigan ECE News, Voxel51 blog.',
  ]);
  assert.deepEqual(result.counts, {
    feeds: 1,
    answered: 1,
    notAllowed: 0,
    items: 1,
    onSite: 0,
    found: 1,
  });
  assert.deepEqual(
    get.calls.map(({ url }) => url),
    [ROBOTS.medium, MEDIUM],
  );

  const late = await findMedia({
    content,
    today: '2026-12-10',
    sources: { minutes: 0, feeds: [essays] },
    get,
  });
  assert.deepEqual(late.notes, [
    `The feed of Jason Corso on Medium (${MEDIUM}) was not asked: the search had run for 0 minutes.`,
  ]);
  assert.deepEqual(late.counts, {
    feeds: 0,
    answered: 0,
    notAllowed: 0,
    items: 0,
    onSite: 0,
    found: 0,
  });
  // Nothing more was asked, the site's robots.txt included.
  assert.equal(get.calls.length, 2);

  await assert.rejects(
    findMedia({ content, today: 'tomorrow', sources: { feeds: [essays] }, get }),
    /"tomorrow" is not a date in the form YYYY-MM-DD/,
  );
  await assert.rejects(
    findMedia({ content, today: '2026-12-10', sources: { months: 'six', feeds: [essays] }, get }),
    /The setting "months" must be a whole number of months/,
  );
});

test('robots.txt of YouTube: the feeds of its channels are closed to robots', async () => {
  const youtube = await saved('robots-youtube.txt');
  assert.equal(lets(youtube, '/feeds/videos.xml?channel_id=UC9GWqiVDwPdQrW70_v4VtlQ'), false);
  assert.equal(lets(youtube, '/feeds/videos.xml'), false);
  // A rule is the beginning of a path. The pages of videos and of channels begin otherwise.
  assert.equal(lets(youtube, '/watch?v=kwRKQKKe9m0'), true);
  assert.equal(lets(youtube, '/@voxel51/videos'), true);
  assert.equal(lets(youtube, '/'), true);
  // The file names one robot and gives it a rule with no path, which closes nothing to it.
  assert.deepEqual(robotsRules(youtube, 'Mediapartners-Google'), []);
  assert.equal(lets(youtube, '/feeds/videos.xml', 'mediapartners-google'), true);
});

test('robots.txt of U-M News: its two groups for every robot are read as one', async () => {
  const news = await saved('robots-umich-news.txt');
  // The first group says "Allow: /". The second, far below it, closes the feed, and the longer
  // rule decides.
  for (const path of ['/feed', '/feed/', '/feed/?paged=2', '/?s=corso', '/wp-admin/options.php']) {
    assert.equal(lets(news, path), false, path);
  }
  const open = ['/', '/2026/11/a-story/', '/wp-admin/admin-ajax.php', '/wp-content/uploads/a.jpg'];
  for (const path of open) assert.equal(lets(news, path), true, path);

  // A robot that the file names has rules of its own, and the groups for every robot are not
  // for it: one that is shut out, the two that share a rule, and one that is only let in.
  for (const robot of ['ClaudeBot', 'AwarioSmartBot', 'AwarioRssBot']) {
    assert.equal(lets(news, '/2026/11/a-story/', robot), false, robot);
  }
  assert.equal(lets(news, '/feed/', 'Twitterbot'), true);
});

test('robots.txt of Medium: its feeds are open, and "*" and "$" in a rule are kept to', async () => {
  const medium = await saved('robots-medium.txt');
  const open = [
    '/feed/@jasoncorso',
    '/feed/voxel51',
    '/@jasoncorso/the-great-data-delusion-3ea55677d723',
    // "/@me$" is that address and no longer one. "/*/edit$" is an address that ends in "/edit".
    '/@merlin',
    '/@jasoncorso/editing-a-talk',
    '/search?quiet',
    '/media',
  ];
  for (const path of open) assert.equal(lets(medium, path), true, path);
  const closed = [
    '/@me',
    '/@me/settings',
    '/@jasoncorso/edit',
    '/voxel51/a-story/edit',
    '/p/3ea55677d723/share',
    '/p/3ea55677d723/share/twitter',
    '/search?q',
    '/search?q=corso',
    '/tag/ai/search?q=corso',
    '/voxel51/a-story?source=rss',
  ];
  for (const path of closed) assert.equal(lets(medium, path), false, path);

  // Eight robots are named above one group, which closes all but a few pages to them.
  for (const robot of ['Amazonbot', 'GPTBot', 'meta-externalagent']) {
    assert.equal(lets(medium, '/feed/@jasoncorso', robot), false, robot);
    assert.equal(lets(medium, '/about', robot), true, robot);
  }
});

test('robots.txt: the groups that name this robot count, and then no other group does', () => {
  const file = [
    'User-agent: *',
    'Disallow: /',
    '',
    '# By name, with a version, and in other letters.',
    'User-agent: Lab-Website-Monthly-Review/1.0',
    'Disallow: /private/',
    '',
    'User-agent: OtherBot',
    'User-agent: lab-website-monthly-review',
    'Disallow: /drafts/',
    '',
    '# A robot with a longer name is another robot.',
    'User-agent: lab-website-monthly-reviewer',
    'Disallow: /feed/',
  ].join('\n');
  assert.deepEqual(robotsRules(file), [
    { allow: false, path: '/private/' },
    { allow: false, path: '/drafts/' },
  ]);
  assert.equal(lets(file, '/feed/'), true);
  assert.equal(lets(file, '/private/feed/'), false);
  assert.equal(lets(file, '/drafts/'), false);
  // A robot that the file does not name gets the rules for every robot.
  assert.equal(lets(file, '/feed/', 'SomeBot'), false);
  assert.equal(lets(file, '/drafts/', 'OtherBot'), false);
  assert.equal(lets(file, '/feed/', 'OtherBot'), true);

  // A group that names this robot and closes nothing opens what every other robot is shut out of.
  const welcome = `${forAll(['Disallow: /'])}\nUser-agent: lab-website-monthly-review\nDisallow:\n`;
  assert.equal(lets(welcome, '/feed/'), true);
  assert.equal(lets(welcome, '/feed/', 'SomeBot'), false);
  // One group may name every robot and this one.
  const both = 'User-agent: *\nUser-agent: lab-website-monthly-review\nDisallow: /feed/\n';
  assert.equal(lets(both, '/feed/'), false);
  assert.equal(lets(both, '/feed/', 'SomeBot'), false);
});

test('robots.txt: the longest rule that fits decides, and "Allow" wins a tie', () => {
  assert.equal(lets(forAll(['Disallow: /feed', 'Allow: /feed']), '/feed/'), true);
  assert.equal(lets(forAll(['Allow: /feed', 'Disallow: /feed']), '/feed/'), true);

  const nested = forAll(['Allow: /feed/', 'Disallow: /feed/private', 'Disallow: /']);
  assert.equal(lets(nested, '/feed/'), true);
  assert.equal(lets(nested, '/feed/private/2026'), false);
  assert.equal(lets(nested, '/about'), false);

  // "$" at the end of a rule: the address must end there, and a query string is part of it.
  const exact = forAll(['Disallow: /', 'Allow: /feed/$']);
  assert.equal(lets(exact, '/feed/'), true);
  assert.equal(lets(exact, '/feed/?paged=2'), false);
  assert.equal(lets(exact, '/feed/atom/'), false);

  // "*" stands for any run of characters, none included.
  const kinds = forAll(['Disallow: /*.xml$', 'Disallow: /*?paged=', 'Disallow: *private']);
  assert.equal(lets(kinds, '/feeds/videos.xml'), false);
  assert.equal(lets(kinds, '/.xml'), false);
  assert.equal(lets(kinds, '/feeds/videos.xml?channel_id=1'), true);
  assert.equal(lets(kinds, '/feed/?paged=2'), false);
  assert.equal(lets(kinds, '/feed/'), true);
  assert.equal(lets(kinds, '/a/private/b'), false);

  // A rule that does not begin as a path does fits none. A "$" inside a rule is a character.
  const plain = forAll(['Disallow: feed', 'Disallow: /a$b', 'Disallow: /c$']);
  assert.equal(lets(plain, '/feed'), true);
  assert.equal(lets(plain, '/a$b'), false);
  assert.equal(lets(plain, '/a'), true);
  assert.equal(lets(plain, '/c'), false);
  assert.equal(lets(plain, '/cd'), true);
});

test('robots.txt: what is a group, what is a rule, and what is neither', () => {
  // No file, no group for this robot, or a rule with no path: everything may be read.
  const empty = ['', '\n\n', '# Nothing.\n', forAll(['Disallow:']), 'Disallow: /\n'];
  for (const file of [...empty, 'User-agent: OtherBot\nDisallow: /\n']) {
    assert.deepEqual(robotsRules(file), [], JSON.stringify(file));
    assert.equal(lets(file, '/feed/'), true, JSON.stringify(file));
  }

  // A line that is no rule does not end the list of names above a group. A rule does.
  const lines = [
    'User-agent: OtherBot',
    'Crawl-delay: 10',
    'User-agent: *',
    'Sitemap: https://news.example.edu/sitemap.xml',
    'Disallow: /feed',
    'User-agent: ThirdBot',
    'Disallow: /about',
  ].join('\n');
  assert.equal(lets(lines, '/feed/'), false);
  assert.equal(lets(lines, '/about'), true);
  assert.equal(lets(lines, '/feed/', 'OtherBot'), false);
  assert.equal(lets(lines, '/feed/', 'ThirdBot'), true);
  assert.equal(lets(lines, '/about', 'ThirdBot'), false);

  // Line ends of every kind, a mark at the start of the file, capitals, spaces and comments.
  const untidy =
    '\u{feff}USER-AGENT :\t*  # every robot\r\n\r\nDisAllow:/feed   # no feeds\r\nallow :   /feed/open\r\n';
  assert.deepEqual(robotsRules(untidy), [
    { allow: false, path: '/feed' },
    { allow: true, path: '/feed/open' },
  ]);
  assert.equal(lets('User-agent: *\rDisallow: /feed\r', '/feed/'), false);

  // Two spellings of one path are one path, in a rule and in an address.
  const spelled = forAll([
    'Disallow: /caf%c3%a9',
    'Disallow: /%7Euser/',
    'Disallow: /a%2fb',
    'Disallow: /stra\u{df}e',
  ]);
  for (const path of ['/caf%C3%A9', '/caf\u{e9}/menu', '/~user/feed', '/a%2Fb', '/stra%C3%9Fe']) {
    assert.equal(lets(spelled, path), false, path);
  }
  // A slash written as "%2F" is not a slash.
  assert.equal(lets(spelled, '/a/b'), true);
});

// The time allowed is far more than the reader needs, and far less than a reader that tries a
// "*" at every place in a path would take.
test(
  'robots.txt: a web page, a wall of "*", and a file far too long',
  { timeout: 20_000 },
  async () => {
    // A site that answers every address with a page has no rules. Nor has any other text.
    assert.deepEqual(robotsRules(await saved('not-a-feed.html')), []);
    assert.deepEqual(robotsRules(await saved('medium.xml')), []);
    assert.deepEqual(robotsRules(undefined), []);

    const path = `/${'a'.repeat(5_000)}`;
    const stars = (count, end) => forAll([`Disallow: /${'*a'.repeat(count)}${end}`]);
    assert.equal(lets(stars(5_000, ''), path), false);
    assert.equal(lets(stars(5_000, '$'), path), false);
    assert.equal(lets(stars(5_001, ''), path), true);
    assert.equal(lets(stars(5_000, 'b'), path), true);
    assert.equal(lets(forAll([`Disallow: ${'*'.repeat(100_000)}`]), path), false);
    assert.equal(lets(forAll([`Disallow: /${'*b'.repeat(100_000)}`]), path), true);
    // One line that is nearly all spaces.
    const spaced = forAll([`Disallow:${' '.repeat(400_000)}/feed${' '.repeat(50_000)}`]);
    assert.deepEqual(robotsRules(spaced), [{ allow: false, path: '/feed' }]);

    // The standard asks a robot to read 500 KiB of a robots.txt. What comes after is not read:
    // here, a rule that would have opened the feed again.
    const limit = 512_000;
    const long = `${forAll(['Disallow: /feed'])}${'# A line that says nothing.\n'.repeat(20_000)}Allow: /feed/\n`;
    assert.equal(long.length > limit, true);
    assert.deepEqual(robotsRules(long), [{ allow: false, path: '/feed' }]);
    assert.equal(lets(long, '/feed/'), false);

    // The line that the cut falls in is left out. Read as far as the cut, it would be the rule
    // "Disallow: /", which the site did not write.
    const head = forAll(['Allow: /feed/']);
    const filler = '#'.repeat(limit - head.length - 'Disallow: /'.length - 1);
    const cut = `${head}${filler}\nDisallow: /private/\n`;
    assert.equal(cut.slice(0, limit).endsWith('\nDisallow: /'), true);
    assert.deepEqual(robotsRules(cut), [{ allow: true, path: '/feed/' }]);
  },
);

test('a feed that its site closes to robots is never asked, and one note names the sites', async (t) => {
  const page = (query) => ({
    outlet: 'University of Michigan News',
    kind: 'press',
    url: `https://news.umich.edu/feed/${query}`,
    match: 'Corso',
  });
  const get = answering({
    [ROBOTS.medium]: await saved('robots-medium.txt'),
    [ROBOTS.youtube]: await saved('robots-youtube.txt'),
    [ROBOTS.umichNews]: await saved('robots-umich-news.txt'),
    [MEDIUM]: await saved('medium.xml'),
    [ROBOTICS]: await saved('robotics-news.xml'),
    // What the closed feeds would answer, were they asked.
    [CHANNEL]: await saved('jason-corso-videos.xml'),
    [VOXEL51]: await saved('voxel51-videos.xml'),
    [page('').url]: await saved('robotics-news.xml'),
  });
  const result = await findMedia({
    content: await siteWith(t),
    today: '2026-07-20',
    sources: {
      feeds: [essays, channel, voxel51, page(''), page('?paged=2'), robotics],
      siteNames: { 'youtube.com': 'YouTube' },
    },
    get,
  });
  // Each site's robots.txt is asked once, before the site's first feed. Michigan Robotics has
  // none, so its feed is read. No closed feed is asked.
  assert.deepEqual(
    get.calls.map(({ url }) => url),
    [ROBOTS.medium, MEDIUM, ROBOTS.youtube, ROBOTS.umichNews, ROBOTS.robotics, ROBOTICS],
  );
  // A robots.txt is asked for in the same way as a feed.
  for (const { options } of get.calls) assert.deepEqual(options, { timeout: 15_000, retries: 1 });

  assert.deepEqual(result.asked, ['Jason Corso on Medium', 'Michigan Robotics News']);
  assert.deepEqual(result.counts, {
    feeds: 2,
    answered: 2,
    notAllowed: 4,
    items: 4,
    onSite: 0,
    found: 4,
  });
  // The feeds of one outlet go by its name. The feeds of several go by the site's name.
  assert.deepEqual(result.notes, [
    'Not read, because the site asks robots not to (robots.txt): YouTube (2 channels), University of Michigan News.',
  ]);
  assert.deepEqual([...new Set(result.found.map(({ feed }) => feed))].sort(), [MEDIUM, ROBOTICS]);

  // A site with no name in the settings goes by its host. Feeds that are not all of videos are
  // called feeds.
  const unnamed = await findMedia({
    content: await siteWith(t),
    today: '2026-07-20',
    sources: { feeds: [channel, { ...voxel51, kind: 'podcast' }] },
    get,
  });
  assert.deepEqual(unnamed, {
    kind: 'media',
    checkedAt: '2026-07-20',
    asked: [],
    notes: ['Not read, because the site asks robots not to (robots.txt): youtube.com (2 feeds).'],
    found: [],
    counts: { feeds: 0, answered: 0, notAllowed: 2, items: 0, onSite: 0, found: 0 },
  });
});

test('the query string of a feed address is part of what a robots.txt is asked about', async (t) => {
  const item = (title, day) => ({
    title,
    link: `https://news.example.edu/2026/11/${day}/`,
    date: `${day} Nov 2026 09:00:00 +0000`,
  });
  const first = { ...news, match: 'all' };
  const second = { ...first, url: `${NEWS}?paged=2` };
  const get = answering({
    // The site lets a robot read the first page of its feed, and none of the pages after it.
    [ROBOTS.example]: forAll(['Disallow: /*?paged=']),
    [first.url]: rss([item('On the first page', '02')]),
    [second.url]: rss([item('On the second page', '01')]),
  });
  const result = await findMedia({
    content: await siteWith(t),
    today: '2026-12-10',
    sources: { feeds: [first, second] },
    get,
  });
  assert.deepEqual(titles(result), ['On the first page']);
  assert.deepEqual(
    get.calls.map(({ url }) => url),
    [ROBOTS.example, first.url],
  );
  assert.deepEqual(result.notes, [
    'Not read, because the site asks robots not to (robots.txt): Example News.',
  ]);
  assert.deepEqual(result.counts, {
    feeds: 1,
    answered: 1,
    notAllowed: 1,
    items: 1,
    onSite: 0,
    found: 1,
  });
});

test('when a robots.txt does not answer, nothing on that site is read in this run', async (t) => {
  const story = rss([
    {
      title: 'Corso speaks',
      link: 'https://news.example.edu/2026/11/corso-speaks/',
      date: '02 Nov 2026 09:00:00 +0000',
    },
  ]);
  const busy = { ...news, outlet: 'A busy paper', url: 'https://paper.example.com/feed/' };
  const busyRobots = 'https://paper.example.com/robots.txt';
  const get = answering({
    // A site that fails, a site that is slow, and a site that asks for fewer requests.
    [ROBOTS.youtube]: new Error('www.youtube.com answered 503'),
    [ROBOTS.robotics]: new Error('robotics.umich.edu did not answer in time'),
    [busyRobots]: refusal(busyRobots, 429),
    // A site that refuses to give the file has no rules to keep to. Medium, given nothing here,
    // answers that it has no such file, which is the same.
    [ROBOTS.example]: refusal(ROBOTS.example, 403),
    [CHANNEL]: await saved('jason-corso-videos.xml'),
    [VOXEL51]: await saved('voxel51-videos.xml'),
    [ROBOTICS]: await saved('robotics-news.xml'),
    [busy.url]: story,
    [MEDIUM]: await saved('medium.xml'),
    [NEWS]: story,
  });
  const result = await findMedia({
    content: await siteWith(t),
    today: '2026-12-10',
    sources: {
      feeds: [channel, voxel51, robotics, busy, essays, news],
      siteNames: { 'youtube.com': 'YouTube' },
    },
    get,
  });
  // The robots.txt of YouTube is asked once for its two feeds, and neither feed is asked.
  assert.deepEqual(
    get.calls.map(({ url }) => url),
    [ROBOTS.youtube, ROBOTS.robotics, busyRobots, ROBOTS.medium, MEDIUM, ROBOTS.example, NEWS],
  );
  assert.deepEqual(result.notes, [
    'The feeds of YouTube (2 channels) were not read, because https://www.youtube.com/robots.txt, which says what a robot may read there, did not answer: www.youtube.com answered 503.',
    'The feed of Michigan Robotics News was not read, because https://robotics.umich.edu/robots.txt, which says what a robot may read there, did not answer: robotics.umich.edu did not answer in time.',
    'The feed of A busy paper was not read, because https://paper.example.com/robots.txt, which says what a robot may read there, did not answer: paper.example.com answered 429.',
  ]);
  assert.deepEqual(result.asked, ['Jason Corso on Medium', 'Example News']);
  // These feeds were not asked, and no site closed them: they are in neither count.
  assert.deepEqual(result.counts, {
    feeds: 2,
    answered: 2,
    notAllowed: 0,
    items: 2,
    onSite: 0,
    found: 2,
  });

  // When nothing answers at all, the answer is still a whole result, and every note is short.
  const nothing = await findMedia({
    content: await siteWith(t),
    today: '2026-12-10',
    sources: { feeds: [channel, voxel51, robotics] },
    get: async () => {
      throw new TypeError(
        `fetch failed\n    at a line of a stack that no one needs\n${'x'.repeat(900)}`,
      );
    },
  });
  assert.deepEqual(
    { ...nothing, notes: [] },
    {
      kind: 'media',
      checkedAt: '2026-12-10',
      asked: [],
      notes: [],
      found: [],
      counts: { feeds: 0, answered: 0, notAllowed: 0, items: 0, onSite: 0, found: 0 },
    },
  );
  assert.equal(nothing.notes.length, 2);
  for (const note of nothing.notes) {
    assert.match(note, /^The feeds? of .* not read, because https:\/\/[a-z.]+\/robots\.txt, /);
    assert.equal(note.length < 400, true);
  }
});

test('a web page in place of a robots.txt has no rules, and a file far too long has its first', async (t) => {
  const run = async (robots) => {
    const get = answering({ [ROBOTS.medium]: robots, [MEDIUM]: await saved('medium.xml') });
    const result = await findMedia({
      content: await siteWith(t),
      today: '2026-07-20',
      sources: { feeds: [essays] },
      get,
    });
    return { result, asked: get.calls.map(({ url }) => url) };
  };

  // A site that answers every address with a page, a consent page here, has said nothing.
  const page = await run(await saved('not-a-feed.html'));
  assert.deepEqual(page.asked, [ROBOTS.medium, MEDIUM]);
  assert.equal(page.result.found.length, 3);
  assert.deepEqual(page.result.notes, []);

  // Five megabytes of robots.txt: the rule at its start is kept to, and the feed is not asked.
  const long = await run(`${forAll(['Disallow: /feed/'])}${'# Nothing.\n'.repeat(500_000)}`);
  assert.deepEqual(long.asked, [ROBOTS.medium]);
  assert.deepEqual(long.result.notes, [
    'Not read, because the site asks robots not to (robots.txt): Jason Corso on Medium.',
  ]);
  assert.equal(long.result.counts.notAllowed, 1);
});

test('the settings file names feeds that can be asked', async () => {
  const settings = JSON.parse(
    await readFile(new URL('./sources/media.json', import.meta.url), 'utf8'),
  );
  assert.equal(settings.feeds.length > 0, true);
  for (const feed of settings.feeds) {
    assert.deepEqual(
      Object.keys(feed).sort(),
      ['kind', 'match', 'outlet', 'url'],
      `A feed has these four fields and no others: ${JSON.stringify(feed)}`,
    );
    assert.equal(feed.outlet.trim().length > 0, true, JSON.stringify(feed));
    assert.equal(['video', 'podcast', 'press', 'essay'].includes(feed.kind), true, feed.url);
    assert.equal(new URL(feed.url).protocol, 'https:', feed.url);
    assert.equal(feed.match.trim().length > 0, true, feed.url);
  }
  const addresses = settings.feeds.map(({ url }) => url);
  assert.deepEqual([...new Set(addresses)], addresses, 'One feed is listed twice.');
  for (const [host, outlet] of Object.entries(settings.outletsBySite)) {
    assert.match(host, /^[a-z0-9.-]+$/, `${host} must be a host alone, in lower case.`);
    assert.doesNotMatch(host, /^www\./, `${host} must be written without "www.".`);
    assert.equal(typeof outlet, 'string');
  }
  for (const [host, name] of Object.entries(settings.siteNames)) {
    assert.match(host, /^[a-z0-9.-]+$/, `${host} must be a host alone, in lower case.`);
    assert.doesNotMatch(host, /^www\./, `${host} must be written without "www.".`);
    assert.equal(typeof name, 'string');
  }
  for (const entry of settings.withoutFeed) {
    assert.equal(typeof entry.outlet, 'string');
    assert.equal(typeof entry.why, 'string');
  }
  // The file says why a feed that its site closes to robots stays in the list.
  assert.match(settings.feedsComment, /robots\.txt/);
});

test('the command line asks for a place to write to before it asks anything else', async () => {
  const script = fileURLToPath(new URL('./media.mjs', import.meta.url));
  const failure = await new Promise((done) => {
    execFile(process.execPath, [script, '--content', 'content'], (error, _stdout, stderr) =>
      done({ code: error?.code, stderr }),
    );
  });
  assert.equal(failure.code, 2);
  assert.match(failure.stderr, /^Usage: node scripts\/review\/media\.mjs --content/);
});
