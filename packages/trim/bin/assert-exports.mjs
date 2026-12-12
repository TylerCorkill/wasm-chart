#!/usr/bin/env node
// assert-exports.mjs <file.wasm> [--present a,b] [--absent c,d]
//
// No flags: prints the export names, one per line, and exits 0. With flags: checks that every
// `--present` name is exported and every `--absent` name is not, prints `ok` and exits 0.
// Fails closed (C7): a mismatch, an unreadable or non-wasm file, or an unknown flag prints a
// message to stderr and exits 1. Run `pnpm --filter @wasmchart/trim build` first.
import { readFileSync } from 'node:fs';
import { listExports } from '../dist/index.js';

function fail(message) {
  process.stderr.write(`assert-exports: ${message}\n`);
  process.exit(1);
}

function main(argv) {
  let file;
  const present = [];
  const absent = [];
  const lists = { '--present': present, '--absent': absent };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg in lists) {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) fail(`${arg} needs a comma-separated list of names`);
      lists[arg].push(...value.split(',').filter((n) => n !== ''));
    } else if (arg.startsWith('--')) {
      fail(`unknown flag ${arg}`);
    } else if (file === undefined) {
      file = arg;
    } else {
      fail(`unexpected argument ${arg}`);
    }
  }
  if (file === undefined) fail('usage: assert-exports.mjs <file.wasm> [--present a,b] [--absent c,d]');

  let names;
  try {
    names = listExports(new Uint8Array(readFileSync(file)));
  } catch (err) {
    fail(`${file}: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (present.length === 0 && absent.length === 0 && argv.length === 1) {
    process.stdout.write(names.join('\n') + (names.length > 0 ? '\n' : ''));
    return;
  }
  const have = new Set(names);
  const problems = [
    ...present.filter((n) => !have.has(n)).map((n) => `missing export ${n}`),
    ...absent.filter((n) => have.has(n)).map((n) => `unexpected export ${n}`),
  ];
  if (problems.length > 0) fail(`${file}: ${problems.join(', ')}`);
  process.stdout.write('ok\n');
}

main(process.argv.slice(2));
