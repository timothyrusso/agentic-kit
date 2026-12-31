import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';

const plugin = new URL('../../plugin/', import.meta.url);

/** The `gh` commands in a text that fail on GitHub CLI 2.45.0, each up to the end of its command. */
function failingGhCommands(text) {
  const commands = text.match(/\bgh (?:issue|pr) (?:view|checks|edit)\b[^`\n|;&)]*/g) ?? [];
  return commands.filter(command => {
    if (/^gh pr checks/.test(command)) return command.includes('--json');
    if (/^gh pr edit/.test(command)) return command.includes('--add-assignee');
    return / view\b/.test(command) && !command.includes('--json');
  });
}

const files = ['agents', 'skills', 'workflows'].flatMap(folder =>
  readdirSync(new URL(`${folder}/`, plugin), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => `${entry.parentPath}/${entry.name}`),
);

const skill = readFileSync(new URL('skills/triage-pr/SKILL.md', plugin), 'utf8');
const recipe = skill.match(/^QUIET=0\n[\s\S]*?(?=^```)/m)[0];

/** Runs the recipe with a fake `gh pr checks` and no waiting; the last line is the pending count. */
function watch({ checks, exitCode = 0, threads = '0' }) {
  const script = recipe
    .replace(/<unresolved BOT thread count[^>]*>/, 'printf "%s" "$THREADS"')
    .replaceAll('<pr>', '12');
  const fakes = 'gh() { printf "%s" "$CHECKS_TABLE"; return "$CHECKS_EXIT"; }\nsleep() { :; }';
  const run = spawnSync('bash', ['-c', `${fakes}\n${script}\necho "pending: $PENDING"`], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, CHECKS_TABLE: checks, CHECKS_EXIT: String(exitCode), THREADS: threads },
  });
  return { status: run.status, output: run.stdout.trim() };
}

describe('gh commands in the plugin', () => {
  it.each([
    'gh issue view 4',
    'gh pr view 4 --comments',
    'gh pr checks 4 --json bucket',
    'gh pr edit 4 --add-assignee @me',
  ])('recognises `%s` as failing on gh 2.45.0', command => {
    expect(failingGhCommands(`Run \`${command}\`, then \`gh pr list --json number\`.`)).toEqual([command]);
  });

  it.each(['gh issue view 4 --json title,body', 'gh pr checks 4', 'gh issue edit 4 --body-file body.md'])(
    'accepts `%s`',
    command => {
      expect(failingGhCommands(`Run \`${command}\`.`)).toEqual([]);
    },
  );

  it('has no command that fails on gh 2.45.0', () => {
    const failing = files.flatMap(file =>
      failingGhCommands(readFileSync(file, 'utf8')).map(command => ({ file, command })),
    );
    expect(files.length).toBeGreaterThan(0);
    expect(failing).toEqual([]);
  });
});

describe('triage-pr watcher', () => {
  const row = (name, state) => `${name}\t${state}\t1m2s\thttps://example.com/run\tpending review\n`;

  it('counts only the pending rows, also when a check name has spaces', () => {
    const checks = row('Review bot pending', 'pass') + row('Lint and test', 'pending') + row('build', 'pending');
    const { status, output } = watch({ checks, exitCode: 8 });
    expect(status).toBe(0);
    expect(output).toContain('WINDOW_CLOSED');
    expect(output).toMatch(/pending: 2$/);
  });

  it('goes quiet when every check is settled, also when one failed', () => {
    const checks = row('Lint and test', 'pass') + row('build', 'fail');
    expect(watch({ checks, exitCode: 1 })).toEqual({ status: 0, output: 'QUIET' });
  });

  it('stops as soon as there are unresolved bot threads', () => {
    expect(watch({ checks: row('build', 'pending'), threads: '3' })).toEqual({ status: 0, output: 'THREADS: 3' });
  });

  it('stops when the checks call returns nothing', () => {
    expect(watch({ checks: '', exitCode: 1 })).toEqual({
      status: 1,
      output: 'API_UNAVAILABLE: gh pr checks returned nothing',
    });
  });

  it('stops when the thread query returns nothing', () => {
    expect(watch({ checks: row('build', 'pass'), threads: '' })).toEqual({
      status: 1,
      output: 'API_UNAVAILABLE: thread query returned nothing',
    });
  });
});
