import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type CheckResult, projectFiles } from './files.js';

/** Where the decision log lives, relative to the repository root. */
const ADR_DIR = 'docs/adr';
const INDEX_FILE = 'README.md';
const RECORD_FILE = /^(\d{4})-[^/]+\.md$/;
const TITLE = /^# (\d{4}): \S/;
const FIELD = /^- \*\*(Status|Date|Supersedes):\*\*(.*)$/;
const STATUS = /^(?:Accepted|Superseded by (\d{4}))$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER = /^\d{4}$/;
const SECTIONS = ['## Context', '## Decision', '## Consequences'] as const;

export interface AdrCheckOptions {
  readonly rootDir: string;
}

interface AdrRecord {
  /** File name inside `docs/adr/`. */
  readonly file: string;
  readonly number: string;
  /** The `Status` value as written, `undefined` without exactly one `Status` line. */
  readonly status: string | undefined;
  /** N of `Superseded by N`. */
  readonly supersededBy: string | undefined;
  readonly supersedes: readonly string[];
  /** What is wrong inside this one file. */
  readonly problems: readonly string[];
}

interface IndexRow {
  readonly link: string;
  readonly status: string;
}

/** The lines of a Markdown file outside fenced code, so an example of the format is never parsed as the real thing. */
function markdownLines(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/^ *(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ *\1[^\n]*$/gm, '')
    .split('\n')
    .map(line => line.trimEnd());
}

function parseRecord(file: string, number: string, text: string): AdrRecord {
  const problems: string[] = [];
  const lines = markdownLines(text);

  const title = TITLE.exec(lines[0] ?? '');
  if (!title) problems.push(`the first line is not "# ${number}: <title>"`);
  else if (title[1] !== number) problems.push(`the title says ${title[1]}, the file name says ${number}`);

  const firstSection = lines.findIndex(line => line.startsWith('## '));
  const fields = lines.slice(0, firstSection < 0 ? lines.length : firstSection).flatMap(line => {
    const match = FIELD.exec(line);
    return match ? [{ name: match[1], value: (match[2] ?? '').trim() }] : [];
  });
  const valuesOf = (name: string) => fields.filter(field => field.name === name).map(field => field.value);
  const single = (name: string) => {
    const values = valuesOf(name);
    if (values.length === 1) return values[0];
    problems.push(values.length === 0 ? `no "- **${name}:**" line` : `more than one "- **${name}:**" line`);
    return undefined;
  };

  const status = single('Status');
  const statusMatch = status === undefined ? null : STATUS.exec(status);
  if (status !== undefined && !statusMatch) {
    problems.push(`status "${status}" is not "Accepted" or "Superseded by NNNN"`);
  }
  const date = single('Date');
  if (date !== undefined && !DATE.test(date)) problems.push(`date "${date}" is not YYYY-MM-DD`);

  const supersedes = valuesOf('Supersedes').flatMap(value => value.split(',').map(part => part.trim()));
  for (const value of supersedes.filter(value => !NUMBER.test(value))) {
    problems.push(`"${value}" in the Supersedes line is not a record number: use NNNN, or NNNN, NNNN for several`);
  }

  for (const section of SECTIONS) if (!lines.includes(section)) problems.push(`no "${section}" section`);

  return {
    file,
    number,
    status,
    supersededBy: statusMatch?.[1],
    supersedes: supersedes.filter(value => NUMBER.test(value)),
    problems,
  };
}

/** The rows of the index table: a first cell that is a link, and the status in the fourth. */
function parseIndex(text: string): IndexRow[] {
  return markdownLines(text).flatMap(line => {
    if (!line.startsWith('|')) return [];
    const cells = line
      .split(/(?<!\\)\|/)
      .slice(1)
      .map(cell => cell.trim());
    const link = /^\[[^\]]*\]\(([^)]+)\)$/.exec(cells[0] ?? '')?.[1];
    return link === undefined ? [] : [{ link, status: cells[3] ?? '' }];
  });
}

function duplicateProblems(records: readonly AdrRecord[]): string[] {
  return [...new Set(records.map(record => record.number))].flatMap(number => {
    const files = records.filter(record => record.number === number).map(record => `${ADR_DIR}/${record.file}`);
    return files.length > 1 ? [`${files.join(', ')}: share the number ${number}`] : [];
  });
}

function indexProblems(files: readonly string[], records: readonly AdrRecord[], rows: readonly IndexRow[]): string[] {
  const index = `${ADR_DIR}/${INDEX_FILE}`;
  const missing = records
    .filter(record => !rows.some(row => row.link === record.file))
    .map(record => `${ADR_DIR}/${record.file}: no row in ${index}`);
  const wrong = rows.flatMap(row => {
    if (!files.includes(row.link)) return [`${index}: a row links ${row.link}, which does not exist in ${ADR_DIR}`];
    const status = records.find(record => record.file === row.link)?.status;
    if (status === undefined || status === row.status) return [];
    return [`${index}: the row of ${row.link} says "${row.status}", the record says "${status}"`];
  });
  return [...missing, ...wrong];
}

/** The supersede link, from both ends: each record of a pair must name the other. */
function supersedeProblems(records: readonly AdrRecord[]): string[] {
  const numbered = (number: string) => records.filter(record => record.number === number);
  return records.flatMap(record => {
    const file = `${ADR_DIR}/${record.file}`;
    const problems: string[] = [];
    if (record.supersededBy !== undefined) {
      const newer = numbered(record.supersededBy);
      if (newer.length === 0) problems.push(`${file}: superseded by ${record.supersededBy}, which does not exist`);
      else if (!newer.some(other => other.supersedes.includes(record.number))) {
        const names = newer.map(other => other.file).join(', ');
        problems.push(
          `${file}: superseded by ${record.supersededBy}, but ${names} does not supersede ${record.number}`,
        );
      }
    }
    for (const number of record.supersedes) {
      const older = numbered(number);
      if (older.length === 0) problems.push(`${file}: supersedes ${number}, which does not exist`);
      else if (!older.some(other => other.supersededBy === record.number)) {
        const names = older.map(other => other.file).join(', ');
        problems.push(
          `${file}: supersedes ${number}, but the status of ${names} is not "Superseded by ${record.number}"`,
        );
      }
    }
    return problems;
  });
}

/**
 * The decision log in `docs/adr/`: every record has the exact format, the index lists every record
 * with its status, and superseded records link both ways. The content of a section is not read.
 * Files are listed through git, so an ignored one is not part of the log. Passes with a note when
 * the folder does not exist, so the check can sit in `npm run check` from day one.
 */
export function checkAdr({ rootDir }: AdrCheckOptions): CheckResult {
  const dir = resolve(rootDir, ADR_DIR);
  if (!existsSync(dir)) return { ok: true, summary: `SKIP: no ${ADR_DIR} folder, so no decision log`, problems: [] };

  const files = projectFiles(rootDir)
    .map(file => file.replaceAll('\\', '/'))
    .filter(file => file.startsWith(`${ADR_DIR}/`))
    .map(file => file.slice(ADR_DIR.length + 1))
    .filter(file => existsSync(resolve(dir, file)));
  const records: AdrRecord[] = [];
  const problems: string[] = [];
  for (const file of files) {
    if (file === INDEX_FILE) continue;
    const number = RECORD_FILE.exec(file)?.[1];
    if (number === undefined) problems.push(`${ADR_DIR}/${file}: not a record, the name must be NNNN-short-title.md`);
    else records.push(parseRecord(file, number, readFileSync(resolve(dir, file), 'utf8')));
  }
  const rows = files.includes(INDEX_FILE) ? parseIndex(readFileSync(resolve(dir, INDEX_FILE), 'utf8')) : [];

  problems.push(
    ...duplicateProblems(records),
    ...records.flatMap(record => record.problems.map(problem => `${ADR_DIR}/${record.file}: ${problem}`)),
    ...indexProblems(files, records, rows),
    ...supersedeProblems(records),
  );
  if (problems.length > 0) {
    return { ok: false, summary: `FAIL: ${problems.length} decision log problem(s)`, problems };
  }
  return { ok: true, summary: `PASS: ${records.length} decision record(s) in ${ADR_DIR}`, problems };
}
