#!/usr/bin/env node
// Rewrites `ciBaselineMs` of every speed entry that has a value in the measurements file. It does
// no benchmarking. Use it in a PR when a slowdown is intended or the runner image changes (README: Budgets).
//   node scripts/budgets/update-baseline.mjs --measurements <file> [--budgets <file>]
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { DEFAULT_BUDGETS, parseArgs, readBudgets, readMeasurements } from './lib.mjs';

/** @returns {{ budgets: object, updated: string[], untouched: string[] }} */
export function updateBaselines(budgets, measurements) {
  const updated = [];
  const untouched = [];
  const speed = {};
  for (const [key, entry] of Object.entries(budgets.speed)) {
    if (measurements[key] === undefined) {
      untouched.push(key);
      speed[key] = entry;
    } else {
      updated.push(key);
      speed[key] = { ...entry, ciBaselineMs: measurements[key] };
    }
  }
  return { budgets: { ...budgets, speed }, updated, untouched };
}

function main() {
  const args = parseArgs(process.argv.slice(2), ['budgets', 'measurements']);
  if (!args.measurements) throw new Error('usage: update-baseline.mjs --measurements <file> [--budgets <file>]');
  const file = args.budgets ?? DEFAULT_BUDGETS;
  const { budgets, updated, untouched } = updateBaselines(readBudgets(file), readMeasurements(args.measurements));
  for (const key of untouched) console.warn(`::warning::${key} has no measurement; its ciBaselineMs is left untouched`);
  writeFileSync(file, JSON.stringify(budgets, null, 2) + '\n');
  console.log(`updated ${updated.length} baselines in ${file}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (err) {
    console.error(`update-baseline: ${err instanceof Error ? err.message : err}`);
    process.exitCode = 1;
  }
}
