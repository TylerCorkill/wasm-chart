// Dry-run publish of the six public packages (WART-54, D18). Never publishes anything: it copies the
// checkout, applies the pending changesets there, and runs `pnpm publish --dry-run` in the copy.
import { fileURLToPath } from 'node:url';
import {
  PACKAGES,
  RELEASE_VERSION,
  changesetVersion,
  makeThrowawayCopy,
  missingDists,
  pendingChangesets,
  removeCopy,
  repoRoot,
  run,
} from './lib.mjs';

/**
 * Names and versions from pnpm's dry-run lines: `+ <name>@<version>` (older pnpm) or
 * `📦 <name>@<version> → <registry>` (pnpm 12). Private packages are skipped by pnpm and never listed.
 */
export function parsePublished(output) {
  const found = [];
  for (const line of output.split(/\r?\n/)) {
    const m = /^(?:\+|📦) (@?[^@\s]+)@(\S+)(?: →.*)?$/u.exec(line.trim());
    if (m) found.push({ name: m[1], version: m[2] });
  }
  return found;
}

/** Problems with a dry-run's output; an empty list means the six packages at 0.1.0 and nothing else. */
export function checkDryRunOutput(output) {
  const problems = [];
  const found = parsePublished(output);
  const expected = PACKAGES.map((p) => p.name).sort();
  const names = found.map((f) => f.name).sort();
  if (JSON.stringify(names) !== JSON.stringify(expected)) {
    problems.push(`expected exactly ${expected.join(', ')}, pnpm listed ${names.join(', ') || 'nothing'}`);
  }
  for (const f of found) {
    if (f.version !== RELEASE_VERSION) problems.push(`${f.name} is at ${f.version}, expected ${RELEASE_VERSION}`);
  }
  if (/New tag:/.test(output)) problems.push('the output contains a "New tag:" line');
  return problems;
}

export async function dryRun(root = repoRoot, log = console.log) {
  const missing = missingDists(root);
  if (missing.length) {
    throw new Error(`run pnpm build first: no dist/ for ${missing.join(', ')}`);
  }
  if ((await pendingChangesets(root)).length === 0) {
    log('no pending changesets, nothing to dry-run');
    return { skipped: true, published: [] };
  }
  const copy = await makeThrowawayCopy(root);
  try {
    await changesetVersion(copy);
    const res = await run('pnpm', ['-r', '--filter', './packages/*', 'publish', '--dry-run', '--no-git-checks'], { cwd: copy });
    const output = `${res.stdout}\n${res.stderr}`;
    const problems = checkDryRunOutput(output);
    if (problems.length) throw new Error(`dry-run check failed:\n- ${problems.join('\n- ')}\n\n${output}`);
    const published = parsePublished(output);
    log('dry-run publish (nothing was published):');
    for (const p of published) log(`  ${p.name}@${p.version}`);
    return { skipped: false, published };
  } finally {
    await removeCopy(copy);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  dryRun().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
