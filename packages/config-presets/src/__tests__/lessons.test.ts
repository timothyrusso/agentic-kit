import { execFileSync } from 'node:child_process';
import { checkLessons } from '../checks/lessons.js';
import { cleanup, writeTree } from './helpers.js';

afterAll(cleanup);

interface LessonParts {
  readonly title?: string;
  readonly area?: string;
  readonly added?: string;
  readonly foundIn?: string;
  readonly body?: string;
}

const BODY = '## Mistake\n\nWhat.\n\n## Do instead\n\nThe rule.\n\n## Why not a check\n\nWhy.\n';

/** A lesson in the exact format. An empty `area`, `added` or `foundIn` leaves that line out. */
function lesson(parts: LessonParts = {}): string {
  const { title = '# Plain error messages', area = 'Errors', added = '2026-12-28', foundIn = '#123' } = parts;
  return [
    title,
    '',
    ...(area ? [`- **Area:** ${area}`] : []),
    ...(added ? [`- **Added:** ${added}`] : []),
    ...(foundIn ? [`- **Found in:** ${foundIn}`] : []),
    '',
    parts.body ?? BODY,
  ].join('\n');
}

const row = (file: string, foundIn = '#123') => `| [Plain error messages](${file}) | Say what happened | ${foundIn} |`;

const area = (name: string, ...rows: string[]) =>
  [`## ${name}`, '', '| Lesson | Do instead | Found in |', '| --- | --- | --- |', ...rows, ''].join('\n');

const index = (...areas: string[]) =>
  ['# Lessons', '', 'Read this page.', '', ...areas, '## How to add a lesson', '', '1. Ask first.', ''].join('\n');

/** Runs the check on `files`, given by their name inside `docs/lessons/`. */
function check(files: Readonly<Record<string, string>>) {
  const tree = Object.fromEntries(Object.entries(files).map(([name, text]) => [`docs/lessons/${name}`, text]));
  return checkLessons({ rootDir: writeTree(tree) });
}

describe('checkLessons on a valid log', () => {
  it('passes with a note when docs/lessons does not exist', () => {
    expect(checkLessons({ rootDir: writeTree({ 'docs/ARCHITECTURE.md': '# Deltas\n' }) })).toEqual({
      ok: true,
      summary: 'SKIP: no docs/lessons folder, so no lessons log',
      problems: [],
    });
  });

  it('passes on an index with no lesson yet', () => {
    expect(check({ 'README.md': index() })).toEqual({
      ok: true,
      summary: 'PASS: 0 lesson(s) in docs/lessons',
      problems: [],
    });
  });

  it('passes on lessons of several areas', () => {
    expect(
      check({
        'README.md': index(area('UI', row('b.md')), area('Errors', row('a.md'), row('c-2.md', '#123,#130'))),
        'a.md': lesson(),
        'b.md': lesson({ area: 'UI' }),
        'c-2.md': lesson({ foundIn: '#123, #130' }),
      }),
    ).toEqual({ ok: true, summary: 'PASS: 3 lesson(s) in docs/lessons', problems: [] });
  });

  it.each(['UI', 'Navigation', 'State', 'Data', 'Errors', 'Native', 'Tests', 'Workflow'])(
    'accepts the area %s',
    name => {
      expect(check({ 'README.md': index(area(name, row('a.md'))), 'a.md': lesson({ area: name }) }).problems).toEqual(
        [],
      );
    },
  );

  it('reads CRLF files', () => {
    const files = { 'README.md': index(area('Errors', row('a.md'))), 'a.md': lesson() };
    const crlf = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, text.replace(/\n/g, '\r\n')]));
    expect(check(crlf).problems).toEqual([]);
  });

  it('ignores an example of the format in a code block', () => {
    const fenced = (text: string) => `\`\`\`markdown\n${text}\n\`\`\`\n`;
    expect(
      check({
        'README.md': `${index(area('Errors', row('a.md')))}\n${fenced(area('UI', row('gone.md')))}`,
        'a.md': lesson({ body: `${BODY}\n${fenced(lesson({ area: 'Nowhere' }))}` }),
      }).problems,
    ).toEqual([]);
  });

  it('lists files through git, so an ignored file is not part of the log', () => {
    const root = writeTree({
      '.gitignore': '.DS_Store\n',
      'docs/lessons/.DS_Store': '',
      'docs/lessons/README.md': index(),
    });
    execFileSync('git', ['init', '-q'], { cwd: root });
    expect(checkLessons({ rootDir: root }).problems).toEqual([]);
  });
});

describe('checkLessons on the index', () => {
  it('fails on a lesson with no index row', () => {
    expect(check({ 'README.md': index(), 'a.md': lesson() })).toEqual({
      ok: false,
      summary: 'FAIL: 1 lessons log problem(s)',
      problems: ['docs/lessons/a.md: no row in docs/lessons/README.md'],
    });
  });

  it('fails on a lesson when there is no index file', () => {
    expect(check({ 'a.md': lesson() }).problems).toEqual(['docs/lessons/a.md: no row in docs/lessons/README.md']);
  });

  it.each(['gone.md', 'README.md'])('fails on a row that links %s, which is not a lesson', link => {
    expect(check({ 'README.md': index(area('Errors', row(link))) })).toMatchObject({
      ok: false,
      problems: [`docs/lessons/README.md: a row links ${link}, which is not a lesson in docs/lessons`],
    });
  });

  it('fails on a row without a link, wherever it is in the table', () => {
    const { ok, problems } = check({
      'README.md': index(area('Errors', '| Gone lesson | Say it | #9 |', row('a.md'), '| Another | Say it | #9 |')),
      'a.md': lesson(),
    });
    expect(ok).toBe(false);
    expect(problems).toEqual([
      'docs/lessons/README.md: the row "| Gone lesson | Say it | #9 |" under "## Errors" links no lesson',
      'docs/lessons/README.md: the row "| Another | Say it | #9 |" under "## Errors" links no lesson',
    ]);
  });

  it('fails on two rows for one lesson', () => {
    expect(check({ 'README.md': index(area('Errors', row('a.md'), row('a.md'))), 'a.md': lesson() })).toMatchObject({
      ok: false,
      problems: ['docs/lessons/README.md: 2 rows link a.md, a lesson has one'],
    });
  });

  it.each(['UI', 'How to add a lesson'])('fails on a row under "%s" when the lesson has another area', heading => {
    expect(check({ 'README.md': index(area(heading, row('a.md'))), 'a.md': lesson() })).toMatchObject({
      ok: false,
      problems: [`docs/lessons/README.md: the row of a.md is under "## ${heading}", the lesson says "Errors"`],
    });
  });

  it('fails on a row above the first area', () => {
    expect(check({ 'README.md': `# Lessons\n\n${row('a.md')}\n`, 'a.md': lesson() })).toMatchObject({
      ok: false,
      problems: ['docs/lessons/README.md: the row of a.md is above the first area, the lesson says "Errors"'],
    });
  });

  it('fails when Found in differs between the row and the lesson', () => {
    expect(
      check({ 'README.md': index(area('Errors', row('a.md'))), 'a.md': lesson({ foundIn: '#123, #130' }) }),
    ).toMatchObject({
      ok: false,
      problems: ['docs/lessons/README.md: the row of a.md says "#123", the lesson says "#123, #130"'],
    });
  });
});

describe('checkLessons on file names', () => {
  it.each([
    'Plain-errors.md',
    'plain_errors.md',
    'plain--errors.md',
    '0001-plain-errors.md',
    'plain-errors.txt',
    'errors/plain.md',
  ])('fails on %s', name => {
    expect(check({ 'README.md': index(), [name]: lesson() })).toMatchObject({
      ok: false,
      problems: [
        `docs/lessons/${name}: not a lesson, the name must be short-title.md, in lower case with hyphens and no number in front`,
      ],
    });
  });
});

describe('checkLessons on the content of a lesson', () => {
  const problemsOf = (parts: LessonParts) => {
    const result = check({ 'README.md': index(area('Errors', row('a.md'))), 'a.md': lesson(parts) });
    expect(result.ok).toBe(false);
    return result.problems;
  };

  it.each(['Plain error messages', '## Plain error messages', '#'])('fails on the first line "%s"', title => {
    expect(problemsOf({ title })).toContain('docs/lessons/a.md: the first line is not "# <title>"');
  });

  it.each([
    ['Area', { area: '' }],
    ['Added', { added: '' }],
    ['Found in', { foundIn: '' }],
  ])('fails without the %s line', (name, parts) => {
    expect(problemsOf(parts)).toEqual([`docs/lessons/a.md: no "- **${name}:**" line`]);
  });

  it('fails with two Area lines', () => {
    expect(problemsOf({ area: 'Errors\n- **Area:** UI' })).toEqual([
      'docs/lessons/a.md: more than one "- **Area:**" line',
    ]);
  });

  it.each(['Backend', 'errors', 'UI, Errors'])('fails on the unknown area "%s"', name => {
    expect(problemsOf({ area: name })).toEqual([
      `docs/lessons/a.md: area "${name}" is not one of UI, Navigation, State, Data, Errors, Native, Tests, Workflow`,
    ]);
  });

  it('fails on a date that is not YYYY-MM-DD', () => {
    expect(problemsOf({ added: '28/12/2026' })).toEqual(['docs/lessons/a.md: date "28/12/2026" is not YYYY-MM-DD']);
  });

  it.each(['123', '#123 #130', '#123 and #130', '#123,', 'PR #123', '#0'])('fails on Found in "%s"', foundIn => {
    expect(problemsOf({ foundIn })).toEqual([
      `docs/lessons/a.md: "${foundIn}" in the Found in line is not a pull request: use #N, or #N, #N for several`,
    ]);
  });

  it.each(['## Mistake', '## Do instead', '## Why not a check'])('fails without the %s section', section => {
    expect(problemsOf({ body: BODY.replace(section, '') })).toEqual([`docs/lessons/a.md: no "${section}" section`]);
  });

  it.each([
    ['## Mistake', 'What.', ''],
    ['## Do instead', 'The rule.', '```ts\nconst a = 1;\n```'],
    ['## Why not a check', 'Why.', '### Later'],
  ])('fails when the %s section has no text', (section, text, replacement) => {
    expect(problemsOf({ body: BODY.replace(text, replacement) })).toEqual([
      `docs/lessons/a.md: the "${section}" section has no text`,
    ]);
  });
});
