/**
 * The papers finder of the monthly review: which papers with the professor as an author the site
 * does not list yet, and which of its preprints have since been published. A paper by a member
 * of the group that does not list him as an author is not looked for.
 *
 * A new paper reaches the public indexes long before anyone remembers to add it to the site, and
 * an entry added as a preprint stays one after the paper has appeared at a conference. This
 * script asks two indexes what the professor has published in the last few months, compares the
 * answer with content/publications, and writes down:
 * - found: papers an index lists and the site does not;
 * - changed: site entries marked as preprints that an index now places in a journal or at a
 *   conference.
 *
 * The two indexes:
 * - OpenAlex knows the professor by an author id and says where each work appeared.
 * - arXiv is searched by family name. Its answer includes other people with that name, so only
 *   entries that print one of the professor's accepted spellings are kept.
 * A work both of them list is reported once, from the published record, with both links.
 *
 * A third service, Crossref, is asked about a few papers only. A conference whose proceedings a
 * publisher issues as books (ECCV and MICCAI are two) reaches OpenAlex under the name of the book
 * series, "Lecture notes in computer science", and a series is not a venue. For a paper that is
 * found or changed and has such a venue, Crossref is asked by DOI for the title of the book,
 * which names the conference and its year, and for the name of the conference.
 *
 * A paper is already on the site when its title, reduced to letters and digits, equals a site
 * title, or when its arXiv id or DOI is in a site entry's links.
 *
 * This script only gathers facts: a later step drafts entries, and a person approves them.
 * Everything a service sends is untrusted text. It is read as data, stripped of markup, cut to a
 * sane length, and never run. Every address in the result is built here from an id of a known
 * shape; none is copied from an answer.
 *
 * The settings are in scripts/review/sources/papers.json.
 *
 * Usage: node scripts/review/papers.mjs --content content --out <file.json> [--today YYYY-MM-DD]
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getText, normalizeTitle, readArgs, readEntries, readSources, writeJson } from './lib.mjs';

/** The kinds of paper the site has (src/content.config.ts). */
const SITE_TYPES = ['conference', 'journal', 'preprint', 'report', 'chapter', 'thesis'];

/** How the site's entries write a paper's two lasting links (content/publications). */
const ARXIV_LINK = 'https://arxiv.org/abs/';
const DOI_LINK = 'https://doi.org/';

/** The only fields asked of OpenAlex: the ones read below. */
const OPENALEX_FIELDS = [
  'id',
  'doi',
  'title',
  'publication_date',
  'type',
  'authorships',
  'primary_location',
  'locations',
  'ids',
  'abstract_inverted_index',
].join(',');

/** How many times a request to arXiv is repeated when arXiv is busy. */
const ARXIV_RETRIES = 2;

/** What is said of an index that answers with something other than its usual form. */
const UNEXPECTED = 'its answer was not in the form expected';

// Limits on what is read and kept of an answer. An honest answer is far below every one of them.
/** An answer longer than this many characters is not read at all. */
const MAX_ANSWER = 20_000_000;
/** No field is read past this many characters, however long an index makes it. */
const MAX_FIELD = 5000;
const MAX_TITLE = 300;
const MAX_NAME = 80;
const MAX_VENUE = 200;
const MAX_AUTHORS = 100;
/** The most papers that each get a note of their own when no book is named for them. */
const MAX_BOOK_NOTES = 5;
/** An abstract is cut to 900 characters, which is well under this many words. */
const MAX_ABSTRACT_WORDS = 600;

const DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;

/**
 * An arXiv id inside an arXiv address or an arXiv DOI: "2606.25905", or the older "cs/0501001".
 * A version ("v2") after it is not part of the id.
 */
const ARXIV_ID =
  /(?:arxiv\.org\/(?:abs|pdf)\/|10\.48550\/arxiv\.)(\d{4}\.\d{4,5}(?!\d)|[a-z-]+(?:\.[a-z]{2})?\/\d{7}(?!\d))/i;

/** A DOI, on its own or after the address of the DOI resolver. */
const DOI = /^(?:https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/[^\s"'<>\\]{1,200})$/i;

/** Something that a browser would read as a tag: "<b>", "</script>", "<!-- note -->". */
const TAG = /<[a-z/!?][^<>]*>/gi;

/** The named characters XML has, and that titles copied from a web page often carry. */
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/**
 * One work as one index describes it.
 * @typedef {object} PaperRecord
 * @property {string} title
 * @property {string} key The title reduced to letters and digits, or '' when nothing is left.
 * @property {string[]} authors Full names, in the paper's order.
 * @property {string} date "YYYY-MM-DD".
 * @property {string} type One of SITE_TYPES.
 * @property {string} venue The index's name for where it appeared, or '' when it gives none.
 * @property {boolean} inSeries Whether that name is a book series, and not the book itself.
 * @property {string} arxivId Without a version, or '' when the index gives none.
 * @property {string} doi In lower case, without the resolver's address, or ''.
 * @property {'OpenAlex' | 'arXiv'} source
 * @property {string} sourceUrl The record's own page.
 * @property {string} abstract Plain text, or ''.
 */

/**
 * What one index answered: the papers it lists, and what was set aside and why.
 * @typedef {object} Answer
 * @property {PaperRecord[]} records
 * @property {string[]} problems What went wrong with the index itself, in full sentences.
 * @property {{ title: string, type: string }[]} notPapers Works of a type that is not a paper.
 * @property {{ title: string, name: string }[]} otherNames Works that print an unknown spelling.
 * @property {number} otherPeople Entries by other people with the same family name.
 * @property {number} unreadable Records without a usable id, title or date.
 * @property {number} outside Records dated before the months asked for.
 */

/**
 * One work as the result gives it, put together from the records that describe it.
 * @typedef {object} Paper
 * @property {string} title
 * @property {string[]} authors
 * @property {string} date "YYYY-MM-DD".
 * @property {number} year
 * @property {string} type One of SITE_TYPES.
 * @property {string} venue
 * @property {boolean} inSeries Whether the venue is a book series, and not the book itself.
 * @property {{ arxiv?: string, doi?: string }} links
 * @property {string} doi In lower case, without the resolver's address, or ''.
 * @property {'OpenAlex' | 'arXiv'} source
 * @property {string} sourceUrl
 * @property {string} abstract Plain text, or ''.
 */

/**
 * Where a paper appeared, as the result gives it: `venue` alone, or, for a paper that OpenAlex
 * places in a book series, the fields nameBooks adds.
 * @typedef {{ venue: string, series?: string, event?: string, venueIsSeries?: true }} Venue
 */

/**
 * Ask the indexes for the professor's recent papers and compare them with the site.
 *
 * The result holds, besides the fields every part of the review has:
 * - `found`: papers that are not on the site, newest first, at most `maxFound` of them. Each
 *   has `title`, `authors`, `date`, `year`, `type`, `venue`, `links` (`arxiv`, `doi`),
 *   `source`, `sourceUrl`, and an `abstract` when an index gives one.
 * - `changed`: site entries of type preprint that an index now gives a journal or a conference
 *   for. Each has the entry's `id`, `file` and `title`, the record's `sourceUrl`, and `now`:
 *   the `venue`, `type` and `date` the index gives, and the `doi` link when it gives one.
 * - `counts`: `asked` is how many different papers the indexes listed, `onSite` how many of
 *   those the site has, `found` and `changed` the lengths of the two lists.
 *
 * A found paper, or the `now` of a changed one, that OpenAlex places in a book series has more
 * to say about its venue. When Crossref names the book, `venue` is the book's title and `series`
 * the name of the series. When it does not, `venue` is still the series and `venueIsSeries` is
 * true. Either way, `event` is the name of the conference when Crossref gives one.
 *
 * It does not throw when a service fails: it returns what the others gave, and `notes` says
 * what is missing. It does throw when the content or the settings cannot be read, because
 * without them every paper would look new.
 *
 * @param {object} options
 * @param {string} options.content The content's folder.
 * @param {string} options.today Today's date, as "YYYY-MM-DD".
 * @param {Record<string, any>} options.sources The settings (sources/papers.json).
 * @param {(url: string, options?: object) => Promise<string>} [options.get] Returns a page's
 *   text. Tests pass their own, so that they never touch the network.
 */
export async function findPapers({ content, today, sources, get = getText }) {
  if (!DATE.test(String(today))) {
    throw new Error(`Today's date must look like 2026-12-01, and "${today}" does not.`);
  }
  checkSettings(sources);
  const months = sources.months ?? 9;
  const maxFound = sources.maxFound ?? 40;
  const maxAbstract = sources.maxAbstract ?? 900;
  const from = monthsBefore(today, months);
  const names = new Set(sources.authorNames.map(nameKey));
  const site = siteIndex(await readEntries(content, 'publications'));

  const series = {
    kinds: sources.crossref.seriesKinds ?? [],
    names: new Set((sources.crossref.seriesNames ?? []).map(normalizeTitle)),
  };
  const asking = { names, series, from, today, maxAbstract, get };
  const openalex = await askOpenAlex(sources.openalex, asking);
  const arxiv = await askArxiv(sources.arxiv, asking);

  const works = sameWorks([...openalex.records, ...arxiv.records]);
  /** Papers the site does not have. */
  const missing = [];
  /** Site entries marked as preprints, each with the published paper an index now lists. */
  const moved = [];
  let onSite = 0;
  for (const work of works) {
    const paper = describe(work);
    const entries = siteEntries(work, site);
    if (entries.length === 0) {
      missing.push(paper);
      continue;
    }
    onSite++;
    // A preprint on the site has moved on when an index names a journal or a conference for it,
    // and the site does not already list that published version as an entry of its own.
    const published = ['journal', 'conference'].includes(paper.type) && paper.venue !== '';
    if (published && entries.every(({ data }) => data.type === 'preprint')) {
      for (const entry of entries) moved.push({ entry, paper });
    }
  }
  missing.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
  const listed = missing.slice(0, maxFound);

  // Only the papers that are reported are looked up in Crossref, never the ones the site has.
  const reported = new Set([...listed, ...moved.map(({ paper }) => paper)]);
  const books = await nameBooks(
    [...reported].filter(({ inSeries }) => inSeries),
    sources.crossref,
    { series, get },
  );
  /** @returns {Venue} */
  const where = (paper) => books.venues.get(paper) ?? { venue: paper.venue };

  const found = listed.map((paper) => {
    const { title, authors, date, year, type, links, source, sourceUrl, abstract } = paper;
    const item = { title, authors, date, year, type, ...where(paper), links, source, sourceUrl };
    if (abstract) item.abstract = abstract;
    return item;
  });
  const changed = moved.map(({ entry, paper }) => {
    const now = { ...where(paper), type: paper.type, date: paper.date };
    if (paper.links.doi) now.doi = paper.links.doi;
    const { id, file, data } = entry;
    return { id, file, title: String(data.title), now, sourceUrl: paper.sourceUrl };
  });

  const notes = [
    ...openalex.problems,
    ...arxiv.problems,
    `Asked for works dated ${from} or later (the last ${months} months). Papers listed: ${openalex.records.length} by OpenAlex, ${arxiv.records.length} by arXiv, ${works.length} different in all.`,
  ];
  if (missing.length > maxFound) {
    notes.push(
      `${missing.length} papers are not on the site. Only the newest ${maxFound} are listed here.`,
    );
  }
  notes.push(
    ...books.notes,
    ...setAsideNotes(openalex, arxiv, from),
    `How OpenAlex's types are read: ${inWords(sources.openalex.types ?? {})}.`,
    `Any other OpenAlex type takes the kind of its venue: ${inWords(sources.openalex.typesByVenue ?? {})}; with no venue it is ${sources.openalex.typeOtherwise}. An arXiv entry is always a preprint.`,
    `Works of these OpenAlex types are not papers and are always left out: ${(sources.openalex.dropTypes ?? []).join(', ')}.`,
  );

  return {
    kind: 'papers',
    checkedAt: today,
    asked: ['OpenAlex', 'arXiv', ...(books.asked > 0 ? ['Crossref'] : [])],
    notes,
    counts: { asked: works.length, onSite, found: found.length, changed: changed.length },
    found,
    changed,
  };
}

/** Stop with a plain reason when the settings lack something or name a type the site lacks. */
function checkSettings(sources) {
  const { authorNames, openalex, arxiv, crossref } = sources ?? {};
  const complete =
    Array.isArray(authorNames) &&
    authorNames.length > 0 &&
    openalex?.api &&
    openalex?.page &&
    openalex?.authorId &&
    openalex?.typeOtherwise &&
    arxiv?.api &&
    arxiv?.search &&
    crossref?.api;
  if (!complete) {
    throw new Error(
      'sources/papers.json must give authorNames, openalex.api, openalex.page, openalex.authorId, openalex.typeOtherwise, arxiv.api, arxiv.search and crossref.api.',
    );
  }
  const types = [
    ...Object.values(openalex.types ?? {}),
    ...Object.values(openalex.typesByVenue ?? {}),
    openalex.typeOtherwise,
  ];
  const unknown = types.find((type) => !SITE_TYPES.includes(type));
  if (unknown !== undefined) {
    throw new Error(
      `sources/papers.json reads a type as "${unknown}", which is not a kind of paper the site has (${SITE_TYPES.join(', ')}).`,
    );
  }
}

/**
 * The date `months` months before `today`. A day the earlier month does not have becomes that
 * month's last day: nine months before 30 November is 28 February.
 */
function monthsBefore(today, months) {
  const [year, month, day] = today.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 - months, 1));
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  date.setUTCDate(Math.min(day, lastDay.getUTCDate()));
  return date.toISOString().slice(0, 10);
}

// What the site has already.

/**
 * The site's papers, by each thing a paper can be recognized by. Two entries can share a title
 * (a report and the conference paper it became), so every key leads to a list.
 * @param {{ id: string, file: string, data: Record<string, any> }[]} entries
 */
function siteIndex(entries) {
  const site = { byTitle: new Map(), byArxiv: new Map(), byDoi: new Map() };
  const add = (map, key, entry) => {
    if (key) map.set(key, [...(map.get(key) ?? []), entry]);
  };
  for (const entry of entries) {
    add(site.byTitle, normalizeTitle(entry.data.title), entry);
    for (const link of Object.values(object(entry.data.links))) {
      add(site.byArxiv, arxivIdIn(link), entry);
      add(site.byDoi, doiIn(link), entry);
    }
  }
  return site;
}

/** The site entries that are this work: by title, by arXiv id, or by DOI. */
function siteEntries(work, site) {
  const entries = new Set();
  for (const { key, arxivId, doi } of work) {
    const same = [site.byTitle.get(key), site.byArxiv.get(arxivId), site.byDoi.get(doi)];
    for (const entry of same.flat()) if (entry) entries.add(entry);
  }
  return [...entries];
}

// Putting the two indexes together.

/**
 * Group the records that describe one work: the same title, the same arXiv id (one is the
 * preprint of the other), or the same DOI.
 * @param {PaperRecord[]} records
 * @returns {PaperRecord[][]}
 */
function sameWorks(records) {
  const works = [];
  const same = (a, b) =>
    (a.key !== '' && a.key === b.key) ||
    (a.arxivId !== '' && a.arxivId === b.arxivId) ||
    (a.doi !== '' && a.doi === b.doi);
  for (const record of records) {
    const work = works.find((group) => group.some((other) => same(record, other)));
    if (work) work.push(record);
    else works.push([record]);
  }
  return works;
}

/**
 * One work as the result gives it. The published record is preferred to a preprint, and for a
 * preprint arXiv's own record to OpenAlex's copy of it. Links and the abstract are taken from
 * whichever record has them.
 * @param {PaperRecord[]} work
 * @returns {Paper}
 */
function describe(work) {
  const best =
    work.find(({ type }) => type !== 'preprint') ??
    work.find(({ source }) => source === 'arXiv') ??
    work[0];
  const bestFirst = [best, ...work];
  const arxivId = bestFirst.find((record) => record.arxivId)?.arxivId;
  const doi = bestFirst.find((record) => record.doi)?.doi;
  const abstract = bestFirst.find((record) => record.abstract)?.abstract;
  const links = {};
  if (arxivId) links.arxiv = `${ARXIV_LINK}${arxivId}`;
  if (doi) links.doi = `${DOI_LINK}${doi}`;
  return {
    title: best.title,
    authors: best.authors,
    date: best.date,
    year: Number(best.date.slice(0, 4)),
    type: best.type,
    venue: best.venue,
    inSeries: best.inSeries,
    links,
    doi: doi ?? '',
    source: best.source,
    sourceUrl: best.sourceUrl,
    abstract: abstract ?? '',
  };
}

// OpenAlex.

/**
 * Ask OpenAlex for the works it lists under the professor's author id, dated `from` or later,
 * newest first, a page at a time.
 * @returns {Promise<Answer>}
 */
async function askOpenAlex(settings, { names, series, from, maxAbstract, get }) {
  const answer = emptyAnswer();
  const perPage = settings.perPage ?? 100;
  const maxPages = settings.maxPages ?? 5;
  let listed = 0;
  let seen = 0;
  try {
    for (let page = 1; page <= maxPages; page++) {
      const query = new URLSearchParams({
        filter: `author.id:${settings.authorId},from_publication_date:${from}`,
        sort: 'publication_date:desc',
        'per-page': String(perPage),
        page: String(page),
        select: OPENALEX_FIELDS,
      });
      const text = await get(`${settings.api}?${query}`, {
        timeout: (settings.timeoutSeconds ?? 20) * 1000,
        headers: { Accept: 'application/json' },
      });
      const { results, count } = readOpenAlexPage(text);
      listed = count;
      seen += results.length;
      for (const work of results.slice(0, perPage)) {
        sortInto(answer, readOpenAlexWork(work, { settings, names, series, from, maxAbstract }));
      }
      if (results.length === 0 || seen >= listed) break;
    }
    if (seen < listed) answer.problems.push(whatIsMissing('OpenAlex', listed, seen));
  } catch (error) {
    answer.problems.push(whatFailed('OpenAlex', error, seen));
  }
  return answer;
}

/** One page of OpenAlex's answer: its works, and how many it says there are in all. */
function readOpenAlexPage(text) {
  const page = readJson(text);
  if (!Array.isArray(object(page).results)) throw new Error(UNEXPECTED);
  const count = object(page.meta).count;
  return { results: page.results, count: Number.isInteger(count) && count > 0 ? count : 0 };
}

/**
 * Read one of OpenAlex's works: a paper, or the reason it is set aside.
 * @returns {{ record: PaperRecord } | { setAside: string, title?: string, type?: string, name?: string }}
 */
function readOpenAlexWork(raw, { settings, names, series, from, maxAbstract }) {
  const work = object(raw);
  // OpenAlex names a work by an address that ends in its id, "W" and digits.
  const id = /(?:^|\/)(W\d{1,15})$/.exec(String(work.id))?.[1];
  const title = plainText(work.title, MAX_TITLE);
  const date = String(work.publication_date);
  if (!id || !title || !DATE.test(date)) return { setAside: 'unreadable' };
  if (date < from) return { setAside: 'outside' };

  const ownType = plainText(work.type, 40);
  if ((settings.dropTypes ?? []).includes(ownType)) {
    return { setAside: 'notPapers', title, type: ownType };
  }

  // The name each author is printed under on the paper. OpenAlex's own name for a person can
  // differ from it, and the paper's is the one a publication list should show.
  const authorships = list(work.authorships).map(object);
  const printed = ({ raw_author_name: name, author }) =>
    firstNameFirst(plainText(name, MAX_NAME)) || plainText(object(author).display_name, MAX_NAME);
  // An index can put a paper under the wrong person. When the name printed for the professor is
  // not one of the accepted spellings, the paper is set aside and a note names it.
  const own = authorships.find(({ author }) =>
    String(object(author).id).endsWith(`/${settings.authorId}`),
  );
  if (own && !names.has(nameKey(printed(own)))) {
    return { setAside: 'otherNames', title, name: printed(own) };
  }

  const addresses = [work.doi, object(work.ids).arxiv];
  for (const place of list(work.locations).slice(0, 20).map(object)) {
    addresses.push(place.landing_page_url, place.doi);
  }
  const arxivId = addresses.map(arxivIdIn).find(Boolean) ?? '';
  const type = siteType(work, settings);
  const venue = venueOf(work, type, arxivId);
  const venueKind = object(object(work.primary_location).source).type;
  return {
    record: {
      title,
      key: normalizeTitle(title),
      authors: authorships.slice(0, MAX_AUTHORS).map(printed).filter(Boolean),
      date,
      type,
      venue,
      inSeries:
        venue !== '' &&
        (series.kinds.includes(venueKind) || series.names.has(normalizeTitle(venue))),
      arxivId,
      doi: doiIn(work.doi),
      source: 'OpenAlex',
      sourceUrl: `${settings.page}${id}`,
      abstract: abstractOf(work.abstract_inverted_index, maxAbstract),
    },
  };
}

/**
 * The site's kind of paper for one of OpenAlex's works: by OpenAlex's own type when the settings
 * name it, otherwise by the kind of venue it appeared in.
 */
function siteType(work, settings) {
  const types = settings.types ?? {};
  const byVenue = settings.typesByVenue ?? {};
  // Object.hasOwn, because the type is the index's word: "constructor" must not find anything.
  if (typeof work.type === 'string' && Object.hasOwn(types, work.type)) return types[work.type];
  const kind = object(object(work.primary_location).source).type;
  if (typeof kind === 'string' && Object.hasOwn(byVenue, kind)) return byVenue[kind];
  return settings.typeOtherwise;
}

/** OpenAlex's name for where a work appeared, or "arXiv" for a preprint that is on arXiv. */
function venueOf(work, type, arxivId) {
  if (type === 'preprint' && arxivId) return 'arXiv';
  const place = object(work.primary_location);
  const listed = plainText(object(place.source).display_name, MAX_VENUE);
  const printed = plainText(place.raw_source_name, MAX_VENUE);
  // A repository is where a copy is kept, not where a published paper appeared, so for one the
  // name printed on the record comes first.
  const copy = object(place.source).type === 'repository' && type !== 'preprint';
  return copy ? printed || listed : listed || printed;
}

/**
 * An abstract as text. OpenAlex gives it as a list of words, each with the places it stands at.
 * Only places near the start are read, so a huge place number cannot make this build anything
 * huge.
 */
function abstractOf(index, max) {
  const words = [];
  for (const [word, places] of Object.entries(object(index))) {
    if (!Array.isArray(places)) continue;
    for (const place of places.slice(0, MAX_ABSTRACT_WORDS)) {
      if (Number.isInteger(place) && place >= 0 && place < MAX_ABSTRACT_WORDS) {
        words.push([place, word]);
      }
    }
    if (words.length > MAX_ABSTRACT_WORDS * 2) break;
  }
  words.sort((a, b) => a[0] - b[0]);
  return plainText(words.map(([, word]) => word.slice(0, 60)).join(' '), max);
}

// arXiv.

/**
 * Ask arXiv for the entries by anyone with the professor's family name, submitted from `from`
 * to today, newest first, and keep those that print one of the accepted spellings.
 * @returns {Promise<Answer>}
 */
async function askArxiv(settings, { names, from, today, maxAbstract, get }) {
  const answer = emptyAnswer();
  const perPage = settings.perPage ?? 100;
  const maxPages = settings.maxPages ?? 5;
  const digits = (date) => date.replaceAll('-', '');
  const submitted = `submittedDate:[${digits(from)}0000 TO ${digits(today)}2359]`;
  let listed = 0;
  let seen = 0;
  try {
    for (let page = 0; page < maxPages; page++) {
      const query = new URLSearchParams({
        search_query: `${settings.search} AND ${submitted}`,
        sortBy: 'submittedDate',
        sortOrder: 'descending',
        start: String(page * perPage),
        max_results: String(perPage),
      });
      if (page > 0) await pause(settings);
      const xml = readable(await getPatiently(get, `${settings.api}?${query}`, settings));
      if (!/<feed[\s>]/.test(xml.slice(0, 2000))) throw new Error(UNEXPECTED);
      const total = (tagTexts(xml, 'opensearch:totalResults', 1)[0] ?? '').trim();
      listed = /^\d{1,9}$/.test(total) ? Number(total) : 0;
      const entries = tagTexts(xml, 'entry', perPage);
      seen += entries.length;
      for (const entry of entries) {
        sortInto(answer, readArxivEntry(entry, { names, from, maxAbstract }));
      }
      if (entries.length === 0 || seen >= listed) break;
    }
    if (seen < listed) answer.problems.push(whatIsMissing('arXiv', listed, seen));
  } catch (error) {
    answer.problems.push(whatFailed('arXiv', error, seen));
  }
  return answer;
}

/**
 * Ask arXiv for one page. arXiv asks for no more than one request every three seconds, so a
 * request that fails is repeated here, after the pause, and not by the shared library, which
 * waits less.
 */
async function getPatiently(get, url, settings) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await get(url, { timeout: (settings.timeoutSeconds ?? 20) * 1000, retries: 0 });
    } catch (error) {
      if (error?.final || attempt === ARXIV_RETRIES) throw error;
      await pause(settings);
    }
  }
}

/** Wait as long as the settings of a service say between two requests to it. */
function pause(settings) {
  return new Promise((done) => setTimeout(done, (settings.pauseSeconds ?? 3) * 1000));
}

/**
 * Read one entry of arXiv's answer: a paper, or the reason it is set aside.
 * @returns {{ record: PaperRecord } | { setAside: string }}
 */
function readArxivEntry(entry, { names, from, maxAbstract }) {
  const text = (name, max) => plainText(tagTexts(entry, name, 1)[0], max);
  const arxivId = arxivIdIn(text('id', 200));
  const title = text('title', MAX_TITLE);
  const date = text('published', 40).slice(0, 10);
  if (!arxivId || !title || !DATE.test(date)) return { setAside: 'unreadable' };
  if (date < from) return { setAside: 'outside' };

  const authors = tagTexts(entry, 'author', MAX_AUTHORS)
    .map((author) => plainText(tagTexts(author, 'name', 1)[0], MAX_NAME))
    .filter(Boolean);
  if (!authors.some((author) => names.has(nameKey(author)))) return { setAside: 'otherPeople' };

  return {
    record: {
      title,
      key: normalizeTitle(title),
      authors,
      date,
      // arXiv gives a journal reference only as free text, with no type, so its entries stay
      // preprints here. The DOI of a published version is kept as a link.
      type: 'preprint',
      venue: 'arXiv',
      inSeries: false,
      arxivId,
      doi: doiIn(text('arxiv:doi', 300)),
      source: 'arXiv',
      sourceUrl: `${ARXIV_LINK}${arxivId}`,
      abstract: text('summary', maxAbstract),
    },
  };
}

/**
 * The inside of each <name>...</name> in a piece of XML, in order, up to `max` of them. There
 * is no XML library here, and none is needed: arXiv's answer is flat, and whatever this returns
 * is treated as untrusted text by its caller.
 */
function tagTexts(xml, name, max) {
  const close = `</${name}>`;
  return xml
    .split(new RegExp(`<${name}(?:\\s[^<>]*)?>`))
    .slice(1, max + 1)
    .map((piece) => piece.slice(0, Math.max(piece.indexOf(close), 0)));
}

// Crossref.

/**
 * Find the book each of these papers is in. OpenAlex gives them a book series for a venue, and
 * Crossref knows the book by the paper's DOI.
 *
 * Returns each paper's venue as the result will give it (see Venue), how many requests were
 * made, and the notes. It never throws and never drops a paper: when Crossref fails, is not
 * asked, or names no book, the paper keeps the series as its venue, is marked as such, and has a
 * note of its own that says why.
 *
 * Crossref is asked about one paper at a time, about no more papers than the settings allow, and
 * for no longer than they allow: the whole review of the papers has a few minutes, and this is
 * the least of it. After a failure, other than Crossref not knowing a DOI, it is not asked again
 * in this run.
 * @param {Paper[]} papers
 * @returns {Promise<{ venues: Map<Paper, Venue>, asked: number, notes: string[] }>}
 */
async function nameBooks(papers, settings, { series, get }) {
  const venues = new Map();
  const unnamed = [];
  const most = settings.maxRequests ?? 10;
  const deadline = Date.now() + (settings.maxSeconds ?? 60) * 1000;
  let asked = 0;
  /** Why Crossref is not asked any more, once it has failed or has taken too long. */
  let stopped = '';
  for (const paper of papers) {
    let book = '';
    let event = '';
    let why = '';
    if (!paper.doi) why = 'it has no DOI to ask Crossref by';
    else if (stopped) why = stopped;
    else if (asked >= most)
      why = `only ${count(most, 'paper is', 'papers are')} looked up in one run`;
    else if (Date.now() > deadline) why = stopped = 'there was no time left to ask Crossref';
    else {
      try {
        if (asked > 0) await pause(settings);
        asked++;
        const text = await get(`${settings.api}${encodeURIComponent(paper.doi)}`, {
          timeout: (settings.timeoutSeconds ?? 15) * 1000,
          retries: 1,
          headers: { Accept: 'application/json' },
        });
        ({ book, event } = readCrossref(text, paper, series));
        if (!book) why = 'Crossref names no book for it';
      } catch (error) {
        const unknown = error?.status === 404;
        why = unknown
          ? 'Crossref does not know its DOI'
          : `Crossref failed (${plainText(String(error?.message ?? error), 80) || 'no reason given'})`;
        if (!unknown) stopped = 'Crossref was not asked again after it failed';
      }
    }
    /** @type {Venue} */
    const venue = { venue: book || paper.venue };
    if (book) venue.series = paper.venue;
    if (event) venue.event = event;
    if (!book) venue.venueIsSeries = true;
    venues.set(paper, venue);
    if (!book) unnamed.push({ title: paper.title, why });
  }

  const notes = [];
  if (asked > 0) {
    notes.push(
      `Crossref was asked for the book of ${count(asked, 'paper')} that OpenAlex places only in a book series.`,
    );
  }
  for (const { title, why } of unnamed.slice(0, MAX_BOOK_NOTES)) {
    notes.push(`The venue of "${cut(title, 80)}" is still the name of a book series: ${why}.`);
  }
  if (unnamed.length > MAX_BOOK_NOTES) {
    notes.push(
      `${count(unnamed.length - MAX_BOOK_NOTES, 'more paper keeps', 'more papers keep')} the name of a book series as venue.`,
    );
  }
  return { venues, asked, notes };
}

/**
 * What Crossref says of the book a paper is in: the book's title, and the name of the conference
 * the book is the proceedings of. Each is '' when Crossref does not give it.
 *
 * Crossref lists what a work is contained in, the widest first: the series, then the book. The
 * book is the last of them that is not a series. The conference is the work's event, or, for a
 * publisher that states it among its assertions about the work, the one named "conference_name".
 */
function readCrossref(text, paper, series) {
  const message = object(object(readJson(text)).message);
  // An answer about some other work says nothing about this one.
  if (doiIn(message.DOI) !== paper.doi) throw new Error(UNEXPECTED);
  const isSeries = (title) =>
    series.names.has(normalizeTitle(title)) ||
    normalizeTitle(title) === normalizeTitle(paper.venue);
  const titles = list(message['container-title'])
    .slice(0, 10)
    .map((title) => plainText(title, MAX_VENUE))
    .filter((title) => title && !isSeries(title));
  const stated = list(message.assertion)
    .slice(0, 200)
    .map(object)
    .find(({ name }) => name === 'conference_name');
  return {
    book: titles.at(-1) ?? '',
    event: plainText(object(message.event).name, MAX_VENUE) || plainText(stated?.value, MAX_VENUE),
  };
}

// What the services share.

/** @returns {Answer} */
function emptyAnswer() {
  return {
    records: [],
    problems: [],
    notPapers: [],
    otherNames: [],
    otherPeople: 0,
    unreadable: 0,
    outside: 0,
  };
}

/** A service's answer, refused when it is not text or is longer than an honest one could be. */
function readable(answer) {
  if (typeof answer !== 'string') throw new Error(UNEXPECTED);
  if (answer.length > MAX_ANSWER) throw new Error('its answer was too long to read');
  return answer;
}

/** A service's answer read as JSON. */
function readJson(answer) {
  try {
    return JSON.parse(readable(answer));
  } catch (error) {
    // The parser's own message quotes the answer, which is not to be passed on.
    throw error instanceof SyntaxError ? new Error(UNEXPECTED) : error;
  }
}

/** Put one record that was read where it belongs in the answer: kept, or set aside. */
function sortInto(answer, { record, setAside, ...about }) {
  if (record) answer.records.push(record);
  else if (Array.isArray(answer[setAside])) answer[setAside].push(about);
  else answer[setAside]++;
}

/** A sentence for an index that failed, at once or after some of its answer was read. */
function whatFailed(index, error, seen) {
  // The reasons are this script's own or the shared library's. They are still cut and cleaned,
  // in case one ever carries a piece of an answer.
  const reason = plainText(String(error?.message ?? error), 120) || 'no reason was given';
  return seen > 0
    ? `${index} stopped answering after ${count(seen, 'record')} (${reason}). The rest could not be read.`
    : `${index} could not be read (${reason}). Papers that only it lists are missing here.`;
}

/** A sentence for an index that lists more than was read from it. */
function whatIsMissing(index, listed, seen) {
  return `${index} lists ${count(listed, 'record')} for these months and only ${seen} could be read. The oldest are missing here.`;
}

/** The notes on what was set aside, for a person to check that nothing real was lost. */
function setAsideNotes(openalex, arxiv, from) {
  const notes = [];
  if (openalex.otherNames.length > 0) {
    notes.push(
      `Left out, because the paper prints a name that is not an accepted spelling of the professor's (see authorNames in sources/papers.json): ${few(openalex.otherNames, 2, ({ title, name }) => `"${cut(title, 45)}" (${cut(name, 25)})`)}.`,
    );
  }
  if (openalex.notPapers.length > 0) {
    notes.push(
      `Left out, because OpenAlex's type for it is not a paper: ${few(openalex.notPapers, 3, ({ title, type }) => `"${cut(title, 45)}" (${type})`)}.`,
    );
  }
  if (arxiv.otherPeople > 0) {
    notes.push(
      `Left out of arXiv's answer: ${count(arxiv.otherPeople, 'entry', 'entries')} by other people with the same family name.`,
    );
  }
  for (const [index, { unreadable, outside }] of [
    ['OpenAlex', openalex],
    ['arXiv', arxiv],
  ]) {
    if (unreadable > 0) {
      notes.push(
        `Skipped: ${count(unreadable, 'record')} from ${index} with no usable id, title or date.`,
      );
    }
    if (outside > 0) {
      notes.push(`Ignored: ${count(outside, 'record')} from ${index} dated before ${from}.`);
    }
  }
  return notes;
}

/**
 * The first few of a list, each shown by `show`, and how many more there are. A note is one line
 * of a page a person reads, so it names a few papers and counts the rest.
 */
function few(items, most, show) {
  const more = items.length > most ? `, and ${items.length - most} more` : '';
  return `${items.slice(0, most).map(show).join(', ')}${more}`;
}

/** A number with its noun: "1 record", "3 records". */
function count(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** A table of the settings in words: { a: 'x', b: 'x', c: 'y' } is "a and b are x; c is y". */
function inWords(table) {
  const groups = new Map();
  for (const [from, to] of Object.entries(table)) {
    groups.set(to, [...(groups.get(to) ?? []), from]);
  }
  return [...groups]
    .map(([to, from]) => {
      const list = from.length > 1 ? `${from.slice(0, -1).join(', ')} and ${from.at(-1)}` : from[0];
      return `${list} ${from.length > 1 ? 'are' : 'is'} ${to}`;
    })
    .join('; ');
}

// Untrusted text.

/**
 * Text from an index made plain: named characters decoded, markup removed, line breaks and
 * invisible characters gone, spaces single, and cut to `max` characters. Anything that is not
 * text becomes ''.
 */
function plainText(value, max) {
  if (typeof value !== 'string') return '';
  let text = value
    .slice(0, MAX_FIELD)
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/gi, decoded);
  // Tags are removed until none is left, so that one hidden inside another does not survive.
  for (let pass = 0, before = ''; pass < 20 && before !== text; pass++) {
    before = text;
    text = text.replace(TAG, '');
  }
  return cut(
    text
      // What still opens like a tag is pulled apart, so that nothing downstream can read it as one.
      .replace(/<(?=[a-z/!?])/gi, '< ')
      // Line breaks and other control characters become spaces. Characters that cannot be seen
      // (zero-width ones, and the ones that reverse the direction of text) are removed.
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
      .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
    max,
  );
}

/** The character a name such as "&amp;" or a number such as "&#8212;" stands for. */
function decoded(_whole, name) {
  const lower = name.toLowerCase();
  if (Object.hasOwn(ENTITIES, lower)) return ENTITIES[lower];
  const code = lower[1] === 'x' ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
  const real = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
  return real ? String.fromCodePoint(code) : '';
}

/** Text cut to `max` characters, ending in "..." when something was cut off. */
function cut(text, max) {
  if (text.length <= max) return text;
  // A character outside the basic plane is two units long. Half of one is not left behind.
  const kept = text.slice(0, max - 3).replace(/[\ud800-\udbff]$/, '');
  return `${kept.trimEnd()}...`;
}

/** The arXiv id in an arXiv address or DOI, in lower case, or '' when there is none. */
function arxivIdIn(text) {
  const match = typeof text === 'string' ? ARXIV_ID.exec(text.slice(0, 300)) : null;
  return match ? match[1].toLowerCase() : '';
}

/**
 * The DOI in a DOI or in the resolver's address for one, in lower case, or '' when there is
 * none. An arXiv DOI is not counted: it names the preprint, and the arXiv id already does that.
 */
function doiIn(text) {
  const match = typeof text === 'string' ? DOI.exec(text.trim().slice(0, 300)) : null;
  return match && !arxivIdIn(match[0]) ? match[1].toLowerCase() : '';
}

/** "Corso, Jason J." as "Jason J. Corso". A name in any other form is left as it is. */
function firstNameFirst(name) {
  const parts = name.split(',').map((part) => part.trim());
  return parts.length === 2 && parts[0] && parts[1] ? `${parts[1]} ${parts[0]}` : name;
}

/** A person's name reduced to letters, so that "J.J. Corso" and "J. J. Corso" compare equal. */
function nameKey(name) {
  return normalizeTitle(firstNameFirst(String(name)));
}

/** The value when it is a list, and an empty list when it is anything else. */
function list(value) {
  return Array.isArray(value) ? value : [];
}

/** The value when it is a set of named fields, and an empty set when it is anything else. */
function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

// Run from the command line.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { content, out, today } = readArgs(process.argv.slice(2));
  if (!out) {
    console.error(
      'Usage: node scripts/review/papers.mjs --content <content folder> --out <file.json> [--today YYYY-MM-DD]',
    );
    process.exit(2);
  }
  const result = await findPapers({
    content: resolve(content),
    today,
    sources: await readSources('papers'),
  });
  await writeJson(out, result);
  const { asked, onSite, found, changed } = result.counts;
  console.log(
    `Papers: the indexes list ${asked} recent papers. The site has ${onSite} of them and lacks ${found}; ${changed} of its preprints have since been published.`,
  );
  for (const note of result.notes) console.log(`- ${note}`);
}
