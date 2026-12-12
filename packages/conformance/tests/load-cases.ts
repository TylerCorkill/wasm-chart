// Loads the conformance cases (`packages/conformance/cases/**/<name>.json`, WART-27). Node only:
// used by the Playwright specs and by load-cases.test.ts (Vitest).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_THRESHOLD = 0.1;
export const DEFAULT_MAX_DIFF_RATIO = 0.005;

export interface Tolerance {
  /** pixelmatch colour threshold, 0 to 1. */
  threshold?: number;
  /** Fraction of the image's pixels allowed to differ. */
  maxDiffRatio?: number;
  /** Why this case needs more than the default. Required. */
  why: string;
}

export interface Case {
  name: string;
  /** CSS px. */
  width: number;
  height: number;
  dpr: number[];
  /** A repo-relative path to a scene JSON, or an inline scene object. */
  scene: string | Record<string, unknown>;
  tolerance?: Tolerance;
  /** The case file. */
  file: string;
}

/** The repo root, found by walking up from this file to the Cargo workspace. */
export function repoRoot(from: string = dirname(fileURLToPath(import.meta.url))): string {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, 'Cargo.toml')) && existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`repo root not found above ${from}`);
    dir = parent;
  }
}

export function defaultCasesDir(): string {
  return join(repoRoot(), 'packages/conformance/cases');
}

function jsonFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...jsonFiles(p));
    else if (entry.name.endsWith('.json')) out.push(p);
  }
  return out;
}

const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function parseCase(file: string, root: string): Case {
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  const name = typeof raw.name === 'string' ? raw.name : basename(file, '.json');
  const fail = (msg: string): never => {
    throw new Error(`case "${name}": ${msg}`);
  };
  if (name !== basename(file, '.json')) fail(`name must equal the file name "${basename(file, '.json')}"`);
  if (!KEBAB.test(name)) fail('name must be kebab-case');
  if ('spec' in raw) fail('"spec" cases are not supported yet');
  const { width, height, dpr, scene, tolerance } = raw;
  if (typeof width !== 'number' || !(width > 0)) fail('width must be a positive number');
  if (typeof height !== 'number' || !(height > 0)) fail('height must be a positive number');
  if (!Array.isArray(dpr) || dpr.length === 0 || !dpr.every((d) => typeof d === 'number' && d > 0)) {
    fail('dpr must be a non-empty array of positive numbers');
  }
  if (typeof scene === 'string') {
    if (!existsSync(join(root, scene))) fail(`scene file not found: ${scene}`);
  } else if (typeof scene !== 'object' || scene === null) {
    fail('scene must be a repo-relative path or an inline scene object');
  }
  if (tolerance !== undefined) {
    const t = tolerance as Partial<Tolerance> | null;
    if (typeof t !== 'object' || t === null || typeof t.why !== 'string' || t.why.trim() === '') {
      fail('tolerance requires a "why" string');
    }
  }
  return {
    name,
    width: width as number,
    height: height as number,
    dpr: dpr as number[],
    scene: scene as Case['scene'],
    tolerance: tolerance as Tolerance | undefined,
    file,
  };
}

/** Loads and validates every case under `casesDir`. Throws `Error('case "<name>": ...')`. */
export function loadCases(casesDir: string = defaultCasesDir(), root: string = repoRoot()): Case[] {
  const cases = jsonFiles(casesDir).map((f) => parseCase(f, root));
  const seen = new Set<string>();
  for (const c of cases) {
    if (seen.has(c.name)) throw new Error(`case "${c.name}": duplicate name across cases/**`);
    seen.add(c.name);
  }
  return cases;
}

/** The scene JSON text of a case. */
export function sceneJson(c: Case, root: string = repoRoot()): string {
  return typeof c.scene === 'string' ? readFileSync(join(root, c.scene), 'utf8') : JSON.stringify(c.scene);
}

/**
 * The pixelmatch threshold and allowed diff ratio of a case. `multiplier` is the project's
 * `metadata.toleranceMultiplier` (WART-51), applied to `maxDiffRatio` only.
 */
export function toleranceOf(c: Case, multiplier = 1): { threshold: number; maxDiffRatio: number } {
  return {
    threshold: c.tolerance?.threshold ?? DEFAULT_THRESHOLD,
    maxDiffRatio: (c.tolerance?.maxDiffRatio ?? DEFAULT_MAX_DIFF_RATIO) * multiplier,
  };
}

/** The committed SVG snapshot of a case, as a repo-relative path (served by the fixture page). */
export function snapshotPath(c: Case): string {
  return `tests/snapshots/conformance__${c.name}.snap.svg`;
}
