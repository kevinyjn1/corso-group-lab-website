/**
 * Shared by the parts of the monthly review (scripts/review): reading the site's content,
 * comparing titles, asking an outside service for a page, and the command line each part has.
 *
 * The monthly review looks for what the site is missing or has let go stale, and proposes
 * changes for a person to approve. It never publishes. See README, "The monthly review".
 */
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';

/** How the review names itself to the services it asks. No person's name or address. */
export const USER_AGENT = 'lab-website-monthly-review/1.0';

/**
 * Every entry in one folder of the content, such as "publications".
 * @param {string} contentDir The content's folder.
 * @param {string} folder One of its folders.
 * @returns {Promise<{ id: string, file: string, data: Record<string, any> }[]>}
 */
export async function readEntries(contentDir, folder) {
  const dir = join(contentDir, folder);
  const names = (await readdir(dir)).filter((name) => name.endsWith('.yaml')).sort();
  return Promise.all(
    names.map(async (name) => ({
      id: name.replace(/\.yaml$/, ''),
      file: `${folder}/${name}`,
      data: parse(await readFile(join(dir, name), 'utf8')) ?? {},
    })),
  );
}

/** A title reduced to its letters and digits, so two spellings of one title compare equal. */
export function normalizeTitle(title) {
  return String(title ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Ask a service for a page and return its text. Gives up after `timeout` milliseconds, and
 * tries again once or twice when the service is busy. Throws with a plain reason otherwise.
 * @param {string} url
 * @param {{ timeout?: number, headers?: Record<string, string>, retries?: number, method?: string }} [options]
 */
export async function getText(
  url,
  { timeout = 20_000, headers = {}, retries = 2, method = 'GET' } = {},
) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, {
        method,
        headers: { 'User-Agent': USER_AGENT, Accept: '*/*', ...headers },
        redirect: 'follow',
        signal: AbortSignal.timeout(timeout),
      });
      if (response.status === 429 || response.status >= 500) {
        last = new Error(`${new URL(url).host} answered ${response.status}`);
      } else if (!response.ok) {
        throw Object.assign(new Error(`${new URL(url).host} answered ${response.status}`), {
          status: response.status,
          final: true,
        });
      } else {
        return await response.text();
      }
    } catch (error) {
      if (error.final) throw error;
      last =
        error.name === 'TimeoutError'
          ? new Error(`${new URL(url).host} did not answer in time`)
          : error;
    }
    await new Promise((done) => setTimeout(done, 1500 * (attempt + 1)));
  }
  throw last;
}

/** The same, for a service that answers in JSON. */
export async function getJson(url, options) {
  return JSON.parse(
    await getText(url, {
      ...options,
      headers: { Accept: 'application/json', ...options?.headers },
    }),
  );
}

/** Write a result as JSON, creating the folder it goes in. */
export async function writeJson(path, value) {
  await mkdir(dirname(resolve(path)), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** Read one of the review's settings files from scripts/review/sources. */
export async function readSources(name) {
  return JSON.parse(await readFile(new URL(`./sources/${name}.json`, import.meta.url), 'utf8'));
}

/**
 * The command line every part shares:
 *   node scripts/review/<part>.mjs --content <content folder> --out <result.json> [--today 2026-12-01]
 * @param {string[]} argv
 */
export function readArgs(argv) {
  const args = { content: 'content', out: '', today: new Date().toISOString().slice(0, 10) };
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i]?.replace(/^--/, '');
    if (!(name in args) || argv[i + 1] === undefined) {
      throw new Error(`Usage: --content <folder> --out <file.json> [--today YYYY-MM-DD]`);
    }
    args[name] = argv[i + 1];
  }
  return args;
}
