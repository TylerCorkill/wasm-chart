// Serves spikes/trim/page/ at / and the Run A output at /trimmed/, opens the page in headless
// Playwright Chromium and compares dummy_a_build's result with the Node result.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const pageDir = join(dirname(fileURLToPath(import.meta.url)), 'page');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' };

function serve(trimmedDir) {
  return createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const [base, rel] = path.startsWith('/trimmed/')
      ? [trimmedDir, path.slice('/trimmed/'.length)]
      : [pageDir, path === '/' ? 'index.html' : path.slice(1)];
    const file = normalize(join(base, rel));
    if (!file.startsWith(base) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
}

/** @returns {Promise<{ ok: boolean, message: string, chromium: string }>} */
export async function browserCheck(trimmedDir, expected) {
  const server = serve(trimmedDir);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(url);
    const pre = page.locator('#result');
    await pre.filter({ hasText: /./ }).waitFor();
    const shown = JSON.parse(await pre.textContent());
    const version = browser.version();
    const ok = shown.result === expected && errors.length === 0;
    return {
      ok,
      chromium: version,
      message: `Chromium ${version}: page shows ${JSON.stringify(shown)}, Node result ${expected}${errors.length ? `; page errors: ${errors.join('; ')}` : ''}`,
    };
  } finally {
    await browser.close();
    server.close();
  }
}
