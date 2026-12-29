import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CheckResult } from './files.js';
import { dateProblems, INDEX_FILE, linkedRow, logFiles, markdownLines, singleField } from './markdownLog.js';

/** Where the lessons log lives, relative to the repository root. */
const LESSONS_DIR = 'docs/lessons';
const INDEX = `${LESSONS_DIR}/${INDEX_FILE}`;
const LESSON_FILE = /^(?!\d+-)[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;
const AREAS: readonly string[] = ['UI', 'Navigation', 'State', 'Data', 'Errors', 'Native', 'Tests', 'Workflow'];
const FOUND_IN = /^#[1-9]\d*(?:\s*,\s*#[1-9]\d*)*$/;
const SECTIONS = ['## Mistake', '## Do instead', '## Why not a check'] as const;

export interface LessonsCheckOptions {
  readonly rootDir: string;
}

interface Lesson {
  /** File name inside `docs/lessons/`. */
  readonly file: string;
  /** The `Area` value, `undefined` when it is missing or not in the closed list. */
  readonly area: string | undefined;
  /** The pull requests, `undefined` when the line is missing or not a list of them. */
  readonly foundIn: string | undefined;
  /** What is wrong inside this one file. */
  readonly problems: readonly string[];
}

interface IndexRow {
  readonly link: string;
  /** The text of the `## ` heading above the row, `undefined` above the first one. */
  readonly heading: string | undefined;
  readonly foundIn: string;
}

/** The same list of pull requests written the same way, whatever its spacing. */
function normalizeList(value: string): string {
  return value
    .split(',')
    .map(part => part.trim())
    .join(', ');
}

/** Whether the section holds text of its own: a deeper heading or a code block alone says nothing. */
function hasText(lines: readonly string[], section: string): boolean {
  const body = lines.slice(lines.indexOf(section) + 1);
  const end = body.findIndex(line => /^##? /.test(line));
  return body.slice(0, end < 0 ? body.length : end).some(line => line !== '' && !/^#{3,6} /.test(line));
}

function parseLesson(file: string, text: string): Lesson {
  const problems: string[] = [];
  const lines = markdownLines(text);

  if (!/^# \S/.test(lines[0] ?? '')) problems.push('the first line is not "# <title>"');

  const area = singleField(lines, 'Area', problems);
  const isKnownArea = area !== undefined && AREAS.includes(area);
  if (area !== undefined && !isKnownArea) problems.push(`area "${area}" is not one of ${AREAS.join(', ')}`);

  problems.push(...dateProblems(singleField(lines, 'Added', problems)));

  const foundIn = singleField(lines, 'Found in', problems);
  const isPullRequestList = foundIn !== undefined && FOUND_IN.test(foundIn);
  if (foundIn !== undefined && !isPullRequestList) {
    problems.push(`"${foundIn}" in the Found in line is not a pull request: use #N, or #N, #N for several`);
  }

  for (const section of SECTIONS) {
    if (!lines.includes(section)) problems.push(`no "${section}" section`);
    else if (!hasText(lines, section)) problems.push(`the "${section}" section has no text`);
  }

  return {
    file,
    area: isKnownArea ? area : undefined,
    foundIn: isPullRequestList ? normalizeList(foundIn) : undefined,
    problems,
  };
}

/** The rows of every index table, each with the heading it sits under. */
function parseIndex(text: string): IndexRow[] {
  const rows: IndexRow[] = [];
  let heading: string | undefined;
  for (const line of markdownLines(text)) {
    if (line.startsWith('## ')) heading = line.slice(3).trim();
    const row = linkedRow(line);
    if (row) rows.push({ link: row.link, heading, foundIn: normalizeList(row.cells[2] ?? '') });
  }
  return rows;
}

/** The table rows under an area that link no lesson, without the header and the separator of the table. */
function unlinkedRowProblems(text: string): string[] {
  const isSeparator = (line: string | undefined) => line !== undefined && /^\|[\s:|-]+$/.test(line);
  const problems: string[] = [];
  const lines = markdownLines(text);
  let heading: string | undefined;
  lines.forEach((line, i) => {
    if (line.startsWith('## ')) heading = line.slice(3).trim();
    if (heading === undefined || !AREAS.includes(heading) || !line.startsWith('|')) return;
    if (isSeparator(line) || isSeparator(lines[i + 1]) || linkedRow(line)) return;
    problems.push(`${INDEX}: the row "${line}" under "## ${heading}" links no lesson`);
  });
  return problems;
}

function rowProblems(row: IndexRow, { file, area, foundIn }: Lesson): string[] {
  const problems: string[] = [];
  if (area !== undefined && row.heading !== area) {
    const place = row.heading === undefined ? 'above the first area' : `under "## ${row.heading}"`;
    problems.push(`${INDEX}: the row of ${file} is ${place}, the lesson says "${area}"`);
  }
  if (foundIn !== undefined && row.foundIn !== foundIn) {
    problems.push(`${INDEX}: the row of ${file} says "${row.foundIn}", the lesson says "${foundIn}"`);
  }
  return problems;
}

function indexProblems(files: readonly string[], lessons: readonly Lesson[], rows: readonly IndexRow[]): string[] {
  const rowsOf = (file: string) => rows.filter(row => row.link === file);
  const wrong = lessons.flatMap(lesson => {
    const own = rowsOf(lesson.file);
    if (own.length === 0) return [`${LESSONS_DIR}/${lesson.file}: no row in ${INDEX}`];
    const duplicate = own.length > 1 ? [`${INDEX}: ${own.length} rows link ${lesson.file}, a lesson has one`] : [];
    return [...duplicate, ...own.flatMap(row => rowProblems(row, lesson))];
  });
  const orphans = rows
    .filter(row => row.link === INDEX_FILE || !files.includes(row.link))
    .map(row => `${INDEX}: a row links ${row.link}, which is not a lesson in ${LESSONS_DIR}`);
  return [...wrong, ...orphans];
}

/**
 * The lessons log in `docs/lessons/`: every lesson has the exact format, and the index has one row
 * per lesson, under the heading of its area and with the same pull requests. Whether a lesson is
 * right is not checked. Passes with a note when the folder does not exist, so the check can sit in
 * `npm run check` from day one.
 */
export function checkLessons({ rootDir }: LessonsCheckOptions): CheckResult {
  const dir = resolve(rootDir, LESSONS_DIR);
  if (!existsSync(dir)) {
    return { ok: true, summary: `SKIP: no ${LESSONS_DIR} folder, so no lessons log`, problems: [] };
  }

  const files = logFiles(rootDir, LESSONS_DIR);
  const read = (file: string) => readFileSync(resolve(dir, file), 'utf8');
  const entries = files.filter(file => file !== INDEX_FILE);
  const lessons = entries.filter(file => LESSON_FILE.test(file)).map(file => parseLesson(file, read(file)));
  const index = files.includes(INDEX_FILE) ? read(INDEX_FILE) : '';
  const rows = parseIndex(index);

  const problems = [
    ...entries
      .filter(file => !LESSON_FILE.test(file))
      .map(
        file =>
          `${LESSONS_DIR}/${file}: not a lesson, the name must be short-title.md, in lower case with hyphens and no number in front`,
      ),
    ...lessons.flatMap(lesson => lesson.problems.map(problem => `${LESSONS_DIR}/${lesson.file}: ${problem}`)),
    ...indexProblems(files, lessons, rows),
    ...unlinkedRowProblems(index),
  ];
  if (problems.length > 0) {
    return { ok: false, summary: `FAIL: ${problems.length} lessons log problem(s)`, problems };
  }
  return { ok: true, summary: `PASS: ${lessons.length} lesson(s) in ${LESSONS_DIR}`, problems };
}
