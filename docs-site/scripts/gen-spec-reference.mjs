#!/usr/bin/env node
// Generates docs-site/generated/spec-reference.md from packages/api/src/generated/spec.d.ts (WART-53).
//
// Uses the TypeScript compiler API: every interface becomes a section with one table row per
// property (name, type, default from the TSDoc `@default` tag, description), every type alias a
// section with its definition. `checkComplete` fails when a property of the .d.ts is missing from
// the output, so the reference cannot silently lose a field. The output is not committed.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SPEC_DTS = join(root, 'packages', 'api', 'src', 'generated', 'spec.d.ts');
export const OUT = join(root, 'docs-site', 'generated', 'spec-reference.md');

/** Plain text of a TSDoc comment (string or node list). */
function commentText(comment) {
  if (comment === undefined) return '';
  if (typeof comment === 'string') return comment;
  return comment.map((part) => part.text).join('');
}

function docOf(node) {
  const docs = ts.getJSDocCommentsAndTags(node).filter(ts.isJSDoc);
  return docs.map((d) => commentText(d.comment)).join('\n').trim();
}

function defaultOf(node) {
  const tag = ts.getJSDocTags(node).find((t) => t.tagName.text === 'default');
  const text = tag === undefined ? '' : commentText(tag.comment).trim();
  return text;
}

/** One-line text for a table cell: pipes escaped, newlines folded. */
function cell(text) {
  return text.replace(/\s*\n\s*/g, ' ').replaceAll('|', '\\|');
}

/** The interfaces and type aliases of a declaration file, in source order. */
export function parseDeclarations(dts) {
  const sf = ts.createSourceFile('spec.d.ts', dts, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const out = [];
  for (const stmt of sf.statements) {
    if (ts.isInterfaceDeclaration(stmt)) {
      out.push({
        kind: 'interface',
        name: stmt.name.text,
        doc: docOf(stmt),
        extends: (stmt.heritageClauses ?? []).flatMap((h) => h.types.map((t) => t.getText(sf))),
        props: stmt.members.filter(ts.isPropertySignature).map((m) => ({
          name: m.name.getText(sf),
          optional: m.questionToken !== undefined,
          type: m.type === undefined ? 'any' : m.type.getText(sf).replace(/\s+/g, ' '),
          default: defaultOf(m),
          doc: docOf(m),
        })),
      });
    } else if (ts.isTypeAliasDeclaration(stmt)) {
      out.push({ kind: 'type', name: stmt.name.text, doc: docOf(stmt), type: stmt.type.getText(sf).replace(/\s+/g, ' ') });
    }
  }
  return out;
}

/** The markdown of the reference page. */
export function render(dts) {
  const decls = parseDeclarations(dts);
  const lines = [
    '# Spec reference',
    '',
    'Every field of every chart spec, generated from the `@wasmchart/canvas` type declarations (the same for `@wasmchart/gpu`). A field marked required has no `?`; the default column shows what applies when the field is omitted.',
    '',
  ];
  for (const d of decls) {
    lines.push(`## \`${d.name}\``, '');
    if (d.doc !== '') lines.push(d.doc, '');
    if (d.kind === 'interface') {
      if (d.extends.length > 0) lines.push(`Extends \`${d.extends.join('`, `')}\`.`, '');
      lines.push('| Field | Type | Default | Description |', '| --- | --- | --- | --- |');
      for (const p of d.props) {
        const def = p.default === '' ? (p.optional ? 'none' : 'required') : p.default;
        lines.push(`| \`${p.name}${p.optional ? '?' : ''}\` | \`${cell(p.type)}\` | ${cell(def)} | ${cell(p.doc)} |`);
      }
    } else {
      lines.push('```ts', `type ${d.name} = ${d.type};`, '```');
    }
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * Throws when a property of an interface in `dts` has no row in `markdown`'s section for that
 * interface (or the section is missing).
 */
export function checkComplete(dts, markdown) {
  const missing = [];
  const sections = new Map();
  let current = null;
  for (const line of markdown.split('\n')) {
    const h = /^## `([^`]+)`\s*$/.exec(line);
    if (h) {
      current = new Set();
      sections.set(h[1], current);
      continue;
    }
    const row = /^\| `([^`?]+)\??` \|/.exec(line);
    if (row && current) current.add(row[1]);
  }
  for (const d of parseDeclarations(dts)) {
    const section = sections.get(d.name);
    if (!section) {
      missing.push(d.name);
      continue;
    }
    if (d.kind === 'interface') {
      for (const p of d.props) if (!section.has(p.name)) missing.push(`${d.name}.${p.name}`);
    }
  }
  if (missing.length > 0) {
    throw new Error(`gen-spec-reference: missing from the generated reference: ${missing.join(', ')}`);
  }
}

export function main() {
  const dts = readFileSync(SPEC_DTS, 'utf8');
  const markdown = render(dts);
  checkComplete(dts, markdown);
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, markdown);
  console.log(`wrote ${OUT}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
