/**
 * The media finder of the monthly review: new talks, articles, podcasts and essays about the
 * lab's professor, or by him, that the site's Media page does not list yet.
 *
 * There is no single index of talks and press. What exists are feeds: the list of its newest
 * items that a blog, a news site or a video channel publishes for programs to read (RSS or Atom).
 * This script reads the feeds named in scripts/review/sources/media.json, keeps the items that
 * mention the word each feed is filtered by, and reports the ones `content/media` does not have.
 * It is only as good as that list: anything published elsewhere is never seen, and a feed holds
 * only its newest items, so a busy one may not reach back a whole month.
 *
 * A site says what a robot may read in its robots.txt. That file is read first, once for each
 * site, and a feed that it closes to robots is not asked. Such a feed stays in the settings, and
 * a note names it. Nothing in the settings makes this script read it anyway. When the file does
 * not answer, nothing on that site is read in that run.
 *
 * Everything a feed says is untrusted text. It is read with regular expressions and never run.
 * Markup is stripped, entities are decoded, every field is cut to a sane length, and an address
 * is kept only if it is a plain web address. A feed that fails, or an answer that is not a feed,
 * is named in `notes`, and the other feeds are still read.
 *
 * Usage: node scripts/review/media.mjs --content content --out <file.json> [--today YYYY-MM-DD]
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getText,
  normalizeTitle,
  readArgs,
  readEntries,
  readSources,
  USER_AGENT,
  writeJson,
} from './lib.mjs';

/** What a maintainer can set in scripts/review/sources/media.json, and what is used otherwise. */
const DEFAULTS = {
  /** How far back an item may be dated and still be reported. */
  months: 6,
  /** How many new items one review reports, newest first. */
  limit: 30,
  /** How long one feed may take to answer, and how often it is asked again when it is busy. */
  timeoutSeconds: 15,
  retries: 1,
  /**
   * How long the whole search may take. Feeds still waiting by then are not asked, and a note
   * says so. Keep it under the time scripts/review/find.mjs allows this part.
   */
  minutes: 3,
  /**
   * Parameters that a feed adds to an address to count its readers. Each is a name, or
   * "name=value"; a "*" at the end stands for anything.
   */
  tracking: ['utm_*', 'source=rss*'],
  /**
   * The feeds: { outlet, kind, url, match }, where match is "all" or a word an item must hold.
   * A site that splits its feed into pages is listed once for each page, under one outlet.
   * A feed that its site closes to robots stays listed: it is not asked, and a note says so.
   */
  feeds: [],
  /**
   * What a note calls a site that holds the feeds of several outlets, by the site's host
   * without "www.": { "youtube.com": "YouTube" }. A site with no name here goes by its host.
   */
  siteNames: {},
  /** How the site names an outlet, by the host of an item's address, whichever feed it came in. */
  outletsBySite: {},
  /** Outlets that have no feed this script can read: { outlet, tried, why }. Named in a note. */
  withoutFeed: [],
};

/** The kinds of item the Media page has (src/content.config.ts). */
const KINDS = ['video', 'podcast', 'press', 'essay'];
/** A day as the site writes it. */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The id of a YouTube video. */
const YOUTUBE_ID = /^[\w-]{11}$/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/*
 * How much of a feed is read. The largest feed today is under 1 MB and holds 141 items, and the
 * longest item, a whole article, is about 40 KB. Anything past these limits is not read.
 */
const MAX_FEED_CHARS = 5_000_000;
const MAX_ITEMS_PER_FEED = 500;
const MAX_ITEM_CHARS = 300_000;
const MAX_FIELD_CHARS = 200_000;

/**
 * The name this robot goes by in a robots.txt: its User-Agent without the version.
 * How much of a robots.txt is read: the standard (RFC 9309) asks for 500 KiB at least.
 */
const ROBOT = USER_AGENT.split('/')[0];
const MAX_ROBOTS_CHARS = 512_000;

/* How much of an item is reported. */
const MAX_TITLE_CHARS = 300;
const MAX_EXCERPT_CHARS = 800;
const MAX_ADDRESS_CHARS = 500;
/** How much text is shown before and after the word that a feed is filtered by. */
const BEFORE_MENTION = 160;
const AFTER_MENTION = 240;

/**
 * Tags that sit inside a run of words, as in "<em>well</em>-known". Taking one of these out
 * leaves nothing. Taking any other tag out leaves a space, so that the words on either side of
 * it stay apart.
 */
const INLINE_TAG =
  /^(?:a|abbr|b|bdi|bdo|cite|code|del|dfn|em|font|i|ins|kbd|mark|q|s|samp|small|span|strike|strong|sub|sup|u|var|wbr)$/;

/**
 * The named entities that feeds use, by the number of the character each stands for. A Map, so
 * that a name a feed makes up, such as "&constructor;", finds nothing.
 */
const ENTITIES = new Map(
  Object.entries({
    amp: 38,
    lt: 60,
    gt: 62,
    quot: 34,
    apos: 39,
    nbsp: 160,
    copy: 169,
    laquo: 171,
    reg: 174,
    deg: 176,
    middot: 183,
    raquo: 187,
    agrave: 224,
    aacute: 225,
    auml: 228,
    ccedil: 231,
    egrave: 232,
    eacute: 233,
    iacute: 237,
    ntilde: 241,
    oacute: 243,
    ouml: 246,
    uacute: 250,
    uuml: 252,
    ndash: 0x2013,
    mdash: 0x2014,
    lsquo: 0x2018,
    rsquo: 0x2019,
    ldquo: 0x201c,
    rdquo: 0x201d,
    bull: 0x2022,
    hellip: 0x2026,
    trade: 0x2122,
  }),
);

/**
 * A new item, as it is reported. `youtubeId` is there for a YouTube video only.
 * @typedef {{ title: string, kind: string, outlet: string, date: string, url: string,
 *   youtubeId?: string, excerpt: string, feed: string }} Found
 */

/**
 * @param {{
 *   content: string,
 *   today: string,
 *   sources: Partial<typeof DEFAULTS>,
 *   get?: (url: string, options?: { timeout?: number, retries?: number }) => Promise<string>,
 * }} options
 *   The content's folder, today as "YYYY-MM-DD", the settings, and the function that asks a
 *   service for a page. Tests pass their own `get`, so they never touch the network. When a
 *   site answers with a status that says no (4xx), the error that `get` throws has to carry it
 *   as `status`, as the one from `getText` does: that is how a site with no robots.txt is told
 *   from a site that failed.
 */
export async function findMedia({ content, today, sources, get = getText }) {
  if (!DAY.test(today)) throw new Error(`"${today}" is not a date in the form YYYY-MM-DD.`);
  const settings = { ...DEFAULTS, ...sources };
  if (!Number.isInteger(settings.months) || settings.months < 1) {
    throw new Error('The setting "months" must be a whole number of months, 1 or more.');
  }
  const from = monthsBefore(today, settings.months);
  const site = await siteItems(content);
  const deadline = Date.now() + settings.minutes * 60_000;
  /** How every request is made: for a feed, and for the robots.txt of its site before it. */
  const request = { timeout: settings.timeoutSeconds * 1000, retries: settings.retries };

  /** Outlets whose feeds answered. */
  const asked = [];
  /** Notes about feeds that could not be read, which come first, and about feeds read in part. */
  const failed = [];
  const partial = [];
  /**
   * The sites that have the feeds, by the start of their addresses. For each, what its robots.txt
   * asks of this robot, read once in a run, and the feeds that were not read because of it.
   */
  const hosts = new Map();
  /** The oldest item in the feeds of each outlet and kind: how far back they reach together. */
  const reach = [];
  /** New items, and what has been seen in this run, so one story in two feeds is reported once. */
  const fresh = [];
  const seen = { addresses: new Set(), titles: new Set() };
  /**
   * `feeds` are the feeds that were asked, and `answered` those that answered with a feed.
   * `notAllowed` are the feeds that were not asked because their site closes them to robots.
   * `items` are the items in the window that the feeds were filtered down to.
   */
  const counts = { feeds: 0, answered: 0, notAllowed: 0, items: 0, onSite: 0, found: 0 };

  /** Whether the time for the search is over. When it is, a note says this feed was not asked. */
  const outOfTime = (name) => {
    if (Date.now() < deadline) return false;
    failed.push(
      `The feed of ${name} was not asked: the search had run for ${settings.minutes} minutes.`,
    );
    return true;
  };

  for (const feed of settings.feeds) {
    if (!isFeed(feed)) {
      failed.push(
        `A feed in the settings was skipped, because its outlet, kind, url or match is missing or wrong: ${shorten(JSON.stringify(feed) ?? 'nothing', 160)}.`,
      );
      continue;
    }
    const name = `${feed.outlet} (${feed.url})`;

    // The site's robots.txt comes first. A feed that it closes to robots is never asked.
    const address = new URL(feed.url);
    let host = hosts.get(address.origin);
    if (!host) {
      if (outOfTime(name)) continue;
      host = {
        origin: address.origin,
        unread: [],
        ...(await robotsOf(address.origin, get, request)),
      };
      hosts.set(address.origin, host);
    }
    if (host.failure || !robotsAllow(host.rules, address.pathname + address.search)) {
      host.unread.push(feed);
      if (!host.failure) counts.notAllowed++;
      continue;
    }
    if (outOfTime(name)) continue;
    counts.feeds++;

    let answer;
    try {
      answer = await get(feed.url, request);
    } catch (error) {
      failed.push(`The feed of ${name} did not answer: ${reasonOf(error)}.`);
      continue;
    }
    const other = notFeed(answer);
    if (other) {
      failed.push(`The address for ${name} answered with ${other}.`);
      continue;
    }
    counts.answered++;
    if (!asked.includes(feed.outlet)) asked.push(feed.outlet);

    const { items, more } = itemsOf(answer);
    const word = feed.match === 'all' ? null : wordPattern(feed.match);
    let oldest = '';
    let unusable = 0;
    for (const item of items) {
      const date = dayOf(item);
      if (date && (!oldest || date < oldest)) oldest = date;
      // An item dated after today is left for a later month, when it is inside the window.
      if (date && (date < from || date > today)) continue;
      const words = wordsOf(item);
      if (word && !mentions(word, words)) continue;
      const url = addressOf(item, feed.url, settings.tracking);
      if (!date || !url || !words.title) {
        unusable++;
        continue;
      }

      const youtubeId = videoIdOf(item) ?? youtubeIdOf(url);
      const address = youtubeId ? `youtube:${youtubeId}` : addressKey(url);
      const title = normalizeTitle(words.title);
      if (seen.addresses.has(address) || seen.titles.has(title)) continue;
      seen.addresses.add(address);
      if (title) seen.titles.add(title);
      counts.items++;
      if (site.addresses.has(address) || site.titles.has(title)) {
        counts.onSite++;
        continue;
      }
      fresh.push({
        title: shorten(words.title, MAX_TITLE_CHARS),
        kind: feed.kind,
        outlet: outletOf(url, feed, settings.outletsBySite),
        date,
        url,
        ...(youtubeId ? { youtubeId } : {}),
        excerpt: excerptOf(words, word),
        feed: feed.url,
      });
    }

    if (items.length === 0) partial.push(`The feed of ${name} answered with no items.`);
    if (more) {
      partial.push(
        `The feed of ${name} is longer than this search reads. Only its first ${items.length} items were read.`,
      );
    }
    if (unusable > 0) {
      partial.push(
        `Left out of the feed of ${name}: ${unusable} matching ${unusable === 1 ? 'item' : 'items'} with no title, date or web address that could be used.`,
      );
    }
    const known = reach.find(({ outlet, kind }) => outlet === feed.outlet && kind === feed.kind);
    if (known && oldest) known.oldest = oldest < known.oldest ? oldest : known.oldest;
    else if (oldest) reach.push({ outlet: feed.outlet, kind: feed.kind, oldest });
  }

  // Newest first. Items of one day stay in the order of the feeds in the settings.
  fresh.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  /** @type {Found[]} */
  const found = fresh.slice(0, Math.max(0, settings.limit));
  counts.found = found.length;

  // A site whose robots.txt did not answer has not said what may be read, which is a failure.
  // A site that closes its feeds to robots has said so, which is not one: it has its own note.
  const withUnread = [...hosts.values()].filter(({ unread }) => unread.length > 0);
  const nameOf = ({ origin, unread }) => groupName(origin, unread, settings.siteNames);
  for (const host of withUnread.filter(({ failure }) => failure)) {
    const one = host.unread.length === 1;
    failed.push(
      `${one ? 'The feed' : 'The feeds'} of ${nameOf(host)} ${one ? 'was' : 'were'} not read, because ${host.origin}/robots.txt, which says what a robot may read there, did not answer: ${host.failure}.`,
    );
  }
  const closed = withUnread.filter(({ failure }) => !failure);

  const notes = [...failed];
  if (fresh.length > found.length) {
    notes.push(`${fresh.length} new items were found. Only the newest ${found.length} are listed.`);
  }
  notes.push(...partial);
  // The review runs once a month. A feed whose oldest item is younger than that has dropped items
  // since the last run, and nobody saw them. The feed that reaches back least comes first.
  const monthAgo = monthsBefore(today, 1);
  const short = reach
    .filter(({ oldest }) => oldest > monthAgo)
    .sort((a, b) => (a.oldest < b.oldest ? 1 : a.oldest > b.oldest ? -1 : 0));
  if (short.length > 0) {
    notes.push(
      `These feeds do not reach back a month, to ${monthAgo}, so a search made once a month can miss their items: ${short.map(({ outlet, kind, oldest }) => `${outlet} (${kind}, from ${oldest})`).join(', ')}.`,
    );
  }
  if (closed.length > 0) {
    notes.push(
      `Not read, because the site asks robots not to (robots.txt): ${closed.map(nameOf).join(', ')}.`,
    );
  }
  const unwatched = settings.withoutFeed.map((entry) => entry?.outlet).filter(Boolean);
  if (unwatched.length > 0) {
    notes.push(
      `These outlets have no feed that this search can read, so they were not checked: ${unwatched.join(', ')}.`,
    );
  }

  return { kind: 'media', checkedAt: today, asked, notes, found, counts };
}

/** Whether a feed in the settings has everything needed to ask it. */
function isFeed(feed) {
  return (
    typeof feed?.outlet === 'string' &&
    feed.outlet.trim() !== '' &&
    KINDS.includes(feed.kind) &&
    typeof feed.match === 'string' &&
    feed.match.trim() !== '' &&
    typeof feed.url === 'string' &&
    /^https?:\/\//.test(feed.url) &&
    URL.canParse(feed.url)
  );
}

/** Why a request failed, as one short line. */
function reasonOf(error) {
  const reason = tidy(String(error?.message ?? error)).replace(/[.\s]+$/, '');
  return shorten(reason || 'no reason was given', 160);
}

/**
 * What a site's robots.txt asks of this robot: its rules, or why they could not be read.
 * A site that answers that it has no such file asks nothing. A site that does not answer, that
 * fails, or that asks for fewer requests has not said, and nothing on it is read in this run.
 */
async function robotsOf(origin, get, request) {
  try {
    return { rules: robotsRules(await get(`${origin}/robots.txt`, request)) };
  } catch (error) {
    // `getText` gives the status of an answer that refuses for good: 404 for no such file. A
    // failure of the site itself (5xx) and "too many requests" (429) are not such an answer.
    const refused = error?.status >= 400 && error?.status < 500 && error.status !== 429;
    return refused ? { rules: [] } : { failure: reasonOf(error) };
  }
}

/**
 * The rules that a robots.txt has for one robot, as the standard reads the file (RFC 9309).
 * The file is made of groups: lines that name robots ("User-agent: ExampleBot"), then the rules
 * for them ("Disallow: /path", "Allow: /path"). The groups that name this robot count, all of
 * them together. Only when no group names it do the groups for every robot ("*") count, again
 * all of them together. Any other line, and any text that is no such file, gives no rules.
 *
 * @param {string} text  The file as the site answered it. Untrusted.
 * @param {string} [robot]  The name that the robot goes by, without a version.
 * @returns {{ allow: boolean, path: string }[]}
 */
export function robotsRules(text, robot = ROBOT) {
  let file = String(text ?? '');
  if (file.length > MAX_ROBOTS_CHARS) {
    // The line that the cut falls in goes too: half a rule is a rule the site did not write.
    file = file.slice(0, MAX_ROBOTS_CHARS);
    file = file.slice(0, Math.max(file.lastIndexOf('\n'), file.lastIndexOf('\r')) + 1);
  }

  const own = [];
  const general = [];
  let named = false;
  /** Where the rules being read go, and whether the lines above are still naming robots. */
  let group = new Set();
  let naming = false;
  for (const line of file.split(/\r\n|\r|\n/)) {
    const written = line.split('#', 1)[0];
    const colon = written.indexOf(':');
    if (colon === -1) continue;
    const key = written.slice(0, colon).trim().toLowerCase();
    const value = written.slice(colon + 1).trim();
    if (key === 'user-agent') {
      // The first name after a rule starts a new group. Names in a row share one.
      if (!naming) group = new Set();
      naming = true;
      // A name is its letters alone: "ExampleBot/2.1" and "examplebot*" both name ExampleBot.
      const name = /^[a-z_-]*/i.exec(value)[0].toLowerCase();
      if (value === '*') group.add(general);
      else if (name === robot.toLowerCase()) {
        group.add(own);
        named = true;
      }
    } else if (key === 'allow' || key === 'disallow') {
      naming = false;
      // A rule with no path closes and opens nothing: "Disallow:" alone leaves all open.
      if (!value) continue;
      for (const rules of group) rules.push({ allow: key === 'allow', path: plainPath(value) });
    }
  }
  return named ? own : general;
}

/**
 * Whether those rules let the robot read a path (with its query string). Of the rules that fit
 * the path, the longest decides, and of two as long, the one that allows. A path that no rule
 * fits may be read.
 *
 * @param {{ allow: boolean, path: string }[]} rules
 * @param {string} path
 */
export function robotsAllow(rules, path) {
  const asked = plainPath(path);
  let longest = { allow: true, path: '' };
  for (const rule of rules) {
    if (rule.path.length < longest.path.length || !fits(rule.path, asked)) continue;
    if (rule.path.length > longest.path.length || rule.allow) longest = rule;
  }
  return longest.allow;
}

/**
 * Whether a rule fits a path. The path must begin with the rule, in which a "*" stands for any
 * run of characters, and a "$" at the end says that the path must end there too. The pieces
 * between the "*" are looked for one after another, from left to right and never back, so no
 * rule, however it is written, makes this slow.
 */
function fits(rule, path) {
  const toTheEnd = rule.endsWith('$');
  const [first, ...rest] = (toTheEnd ? rule.slice(0, -1) : rule).split('*');
  if (!path.startsWith(first)) return false;
  let at = first.length;
  const last = rest.pop();
  // A rule with no "*" is the beginning of the path, or all of it.
  if (last === undefined) return !toTheEnd || at === path.length;
  for (const piece of rest) {
    const found = path.indexOf(piece, at);
    if (found === -1) return false;
    at = found + piece.length;
  }
  return toTheEnd
    ? path.length - last.length >= at && path.endsWith(last)
    : path.indexOf(last, at) !== -1;
}

/**
 * A path written one way, so that two spellings of one path compare equal: a letter outside
 * ASCII as the bytes an address sends ("%C3%A9"), and a character that needs no "%" without it.
 */
function plainPath(path) {
  return path
    .toWellFormed()
    .replace(/\P{ASCII}+/gu, (letters) => encodeURIComponent(letters))
    .replace(/%([0-9a-f]{2})/gi, (escape, hex) => {
      const character = String.fromCharCode(parseInt(hex, 16));
      return /[\w.~-]/.test(character) ? character : escape.toUpperCase();
    });
}

/**
 * How a note names the feeds of one site: by their outlet when they have one, and otherwise by
 * the site and how many feeds there are. The feeds of videos are called channels.
 */
function groupName(origin, feeds, siteNames) {
  if (new Set(feeds.map(({ outlet }) => outlet)).size === 1) return feeds[0].outlet;
  const site = hostOf(new URL(origin));
  const named = Object.hasOwn(siteNames, site) ? siteNames[site] : undefined;
  const what = feeds.every(({ kind }) => kind === 'video') ? 'channels' : 'feeds';
  return `${typeof named === 'string' && named.trim() ? named : site} (${feeds.length} ${what})`;
}

/**
 * What the site already lists: each item's address, reduced so that two spellings of one address
 * compare equal, and each title, reduced the same way.
 */
async function siteItems(content) {
  const addresses = new Set();
  const titles = new Set();
  for (const { data } of await readEntries(content, 'media')) {
    const address = addressKey(data.url);
    if (address) addresses.add(address);
    if (YOUTUBE_ID.test(String(data.youtubeId ?? ''))) addresses.add(`youtube:${data.youtubeId}`);
    const title = normalizeTitle(data.title);
    if (title) titles.add(title);
  }
  return { addresses, titles };
}

/**
 * An address without what does not tell two pages apart: the scheme, "www.", a slash at the end,
 * and the query string. A YouTube address is its video's id, however the address is written.
 */
function addressKey(address) {
  const id = youtubeIdOf(address);
  if (id) return `youtube:${id}`;
  try {
    const url = new URL(String(address));
    return `${hostOf(url)}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return '';
  }
}

/** The video's id, when an address is that of a YouTube video. */
function youtubeIdOf(address) {
  let url;
  try {
    url = new URL(String(address));
  } catch {
    return undefined;
  }
  const host = url.hostname.toLowerCase().replace(/^(?:www|m|music)\./, '');
  let id;
  if (host === 'youtu.be') id = url.pathname.split('/')[1];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id =
      url.pathname === '/watch'
        ? url.searchParams.get('v')
        : /^\/(?:embed|shorts|live|v)\/([^/]+)/.exec(url.pathname)?.[1];
  }
  return YOUTUBE_ID.test(id ?? '') ? id : undefined;
}

/** An address's host, in lower case and without "www.". */
function hostOf(url) {
  return url.host.toLowerCase().replace(/^www\./, '');
}

/** The outlet an item is reported under: the site's name for the item's host, or the feed's. */
function outletOf(address, feed, outletsBySite) {
  const host = hostOf(new URL(address));
  const named = Object.hasOwn(outletsBySite, host) ? outletsBySite[host] : undefined;
  return typeof named === 'string' && named.trim() ? named : feed.outlet;
}

/** The day that is `months` months before `day`. From the 31st, it is a month's last day. */
function monthsBefore(day, months) {
  const [year, month, date] = day.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1 - months, 1));
  const lastDate = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
  ).getUTCDate();
  first.setUTCDate(Math.min(date, lastDate));
  return first.toISOString().slice(0, 10);
}

/** What a response is when it is not a feed, in words for a note. Null when it is a feed. */
function notFeed(answer) {
  if (typeof answer !== 'string' || answer.trim() === '') return 'nothing';
  // A document is what its first element says it is. Only a declaration and comments may come
  // before that element, so text that merely holds the letters "<rss" somewhere is not a feed.
  const head = answer.slice(0, 4000);
  const root = /^\s*<([a-z][\w:.-]*)/i
    .exec(head.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<![^<>]*>/g, ''))?.[1]
    .toLowerCase();
  if (root === 'rss' || root === 'feed' || root === 'rdf:rdf') return null;
  return root === 'html' || /<!doctype\s+html/i.test(head)
    ? 'a web page, not a feed'
    : 'text that is not a feed';
}

/**
 * The items of a feed, each as the feed wrote it: an RSS <item> or an Atom <entry>.
 * `more` says that the feed went on past what is read.
 */
function itemsOf(answer) {
  // A CDATA section holds text exactly as it is. Written with entities it means the same, and
  // then no markup inside it can be mistaken for the feed's own.
  const cdata = (inner) =>
    inner.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const xml = replaceBetween(
    replaceBetween(answer.slice(0, MAX_FEED_CHARS), '<![CDATA[', ']]>', cdata),
    '<!--',
    '-->',
    () => '',
  );

  const items = [];
  const open = /<(item|entry)(?=[\s>])[^<>]*>/gi;
  let more = answer.length > MAX_FEED_CHARS;
  let start;
  while ((start = open.exec(xml))) {
    if (items.length === MAX_ITEMS_PER_FEED) {
      more = true;
      break;
    }
    const end = find(xml, new RegExp(`</${start[1]}\\s*>`, 'gi'), open.lastIndex);
    // An item that never ends: nothing after it can be told apart.
    if (!end) break;
    items.push(xml.slice(open.lastIndex, Math.min(end.index, open.lastIndex + MAX_ITEM_CHARS)));
    open.lastIndex = end.index + end[0].length;
  }
  return { items, more };
}

/**
 * `text` with every stretch from `open` to the next `close` replaced by what `replace` makes of
 * its inside. One pass from left to right, so a response made of a million unclosed openers
 * costs no more than any other. A stretch that never closes runs to the end.
 */
function replaceBetween(text, open, close, replace) {
  let out = '';
  let at = 0;
  for (;;) {
    const start = text.indexOf(open, at);
    if (start === -1) return out + text.slice(at);
    const end = text.indexOf(close, start + open.length);
    out += text.slice(at, start);
    out += replace(text.slice(start + open.length, end === -1 ? text.length : end));
    if (end === -1) return out;
    at = end + close.length;
  }
}

/** The first match of a pattern (which must have the "g" flag) at or after a place in a text. */
function find(text, pattern, from) {
  pattern.lastIndex = from;
  return pattern.exec(text);
}

/** A text with the characters that mean something to a regular expression made plain. */
function literal(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The inside of the first element of that name in a piece of a feed, as the feed wrote it:
 * entities are still entities. Empty when there is none.
 */
function element(xml, name) {
  const open = new RegExp(`<${literal(name)}(?=[\\s/>])[^<>]*>`, 'i').exec(xml);
  if (!open || open[0].endsWith('/>')) return '';
  const start = open.index + open[0].length;
  const close = find(xml, new RegExp(`</${literal(name)}\\s*>`, 'gi'), start);
  return close ? xml.slice(start, Math.min(close.index, start + MAX_FIELD_CHARS)) : '';
}

/** The value of an attribute of a tag, with its entities decoded. */
function attribute(tag, name) {
  const value = new RegExp(`\\s${literal(name)}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return value ? decodeEntities(value[1] ?? value[2]).trim() : undefined;
}

/**
 * An item's own address, as the feed gives it. RSS writes it inside <link>. Atom writes it as
 * <link href="...">, and may give other links as well (to the feed itself, to an attachment),
 * which say so in `rel`.
 */
function linkOf(item) {
  const inside = decodeEntities(element(item, 'link')).trim();
  if (inside) return inside;
  for (const [tag] of item.matchAll(/<link(?=[\s/>])[^<>]*>/gi)) {
    const href = attribute(tag, 'href');
    if (href && (attribute(tag, 'rel') ?? 'alternate') === 'alternate') return href;
  }
  return '';
}

/**
 * An item's address as the site would keep it: a plain web address, with the parameters that
 * only count readers removed. Undefined for anything else, such as a `javascript:` address.
 */
function addressOf(item, feedUrl, tracking) {
  const link = linkOf(item);
  if (!link || link.length > MAX_ADDRESS_CHARS) return undefined;
  let url;
  try {
    url = new URL(link, feedUrl);
  } catch {
    return undefined;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    return undefined;
  }
  // Some feeds put the parameters after the "#" part of an address, so that is cleaned too.
  const [anchor, afterAnchor] = url.hash.split(/\?(.*)/s);
  const query = withoutTracking(url.search.slice(1), tracking);
  const anchorQuery = withoutTracking(afterAnchor ?? '', tracking);
  if (query !== null) url.search = query;
  if (anchorQuery !== null) url.hash = anchorQuery ? `${anchor}?${anchorQuery}` : anchor;
  return url.href.length <= MAX_ADDRESS_CHARS ? url.href : undefined;
}

/** A query string without its tracking parameters, or null when it has none to remove. */
function withoutTracking(query, tracking) {
  const fits = (text, pattern) =>
    pattern.endsWith('*') ? text.startsWith(pattern.slice(0, -1)) : text === pattern;
  const parameters = new URLSearchParams(query);
  const unwanted = [...parameters].filter(([name, value]) =>
    tracking.some((entry) => {
      const [wantedName, wantedValue] = String(entry).split('=');
      return fits(name, wantedName) && (wantedValue === undefined || fits(value, wantedValue));
    }),
  );
  if (unwanted.length === 0) return null;
  for (const [name] of unwanted) parameters.delete(name);
  return parameters.toString();
}

/** The id a YouTube feed gives a video, in <yt:videoId>. */
function videoIdOf(item) {
  const id = decodeEntities(element(item, 'yt:videoId')).trim();
  return YOUTUBE_ID.test(id) ? id : undefined;
}

/**
 * The day an item was published, as "YYYY-MM-DD". It is the day as the feed writes it, in the
 * feed's own time zone: RSS writes "Wed, 08 Jul 2026 12:49:26 GMT", Atom "2026-07-08T12:49:26Z".
 * An Atom item's <updated> changes whenever the item is touched, so it is the last one tried.
 */
function dayOf(item) {
  for (const name of ['pubDate', 'published', 'dc:date', 'updated']) {
    const day = dayWritten(decodeEntities(element(item, name)).slice(0, 80));
    if (day) return day;
  }
  return undefined;
}

/** The day a date starts with, as RSS or Atom writes it. Undefined when that is no real day. */
function dayWritten(text) {
  const atom = /^\s*(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(text);
  const rss = /^\s*(?:[a-z]+,?\s+)?(\d{1,2})\s+([a-z]{3})[a-z]*\.?,?\s+(\d{4})(?!\d)/i.exec(text);
  let year, month, date;
  if (atom) [year, month, date] = [Number(atom[1]), Number(atom[2]), Number(atom[3])];
  else if (rss) {
    [year, month, date] = [
      Number(rss[3]),
      MONTHS.indexOf(rss[2].toLowerCase()) + 1,
      Number(rss[1]),
    ];
  } else return undefined;
  // A day that the calendar does not have, such as the 31st of June, is not a date.
  const day = new Date(Date.UTC(year, month - 1, date));
  const real =
    day.getUTCFullYear() === year && day.getUTCMonth() === month - 1 && day.getUTCDate() === date;
  return real && year >= 1990 && year <= 2100 ? day.toISOString().slice(0, 10) : undefined;
}

/**
 * The words of an item as plain text: its title, who wrote it, and its texts, the short
 * description first and the whole article second (either may be empty).
 */
function wordsOf(item) {
  const first = (...names) => {
    for (const name of names) {
      const text = plainText(element(item, name));
      if (text) return text;
    }
    return '';
  };
  return {
    title: first('title'),
    author: first('dc:creator', 'author'),
    texts: [
      first('description', 'summary', 'media:description'),
      first('content:encoded', 'content'),
    ],
  };
}

/** A pattern that finds a word or phrase as a whole, in any case: "Corso", not "Corsolini". */
function wordPattern(word) {
  return new RegExp(`(?<![\\p{L}\\p{N}])${literal(word.trim())}(?![\\p{L}\\p{N}])`, 'iu');
}

/** Whether an item's title, author or text holds the word its feed is filtered by. */
function mentions(word, { title, author, texts }) {
  return [title, author, ...texts].some((text) => word.test(text));
}

/**
 * The opening of an item's text, cut to size. When the feed is filtered by a word and neither
 * the title nor the opening shows it, the passage around its first mention follows after
 * "[...]", so that a reader can see why the item is here.
 */
function excerptOf({ title, texts }, word) {
  const opening = texts.find((text) => text) ?? '';
  const whole = shorten(opening, MAX_EXCERPT_CHARS);
  if (!word || word.test(title) || word.test(whole)) return whole;
  for (const text of texts) {
    const at = text.search(word);
    if (at === -1) continue;
    const start = Math.max(0, at - BEFORE_MENTION);
    const end = Math.min(text.length, at + AFTER_MENTION);
    // Both ends are moved to a whole word.
    let passage = text.slice(start, end);
    if (start > 0) passage = passage.replace(/^\S*\s/, '');
    if (end < text.length) passage = `${passage.replace(/\s\S*$/, '')}...`;
    const room = MAX_EXCERPT_CHARS - passage.length - ' [...] '.length;
    return `${shorten(opening, room)} [...] ${passage}`;
  }
  return whole;
}

/**
 * A field of a feed as plain text. A feed wraps its text in layers: XML entities around HTML,
 * and often entities again inside that. Each round takes the tags out and decodes one layer.
 * No tag and no angle bracket is left at the end, whatever the layers were.
 */
function plainText(field) {
  let text = field.slice(0, MAX_FIELD_CHARS);
  for (let layer = 0; layer < 4; layer++) text = decodeEntities(stripTags(text));
  return tidy(stripTags(text).replaceAll('>', ' '));
}

/**
 * A text with its markup taken out, in one pass from left to right: a comment, a script and a
 * style go with everything inside them, and every other tag goes alone. A tag that never closes
 * takes the rest of the text with it. No "<" is left in what comes back.
 */
function stripTags(markup) {
  let out = '';
  let at = 0;
  for (;;) {
    const open = markup.indexOf('<', at);
    if (open === -1) return out + markup.slice(at);
    out += markup.slice(at, open);

    const start = markup.slice(open, open + 40);
    const [, closing, written = ''] = /^<(\/?)([a-z][a-z0-9:-]*)?/i.exec(start);
    const name = written.toLowerCase();
    // A "<" that starts no tag, as in "a < b", is a character of its own.
    if (!name && !/^<[/!?]/.test(start)) {
      out += ' ';
      at = open + 1;
      continue;
    }
    let end;
    if (start.startsWith('<!--')) end = find(markup, /-->/g, open);
    else if (!closing && (name === 'script' || name === 'style')) {
      end = find(markup, new RegExp(`</${name}\\s*>`, 'gi'), open);
    } else end = find(markup, />/g, open);
    if (!end) return out;
    if (!INLINE_TAG.test(name)) out += ' ';
    at = end.index + end[0].length;
  }
}

/** A text with its entities turned into the characters they stand for: "&amp;", "&#8217;". */
function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,15});/gi, (whole, name) => {
    if (name[0] !== '#') {
      const code = ENTITIES.get(name) ?? ENTITIES.get(name.toLowerCase());
      return code ? String.fromCodePoint(code) : whole;
    }
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    const real = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return real ? String.fromCodePoint(code) : ' ';
  });
}

/**
 * A text on one line, with single spaces, and without the characters a reader cannot see:
 * control characters, characters that change the direction of text, and the invisible ones that
 * can hide words from a person and still show them to a program.
 */
function tidy(text) {
  return text
    .replace(/\p{Cc}/gu, ' ')
    .replace(/[\p{Cf}\p{Cs}\p{Co}\u{e0100}-\u{e01ef}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A text cut to at most `limit` characters, at a word where it can, with "..." for the cut. */
function shorten(text, limit) {
  if (text.length <= limit) return text;
  const head = text.slice(0, Math.max(0, limit - 3));
  const space = head.lastIndexOf(' ');
  const cut = space > head.length - 40 ? head.slice(0, space) : head;
  // Half of a character that takes two units, such as an emoji, is not left at the end.
  return `${cut.replace(/[\ud800-\udbff]$/, '')}...`;
}

// Run from the command line.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const usage =
    'Usage: node scripts/review/media.mjs --content <content folder> --out <file.json> [--today YYYY-MM-DD]';
  let args;
  try {
    args = readArgs(process.argv.slice(2));
  } catch {
    args = { out: '' };
  }
  if (!args.out) {
    console.error(usage);
    process.exit(2);
  }
  let result;
  try {
    result = await findMedia({
      content: resolve(args.content),
      today: args.today,
      sources: await readSources('media'),
    });
  } catch (error) {
    // A wrong date, a content folder that is not there, or settings that cannot be read.
    console.error(`The media search did not run: ${error.message}`);
    process.exit(1);
  }
  await writeJson(args.out, result);
  const { feeds, answered, items, onSite, found } = result.counts;
  console.log(
    `Media: ${answered} of ${feeds} feeds answered. Of ${items} items in the window, the site has ${onSite} and ${found} ${found === 1 ? 'is' : 'are'} new.`,
  );
  for (const item of result.found) console.log(`- ${item.date} ${item.outlet}: ${item.title}`);
  for (const note of result.notes) console.log(`  note: ${note}`);
}
