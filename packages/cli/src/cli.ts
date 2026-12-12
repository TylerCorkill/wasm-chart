#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { runTrim } from './trim.js';

declare const __CLI_VERSION__: string;

const USAGE = 'Usage: wasmchart trim [dir] [--dry-run] [--verbose] [--strict]';
const HELP = `${USAGE}

Removes the charts the app does not use from the wasm of a Next.js Turbopack build and renames
the wasm, rewriting every reference. dir defaults to .next.

  --dry-run   do everything in memory and write nothing
  --verbose   list every rewritten file and every renamed wasm file
  --strict    exit 1 when nothing could be trimmed (no wasm found, or trimming skipped)
  --help      print this text
  --version   print the version
`;

function usageError(message: string): never {
  process.stderr.write(`wasmchart: ${message}\n${USAGE}\n`);
  process.exit(1);
}

async function main(argv: string[]): Promise<void> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        'dry-run': { type: 'boolean' },
        verbose: { type: 'boolean' },
        strict: { type: 'boolean' },
        help: { type: 'boolean' },
        version: { type: 'boolean' },
      },
    });
  } catch (err) {
    return usageError((err as Error).message);
  }
  const { values, positionals } = parsed;
  if (values.version) {
    process.stdout.write(`${__CLI_VERSION__}\n`);
    return;
  }
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  const [command, dir = '.next', ...extra] = positionals;
  if (command !== 'trim') return usageError(command === undefined ? 'missing command' : `unknown command ${command}`);
  if (extra.length > 0) return usageError(`unexpected argument ${extra[0]}`);

  const out = await runTrim({
    dir,
    dryRun: values['dry-run'] === true,
    verbose: values.verbose === true,
    strict: values.strict === true,
  });
  if (out.stdout.length > 0) process.stdout.write(`${out.stdout.join('\n')}\n`);
  if (out.stderr.length > 0) process.stderr.write(`${out.stderr.join('\n')}\n`);
  process.exitCode = out.code;
}

main(process.argv.slice(2)).catch((err: unknown) => {
  process.stderr.write(`wasmchart: ${(err as Error)?.message ?? String(err)}\n`);
  process.exitCode = 1;
});
