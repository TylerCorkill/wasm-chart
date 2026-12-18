// Reports whether the six npm package names are free (WART-54, D18). Reports only: always exits 0.
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PACKAGES, run } from './lib.mjs';

export const SCOPE_NOTE =
  "Scope existence can't be checked without npm credentials; an unauthenticated check only shows that the package names are unclaimed.";

/** The real lookup: `npm view <name> name`, 30 s timeout. */
export async function npmView(name) {
  return run('npm', ['view', name, 'name'], { allowFailure: true, timeout: 30_000 });
}

/** available (E404), taken (found) or error (anything else, with the message). */
export async function checkName(name, view = npmView) {
  let res;
  try {
    res = await view(name);
  } catch (err) {
    return { name, status: 'error', detail: oneLine(err.message) };
  }
  const out = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
  if (res.code === 0) return { name, status: 'taken', detail: oneLine(res.stdout) || 'found on npm' };
  if (out.includes('E404')) return { name, status: 'available', detail: 'E404 from the registry' };
  return { name, status: 'error', detail: oneLine(out) || `npm exited with ${res.code}` };
}

function oneLine(text) {
  return String(text ?? '').trim().split(/\r?\n/).filter(Boolean).slice(0, 2).join(' ').replace(/\|/g, '\\|').slice(0, 200);
}

/** The six package rows, then the scope row: `available?` when every name 404s, else `unknown`. */
export async function checkAll(view = npmView) {
  const rows = [];
  for (const p of PACKAGES) rows.push(await checkName(p.name, view));
  const allFree = rows.every((r) => r.status === 'available');
  rows.push({
    name: '@wasmchart (scope)',
    status: allFree ? 'available?' : 'unknown',
    detail: allFree ? 'every package name is unclaimed' : 'a package name is taken or could not be checked',
  });
  return rows;
}

export function formatTable(rows) {
  const lines = ['| name | status | detail |', '| --- | --- | --- |'];
  for (const r of rows) lines.push(`| ${r.name} | ${r.status} | ${r.detail} |`);
  return `${lines.join('\n')}\n\n${SCOPE_NOTE}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = formatTable(await checkAll());
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### npm name check\n\n${text}\n`);
}
