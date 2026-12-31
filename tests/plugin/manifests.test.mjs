import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { pipelineSource } from './pipelineHarness.mjs';

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const readJson = path => JSON.parse(read(path));
const list = path => readdirSync(new URL(path, root));

/** The YAML frontmatter of a Markdown file. */
function frontmatter(path) {
  const match = read(path).match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) throw new Error(`${path} has no frontmatter`);
  return parse(match[1]);
}

const agents = list('plugin/agents/').filter(name => name.endsWith('.md'));
const skills = list('plugin/skills/').filter(name => existsSync(new URL(`plugin/skills/${name}/SKILL.md`, root)));

describe('plugin manifests', () => {
  it('lists the plugin in the marketplace at the lockstep version', () => {
    const marketplace = readJson('.claude-plugin/marketplace.json');
    const plugin = readJson('plugin/.claude-plugin/plugin.json');
    const packageVersion = readJson('packages/effect-core/package.json').version;
    expect(marketplace.name).toBe('agentic-kit');
    expect(marketplace.plugins).toEqual([expect.objectContaining({ name: 'agentic-kit', source: './plugin' })]);
    expect(plugin.name).toBe('agentic-kit');
    expect(plugin.version).toBe(packageVersion);
    expect(marketplace.plugins[0].version).toBe(packageVersion);
  });

  it('ships the six agents with a name matching the file', () => {
    expect(agents.sort()).toEqual([
      'code-reviewer.md',
      'explorer.md',
      'feature-builder.md',
      'finding-vetter.md',
      'qa-engineer.md',
      'qa-web-engineer.md',
    ]);
    for (const file of agents) {
      const meta = frontmatter(`plugin/agents/${file}`);
      expect(meta.name).toBe(file.replace(/\.md$/, ''));
      expect(typeof meta.description).toBe('string');
      for (const skill of meta.skills ?? []) {
        expect(skill).toMatch(/^agentic-kit:/);
        expect(skills).toContain(skill.slice('agentic-kit:'.length));
      }
    }
  });

  it('ships every skill with a name matching its folder', () => {
    expect(skills.sort()).toEqual([
      'agent-device',
      'agent-device-configuration',
      'codebase-audit',
      'docs-audit',
      'dogfood',
      'grill-deck',
      'grill-me',
      'grilling',
      'handoff',
      'implement-issue',
      'qa-baseline',
      'teach',
      'triage-pr',
      'write-issue',
      'writing-great-skills',
    ]);
    for (const skill of skills) {
      const meta = frontmatter(`plugin/skills/${skill}/SKILL.md`);
      expect(meta.name).toBe(skill);
      expect(typeof meta.description).toBe('string');
    }
  });

  it('lets an agent start implement-issue, only for an issue the user chose', () => {
    const path = 'plugin/skills/implement-issue/SKILL.md';
    const meta = frontmatter(path);
    expect(meta['disable-model-invocation']).toBeUndefined();
    expect(meta.description).toContain('only for an issue the user chose in this conversation');
    expect(read(path)).toContain('**The user picks the issue.**');
  });

  it('dispatches only agents the plugin ships', () => {
    const types = [...pipelineSource().matchAll(/'agentic-kit:([a-z-]+)'/g)].map(match => `${match[1]}.md`);
    expect(types.length).toBeGreaterThan(0);
    for (const type of types) expect(agents).toContain(type);
  });

  it('keeps every agent and skill reading kit.config.json instead of naming the app', () => {
    const readers = [
      ...agents.map(file => `plugin/agents/${file}`),
      'plugin/skills/write-issue/SKILL.md',
      'plugin/skills/implement-issue/SKILL.md',
      'plugin/skills/qa-baseline/SKILL.md',
      'plugin/skills/docs-audit/SKILL.md',
      'plugin/skills/codebase-audit/SKILL.md',
    ];
    for (const path of readers) expect(read(path)).toContain('kit.config.json');
  });

  it('wires the decision log into the agents that read or write it', () => {
    for (const agent of ['explorer', 'feature-builder', 'code-reviewer']) {
      expect(read(`plugin/agents/${agent}.md`)).toContain('docs/adr');
    }
    expect(read('plugin/skills/write-issue/SKILL.md')).toContain('### Decisions');
    expect(read('plugin/skills/implement-issue/SKILL.md')).toContain('### Decisions');
    expect(read('plugin/skills/docs-audit/SKILL.md')).toContain('docs/adr/');
  });

  it('wires the lessons log into the agents that read, write or match it', () => {
    for (const agent of ['explorer', 'feature-builder', 'code-reviewer', 'finding-vetter']) {
      expect(read(`plugin/agents/${agent}.md`)).toContain('docs/lessons/README.md');
    }
    expect(read('plugin/skills/implement-issue/SKILL.md')).toContain('proposedPlaces');
    expect(read('plugin/skills/docs-audit/SKILL.md')).toContain('docs/lessons/');
  });

  it('gives the vetter the same closed list of places, in the same order, as the workflow', () => {
    const [, literal] = pipelineSource().match(/const PLACES = \[(.*)\];/);
    const places = [...literal.matchAll(/'([^']+)'/g)].map(match => match[1]);
    const rows = [...read('plugin/agents/finding-vetter.md').matchAll(/^ *\| `([^`]+)` \| .*\?/gm)].map(
      match => match[1],
    );
    expect(rows).toEqual(places);
  });

  it('blocks the file-writing tools while codebase-audit runs', () => {
    const meta = frontmatter('plugin/skills/codebase-audit/SKILL.md');
    expect(meta['disallowed-tools'].split(', ')).toEqual(['Write', 'Edit', 'NotebookEdit']);
  });

  it('lets an agent start codebase-audit', () => {
    expect(frontmatter('plugin/skills/codebase-audit/SKILL.md')['disable-model-invocation']).toBeUndefined();
  });

  it('points codebase-audit only at skills and files the plugin ships', () => {
    const body = read('plugin/skills/codebase-audit/SKILL.md');
    const called = [...body.matchAll(/"agentic-kit:([a-z-]+)"/g)].map(match => match[1]);
    expect(called).toEqual(['docs-audit']);
    expect(skills).toContain('docs-audit');
    const files = [...body.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+)/g)].map(match => match[1]);
    expect(files).toContain('agents/code-reviewer.md');
    for (const file of files)
      expect({ file, ships: existsSync(new URL(`plugin/${file}`, root)) }).toEqual({ file, ships: true });
  });

  it('points codebase-audit at sections that exist in the files it reads', () => {
    const headings = path => [...read(path).matchAll(/^#{2,3} (.+)$/gm)].map(match => match[1]);
    expect(headings('plugin/docs/AGENTIC_WORKFLOW.md')).toEqual(expect.arrayContaining(['Lessons', 'Risk level']));
    expect(headings('plugin/agents/code-reviewer.md')).toEqual(expect.arrayContaining(['Run start', 'What to review']));
    expect(headings('plugin/agents/finding-vetter.md')).toContain('Process');
  });

  it.each([1, 100, 180, 181, 467, 678, 2000])('lets codebase-audit reach all of %i files in one round', count => {
    const block = read('plugin/skills/codebase-audit/SKILL.md').match(/^ +N=<number of files>;[^`]+/m)[0];
    const script = block.replace('<number of files>', String(count));
    const round = Math.ceil(count / 180) * 12;
    const months = Array.from(
      { length: round },
      (_, index) => `${2026 + Math.floor(index / 12)} * 12 + ${(index % 12) + 1}`,
    );
    const fakeDate = 'date() { echo "$MONTH"; }';
    const runs = months.map(month => `MONTH='${month}'\n${script}`).join('\n');
    const starts = execFileSync('bash', ['-c', `${fakeDate}\n${runs}`], { encoding: 'utf8' })
      .trim()
      .split('\n');
    const smallestBudget = 15;
    const reached = new Set(
      starts.flatMap(start => Array.from({ length: smallestBudget }, (_, index) => (Number(start) + index) % count)),
    );
    expect(starts).toHaveLength(round);
    expect(reached.size).toBe(count);
  });

  it('has the Feature template headings the agents parse', () => {
    const template = parse(read('plugin/templates/ISSUE_TEMPLATE/feature.yml'));
    const labels = template.body.filter(field => field.type !== 'markdown').map(field => field.attributes.label);
    expect(labels).toEqual([
      'Description',
      'Acceptance criteria',
      'Screens affected',
      'Out of scope',
      'Decisions',
      'Design link',
    ]);
    const decisions = template.body.find(field => field.id === 'decisions');
    expect(decisions).toMatchObject({ type: 'textarea', validations: { required: false } });
    expect(template.title).toBe('[Feature]: ');
  });
});
