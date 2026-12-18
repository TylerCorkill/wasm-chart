// Build-time data loader for the warnings page (WART-53): the single table of docs/warnings.md
// (`| Code | Message | When | Added by |`, X1), every row. Fails the build, closed (C7), when the
// file is missing or the header row is not found.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineLoader } from 'vitepress';

export interface WarningRow {
  code: string;
  message: string;
  when: string;
  addedBy: string;
}

export interface WarningsData {
  rows: WarningRow[];
}

const HEADER = ['Code', 'Message', 'When', 'Added by'];
const SOURCE = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'warnings.md');

function cells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.replaceAll('\\|', '|').trim());
}

/** The rows of the warnings table in `markdown`; throws when the header row is missing. */
export function parseWarnings(markdown: string): WarningRow[] {
  const lines = markdown.split('\n');
  const head = lines.findIndex((l) => {
    const c = cells(l);
    return l.trimStart().startsWith('|') && c.length === HEADER.length && c.every((v, i) => v === HEADER[i]);
  });
  if (head < 0) throw new Error(`warnings.data: no "| ${HEADER.join(' | ')} |" header row in docs/warnings.md`);
  const rows: WarningRow[] = [];
  for (let i = head + 2; i < lines.length && lines[i]!.trimStart().startsWith('|'); i++) {
    const [code, message, when, addedBy] = cells(lines[i]!);
    if (code === undefined || message === undefined || when === undefined || addedBy === undefined) {
      throw new Error(`warnings.data: malformed row in docs/warnings.md: ${lines[i]}`);
    }
    rows.push({ code, message, when, addedBy });
  }
  if (rows.length === 0) throw new Error('warnings.data: the warnings table in docs/warnings.md has no rows');
  return rows;
}

/** Reads and parses a warnings file; throws when it does not exist. */
export function loadWarnings(path: string = SOURCE): WarningRow[] {
  if (!existsSync(path)) throw new Error(`warnings.data: ${path} is missing`);
  return parseWarnings(readFileSync(path, 'utf8'));
}

/** Escapes HTML, then turns `code` spans into <code>. */
export function inlineCode(text: string): string {
  const esc = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return esc.replace(/`([^`]+)`/g, '<code>$1</code>');
}

declare const data: WarningsData;
export { data };

export default defineLoader({
  watch: [SOURCE],
  load(): WarningsData {
    return { rows: loadWarnings().map((r) => ({ ...r, message: inlineCode(r.message), when: inlineCode(r.when) })) };
  },
});
