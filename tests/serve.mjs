/**
 * Minimal static file server for the end-to-end tests. It serves `dist/` the way a plain web
 * host would: directory URLs resolve to index.html and unknown paths get 404.html with a 404.
 *
 * Pass a mount point to serve the build under a sub-path, the way a project site or a personal
 * web directory is hosted. Requests outside the mount point get a bare 404.
 *
 * Usage: node tests/serve.mjs <port> [mount point, for example /~jjcorso]
 *
 * A test that needs a site of its own (tests/kept-files.spec.ts) imports `siteServer`.
 */
import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
};

/**
 * A server for one built site. It is not listening yet: call `.listen(port)` on it.
 *
 * @param {object} options
 * @param {string | (() => string)} options.root The folder to serve, or a function that says
 *   which folder to serve right now. A test swaps the folder to stand for a publish.
 * @param {string} [options.mount] Where the site is mounted, for example "/~jjcorso".
 * @param {number} [options.maxAge] How many seconds a browser may keep what it is sent, the
 *   way a host says so (GitHub Pages says 600). Left out, nothing is said.
 * @param {number} [options.heldFor] How many seconds the host's own cache has already held the
 *   fingerprinted files (`_astro/`), which it says with each one (the Age header). A browser
 *   takes that off the time it may keep the file, so it asks for the file again sooner than for
 *   the page that names it.
 */
export function siteServer({ root, mount = '', maxAge, heldFor }) {
  const kept = maxAge === undefined ? {} : { 'cache-control': `max-age=${maxAge}` };
  const held = heldFor === undefined ? {} : { age: String(heldFor) };
  return createServer(async (request, response) => {
    const folder = resolve(typeof root === 'function' ? root() : root);
    const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    if (!pathname.startsWith(`${mount}/`)) {
      response.writeHead(404, { 'content-type': types['.txt'] });
      response.end('Not found');
      return;
    }
    const relative = normalize(pathname.slice(mount.length)).replace(/^[/\\]+/, '');
    let file = join(folder, relative);
    // Never serve anything outside the folder.
    if (file !== folder && !file.startsWith(`${folder}/`)) file = folder;
    if (pathname.endsWith('/')) file = join(file, 'index.html');

    try {
      const body = await readFile(file);
      response.writeHead(200, {
        'content-type': types[extname(file)] ?? 'application/octet-stream',
        ...kept,
        ...(relative.startsWith('_astro/') ? held : {}),
      });
      response.end(body);
    } catch {
      const body = await readFile(join(folder, '404.html')).catch(() => 'Not found');
      response.writeHead(404, { 'content-type': types['.html'] });
      response.end(body);
    }
  });
}

// Run as a program, it serves dist/.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? 4399);
  const mount = (process.argv[3] ?? '').replace(/\/+$/, '');
  const root = fileURLToPath(new URL('../dist', import.meta.url));
  siteServer({ root, mount }).listen(port, () =>
    console.log(`Serving dist/ at http://localhost:${port}${mount}/`),
  );
}
