// Throwaway prototype of the post-`next build` rewrite WART-47 will need (WART-55).
//
// Moves the wasm that Turbopack wrote under `.next` to a new content-hashed name, then
// replaces the old file name in every text file that mentions it. Prints an inventory of
// every file that mentions the old name (bytes grep, whole of `.next`, classified by type)
// and writes `rewrite-result.json` for run.sh and check.mjs.
//
// Usage: node rewrite.mjs   (from anywhere; works on spikes/turbopack-trim/.next)

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const nextDir = join(here, '.next');
const EXCLUDED = ['.next/cache/']; // never rewritten; the report explains why
const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.json', '.html', '.rsc', '.txt', '.map']); // .nft.json is .json

/** Every regular file under `dir` (symlinks are not followed), as paths relative to the spike dir. */
function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(relative(here, full));
  }
  return out;
}

const isExcluded = (rel) => EXCLUDED.some((p) => rel.startsWith(p));

/** LEB128 (unsigned) encoding of `n`. */
function leb(n) {
  const bytes = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n !== 0) b |= 0x80;
    bytes.push(b);
  } while (n !== 0);
  return Buffer.from(bytes);
}

/** `wasm` plus a trailing custom section, so the bytes (and the hash) change. Still a valid module. */
function appendCustomSection(wasm, name, payload) {
  const nameBytes = Buffer.from(name);
  const body = Buffer.concat([leb(nameBytes.length), nameBytes, payload]);
  return Buffer.concat([wasm, Buffer.from([0]), leb(body.length), body]);
}

function classify(rel) {
  if (rel.endsWith('.nft.json')) return 'nft trace';
  if (rel.endsWith('.map')) return 'source map';
  if (rel.startsWith('.next/server/chunks')) return 'server chunk';
  if (rel.startsWith('.next/static/chunks')) return 'client chunk';
  if (rel.startsWith('.next/server/app') && rel.endsWith('.html')) return 'prerendered html';
  if (rel.startsWith('.next/server/app') && rel.endsWith('.rsc')) return 'rsc payload';
  if (rel.endsWith('.json') || rel.endsWith('.js')) return 'manifest/other json or js';
  return `other (${extname(rel) || 'no extension'})`;
}

// 1. Find the wasm.
const all = walk(nextDir);
const wasms = all.filter((rel) => rel.endsWith('.wasm') && !isExcluded(rel));
console.log(`wasm files under .next (excluding cache): ${wasms.length}`);
for (const w of wasms) console.log(`  ${w}`);
if (wasms.length === 0) {
  console.error('FINDING: no .wasm file under .next');
  process.exit(1);
}
if (wasms.length > 1) console.log('FINDING: more than one wasm file; only the canvas* one is rewritten');
const target = wasms.find((w) => basename(w).startsWith('canvas'));
if (!target) {
  console.error('FINDING: no canvas* wasm file');
  process.exit(1);
}

// 2. New bytes, new name.
const oldName = basename(target);
const oldBytes = readFileSync(join(here, target));
const newBytes = appendCustomSection(oldBytes, 'wasmchart-spike', Buffer.from('rewritten by rewrite.mjs'));
const newHash = createHash('sha256').update(newBytes).digest('hex').slice(0, 8);
const parts = oldName.split('.'); // canvas.<hash>.wasm
let newName;
if (parts.length === 3) {
  newName = `${parts[0]}.${newHash}.wasm`;
} else {
  console.log('FINDING: the wasm name has no separable hash segment; inserting -<8hex> before .wasm');
  newName = oldName.replace(/\.wasm$/, `-${newHash}.wasm`);
}
const newTarget = join(dirname(target), newName);
console.log(`old name: ${oldName}\nnew name: ${newName}`);

// 3. Inventory: every file (binary and cache included) whose bytes contain the old name or
//    its hash segment, classified by type.
const oldBuf = Buffer.from(oldName);
const hashSeg = parts.length === 3 ? parts[1] : undefined;
console.log('\ninventory of files mentioning the old name (bytes grep of all of .next):');
const hits = [];
for (const rel of all) {
  if (rel === target) continue;
  const bytes = readFileSync(join(here, rel));
  const byName = bytes.includes(oldBuf);
  const byHash = hashSeg !== undefined && bytes.includes(Buffer.from(hashSeg));
  if (byName || byHash) {
    hits.push({ rel, byName, byHash, kind: classify(rel), excluded: isExcluded(rel) });
    console.log(`  ${rel}  [${classify(rel)}]${byName ? '' : ' (hash segment only)'}${isExcluded(rel) ? ' (excluded)' : ''}`);
  }
}
if (hits.length === 0) console.log('  (none)');

// 4. Move the wasm, then string-replace in text files.
writeFileSync(join(here, newTarget), newBytes);
rmSync(join(here, target));

const rewritten = [];
const unrewritten = [];
for (const hit of hits) {
  if (!hit.byName) continue;
  const text = TEXT_EXT.has(extname(hit.rel));
  if (hit.excluded || !text) {
    unrewritten.push({ file: hit.rel, reason: hit.excluded ? 'excluded path' : 'not a text extension' });
    continue;
  }
  const path = join(here, hit.rel);
  const before = readFileSync(path, 'utf8');
  writeFileSync(path, before.replaceAll(oldName, newName));
  rewritten.push(hit.rel);
}
console.log(`\nrewrote ${rewritten.length} file(s):`);
for (const r of rewritten) console.log(`  ${r}`);
for (const u of unrewritten) console.log(`FINDING: not rewritten: ${u.file} (${u.reason})`);

mkdirSync(here, { recursive: true });
writeFileSync(
  join(here, 'rewrite-result.json'),
  `${JSON.stringify(
    {
      old: oldName,
      new: newName,
      oldPath: target,
      newPath: newTarget,
      urlPath: `/_next/${relative('.next', newTarget)}`,
      oldUrlPath: `/_next/${relative('.next', target)}`,
      excluded: EXCLUDED,
      rewritten,
      unrewritten,
    },
    null,
    2,
  )}\n`,
);
console.log('wrote rewrite-result.json');
