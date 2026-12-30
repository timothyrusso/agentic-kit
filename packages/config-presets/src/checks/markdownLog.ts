import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { projectFiles } from './files.js';

/** The index of a log folder. Every other file in the folder is an entry. */
export const INDEX_FILE = 'README.md';

/** A row of an index table whose first cell is a link. */
export interface LinkedRow {
  readonly link: string;
  readonly cells: readonly string[];
}

/**
 * The files of the log in `dir`, by their path inside it. They are listed through git, so an
 * ignored one is not part of the log.
 */
export function logFiles(rootDir: string, dir: string): string[] {
  return projectFiles(rootDir)
    .map(file => file.replaceAll('\\', '/'))
    .filter(file => file.startsWith(`${dir}/`))
    .map(file => file.slice(dir.length + 1))
    .filter(file => existsSync(resolve(rootDir, dir, file)));
}

/** The lines of a Markdown file outside fenced code, so an example of the format is never parsed as the real thing. */
export function markdownLines(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/^ *(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ *\1[^\n]*$/gm, '')
    .split('\n')
    .map(line => line.trimEnd());
}

/** The values of the `- **<name>:**` lines above the first `## ` section. */
export function fieldValues(lines: readonly string[], name: string): string[] {
  const prefix = `- **${name}:**`;
  const firstSection = lines.findIndex(line => line.startsWith('## '));
  return lines
    .slice(0, firstSection < 0 ? lines.length : firstSection)
    .filter(line => line.startsWith(prefix))
    .map(line => line.slice(prefix.length).trim());
}

/** The value of a field that must be there exactly once. Otherwise `undefined`, and a line in `problems`. */
export function singleField(lines: readonly string[], name: string, problems: string[]): string | undefined {
  const values = fieldValues(lines, name);
  if (values.length === 1) return values[0];
  problems.push(values.length === 0 ? `no "- **${name}:**" line` : `more than one "- **${name}:**" line`);
  return undefined;
}

/** What is wrong with a field that must be a `YYYY-MM-DD` date, if anything. */
export function dateProblems(date: string | undefined): string[] {
  return date === undefined || /^\d{4}-\d{2}-\d{2}$/.test(date) ? [] : [`date "${date}" is not YYYY-MM-DD`];
}

/** The line as an index row, or `undefined` when it is not a table row that starts with a link. */
export function linkedRow(line: string): LinkedRow | undefined {
  if (!line.startsWith('|')) return undefined;
  const cells = line
    .split(/(?<!\\)\|/)
    .slice(1)
    .map(cell => cell.trim());
  const link = /^\[[^\]]*\]\(([^)]+)\)$/.exec(cells[0] ?? '')?.[1];
  return link === undefined ? undefined : { link, cells };
}
