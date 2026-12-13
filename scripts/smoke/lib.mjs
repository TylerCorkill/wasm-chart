// Pure helpers of the smoke harness (WART-48), kept apart from `run.mjs` so `run.test.mjs` can test them.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The specifier the app sources are written against. */
export const SPECIFIER = '@wasmchart/canvas';
/** Files of an app copy that do not come from the app's own sources (made by the harness). */
export const GENERATED = new Set(['src/spec.ts']);

/** Parses `<app> --pkg canvas|gpu [--charts both|line] [--trim on|off]`; throws a usage error otherwise. */
export function parseArgs(argv) {
  const usage = 'usage: node scripts/smoke/run.mjs <app> --pkg canvas|gpu [--charts both|line] [--trim on|off]';
  const out = { app: undefined, pkg: undefined, charts: 'both', trim: 'off' };
  const allowed = { '--pkg': ['canvas', 'gpu'], '--charts': ['both', 'line'], '--trim': ['on', 'off'] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg in allowed) {
      const value = argv[++i];
      if (!allowed[arg].includes(value)) throw new Error(`${arg} must be one of ${allowed[arg].join('|')}\n${usage}`);
      out[arg.slice(2)] = value;
    } else if (arg.startsWith('--')) {
      throw new Error(`unknown flag ${arg}\n${usage}`);
    } else if (out.app === undefined) {
      out.app = arg;
    } else {
      throw new Error(`unexpected argument ${arg}\n${usage}`);
    }
  }
  if (out.app === undefined || out.pkg === undefined) throw new Error(usage);
  return out;
}

/** Replaces the specifier `@wasmchart/canvas` with `@wasmchart/<pkg>` (including inside `/npm/@wasmchart/canvas/` paths). */
export function rewriteSpecifier(text, pkg) {
  return text.replaceAll(SPECIFIER, `@wasmchart/${pkg}`);
}

/** Every file under `dir`, relative and `/`-separated, sorted; skips `node_modules` and `dist`. */
export function listFiles(dir) {
  const out = [];
  const visit = (abs, rel) => {
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      if (e.name === 'node_modules' || (rel === '' && e.name === 'dist')) continue;
      const r = rel === '' ? e.name : `${rel}/${e.name}`;
      if (e.isDirectory()) visit(join(abs, e.name), r);
      else if (e.isFile()) out.push(r);
    }
  };
  visit(dir, '');
  return out.sort();
}

/** The files the specifier rewrite touches: everything under `src/` and `index.html`. */
export function isRewritten(file) {
  return file === 'index.html' || file.startsWith('src/');
}

/** Copies `appDir` to `workDir` and rewrites the specifier in `src/` and `index.html`. `package.json` is left to the caller. */
export function copyApp(appDir, workDir, pkg) {
  for (const file of listFiles(appDir)) {
    const to = join(workDir, file);
    mkdirSync(dirname(to), { recursive: true });
    if (isRewritten(file)) writeFileSync(to, rewriteSpecifier(readFileSync(join(appDir, file), 'utf8'), pkg));
    else cpSync(join(appDir, file), to);
  }
}

/**
 * Check 5: diffs the pristine app source against its rewritten copy. Every changed line must contain
 * the package specifier (and the pristine line `@wasmchart/canvas`), and for `gpu` at least one line
 * must have changed, so the check cannot pass trivially. Returns the number of changed lines; throws
 * with every problem otherwise.
 */
export function checkRewrite(appDir, workDir, pkg) {
  const problems = [];
  let changed = 0;
  for (const file of listFiles(appDir).filter(isRewritten)) {
    const copyFile = join(workDir, file);
    if (!existsSync(copyFile)) {
      problems.push(`${file}: missing from the copy`);
      continue;
    }
    const before = readFileSync(join(appDir, file), 'utf8').split('\n');
    const after = readFileSync(copyFile, 'utf8').split('\n');
    if (before.length !== after.length) {
      problems.push(`${file}: line count changed (${before.length} -> ${after.length})`);
      continue;
    }
    before.forEach((line, i) => {
      if (line === after[i]) return;
      changed++;
      if (!line.includes(SPECIFIER) || !after[i].includes(`@wasmchart/${pkg}`)) {
        problems.push(`${file}:${i + 1}: changed line does not carry the package specifier`);
      }
    });
  }
  for (const file of listFiles(workDir).filter(isRewritten)) {
    if (!GENERATED.has(file) && !existsSync(join(appDir, file))) problems.push(`${file}: not in the pristine source`);
  }
  if (pkg === 'gpu' && changed === 0) problems.push('the gpu copy is identical to the source: the rewrite did nothing');
  if (problems.length > 0) throw new Error(`specifier diff check failed:\n  ${problems.join('\n  ')}`);
  return changed;
}

/**
 * Replaces only the `@wasmchart/*` entries of `dependencies` with `file:` tarball paths. The runtime
 * entry (`@wasmchart/canvas`) is renamed to `@wasmchart/<pkg>`. `tarballFor(name)` returns the path of
 * the tarball of `@wasmchart/<name>`.
 */
export function withTarballs(pkgJson, pkg, tarballFor) {
  const dependencies = {};
  for (const [name, value] of Object.entries(pkgJson.dependencies ?? {})) {
    if (!name.startsWith('@wasmchart/')) {
      dependencies[name] = value;
      continue;
    }
    const target = name === SPECIFIER ? `@wasmchart/${pkg}` : name;
    dependencies[target] = `file:${tarballFor(target.slice('@wasmchart/'.length))}`;
  }
  return { ...pkgJson, dependencies };
}

/** The tarball of `@wasmchart/<name>` in `packsDir` (`wasmchart-<name>-<version>.tgz`), or throws. */
export function findTarball(packsDir, name) {
  const re = new RegExp(`^wasmchart-${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d.*\\.tgz$`);
  const found = existsSync(packsDir) ? readdirSync(packsDir).filter((f) => re.test(f)) : [];
  if (found.length !== 1) throw new Error(`expected one tarball for @wasmchart/${name} in ${packsDir}, found ${found.length}`);
  return join(packsDir, found[0]);
}

/** True when `dir` exists and holds at least one `.tgz`. */
export function hasPacks(dir) {
  return existsSync(dir) && statSync(dir).isDirectory() && readdirSync(dir).some((f) => f.endsWith('.tgz'));
}
