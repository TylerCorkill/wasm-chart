#!/usr/bin/env node
// Checks that every public export and every `Chart` member is documented (WART-53).
//
// Reads the committed api-extractor report of @wasmchart/canvas (gpu is identical, the parity test
// guarantees it). Value exports (const, function, class) and `Chart` members need a page heading
// naming them AND an example file under docs-site/examples tagged `// @docs <symbol>`. Type-only
// exports (interface, type) need a heading or a row in the generated spec reference. Anything in
// coverage-exempt.json is skipped (each entry needs a reason). Fails closed: an unreadable or empty
// input is an error, not a pass. Run `gen-spec-reference.mjs` first: its output is scanned too.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const docs = join(root, 'docs-site');

/** Exported symbols and `Chart` members of an api-extractor report. */
export function parseReport(report) {
  // api-extractor writes CRLF line endings.
  const fence = /```ts\n([\s\S]*?)\n```/.exec(report.replaceAll('\r\n', '\n'));
  if (!fence) throw new Error('check-api-coverage: no ```ts block in the api report');
  const values = new Set();
  const types = new Set();
  const members = new Set();
  let inChart = false;
  for (const line of fence[1].split('\n')) {
    const exp = /^export (?:declare )?(interface|type|class|const|function|enum)\s+([A-Za-z_$][\w$]*)/.exec(line);
    if (exp) {
      inChart = exp[1] === 'interface' && exp[2] === 'Chart';
      (exp[1] === 'interface' || exp[1] === 'type' ? types : values).add(exp[2]);
      continue;
    }
    if (inChart) {
      if (line === '}') {
        inChart = false;
        continue;
      }
      const m = /^ {4}(?:readonly )?([A-Za-z_$][\w$]*)\s*[(<:?]/.exec(line);
      if (m) members.add(m[1]);
    }
  }
  if (values.size === 0 || types.size === 0) throw new Error('check-api-coverage: the api report lists no exports');
  if (members.size === 0) throw new Error('check-api-coverage: found no members of `Chart` in the api report');
  return { values: [...values], types: [...types], members: [...members] };
}

function walk(dir, ext, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'cache' || name === 'dist') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, ext, out);
    else if (name.endsWith(ext)) out.push(path);
  }
  return out;
}

/** Heading texts (backticks removed) of one markdown source, code fences skipped. */
export function headingsOf(markdown) {
  const out = [];
  let fenced = false;
  for (const line of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (fenced) continue;
    const m = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (m) out.push(m[1].replaceAll('`', ''));
  }
  return out;
}

/** True when `heading` contains `symbol` as a whole word (case-sensitive). */
export function names(heading, symbol) {
  const esc = symbol.replace(/[$.]/g, '\\$&');
  return new RegExp(`(?<![\\w$])${esc}(?![\\w$])`).test(heading);
}

/** The symbols tagged `// @docs <symbol>` in an example source, only from files that export `mount`. */
export function tagsOf(source) {
  const tags = [];
  for (const m of source.matchAll(/^\s*\/\/\s*@docs\s+(.+?)\s*$/gm)) {
    for (const t of m[1].split(/[,\s]+/)) if (t !== '') tags.push(t);
  }
  return tags;
}

export function check({ report, headings, exempt, tagged }) {
  const { values, types, members } = parseReport(report);
  const problems = [];
  const known = new Set([...values, ...types, ...members.map((m) => `Chart.${m}`)]);
  for (const [symbol, reason] of Object.entries(exempt)) {
    if (typeof reason !== 'string' || reason.trim() === '') problems.push(`exemption "${symbol}" has no reason`);
    if (!known.has(symbol) && !members.includes(symbol)) problems.push(`exemption "${symbol}" is not an exported symbol or Chart member`);
  }
  const exempted = (s) => Object.hasOwn(exempt, s);
  const heading = (s) => headings.some((h) => names(h, s));
  const example = (s) => tagged.has(s);
  for (const s of values) {
    if (exempted(s)) continue;
    if (!heading(s)) problems.push(`${s}: no heading names it`);
    if (!example(s)) problems.push(`${s}: no example tagged "// @docs ${s}"`);
  }
  for (const m of members) {
    if (exempted(m) || exempted(`Chart.${m}`)) continue;
    if (!(heading(m) || heading(`Chart.${m}`))) problems.push(`Chart.${m}: no heading names it`);
    if (!(example(m) || example(`Chart.${m}`))) problems.push(`Chart.${m}: no example tagged "// @docs ${m}"`);
  }
  for (const s of types) {
    if (exempted(s)) continue;
    if (!heading(s)) problems.push(`${s}: no heading or spec-reference entry names it`);
  }
  return { problems, counts: { values: values.length, types: types.length, members: members.length } };
}

export function main() {
  const reportPath = join(root, 'packages', 'canvas', 'etc', 'canvas.api.md');
  const generated = join(docs, 'generated', 'spec-reference.md');
  if (!existsSync(reportPath)) throw new Error(`check-api-coverage: ${reportPath} is missing`);
  if (!existsSync(generated)) throw new Error('check-api-coverage: docs-site/generated/spec-reference.md is missing; run gen-spec-reference.mjs first');
  const report = readFileSync(reportPath, 'utf8');
  const exempt = JSON.parse(readFileSync(join(docs, 'scripts', 'coverage-exempt.json'), 'utf8'));
  const pages = walk(docs, '.md').filter((p) => !p.includes(`${join('docs-site', 'tests')}`));
  const headings = pages.flatMap((p) => headingsOf(readFileSync(p, 'utf8')));
  const tagged = new Set();
  for (const file of walk(join(docs, 'examples'), '.ts')) {
    const src = readFileSync(file, 'utf8');
    const tags = tagsOf(src);
    if (tags.length > 0 && !/export\s+(?:async\s+)?(?:function|const)\s+mount\b/.test(src)) {
      throw new Error(`check-api-coverage: ${file} is tagged but does not export mount()`);
    }
    for (const t of tags) tagged.add(t);
  }
  const { problems, counts } = check({ report, headings, exempt, tagged });
  if (problems.length > 0) {
    console.error(`check-api-coverage: ${problems.length} problem(s):\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`check-api-coverage: ok (${counts.values} values, ${counts.types} types, ${counts.members} Chart members; ${Object.keys(exempt).length} exempt)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
