import { spawnSync } from 'node:child_process';
import { chmodSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { parse } from 'yaml';
import { APP_SCRIPTS } from '../init/packageJson.js';
import { cleanup, PACKAGE_ROOT, tempDir, writeTree } from './helpers.js';

interface Step {
  readonly name?: string;
  readonly id?: string;
  readonly if?: string;
  readonly uses?: string;
  readonly run?: string;
  readonly with?: Readonly<Record<string, unknown>>;
  readonly 'continue-on-error'?: boolean;
}

interface Job {
  readonly permissions?: Readonly<Record<string, string>>;
  readonly if?: string;
  readonly needs?: string;
  readonly outputs?: Readonly<Record<string, string>>;
  readonly steps: readonly Step[];
}

interface Comment {
  readonly id: number;
  readonly body: string;
}

const KIT_ROOT = join(PACKAGE_ROOT, '../..');
const TEMPLATE_ROOT = join(KIT_ROOT, 'template');
const MARKER = '<!-- arch-violations -->';

const loadYaml = (root: string, file: string) => parse(readFileSync(join(root, file), 'utf8'));
const installs = (job: Job) => job.steps.some(step => /\bnpm (ci|install)\b/.test(step.run ?? ''));
const uses = (job: Job, action: string) => job.steps.find(step => step.uses?.startsWith(`${action}@`));

afterAll(cleanup);

describe.each([
  ['preset', PACKAGE_ROOT, 'github/pr-checks.yml'],
  ['template', TEMPLATE_ROOT, '.github/workflows/pr-checks.yml'],
])('pr-checks.yml (%s)', (_label, root, file) => {
  const jobs: Readonly<Record<string, Job>> = loadYaml(root, file).jobs;
  const job = (name: string): Job => {
    const found = jobs[name];
    if (!found) throw new Error(`no job named ${name}`);
    return found;
  };
  const step = (name: string): Step => {
    const found = job('check').steps.find(candidate => candidate.name === name);
    if (!found) throw new Error(`no step named ${name}`);
    return found;
  };

  it('gives every job its own minimal permissions', () => {
    expect(Object.fromEntries(Object.entries(jobs).map(([name, { permissions }]) => [name, permissions]))).toEqual({
      check: { contents: 'read' },
      'arch-comment': { 'pull-requests': 'write' },
      'dependency-review': { contents: 'read' },
      'native-changes': { contents: 'read', 'pull-requests': 'read' },
      native: { contents: 'read' },
    });
  });

  it('keeps the token out of the checkout of every job that installs', () => {
    const installing = Object.values(jobs).filter(installs);
    expect(installing).toHaveLength(2);
    for (const candidate of installing) {
      expect(uses(candidate, 'actions/checkout')?.with).toMatchObject({ 'persist-credentials': false });
    }
  });

  it('comments from a job that only downloads the report and runs the comment script', () => {
    const { steps, needs } = job('arch-comment');
    expect(needs).toBe('check');
    expect(steps.map(({ uses: action }) => action?.split('@')[0])).toEqual([
      'actions/download-artifact',
      'actions/github-script',
    ]);
  });

  it('comments only on a pull request from the same repository, and only when a report was uploaded', () => {
    expect(job('arch-comment').if?.split(' && ')).toEqual([
      '!cancelled()',
      "github.event_name == 'pull_request'",
      'github.event.pull_request.head.repo.fork == false',
      "needs.check.outputs.arch_reported == 'true'",
    ]);
    expect(job('check').outputs).toEqual({ arch_reported: `\${{ steps.arch-report.outcome == 'success' }}` });
    expect(step('Architecture report')).toMatchObject({
      id: 'arch-report',
      if: "always() && steps.arch.outputs.exit_code != ''",
    });
  });

  it('runs jest and the architecture check once each, and every other gate through check:ci', () => {
    const commands = job('check').steps.flatMap(({ run }) => run?.match(/npm run (?:--silent )?[\w:-]+/g) ?? []);
    expect(commands).toEqual(['npm run --silent check:arch', 'npm run check:ci', 'npm run test:coverage']);
  });

  it('still builds the iOS bundle and the native app', () => {
    expect(job('check').steps.some(({ run }) => run?.startsWith('npx expo export --platform ios'))).toBe(true);
    expect(job('native')).toMatchObject({ 'runs-on': 'macos-latest', needs: 'native-changes' });
  });

  it('goes on after a violation, then fails the job in the last step', () => {
    expect(step('Architecture')).toMatchObject({ id: 'arch', 'continue-on-error': true });
    const gate = job('check').steps.at(-1);
    expect(gate?.if).toBe("always() && steps.arch.outcome == 'failure'");
    expect(spawnSync('bash', ['-e', '-c', gate?.run ?? '']).status).toBe(1);
  });

  it.each([0, 3])('reports the output and the exit code of an architecture check that exits with %i', code => {
    const dir = writeTree({ 'bin/npm': `#!/bin/sh\necho "report of $*"\nexit ${code}\n` });
    chmodSync(join(dir, 'bin/npm'), 0o755);
    const { status } = spawnSync(
      'bash',
      ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step('Architecture').run ?? ''],
      {
        env: {
          PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
          RUNNER_TEMP: dir,
          GITHUB_OUTPUT: join(dir, 'output'),
        },
      },
    );
    const written = (path: string) => readFileSync(join(dir, path), 'utf8');
    expect(status).toBe(code);
    expect(written('arch-report/report.txt')).toBe('report of run --silent check:arch\n');
    expect(written('arch-report/exit-code.txt')).toBe(`${code}\n`);
    expect(written('output')).toBe(`exit_code=${code}\n`);
  });

  describe('the comment script', () => {
    const script = String(uses(job('arch-comment'), 'actions/github-script')?.with?.script);
    const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor;

    const commentsAfter = async (report: Readonly<Record<string, string>>, before: readonly Comment[]) => {
      let comments = [...before];
      const issues = {
        listComments: undefined,
        createComment: async ({ body }: Comment) => {
          comments.push({ id: 99, body });
        },
        updateComment: async ({ comment_id, body }: Comment & { comment_id: number }) => {
          comments = comments.map(comment => (comment.id === comment_id ? { id: comment_id, body } : comment));
        },
        deleteComment: async ({ comment_id }: { comment_id: number }) => {
          comments = comments.filter(comment => comment.id !== comment_id);
        },
      };
      const run = new AsyncFunction('github', 'context', 'core', 'process', 'require', script);
      await run(
        { rest: { issues }, paginate: async () => [...comments] },
        { repo: { owner: 'acme', repo: 'app' }, issue: { number: 1 } },
        { warning: () => undefined },
        { env: { ARCH_REPORT_DIR: writeTree(report, tempDir()) } },
        createRequire(import.meta.url),
      );
      return comments;
    };

    const human: Comment = { id: 1, body: 'Looks good' };
    const marked: Comment = { id: 2, body: `${MARKER}\nold violations` };

    it('posts the violations when there is no comment yet', async () => {
      const [first, posted] = await commentsAfter({ 'exit-code.txt': '1\n', 'report.txt': 'error no-tier' }, [human]);
      expect(first).toBe(human);
      expect(posted?.body.startsWith(`${MARKER}\n`)).toBe(true);
      expect(posted?.body).toContain('```\nerror no-tier\n```');
    });

    it('updates its own comment in place', async () => {
      const after = await commentsAfter({ 'exit-code.txt': '1\n', 'report.txt': 'new violations' }, [human, marked]);
      expect(after.map(({ id }) => id)).toEqual([1, 2]);
      expect(after[1]?.body).toContain('new violations');
      expect(after[1]?.body).not.toContain('old violations');
    });

    it('deletes its comment, and no other, once the check passes', async () => {
      expect(await commentsAfter({ 'exit-code.txt': '0\n', 'report.txt': 'ok' }, [human, marked])).toEqual([human]);
    });

    it.each([
      ['is missing', {}],
      ['is empty', { 'exit-code.txt': '' }],
      ['is not a number', { 'exit-code.txt': '0; true' }],
    ])('leaves the comments alone when the exit code %s', async (_case, exitCode) => {
      expect(await commentsAfter({ 'report.txt': 'anything', ...exitCode }, [human, marked])).toEqual([human, marked]);
      expect(await commentsAfter({ 'report.txt': 'anything', ...exitCode }, [human])).toEqual([human]);
    });

    it('keeps a report with backticks inside its fence, and within the size GitHub accepts', async () => {
      const report = `${'x'.repeat(70_000)}\n\`\`\`\`\n@acme [link](https://example.com)`;
      const [posted] = await commentsAfter({ 'exit-code.txt': '1', 'report.txt': report }, []);
      expect(posted?.body.endsWith(`\n\`\`\`\`\n@acme [link](https://example.com)\n${'`'.repeat(5)}`)).toBe(true);
      expect(posted?.body.length).toBeLessThan(65_536);
    });
  });
});

describe.each([
  ['preset', PACKAGE_ROOT, 'github/pr-checks.yml'],
  ['template', TEMPLATE_ROOT, '.github/workflows/pr-checks.yml'],
  ["the kit's own CI", KIT_ROOT, '.github/workflows/ci.yml'],
])('the dependency review (%s)', (_label, root, file) => {
  it('blocks high and critical vulnerabilities in every scope, read-only and with nothing but the action', () => {
    expect(loadYaml(root, file).jobs['dependency-review']).toEqual({
      if: "github.event_name == 'pull_request'",
      'runs-on': 'ubuntu-latest',
      permissions: { contents: 'read' },
      steps: [
        {
          uses: 'actions/dependency-review-action@v5',
          with: {
            'fail-on-severity': 'high',
            'fail-on-scopes': 'runtime, development, unknown',
            'license-check': false,
            'show-openssf-scorecard': false,
          },
        },
      ],
    });
  });
});

describe.each([
  ['preset', PACKAGE_ROOT],
  ['template', TEMPLATE_ROOT],
])('lefthook.yml (%s)', (_label, root) => {
  it('runs Biome, then ESLint, then the text check, one at a time', () => {
    const hook: { piped?: boolean; parallel?: boolean; commands: Record<string, { priority?: number }> } = loadYaml(
      root,
      'lefthook.yml',
    )['pre-commit'];
    expect(hook.piped).toBe(true);
    expect(hook.parallel).toBeUndefined();
    expect(Object.entries(hook.commands).map(([name, { priority }]) => [name, priority])).toEqual([
      ['biome', 1],
      ['eslint', 2],
      ['text', 3],
    ]);
    expect(hook.commands.biome).toMatchObject({ stage_fixed: true });
  });
});

describe.each([
  ['init', APP_SCRIPTS],
  ['template', JSON.parse(readFileSync(join(TEMPLATE_ROOT, 'package.json'), 'utf8')).scripts],
])('the check scripts (%s)', (_label, scripts: Readonly<Record<string, string>>) => {
  it('build check on check:ci, so there is one list of gates', () => {
    expect(scripts.check).toBe('npm run check:ci && npm run check:arch && npm run test');
  });

  it('put every gate in check:ci, except the architecture check and jest', () => {
    const gates = Object.keys(scripts).filter(name => name.startsWith('check:') && !/^check:(ci|arch)$/.test(name));
    expect(scripts['check:ci']?.split(' && ').sort()).toEqual(
      ['lint', 'typecheck', ...gates].map(name => `npm run ${name}`).sort(),
    );
  });
});
