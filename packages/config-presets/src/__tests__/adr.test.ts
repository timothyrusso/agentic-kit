import { execFileSync } from 'node:child_process';
import { checkAdr } from '../checks/adr.js';
import { cleanup, writeTree } from './helpers.js';

afterAll(cleanup);

interface RecordParts {
  readonly title?: string;
  readonly status?: string;
  readonly date?: string;
  readonly supersedes?: string;
  readonly body?: string;
}

const BODY = '## Context\n\nWhy.\n\n## Decision\n\nWhat.\n\n## Consequences\n\nCost.\n';

/** A record in the exact format. An empty `status` or `date` leaves that line out. */
function record(number: string, parts: RecordParts = {}): string {
  const { title = number, status = 'Accepted', date = '2026-12-13', supersedes, body = BODY } = parts;
  return [
    `# ${title}: Keep one store`,
    '',
    ...(status ? [`- **Status:** ${status}`] : []),
    ...(date ? [`- **Date:** ${date}`] : []),
    ...(supersedes !== undefined ? [`- **Supersedes:** ${supersedes}`] : []),
    '',
    body,
  ].join('\n');
}

const row = (file: string, status = 'Accepted') =>
  `| [${file.slice(0, 4)}](${file}) | Keep one store | 2026-12-13 | ${status} |`;

const index = (...rows: string[]) =>
  ['# Decision log', '', '| # | Decision | Date | Status |', '| --- | --- | --- | --- |', ...rows, ''].join('\n');

/** Runs the check on `files`, given by their name inside `docs/adr/`. */
function check(files: Readonly<Record<string, string>>) {
  const tree = Object.fromEntries(Object.entries(files).map(([name, text]) => [`docs/adr/${name}`, text]));
  return checkAdr({ rootDir: writeTree(tree) });
}

describe('checkAdr on a valid log', () => {
  it('passes with a note when docs/adr does not exist', () => {
    expect(checkAdr({ rootDir: writeTree({ 'docs/ARCHITECTURE.md': '# Deltas\n' }) })).toEqual({
      ok: true,
      summary: 'SKIP: no docs/adr folder, so no decision log',
      problems: [],
    });
  });

  it('passes on an index with an empty table', () => {
    expect(check({ 'README.md': index() })).toEqual({
      ok: true,
      summary: 'PASS: 0 decision record(s) in docs/adr',
      problems: [],
    });
  });

  it('passes on accepted records and one that supersedes several', () => {
    expect(
      check({
        'README.md': index(
          row('0001-a.md', 'Superseded by 0003'),
          row('0002-b.md', 'Superseded by 0003'),
          row('0003-c.md'),
        ),
        '0001-a.md': record('0001', { status: 'Superseded by 0003' }),
        '0002-b.md': record('0002', { status: 'Superseded by 0003' }),
        '0003-c.md': record('0003', { supersedes: '0001, 0002' }),
      }),
    ).toEqual({ ok: true, summary: 'PASS: 3 decision record(s) in docs/adr', problems: [] });
  });

  it('reads CRLF files and an escaped pipe in an index cell', () => {
    const files = {
      'README.md': index('| [0001](0001-a.md) | Use `a \\| b` | 2026-12-13 | Accepted |'),
      '0001-a.md': record('0001'),
    };
    const crlf = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, text.replace(/\n/g, '\r\n')]));
    expect(check(crlf).problems).toEqual([]);
  });

  it('ignores an example of the format in a code block or in a section', () => {
    const example = `\`\`\`markdown\n${record('0009', { status: 'Draft', supersedes: '0008' })}\`\`\`\n`;
    expect(
      check({
        'README.md': `${index(row('0001-a.md'))}\n\`\`\`markdown\n${row('0009-gone.md')}\n\`\`\`\n`,
        '0001-a.md': record('0001', { body: `${BODY}\n- **Status:** Draft\n\n${example}` }),
      }).problems,
    ).toEqual([]);
  });

  it('lists files through git, so an ignored file is not part of the log', () => {
    const root = writeTree({ '.gitignore': '.DS_Store\n', 'docs/adr/.DS_Store': '', 'docs/adr/README.md': index() });
    execFileSync('git', ['init', '-q'], { cwd: root });
    expect(checkAdr({ rootDir: root }).problems).toEqual([]);
  });
});

describe('checkAdr on the index', () => {
  it('fails on a record with no index row', () => {
    const result = check({ 'README.md': index(), '0001-a.md': record('0001') });
    expect(result.ok).toBe(false);
    expect(result.summary).toBe('FAIL: 1 decision log problem(s)');
    expect(result.problems).toEqual(['docs/adr/0001-a.md: no row in docs/adr/README.md']);
  });

  it('fails on a record when there is no index file', () => {
    expect(check({ '0001-a.md': record('0001') }).problems).toEqual([
      'docs/adr/0001-a.md: no row in docs/adr/README.md',
    ]);
  });

  it('fails on an index row that links a file that does not exist', () => {
    expect(check({ 'README.md': index(row('0001-gone.md')) })).toMatchObject({
      ok: false,
      problems: ['docs/adr/README.md: a row links 0001-gone.md, which does not exist in docs/adr'],
    });
  });

  it('fails when the status in the index differs from the record', () => {
    expect(
      check({
        'README.md': index(row('0001-a.md'), row('0002-b.md')),
        '0001-a.md': record('0001', { status: 'Superseded by 0002' }),
        '0002-b.md': record('0002', { supersedes: '0001' }),
      }),
    ).toMatchObject({
      ok: false,
      problems: ['docs/adr/README.md: the row of 0001-a.md says "Accepted", the record says "Superseded by 0002"'],
    });
  });
});

describe('checkAdr on file names and numbers', () => {
  it('fails when two records share a number', () => {
    expect(
      check({
        'README.md': index(row('0001-a.md'), row('0001-b.md')),
        '0001-a.md': record('0001'),
        '0001-b.md': record('0001'),
      }),
    ).toMatchObject({ ok: false, problems: ['docs/adr/0001-a.md, docs/adr/0001-b.md: share the number 0001'] });
  });

  it('fails when the number in the title differs from the file name', () => {
    expect(
      check({ 'README.md': index(row('0001-a.md')), '0001-a.md': record('0001', { title: '0002' }) }),
    ).toMatchObject({ ok: false, problems: ['docs/adr/0001-a.md: the title says 0002, the file name says 0001'] });
  });

  it('fails when the first line is not a numbered title', () => {
    expect(
      check({ 'README.md': index(row('0001-a.md')), '0001-a.md': record('0001', { title: 'Stores' }) }),
    ).toMatchObject({ ok: false, problems: ['docs/adr/0001-a.md: the first line is not "# 0001: <title>"'] });
  });

  it.each(['notes.md', '12-short-number.md', '0001-a.txt', 'archive/0001-a.md'])(
    'fails on %s, which is not README.md or NNNN-*.md',
    name => {
      expect(check({ 'README.md': index(), [name]: record('0001') })).toMatchObject({
        ok: false,
        problems: [`docs/adr/${name}: not a record, the name must be NNNN-short-title.md`],
      });
    },
  );
});

describe('checkAdr on the content of a record', () => {
  const problemsOf = (parts: RecordParts, status = 'Accepted') => {
    const result = check({ 'README.md': index(row('0001-a.md', status)), '0001-a.md': record('0001', parts) });
    expect(result.ok).toBe(false);
    return result.problems;
  };

  it('fails without a Status line', () => {
    expect(problemsOf({ status: '' })).toEqual(['docs/adr/0001-a.md: no "- **Status:**" line']);
  });

  it('fails with two Status lines', () => {
    expect(problemsOf({ status: 'Accepted\n- **Status:** Superseded by 0002' })).toEqual([
      'docs/adr/0001-a.md: more than one "- **Status:**" line',
    ]);
  });

  it.each(['Proposed', 'accepted', 'Superseded by 2', 'Superseded by 0002, 0003'])(
    'fails on the status "%s", which is not an allowed value',
    status => {
      expect(problemsOf({ status }, status)).toEqual([
        `docs/adr/0001-a.md: status "${status}" is not "Accepted" or "Superseded by NNNN"`,
      ]);
    },
  );

  it('fails without a Date line', () => {
    expect(problemsOf({ date: '' })).toEqual(['docs/adr/0001-a.md: no "- **Date:**" line']);
  });

  it('fails on a date that is not YYYY-MM-DD', () => {
    expect(problemsOf({ date: '13/12/2026' })).toEqual(['docs/adr/0001-a.md: date "13/12/2026" is not YYYY-MM-DD']);
  });

  it.each(['## Context', '## Decision', '## Consequences'])('fails without the %s section', section => {
    expect(problemsOf({ body: BODY.replace(section, '') })).toEqual([`docs/adr/0001-a.md: no "${section}" section`]);
  });
});

describe('checkAdr on the supersede link', () => {
  it('fails when Superseded by names a record that does not exist', () => {
    expect(
      check({
        'README.md': index(row('0001-a.md', 'Superseded by 0002')),
        '0001-a.md': record('0001', { status: 'Superseded by 0002' }),
      }),
    ).toMatchObject({ ok: false, problems: ['docs/adr/0001-a.md: superseded by 0002, which does not exist'] });
  });

  it('fails when a number in Supersedes names a record that does not exist', () => {
    expect(
      check({
        'README.md': index(row('0001-a.md', 'Superseded by 0002'), row('0002-b.md')),
        '0001-a.md': record('0001', { status: 'Superseded by 0002' }),
        '0002-b.md': record('0002', { supersedes: '0001, 0009' }),
      }),
    ).toMatchObject({ ok: false, problems: ['docs/adr/0002-b.md: supersedes 0009, which does not exist'] });
  });

  it('fails when the newer record has no Supersedes line naming the superseded one', () => {
    expect(
      check({
        'README.md': index(row('0001-a.md', 'Superseded by 0002'), row('0002-b.md')),
        '0001-a.md': record('0001', { status: 'Superseded by 0002' }),
        '0002-b.md': record('0002'),
      }),
    ).toMatchObject({
      ok: false,
      problems: ['docs/adr/0001-a.md: superseded by 0002, but 0002-b.md does not supersede 0001'],
    });
  });

  it('fails when a record named in Supersedes is still Accepted', () => {
    expect(
      check({
        'README.md': index(row('0001-a.md'), row('0002-b.md', 'Superseded by 0003'), row('0003-c.md')),
        '0001-a.md': record('0001'),
        '0002-b.md': record('0002', { status: 'Superseded by 0003' }),
        '0003-c.md': record('0003', { supersedes: '0001, 0002' }),
      }),
    ).toMatchObject({
      ok: false,
      problems: ['docs/adr/0003-c.md: supersedes 0001, but the status of 0001-a.md is not "Superseded by 0003"'],
    });
  });

  it('fails when a record named in Supersedes is superseded by another one', () => {
    expect(
      check({
        'README.md': index(row('0001-a.md', 'Superseded by 0002'), row('0002-b.md'), row('0003-c.md')),
        '0001-a.md': record('0001', { status: 'Superseded by 0002' }),
        '0002-b.md': record('0002', { supersedes: '0001' }),
        '0003-c.md': record('0003', { supersedes: '0001' }),
      }),
    ).toMatchObject({
      ok: false,
      problems: ['docs/adr/0003-c.md: supersedes 0001, but the status of 0001-a.md is not "Superseded by 0003"'],
    });
  });

  it('fails on a Supersedes value that is not a list of numbers', () => {
    expect(
      check({ 'README.md': index(row('0002-b.md')), '0002-b.md': record('0002', { supersedes: '0001 and 0003' }) }),
    ).toMatchObject({
      ok: false,
      problems: [
        'docs/adr/0002-b.md: "0001 and 0003" in the Supersedes line is not a record number: use NNNN, or NNNN, NNNN for several',
      ],
    });
  });
});
