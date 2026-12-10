/**
 * The link check of the monthly review: which outside addresses in the content no longer work.
 *
 * Every paper, talk, course and release on the site points somewhere else: a publisher, a code
 * repository, a video. Those places move and close, and nobody notices until a visitor follows a
 * link to nothing. This script collects every outside address in the content, asks each one
 * once, and writes down the ones that are gone, so that a person can repair or remove them.
 *
 * It is careful about what it calls broken, and sorts every answer into one of four groups:
 * - ok: the site answered with the page (200 to 299, except 202), or with a redirect that needs
 *   no following (300 to 399).
 * - dead: the site answered "not found" (404) or "gone" (410). These are the links to repair.
 * - refused: the site is there but does not let an automatic visitor in: a sign-in wall (401,
 *   403), "too many requests" (429), a robot check (202: "accepted" is a promise of a page, not
 *   a page), or any other status not named here, such as 999. A person with a browser may well
 *   get in, so this is not a broken link and it is not judged. These are only counted, by host.
 * - unreachable: the name does not resolve, the connection fails or times out, or the server
 *   answers with an error of its own (500 to 599). The fault may pass, so each of these is
 *   asked a second time before it is reported, and it is reported apart from the dead ones.
 *
 * The content is written by editors and is not trusted, and this runs on a build machine. So an
 * address that points inside a private network (this machine, a home or office network, a
 * cloud's own services) is never asked: it is listed as not asked. Redirects are followed by
 * hand, one step at a time, so that the same rule holds for every address on the way.
 *
 * It reads only the status a site answers with, never the page, and it changes nothing.
 *
 * Usage: node scripts/review/links.mjs --content content --out <file.json> [--today YYYY-MM-DD]
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FOLDERS } from '../content-gate.mjs';
import { readArgs, readEntries, readSources, USER_AGENT, writeJson } from './lib.mjs';

/** What a maintainer can set in scripts/review/sources/links.json, and what is used otherwise. */
const DEFAULTS = {
  /** How many requests may be under way to one host at the same time. */
  perHost: 2,
  /** How many requests may be under way in all. */
  concurrency: 12,
  /** How long one request may take. */
  timeoutSeconds: 20,
  /**
   * How long the whole check may take. Addresses still waiting by then are not asked, and a note
   * says so. Keep it under the time scripts/review/find.mjs allows this part.
   */
  minutes: 6,
  /**
   * How many redirects are followed from one address before giving up on it. A DOI can take six
   * to reach its paper: the resolver, then the publisher's own moves.
   */
  maxRedirects: 10,
  /** Hosts that are never asked, because they refuse every automatic visitor. */
  ignoreHosts: [],
};

/**
 * The ways this script itself gives up on an address, by the code its error carries. Where the
 * reason is written down, "too many times" is told with the number the settings allow.
 */
const GAVE_UP = {
  PRIVATE_ADDRESS: 'it points inside a private network',
  PRIVATE_REDIRECT: 'it redirects to an address inside a private network',
  TOO_MANY_REDIRECTS: 'it redirects too many times',
  REDIRECT_ELSEWHERE: 'it redirects to something that is not a web address',
};

/** Each way a request can fail, by the code Node or this script gives it, in plain words. */
const REASONS = {
  ...GAVE_UP,
  ENOTFOUND: 'the name does not resolve',
  EAI_AGAIN: 'the name does not resolve',
  ECONNREFUSED: 'the connection was refused',
  ECONNRESET: 'the connection was cut off',
  UND_ERR_SOCKET: 'the connection was cut off',
  ETIMEDOUT: 'the connection timed out',
  UND_ERR_CONNECT_TIMEOUT: 'the connection timed out',
};

/** Why an address is left unasked when the whole check has used the time it is allowed. */
const OUT_OF_TIME = 'the check ran out of time';

/** Answers that many sites give to HEAD alone. The address is then asked again with GET. */
const HEAD_NOT_WELCOME = new Set([400, 403, 404, 405, 501]);

/** Answers that send the visitor on to the address in their Location header. */
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** Names that never belong to the public internet: the name itself, and every name under it. */
const PRIVATE_NAMES = ['localhost', 'local', 'internal', 'home.arpa'];

/** The numbered addresses that are not the public internet. */
const PRIVATE_NUMBERS = new BlockList();
for (const [network, bits] of [
  ['0.0.0.0', 8], // "this network"; 0.0.0.0 itself is the unspecified address
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback: this machine
  ['169.254.0.0', 16], // link-local, where clouds keep their own services
  ['172.16.0.0', 12], // private
  ['192.168.0.0', 16], // private
  ['224.0.0.0', 4], // multicast
]) {
  PRIVATE_NUMBERS.addSubnet(network, bits, 'ipv4');
}
for (const [network, bits] of [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['fc00::', 7], // unique-local
  ['fe80::', 10], // link-local
  ['ff00::', 8], // multicast
]) {
  PRIVATE_NUMBERS.addSubnet(network, bits, 'ipv6');
}

/**
 * One address's answer: its group, with the status when it is dead and the reason when it is
 * unreachable or was not asked.
 * @typedef {{ group: 'ok' | 'dead' | 'refused' | 'unreachable' | 'notAsked', status?: number, reason?: string }} Answer
 */

/**
 * Ask every outside address in the content once and report the ones that no longer work.
 *
 * The result holds, besides the fields every part of the review has:
 * - `counts`: how many addresses there are, and how many fell into each group, were ignored, or
 *   were not asked. Together those make up all the addresses;
 * - `dead`: each dead address, the status it answered with, and the entries that use it;
 * - `unreachable`: each address that could not be reached in two tries, why, and where it is used;
 * - `refusedHosts`: how many addresses on each host refused an automatic visitor;
 * - `notAsked`: each address that was not asked, where it is used, and why: it points inside a
 *   private network, or the check ran out of time.
 *
 * It does not throw when a site or a folder fails: it returns what it has, and `notes` says
 * what is missing.
 *
 * @param {object} options
 * @param {string} options.content The content's folder.
 * @param {string} options.today Today's date, as "YYYY-MM-DD".
 * @param {Partial<typeof DEFAULTS>} [options.sources] The settings (sources/links.json).
 * @param {(url: string) => Promise<{ status: number }>} [options.ask] Asks one address and
 *   resolves to the status it answered with, or rejects when there was no answer. An error
 *   whose `code` is "PRIVATE_ADDRESS" says the address was not asked. Tests pass their own;
 *   left out, the address is asked for real (see `askAddress`).
 * @param {() => number} [options.now] The clock, in milliseconds. For tests.
 * @param {(host: string) => boolean} [options.allow] Private hosts the real ask may reach all
 *   the same. Only for tests, which run a small site on this machine.
 */
export async function checkLinks({ content, today, sources = {}, ask, now = Date.now, allow }) {
  const settings = readSettings(sources);
  const askOne =
    ask ??
    ((url) =>
      askAddress(url, {
        timeout: settings.timeoutSeconds * 1000,
        maxRedirects: settings.maxRedirects,
        allow,
      }));
  /** @type {string[]} */
  const notes = [];

  const uses = await collectAddresses(content, notes);
  const addresses = [...uses.keys()].sort();
  const toAsk = addresses.filter((url) => !settings.ignoreHosts.includes(hostOf(url)));

  const deadline = now() + settings.minutes * 60_000;
  const limits = {
    perHost: settings.perHost,
    concurrency: settings.concurrency,
    seconds: settings.timeoutSeconds,
    maxRedirects: settings.maxRedirects,
    timeIsUp: () => now() >= deadline,
  };
  const answers = await askAll(toAsk, askOne, limits);
  // Whatever could not be reached is asked once more, now that the first pass is over.
  const again = toAsk.filter((url) => answers.get(url)?.group === 'unreachable');
  for (const [url, answer] of await askAll(again, askOne, limits)) answers.set(url, answer);

  const counts = {
    addresses: addresses.length,
    ok: 0,
    dead: 0,
    refused: 0,
    unreachable: 0,
    ignored: addresses.length - toAsk.length,
    notAsked: 0,
  };
  const dead = [];
  const unreachable = [];
  const notAsked = [];
  /** @type {Map<string, number>} */
  const refused = new Map();
  /** @type {Map<string, number>} */
  const outOfTime = new Map();
  for (const url of toAsk) {
    // An address with no answer was still waiting when the time was up.
    const answer = answers.get(url) ?? { group: 'notAsked', reason: OUT_OF_TIME };
    const host = hostOf(url);
    counts[answer.group]++;
    if (answer.group === 'dead') dead.push({ url, status: answer.status, in: uses.get(url) });
    if (answer.group === 'unreachable') {
      unreachable.push({ url, reason: answer.reason, in: uses.get(url) });
    }
    if (answer.group === 'refused') refused.set(host, (refused.get(host) ?? 0) + 1);
    if (answer.group === 'notAsked') {
      notAsked.push({ url, in: uses.get(url), reason: answer.reason });
      if (answer.reason === OUT_OF_TIME) outOfTime.set(host, (outOfTime.get(host) ?? 0) + 1);
    }
  }

  const inside = notAsked.filter(({ reason }) => reason === GAVE_UP.PRIVATE_ADDRESS).length;
  if (inside > 0) {
    notes.push(
      inside === 1
        ? 'One address points inside a private network and was not asked. No page of a public website should link there.'
        : `${inside} addresses point inside a private network and were not asked. No page of a public website should link there.`,
    );
  }
  if (outOfTime.size > 0) {
    const where = byCount(outOfTime).map(({ host, count }) => `${count} on ${host}`);
    if (where.length > 5) where.splice(5, Infinity, 'the rest on other hosts');
    notes.push(
      `The check ran out of time with ${notAsked.length - inside} of the addresses not yet asked (${where.join(', ')}).`,
    );
  }
  const asked = counts.ok + counts.dead + counts.refused + counts.unreachable;
  if (counts.unreachable > asked / 2) {
    notes.push(
      `Most of the addresses asked could not be reached (${counts.unreachable} of ${asked}). When most fail together, the fault is more likely the connection of the machine that ran the check than the links.`,
    );
  }

  return {
    kind: 'links',
    checkedAt: today,
    asked: [],
    notes,
    counts,
    dead,
    unreachable,
    refusedHosts: byCount(refused),
    notAsked,
  };
}

/** The settings as given, with the default for each one that is left out or makes no sense. */
function readSettings(sources) {
  const whole = (value, fallback) => (Number.isInteger(value) && value >= 1 ? value : fallback);
  const positive = (value, fallback) => (Number.isFinite(value) && value > 0 ? value : fallback);
  const hosts = Array.isArray(sources.ignoreHosts) ? sources.ignoreHosts : DEFAULTS.ignoreHosts;
  return {
    perHost: whole(sources.perHost, DEFAULTS.perHost),
    concurrency: whole(sources.concurrency, DEFAULTS.concurrency),
    timeoutSeconds: positive(sources.timeoutSeconds, DEFAULTS.timeoutSeconds),
    minutes: positive(sources.minutes, DEFAULTS.minutes),
    maxRedirects: whole(sources.maxRedirects, DEFAULTS.maxRedirects),
    ignoreHosts: hosts.map((host) => String(host).trim().toLowerCase()),
  };
}

/**
 * Every outside address in the content, with the entries that use it. Only the entries in the
 * content's own folders are read: not the editing tool's settings, the README, or anything else.
 * @param {string} content
 * @param {string[]} notes A sentence is added for each folder that cannot be read.
 * @returns {Promise<Map<string, string[]>>} From each address to the files it appears in.
 */
async function collectAddresses(content, notes) {
  /** @type {Map<string, Set<string>>} */
  const uses = new Map();
  for (const folder of Object.keys(FOLDERS)) {
    let entries;
    try {
      entries = await readEntries(content, folder);
    } catch (error) {
      const why = String(error?.message ?? error)
        .split('\n')[0]
        .slice(0, 200);
      notes.push(
        error?.code === 'ENOENT'
          ? `The content has no ${folder}/ folder, so no addresses were read from it.`
          : `The folder ${folder}/ could not be read, so its addresses were not checked: ${why}`,
      );
      continue;
    }
    for (const { file, data } of entries) {
      for (const url of addressesIn(data)) {
        if (!uses.has(url)) uses.set(url, new Set());
        uses.get(url).add(file);
      }
    }
  }
  return new Map([...uses].map(([url, files]) => [url, [...files].sort()]));
}

/**
 * Each value inside an entry, at any depth, that is an http or https address. A sentence that
 * mentions an address is not one.
 * @param {unknown} value
 * @param {Set<object>} [seen] What has been walked already: YAML can make a value hold itself.
 * @returns {Generator<string>}
 */
function* addressesIn(value, seen = new Set()) {
  if (typeof value === 'string') {
    const text = value.trim();
    if (/^https?:\/\/\S+$/i.test(text) && URL.canParse(text)) yield text;
  } else if (value !== null && typeof value === 'object' && !seen.has(value)) {
    seen.add(value);
    for (const inner of Object.values(value)) yield* addressesIn(inner, seen);
  }
}

/** The host an address is on, in lower case, with its port when that is not the usual one. */
function hostOf(url) {
  return new URL(url).host;
}

/**
 * Ask each address once, several at a time: never more than `perHost` to one host, and never
 * more than `concurrency` in all. Once the time is up, the addresses still waiting are dropped.
 * @param {string[]} addresses
 * @param {(url: string) => Promise<{ status: number }>} askOne
 * @param {{ perHost: number, concurrency: number, seconds: number, maxRedirects: number, timeIsUp: () => boolean }} limits
 * @returns {Promise<Map<string, Answer>>} The answer of every address that was asked.
 */
function askAll(addresses, askOne, limits) {
  const { perHost, concurrency, timeIsUp } = limits;
  /** @type {Map<string, Answer>} */
  const answers = new Map();
  const waiting = [...addresses];
  /** @type {Map<string, number>} How many requests are under way to each host. */
  const busy = new Map();
  let underWay = 0;

  return new Promise((done) => {
    const startMore = () => {
      if (timeIsUp()) waiting.length = 0;
      while (underWay < concurrency) {
        // The first address in line whose host has room. An address whose host is busy waits.
        const index = waiting.findIndex((url) => (busy.get(hostOf(url)) ?? 0) < perHost);
        if (index === -1) break;
        const [url] = waiting.splice(index, 1);
        const host = hostOf(url);
        busy.set(host, (busy.get(host) ?? 0) + 1);
        underWay++;
        answerOf(url, askOne, limits).then((answer) => {
          answers.set(url, answer);
          busy.set(host, busy.get(host) - 1);
          underWay--;
          startMore();
        });
      }
      if (underWay === 0) done(answers);
    };
    startMore();
  });
}

/**
 * Ask one address and sort its answer into a group. Never rejects: no answer is a group too.
 * Nothing the site sends is kept but the number of its status.
 * @returns {Promise<Answer>}
 */
async function answerOf(url, askOne, limits) {
  try {
    const status = (await askOne(url))?.status;
    if (!Number.isInteger(status)) {
      return { group: 'unreachable', reason: 'its answer could not be read' };
    }
    if (status === 404 || status === 410) return { group: 'dead', status };
    // 202 is "accepted": a promise of a page, which is what a robot check answers with.
    if (status >= 200 && status < 400 && status !== 202) return { group: 'ok' };
    if (status >= 500 && status < 600) {
      return { group: 'unreachable', reason: `the server answered ${status}` };
    }
    // 202, 401, 403, 429, 999 and the like: the site is there and answers, but not to this visitor.
    return { group: 'refused' };
  } catch (error) {
    if (error?.code === 'PRIVATE_ADDRESS') {
      return { group: 'notAsked', reason: GAVE_UP.PRIVATE_ADDRESS };
    }
    return { group: 'unreachable', reason: reasonFor(error, limits) };
  }
}

/**
 * Why a request failed, in plain words. The error's own message is never passed on: it is
 * written for programmers, and a part of it can come from the other side.
 */
function reasonFor(error, { seconds, maxRedirects }) {
  if (error?.name === 'TimeoutError') return `no answer in ${seconds} seconds`;
  const code = String(error?.cause?.code ?? error?.code ?? '');
  if (code === 'TOO_MANY_REDIRECTS') return `it redirects more than ${maxRedirects} times`;
  if (Object.hasOwn(REASONS, code)) return REASONS[code];
  if (/CERT|TLS|SSL|SIGNATURE/.test(code)) return 'its security certificate could not be verified';
  return 'the connection failed';
}

/** Hosts and their counts as a list, the largest count first. */
function byCount(counts) {
  return [...counts]
    .map(([host, count]) => ({ host, count }))
    .sort((a, b) => b.count - a.count || a.host.localeCompare(b.host));
}

/**
 * Whether a host is inside a private network, going by its name or its number alone: this
 * machine, a home or office network, a cloud's own services. Such a host is never asked.
 * @param {string} host A name, or an IPv4 or IPv6 number, with or without brackets.
 */
export function isPrivateHost(host) {
  const name = bare(host);
  const family = isIP(name);
  if (family) return PRIVATE_NUMBERS.check(name, family === 4 ? 'ipv4' : 'ipv6');
  return PRIVATE_NAMES.some((ending) => name === ending || name.endsWith(`.${ending}`));
}

/**
 * Whether an address leads inside a private network: by the name of its host, by its number, or
 * because the name resolves to such a number. Rejects when the name does not resolve.
 * @param {string} url
 * @param {{ lookup?: typeof dnsLookup, allow?: (host: string) => boolean }} [options] See
 *   `askAddress`.
 */
export async function isPrivateAddress(url, { lookup = dnsLookup, allow = () => false } = {}) {
  const { hostname } = new URL(url);
  if (allow(hostname)) return false;
  if (isPrivateHost(hostname)) return true;
  if (isIP(bare(hostname))) return false;
  const found = await lookup(hostname, { all: true });
  return found.some(({ address }) => isPrivateHost(address));
}

/** A host as a plain name or number: lower case, no brackets around it, no zone or dot after it. */
function bare(host) {
  return String(host)
    .trim()
    .toLowerCase()
    .replace(/^\[(.*)\]$/, '$1')
    .replace(/%.*$/, '')
    .replace(/\.$/, '');
}

/**
 * Ask one address for real and resolve to the status it answers with. HEAD is tried first,
 * because it asks for no page. Many sites refuse HEAD, so a refusal or a failure is followed by
 * one GET, whose page is dropped unread. Rejects when the GET gets no answer.
 *
 * No address inside a private network is asked. The address itself is refused with an error
 * whose `code` is "PRIVATE_ADDRESS", and a redirect that leads to one with "PRIVATE_REDIRECT".
 *
 * @param {string} url
 * @param {object} [options]
 * @param {number} [options.timeout] How long each of the two requests may take, with its
 *   redirects, in milliseconds.
 * @param {number} [options.maxRedirects] How many redirects are followed before giving up.
 * @param {typeof dnsLookup} [options.lookup] Finds the numbers a name resolves to. Tests pass
 *   their own, so that they ask no name server.
 * @param {(host: string) => boolean} [options.allow] Hosts to ask even though they are private.
 *   Only for tests, which run a small site on this machine.
 * @returns {Promise<{ status: number }>}
 */
export async function askAddress(
  url,
  {
    timeout = DEFAULTS.timeoutSeconds * 1000,
    maxRedirects = DEFAULTS.maxRedirects,
    lookup = dnsLookup,
    allow = () => false,
  } = {},
) {
  const how = { timeout, maxRedirects, lookup, allow };
  try {
    const status = await statusOf(url, 'HEAD', how);
    if (!HEAD_NOT_WELCOME.has(status)) return { status };
  } catch (error) {
    // What this script gave up on, it gives up on: GET would be led the same way.
    if (Object.hasOwn(GAVE_UP, error?.code)) throw error;
    // Otherwise the GET decides. Some sites drop a HEAD request without a word.
  }
  return { status: await statusOf(url, 'GET', how) };
}

/**
 * The status one request is answered with at the end of its redirects. They are followed here
 * and not by `fetch`, so that each address on the way is checked before it is asked.
 */
async function statusOf(url, method, { timeout, maxRedirects, lookup, allow }) {
  const signal = AbortSignal.timeout(timeout);
  let address = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (await unlessStopped(isPrivateAddress(address, { lookup, allow }), signal)) {
      throw gaveUp(hop === 0 ? 'PRIVATE_ADDRESS' : 'PRIVATE_REDIRECT');
    }
    const response = await fetch(address, {
      method,
      headers: { 'User-Agent': USER_AGENT, Accept: '*/*' },
      redirect: 'manual',
      signal,
    });
    // Only the status is wanted. Cancelling the body closes the connection before a page arrives.
    await response.body?.cancel().catch(() => {});
    const location = response.headers.get('location');
    if (!REDIRECTS.has(response.status) || location === null) return response.status;
    // The next address is read against this one, so "/paper" and "../paper" lead where they say.
    const next = URL.canParse(location, address) ? new URL(location, address) : null;
    if (next?.protocol !== 'http:' && next?.protocol !== 'https:') {
      throw gaveUp('REDIRECT_ELSEWHERE');
    }
    address = next.href;
  }
  throw gaveUp('TOO_MANY_REDIRECTS');
}

/** The error for one of the ways this script gives up on an address. */
function gaveUp(code) {
  return Object.assign(new Error(GAVE_UP[code]), { code });
}

/**
 * A promise's outcome, or the signal's reason if the signal fires first. Looking up a name has
 * no time limit of its own, and must not outlast the one the request has.
 */
function unlessStopped(promise, signal) {
  return new Promise((done, failed) => {
    const stop = () => failed(signal.reason);
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    promise.then(done, failed).finally(() => signal.removeEventListener('abort', stop));
  });
}

// Run from the command line.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { content, out, today } = readArgs(process.argv.slice(2));
  if (!out) {
    console.error(
      'Usage: node scripts/review/links.mjs --content <content folder> --out <file.json> [--today YYYY-MM-DD]',
    );
    process.exit(2);
  }
  const result = await checkLinks({
    content: resolve(content),
    today,
    sources: await readSources('links'),
  });
  await writeJson(out, result);
  const { counts } = result;
  const asked = counts.ok + counts.dead + counts.refused + counts.unreachable;
  console.log(
    `Links: asked ${asked} of ${counts.addresses} ${counts.addresses === 1 ? 'address' : 'addresses'}. ${counts.ok} ok, ${counts.dead} dead, ${counts.refused} refused, ${counts.unreachable} unreachable.`,
  );
  for (const { url, status } of result.dead) console.log(`- dead (${status}): ${url}`);
  for (const { url, reason } of result.unreachable) {
    console.log(`- unreachable: ${url} (${reason})`);
  }
  for (const { url, reason } of result.notAsked) console.log(`- not asked: ${url} (${reason})`);
  for (const note of result.notes) console.log(`Note: ${note}`);
}
