// Shared by check.mjs and update-baseline.mjs: argv parsing and fail-closed JSON loading (C7).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DEFAULT_BUDGETS = join(root, 'budgets.json');
export const DEFAULT_MEASUREMENTS = join(root, '.budgets', 'measurements.json');

/** `--name value` pairs only; anything else is an error. */
export function parseArgs(argv, allowed) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i];
    if (!name.startsWith('--') || !allowed.includes(name.slice(2)) || argv[i + 1] === undefined) {
      throw new Error(`usage: ${allowed.map((a) => `--${a} <file>`).join(' ')} (got ${argv.slice(i).join(' ')})`);
    }
    out[name.slice(2)] = argv[i + 1];
  }
  return out;
}

export function readJson(file, what) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(`${what} not found: ${file}`);
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${what} ${file} is not valid JSON: ${err.message}`);
  }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The measurements file is a flat object of finite numbers. */
export function readMeasurements(file) {
  const m = readJson(file, 'measurements file');
  if (!isObject(m) || !Object.values(m).every((v) => typeof v === 'number' && Number.isFinite(v))) {
    throw new Error(`${file} is malformed: expected a flat object of numbers`);
  }
  return m;
}

/** Validates the shape of budgets.json. A missing `factor` is an error, never defaulted. */
export function readBudgets(file) {
  const b = readJson(file, 'budgets file');
  if (!isObject(b) || !isObject(b.size) || !isObject(b.speed)) {
    throw new Error(`${file} is malformed: expected { "size": {...}, "speed": {...} }`);
  }
  for (const [key, e] of Object.entries(b.size)) {
    const ok = isObject(e) && (typeof e.maxBytes === 'number' || typeof e.histogramShareSlack === 'number');
    if (!ok) throw new Error(`${file} is malformed: size entry ${key} needs maxBytes or histogramShareSlack`);
  }
  for (const [key, e] of Object.entries(b.speed)) {
    if (!isObject(e)) throw new Error(`${file} is malformed: speed entry ${key} is not an object`);
    if (typeof e.factor !== 'number' || !(e.factor > 0)) throw new Error(`${file} is malformed: speed entry ${key} has no numeric factor`);
    if (e.reportOnly !== undefined && typeof e.reportOnly !== 'string') throw new Error(`${file} is malformed: speed entry ${key} reportOnly must be a reason string`);
    if (e.ciBaselineMs !== null && typeof e.ciBaselineMs !== 'number') {
      throw new Error(`${file} is malformed: speed entry ${key} ciBaselineMs must be a number or null`);
    }
  }
  return b;
}
