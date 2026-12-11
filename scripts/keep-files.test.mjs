/**
 * Tests of the publish step that keeps the files of earlier publishes online
 * (scripts/keep-files.mjs). Each test publishes small built sites to a real server on this
 * machine, one after another, as the Publish workflow does to the live site.
 * Run with `npm run test:content`.
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { siteServer } from '../tests/serve.mjs';
import {
  KEEP_DAYS,
  RECORD,
  isSafe,
  keepFiles,
  main,
  plan,
  readRecord,
  report,
} from './keep-files.mjs';

const DAY = 24 * 60 * 60 * 1000;
const START = Date.parse('2026-12-11T03:00:00.000Z');
const at = (days) => new Date(START + days * DAY).toISOString();

/** A live site, and the means to build sites and publish them to it. */
async function world(t) {
  const root = await mkdtemp(join(tmpdir(), 'keep-files-'));
  let live = join(root, 'nothing-yet');
  await mkdir(live);
  const server = siteServer({ root: () => live });
  await new Promise((ready) => server.listen(0, ready));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((closed) => server.close(closed));
    await rm(root, { recursive: true, force: true });
  });
  const address = `http://localhost:${server.address().port}/`;

  let builds = 0;
  /** A built site with these files in it. */
  const build = async (files) => {
    const folder = join(root, `build-${(builds += 1)}`);
    for (const [path, text] of Object.entries({ 'index.html': '<p>A page</p>', ...files })) {
      await mkdir(dirname(join(folder, path)), { recursive: true });
      await writeFile(join(folder, path), text);
    }
    return folder;
  };
  /** The publish step, then the publish. */
  const publish = async (folder, options = {}) => {
    const result = await keepFiles(folder, address, { now: START, pause: 1, ...options });
    live = folder;
    return result;
  };
  const record = async (folder) => JSON.parse(await readFile(join(folder, RECORD), 'utf8'));
  return { root, address, build, publish, record };
}

const read = (folder, path) => readFile(join(folder, path), 'utf8');

/**
 * A live site that answers from a folder exactly as it is, whatever is in it. `asked` collects
 * what it was asked for.
 */
const answerFrom =
  (folder, asked = []) =>
  async (url) => {
    const { pathname } = new URL(url);
    asked.push(pathname);
    return readFile(join(folder, pathname)).then(
      (body) => new Response(body),
      () => new Response('Not found', { status: 404 }),
    );
  };
const filesIn = async (folder) =>
  (await readdir(join(folder, '_astro'), { recursive: true })).sort();

test('the first publish starts the record and keeps nothing', async (t) => {
  const { build, publish, record } = await world(t);
  const first = await build({ '_astro/Base.aaa.css': 'body{}', '_astro/fonts/one.woff2': 'font' });

  const result = await publish(first);
  assert.equal(result.first, true);
  assert.deepEqual(result.kept, {});
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(await record(first), {
    about: (await record(first)).about,
    published: at(0),
    files: ['_astro/Base.aaa.css', '_astro/fonts/one.woff2'],
    kept: {},
  });
  assert.match(report(result).join('\n'), /carries no record yet/);
});

test('a file the next build no longer has is fetched from the live site and kept, with the time it was replaced', async (t) => {
  const { build, publish, record } = await world(t);
  await publish(
    await build({
      '_astro/Base.aaa.css': 'body{color:blue}',
      '_astro/film.111.mp4': 'the film',
      '_astro/fonts/one.woff2': 'font',
    }),
  );

  // The styles changed and the font was replaced. The film is the same file.
  const second = await build({
    '_astro/Base.bbb.css': 'body{color:navy}',
    '_astro/film.111.mp4': 'the film',
    '_astro/fonts/two.woff2': 'font 2',
  });
  const result = await publish(second, { now: START + DAY });

  assert.deepEqual(result.kept, {
    '_astro/Base.aaa.css': at(1),
    '_astro/fonts/one.woff2': at(1),
  });
  assert.deepEqual(result.warnings, []);
  // The earlier files are in the build, byte for byte, beside the new ones.
  assert.equal(await read(second, '_astro/Base.aaa.css'), 'body{color:blue}');
  assert.equal(await read(second, '_astro/fonts/one.woff2'), 'font');
  assert.deepEqual(await filesIn(second), [
    'Base.aaa.css',
    'Base.bbb.css',
    'film.111.mp4',
    'fonts',
    'fonts/one.woff2',
    'fonts/two.woff2',
  ]);
  // The record keeps the two apart: the build's own files, and the ones it keeps.
  const written = await record(second);
  assert.deepEqual(written.files, [
    '_astro/Base.bbb.css',
    '_astro/film.111.mp4',
    '_astro/fonts/two.woff2',
  ]);
  assert.deepEqual(written.kept, result.kept);
  assert.match(report(result).join('\n'), /Kept 2 file\(s\) of earlier publishes online/);
});

test('a kept file stays through later publishes with its first date, and is let go when its time is up', async (t) => {
  const { build, publish, record } = await world(t);
  await publish(await build({ '_astro/Base.aaa.css': 'one' }));
  await publish(await build({ '_astro/Base.bbb.css': 'two' }), { now: START + DAY });

  // A week on: both earlier style sheets are online, each with the day it was replaced.
  const third = await build({ '_astro/Base.ccc.css': 'three' });
  const week = await publish(third, { now: START + 8 * DAY });
  assert.deepEqual(week.kept, { '_astro/Base.aaa.css': at(1), '_astro/Base.bbb.css': at(8) });
  assert.equal(await read(third, '_astro/Base.aaa.css'), 'one');

  // The last day of the first one's time.
  const fourth = await build({ '_astro/Base.ccc.css': 'three' });
  const lastDay = await publish(fourth, { now: START + (1 + KEEP_DAYS) * DAY });
  assert.deepEqual(Object.keys(lastDay.kept), ['_astro/Base.aaa.css', '_astro/Base.bbb.css']);

  // A day later it is let go, and it is not fetched.
  const fifth = await build({ '_astro/Base.ccc.css': 'three' });
  const after = await publish(fifth, { now: START + (2 + KEEP_DAYS) * DAY });
  assert.deepEqual(after.kept, { '_astro/Base.bbb.css': at(8) });
  assert.deepEqual(after.expired, ['_astro/Base.aaa.css']);
  assert.deepEqual(await filesIn(fifth), ['Base.bbb.css', 'Base.ccc.css']);
  assert.deepEqual((await record(fifth)).kept, { '_astro/Base.bbb.css': at(8) });
  assert.match(report(after).join('\n'), /Let go of 1 file\(s\) replaced more than 30 days ago/);
});

test("a file whose name returns to the build is the build's own again", async (t) => {
  const { build, publish, record } = await world(t);
  await publish(await build({ '_astro/Base.aaa.css': 'one' }));
  await publish(await build({ '_astro/Base.bbb.css': 'two' }), { now: START + DAY });

  // The change is undone, so the build names its style sheet as it first did.
  const third = await build({ '_astro/Base.aaa.css': 'one' });
  const result = await publish(third, { now: START + 2 * DAY });
  assert.deepEqual(result.kept, { '_astro/Base.bbb.css': at(2) });
  assert.deepEqual((await record(third)).files, ['_astro/Base.aaa.css']);
});

test('names in the live record that lead anywhere else are ignored', async (t) => {
  const { root, build, record } = await world(t);
  for (const name of [
    '../secret.txt',
    '/etc/passwd',
    '_astro/../../secret.txt',
    '_astro/./x.css',
    '_astro/.hidden',
    '_astro/a b.css',
    '_astro/x.css?y',
    '_astro\\x.css',
    'https://elsewhere.example/_astro/x.css',
    'other/x.css',
    '_astro',
    '_astro/',
    42,
    null,
  ]) {
    assert.equal(isSafe(name), false, String(name));
  }
  assert.equal(isSafe('_astro/Base.12fckLUV.css'), true);
  assert.equal(isSafe('_astro/fonts/6ce334dcffc0ea36.woff2'), true);
  // A picture named after a video whose address starts with a dash.
  assert.equal(isSafe('_astro/-FjCJlS3gU.-e6JAcaN_1N2SHI.webp'), true);

  // A live site whose record names such files, and that would hand them over if asked.
  const live = await build({
    '_astro/Base.aaa.css': 'one',
    'secret.txt': 'not for keeping',
    [RECORD]: JSON.stringify({
      files: ['../secret.txt', '_astro/../secret.txt', 'secret.txt', '_astro/Base.aaa.css'],
      kept: {
        '../secret.txt': at(0),
        '_astro/../../outside.txt': at(0),
        '_astro/undated.css': 'no date',
      },
    }),
  });
  const next = await build({ '_astro/Base.bbb.css': 'two' });
  const asked = [];
  const result = await keepFiles(next, 'http://live.example/', {
    now: START + DAY,
    pause: 1,
    fetch: answerFrom(live, asked),
  });

  // Only the record and the one real file were asked for, and only that file was kept.
  assert.deepEqual(asked, [`/${RECORD}`, '/_astro/Base.aaa.css']);
  assert.deepEqual(result.kept, { '_astro/Base.aaa.css': at(1) });
  assert.deepEqual((await record(next)).kept, { '_astro/Base.aaa.css': at(1) });
  assert.deepEqual(await filesIn(next), ['Base.aaa.css', 'Base.bbb.css']);
  // Nothing was written beside the fingerprinted folder, or above the build.
  assert.deepEqual((await readdir(next)).sort(), ['_astro', 'index.html', RECORD].sort());
  assert.deepEqual(
    (await readdir(root)).filter((name) => !/^build-\d+$/.test(name) && name !== 'nothing-yet'),
    [],
  );
});

test('a record that cannot be read does not stop the publish', async (t) => {
  const { build, record } = await world(t);
  const live = await build({ '_astro/Base.aaa.css': 'one', [RECORD]: 'not a record {' });
  const next = await build({ '_astro/Base.bbb.css': 'two' });
  const result = await keepFiles(next, 'http://live.example/', {
    now: START,
    pause: 1,
    fetch: answerFrom(live),
  });
  assert.deepEqual(result.kept, {});
  assert.equal(result.first, false);
  assert.match(result.warnings.join('\n'), /could not be read/);
  assert.match(result.warnings.join('\n'), /keeps no earlier files/);
  // The build still carries a record of its own, for the publish after it.
  assert.deepEqual((await record(next)).files, ['_astro/Base.bbb.css']);

  for (const text of ['[]', '"x"', 'null', '{"files":"all"}', '{}']) {
    assert.equal(readRecord(text), null, text);
  }
});

test('a live site that fails is asked again, and then the publish goes on without it', async (t) => {
  const { build, record } = await world(t);
  const next = await build({ '_astro/Base.bbb.css': 'two' });
  let asked = 0;
  const result = await keepFiles(next, 'http://live.example/', {
    now: START,
    pause: 1,
    fetch: async () => {
      asked += 1;
      return new Response('The host is down', { status: 503 });
    },
  });
  assert.equal(asked, 3);
  assert.deepEqual(result.kept, {});
  assert.match(result.warnings.join('\n'), /could not be fetched \(the live site answered 503\)/);
  assert.deepEqual((await record(next)).files, ['_astro/Base.bbb.css']);

  // A fault that passes: the second answer is used.
  const again = await build({ '_astro/Base.ccc.css': 'three' });
  let tries = 0;
  const recovered = await keepFiles(again, 'http://live.example/', {
    now: START,
    pause: 1,
    fetch: async (url) => {
      tries += 1;
      if (tries === 1) throw new Error('connection reset');
      return new URL(url).pathname === `/${RECORD}`
        ? Response.json({ files: ['_astro/Base.bbb.css'], kept: {} })
        : new Response('two', { status: 200 });
    },
  });
  assert.deepEqual(recovered.warnings, []);
  assert.deepEqual(Object.keys(recovered.kept), ['_astro/Base.bbb.css']);
  assert.equal(await read(again, '_astro/Base.bbb.css'), 'two');
});

test('a file the live site no longer has, or sends cut short, is left out and leaves nothing half written', async (t) => {
  const { build, record } = await world(t);
  const next = await build({ '_astro/Base.ccc.css': 'three' });
  const result = await keepFiles(next, 'http://live.example/', {
    now: START,
    pause: 1,
    fetch: async (url) => {
      const { pathname } = new URL(url);
      if (pathname === `/${RECORD}`) {
        return Response.json({
          files: ['_astro/gone.css', '_astro/cut.mp4', '_astro/empty.css', '_astro/whole.css'],
          kept: {},
        });
      }
      if (pathname === '/_astro/whole.css') return new Response('whole');
      if (pathname === '/_astro/empty.css') return new Response('');
      if (pathname === '/_astro/cut.mp4') {
        // Some of the file arrives, and then the connection breaks.
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('half of'));
            controller.error(new Error('connection lost'));
          },
        });
        return new Response(body);
      }
      return new Response('Not found', { status: 404 });
    },
  });
  assert.deepEqual(Object.keys(result.kept), ['_astro/whole.css']);
  assert.deepEqual(result.dropped.sort(), [
    '_astro/cut.mp4',
    '_astro/empty.css',
    '_astro/gone.css',
  ]);
  assert.match(
    result.warnings.join('\n'),
    /Not kept: _astro\/gone\.css \(the live site no longer has it\)/,
  );
  assert.deepEqual(await filesIn(next), ['Base.ccc.css', 'whole.css']);
  assert.deepEqual(Object.keys((await record(next)).kept), ['_astro/whole.css']);
});

test('the kept files stay under the limit, and the longest replaced are let go first', async (t) => {
  const { build, publish } = await world(t);
  await publish(await build({ '_astro/old.mp4': 'x'.repeat(600) }));
  await publish(await build({ '_astro/mid.mp4': 'y'.repeat(600) }), { now: START + DAY });

  const third = await build({ '_astro/new.mp4': 'z'.repeat(600) });
  const result = await publish(third, { now: START + 2 * DAY, keepBytes: 1000 });
  // Room for one of the two: the one replaced by this publish.
  assert.deepEqual(result.kept, { '_astro/mid.mp4': at(2) });
  assert.deepEqual(result.dropped, ['_astro/old.mp4']);
  assert.equal(result.bytes, 600);
  assert.deepEqual(await filesIn(third), ['mid.mp4', 'new.mp4']);
});

test('run twice on one build, it leaves the build as the first run did', async (t) => {
  const { address, build, publish, record } = await world(t);
  await publish(await build({ '_astro/Base.aaa.css': 'one' }));

  const second = await build({ '_astro/Base.bbb.css': 'two' });
  const once = await keepFiles(second, address, { now: START + DAY, pause: 1 });
  const recordOnce = await record(second);
  const twice = await keepFiles(second, address, { now: START + DAY, pause: 1 });
  assert.deepEqual(twice.kept, once.kept);
  assert.deepEqual(await record(second), recordOnce);
  assert.deepEqual(recordOnce.files, ['_astro/Base.bbb.css']);
  assert.deepEqual(await filesIn(second), ['Base.aaa.css', 'Base.bbb.css']);
});

test('the plan: what is replaced now, what is still kept, and what has had its time', () => {
  const previous = {
    files: ['_astro/a.css', '_astro/same.webp'],
    kept: { '_astro/old.css': at(-10), '_astro/ancient.css': at(-31), '_astro/back.css': at(-5) },
  };
  const { wanted, expired } = plan({
    previous,
    current: ['_astro/b.css', '_astro/same.webp', '_astro/back.css'],
    now: START,
  });
  assert.deepEqual(Object.fromEntries(wanted), {
    '_astro/old.css': at(-10),
    '_astro/a.css': at(0),
  });
  assert.deepEqual(expired, ['_astro/ancient.css']);

  const nothing = plan({ previous: null, current: ['_astro/b.css'], now: START });
  assert.equal(nothing.wanted.size, 0);
  assert.deepEqual(nothing.expired, []);
});

test('a date in the future does not keep a file for ever', () => {
  const record = readRecord(
    JSON.stringify({ files: [], kept: { '_astro/a.css': '2999-01-01T00:00:00.000Z' } }),
    START,
  );
  assert.deepEqual(record.kept, { '_astro/a.css': at(0) });
});

test('a build with no fingerprinted files still gets its record', async (t) => {
  const { build, publish, record } = await world(t);
  const plain = await build({});
  const result = await publish(plain);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual((await record(plain)).files, []);
});

test('run as the publish runs it, it says what it kept, and a fault of its own does not stop the publish', async (t) => {
  const { address, build, publish } = await world(t);
  await publish(await build({ '_astro/Base.aaa.css': 'one' }));

  const said = [];
  const next = await build({ '_astro/Base.bbb.css': 'two' });
  assert.equal(await main([next, address], (line) => said.push(line)), 0);
  assert.match(
    said.join('\n'),
    /Kept 1 file\(s\) of earlier publishes online \(1 KB\):\n {2}_astro\/Base\.aaa\.css, replaced \d{4}-\d\d-\d\d/,
  );
  assert.equal(await read(next, '_astro/Base.aaa.css'), 'one');

  // A build folder that is not there. Nothing is made in its place, so there is no folder of
  // earlier files alone that the publish could take for a site.
  const fault = [];
  assert.equal(await main([join(next, 'no-such-folder'), address], (line) => fault.push(line)), 0);
  assert.match(
    fault.join('\n'),
    /^Warning: Earlier files were not kept, because this step failed \(.+\)\. The build goes out as it was built\.$/m,
  );

  assert.equal((await readdir(next)).includes('no-such-folder'), false);

  // Not told which build or which site: that is a mistake in the workflow, and it says so.
  const usage = [];
  assert.equal(await main([next], (line) => usage.push(line)), 2);
  assert.match(usage.join('\n'), /^Usage: /);
});
