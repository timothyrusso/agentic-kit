import { readFileSync } from 'node:fs';

import { pipelineMeta, pipelineSource, runPipeline } from './pipelineHarness.mjs';

const kitConfig = {
  projectName: 'Acme Shop',
  featuresRoot: 'features',
  github: {
    projectNumber: 7,
    projectId: 'board-id',
    statusFieldId: 'status-field',
    statusOptions: { todo: 'opt-todo', inProgress: 'opt-doing', done: 'opt-done' },
    labels: ['enhancement'],
  },
  qa: { targets: ['mobile', 'web'], simulator: 'iPhone 17 Pro', metroPort: 8082 },
};

const keys = calls => calls.map(call => call.key);

describe('implement-issue-pipeline: args', () => {
  it.each([
    [{}, '`issue` must be a GitHub issue number'],
    [{ issue: 'abc' }, '`issue` must be a GitHub issue number'],
    [{ issue: 3, kitConfig, qaTargets: ['desktop'] }, '`qaTargets` must be an array of mobile|web'],
    [{ issue: 3, kitConfig, maxFix: -1 }, '`maxFix` must be a non-negative integer'],
    [{ issue: 3, kitConfig: { featuresRoot: 'features' } }, '`kitConfig` has no "projectName"'],
    [{ issue: 3, kitConfig: { projectName: 'x', qa: { targets: ['tv'] } } }, 'unknown "qa.targets" entry'],
  ])('rejects %j before any agent runs', async (args, message) => {
    const calls = [];
    await expect(
      runPipeline(args, {
        explorer: prompt => {
          calls.push(prompt);
          return null;
        },
      }),
    ).rejects.toThrow(message);
    expect(calls).toEqual([]);
  });

  it('accepts a JSON string, as a caller that stringified its args sends', async () => {
    const { result } = await runPipeline(JSON.stringify({ issue: 5, kitConfig, qa: false }));
    expect(result.prUrl).toBe('https://github.com/acme/app/pull/12');
  });

  it('accepts a bare issue number, reading kit.config.json through the Config stage', async () => {
    const { calls, phases } = await runPipeline(9);
    expect(phases[0]).toBe('Config');
    expect(keys(calls)[0]).toBe('config');
    expect(calls.find(call => call.key === 'feature-builder').prompt).toContain('issue #9 for acme');
  });

  it('stops when the Config stage finds no kit.config.json', async () => {
    await expect(runPipeline({ issue: 9 }, { config: { found: false, json: '' } })).rejects.toThrow(
      'no kit.config.json at the repository root',
    );
  });
});

describe('implement-issue-pipeline: stages', () => {
  it('reaches the build stage with qa: false and runs no QA agent', async () => {
    const { result, calls, phases } = await runPipeline({ issue: 42, kitConfig, qa: false });
    expect(phases).toEqual(['Explore', 'Build', 'Wire PR', 'Risk', 'Report']);
    expect(keys(calls)).toEqual(['explorer', 'feature-builder', 'wire', 'code-reviewer', 'risk', 'report']);
    const build = calls.find(call => call.key === 'feature-builder');
    expect(build.prompt).toContain('Implement GitHub issue #42 for Acme Shop');
    expect(build.prompt).toContain('npm run check');
    expect(build.prompt).toContain('Exploration report');
    expect(result).toMatchObject({
      qaVerdict: 'skipped',
      qaWebVerdict: 'skipped',
      reviewVerdict: 'PASS',
      result: 'INCOMPLETE',
      passed: false,
    });
  });

  it('uses only the plugin-namespaced agents and phases declared in meta', async () => {
    const { calls, phases } = await runPipeline({ issue: 42, kitConfig, qaTargets: ['mobile', 'web'] });
    const declared = pipelineMeta().phases.map(p => p.title);
    for (const title of [...phases, ...calls.map(call => call.options.phase).filter(Boolean)]) {
      expect(declared).toContain(title);
    }
    for (const { options } of calls) {
      expect(options.agentType === 'general-purpose' || options.agentType.startsWith('agentic-kit:')).toBe(true);
    }
  });

  it('takes the device, the Metro port and the board from kit.config.json', async () => {
    const { calls } = await runPipeline({ issue: 42, kitConfig });
    const qa = calls.find(call => call.key === 'qa-engineer');
    expect(qa.prompt).toContain('"iPhone 17 Pro"');
    expect(qa.prompt).toContain('port 8082');
    const wire = calls.find(call => call.key === 'wire');
    expect(wire.prompt).toContain('gh project item-add 7');
    expect(wire.prompt).toContain('--project-id board-id --field-id status-field --single-select-option-id opt-doing');
  });

  it('assigns the PR through the assignees endpoint and has the agent check the answer', async () => {
    const { calls } = await runPipeline({ issue: 42, kitConfig, qa: false });
    const wire = calls.find(call => call.key === 'wire').prompt;
    expect(wire).toContain(
      `me=$(gh api user --jq .login) && gh api -X POST 'repos/{owner}/{repo}/issues/12/assignees' -f "assignees[]=$me"`,
    );
    expect(wire).toContain('must contain that login');
  });

  it('skips the assignment when the PR URL has no number', async () => {
    const { calls } = await runPipeline(
      { issue: 42, kitConfig, qa: false },
      { 'feature-builder': { prUrl: 'https://github.com/acme/app', summary: 'built', report: 'built' } },
    );
    const wire = calls.find(call => call.key === 'wire').prompt;
    expect(wire).toContain('no PR number');
    expect(wire).not.toContain('/assignees');
  });

  it('moves the issue item to In progress and never adds the PR to the board', async () => {
    const { calls } = await runPipeline({ issue: 42, kitConfig, qa: false });
    const wire = calls.find(call => call.key === 'wire').prompt;
    expect(wire).toContain('issueUrl=$(gh issue view 42 --json url --jq .url)');
    expect(wire).toContain('--url "$issueUrl"');
    expect(wire).not.toContain('--url https://github.com/acme/app/pull/12');
    expect(wire).not.toContain('opt-done');
  });

  it('degrades without aborting when the gh token lacks the project scope', async () => {
    const { calls } = await runPipeline({ issue: 42, kitConfig, qa: false });
    const wire = calls.find(call => call.key === 'wire').prompt;
    expect(wire).toContain('do NOT abort');
    expect(wire).toContain('gh auth refresh -s project');
  });

  it('wires the board from a config without a done status option', async () => {
    const { done: _omitted, ...statusOptions } = kitConfig.github.statusOptions;
    const { calls } = await runPipeline({
      issue: 42,
      kitConfig: { ...kitConfig, github: { ...kitConfig.github, statusOptions } },
      qa: false,
    });
    expect(calls.find(call => call.key === 'wire').prompt).toContain('--single-select-option-id opt-doing');
  });

  it('asks the builder for a branch linked to the issue', async () => {
    const { calls } = await runPipeline({ issue: 42, kitConfig, qa: false });
    expect(calls.find(call => call.key === 'feature-builder').prompt).toContain('feature/42 linked to the issue');
  });

  it('skips the board step when kit.config.json has no github section', async () => {
    const { calls } = await runPipeline({ issue: 42, kitConfig: { projectName: 'acme' }, qa: false });
    expect(calls.find(call => call.key === 'wire').prompt).toContain('no `github` section');
  });

  it('prefixes the run comment and visual summary markers with the project name', async () => {
    const shot = '/work/app/coverage/qa/42/visual-01-home.png';
    const { calls } = await runPipeline(
      { issue: 42, kitConfig },
      {
        explorer: {
          report: 'map',
          qaTargets: ['mobile'],
          qaTargetsReason: 'a screen',
          visualSubjects: [{ capture: 'Home' }],
        },
        'qa-engineer': {
          items: [{ id: 'T01', criterion: 'it works', class: 'flow', verdict: 'PASS', note: 'ok' }],
          baseline: [{ check: 'App startup', pass: true }],
          blockingFindings: [],
          manifest: [{ path: shot, caption: 'Home tab', surface: 'iOS' }],
          report: 'qa report',
        },
      },
    );
    expect(calls.find(call => call.key === 'report').prompt).toContain('<!-- acme-shop:pipeline-run -->');
    const visual = calls.find(call => call.key === 'visual');
    expect(visual.prompt).toContain('<!-- acme-shop:visual-summary -->');
    expect(visual.prompt).toContain(shot);
  });
});

describe('implement-issue-pipeline: QA targets', () => {
  it('falls back to qa.targets from kit.config.json when explore is skipped', async () => {
    const { calls } = await runPipeline({
      issue: 1,
      kitConfig: { projectName: 'acme', qa: { targets: ['web'] } },
      explore: false,
    });
    expect(keys(calls)).toContain('qa-web-engineer');
    expect(keys(calls)).not.toContain('qa-engineer');
  });

  it('keeps only the explorer choices the app can run QA on', async () => {
    const { calls } = await runPipeline(
      { issue: 1, kitConfig: { projectName: 'acme', qa: { targets: ['mobile'] } } },
      { explorer: { report: 'map', qaTargets: ['mobile', 'web'], qaTargetsReason: 'both', visualSubjects: [] } },
    );
    expect(keys(calls)).toContain('qa-engineer');
    expect(keys(calls)).not.toContain('qa-web-engineer');
  });

  it('tells the explorer to name a surface the app has no QA target for', async () => {
    const { calls } = await runPipeline({ issue: 1, kitConfig: { projectName: 'acme', qa: { targets: ['mobile'] } } });
    const explorerDoc = readFileSync(new URL('../../plugin/agents/explorer.md', import.meta.url), 'utf8');
    for (const text of [calls.find(call => call.key === 'explorer').prompt, explorerDoc]) {
      const plain = text.replace(/[*`\\]/g, '').replace(/\s+/g, ' ');
      expect(plain).toMatch(/name every surface the issue needs, even one that is not in/i);
      expect(plain).toMatch(/no acceptance criterion (can be verified|is verifiable) at runtime on any surface/i);
      expect(plain).not.toMatch(/choose only among/i);
    }
  });

  it('lets an explicit qaTargets override win', async () => {
    const { calls } = await runPipeline({ issue: 1, kitConfig, qaTargets: [] });
    expect(keys(calls)).not.toContain('qa-engineer');
    expect(keys(calls)).not.toContain('qa-web-engineer');
  });
});

describe('implement-issue-pipeline: fix loop', () => {
  it('fixes a confirmed review finding once, then passes', async () => {
    const { result, calls } = await runPipeline(
      { issue: 8, kitConfig },
      {
        'code-reviewer': (_prompt, count) =>
          count === 1
            ? { verdict: 'CHANGES-REQUESTED', blockingFindings: ['a.ts:1 bug'], report: 'r1' }
            : { verdict: 'PASS', blockingFindings: [], report: 'r2' },
      },
    );
    expect(keys(calls).filter(key => key === 'feature-builder')).toHaveLength(2);
    expect(result).toMatchObject({ fixAttempts: 1, passed: true, stuck: false });
  });

  it('stops as stuck when the same findings come back', async () => {
    const { result } = await runPipeline(
      { issue: 8, kitConfig, maxFix: 5 },
      { 'code-reviewer': { verdict: 'CHANGES-REQUESTED', blockingFindings: ['a.ts:1 bug'], report: 'r' } },
    );
    expect(result).toMatchObject({ fixAttempts: 1, stuck: true, passed: false });
    expect(result.outstanding).toHaveLength(1);
  });

  it('never fixes a refuted finding', async () => {
    const { result, calls } = await runPipeline(
      { issue: 8, kitConfig },
      {
        'code-reviewer': { verdict: 'CHANGES-REQUESTED', blockingFindings: ['a.ts:1 bug'], report: 'r' },
        'finding-vetter': { verdict: 'refuted', reason: 'a.ts:1 is fine' },
      },
    );
    expect(keys(calls).filter(key => key === 'feature-builder')).toHaveLength(1);
    expect(result).toMatchObject({ fixAttempts: 0, passed: true });
    expect(result.refuted).toHaveLength(1);
  });
});

describe('implement-issue-pipeline: result', () => {
  const anItem = overrides => ({
    id: 'T01',
    criterion: 'it works',
    class: 'flow',
    verdict: 'PASS',
    note: 'ok',
    ...overrides,
  });
  const aQaResult = overrides => ({
    items: [anItem()],
    baseline: [{ check: 'App startup', pass: true }],
    blockingFindings: [],
    report: 'qa report',
    ...overrides,
  });
  const aReview = overrides => ({ verdict: 'PASS', blockingFindings: [], report: 'review report', ...overrides });
  const anExploration = overrides => ({
    report: 'map',
    qaTargets: ['mobile'],
    qaTargetsReason: 'a screen',
    visualSubjects: [],
    ...overrides,
  });
  const refuted = { verdict: 'refuted', reason: 'the code is fine' };
  const run = (overrides, args) => runPipeline({ issue: 8, kitConfig, ...args }, overrides);
  const commentOf = calls => calls.find(call => call.key === 'report').prompt;
  const fixesOf = calls => calls.filter(call => call.options.label?.startsWith('fix:'));
  const vetsOf = calls => calls.filter(call => call.key === 'finding-vetter');

  it('is PASSED when every lane ran and every criterion has a PASS', async () => {
    const { result, calls } = await run();
    expect(result).toMatchObject({ result: 'PASSED', passed: true, unchecked: [] });
    expect(commentOf(calls)).toContain('issue #8 · PASSED');
  });

  it('is INCOMPLETE when QA could not run', async () => {
    const { result, calls } = await run({
      'qa-engineer': aQaResult({ items: [], baseline: [], notPerformedReason: 'no device available' }),
    });
    expect(result).toMatchObject({
      result: 'INCOMPLETE',
      passed: false,
      unchecked: [{ what: 'device QA', why: 'no device available' }],
    });
    expect(commentOf(calls)).toContain('issue #8 · INCOMPLETE');
    expect(commentOf(calls)).toContain('**Needs attention:**\n- not checked: device QA: no device available');
    expect(fixesOf(calls)).toEqual([]);
  });

  it('is INCOMPLETE when QA reports no criterion at all', async () => {
    const { result } = await run({ 'qa-engineer': aQaResult({ items: [] }) });
    expect(result).toMatchObject({
      result: 'INCOMPLETE',
      unchecked: [{ what: 'device QA', why: 'it reported no acceptance criterion' }],
    });
  });

  it.each(['BLOCKED', 'NEEDS-REVIEW'])('is INCOMPLETE when a criterion is only %s', async verdict => {
    const { result, calls } = await run({
      'qa-engineer': aQaResult({
        items: [anItem(), anItem({ id: 'T02', criterion: 'it syncs', verdict, note: 'login wall' })],
      }),
    });
    expect(result).toMatchObject({
      result: 'INCOMPLETE',
      passed: false,
      unchecked: [{ what: 'it syncs', why: `device QA ${verdict} (T02: login wall)` }],
    });
    expect(commentOf(calls)).toContain(`- not checked: it syncs: device QA ${verdict} (T02: login wall)`);
  });

  it('is INCOMPLETE when every criterion is BLOCKED', async () => {
    const { result } = await run({
      'qa-engineer': aQaResult({
        items: [anItem({ verdict: 'BLOCKED' }), anItem({ id: 'T02', criterion: 'it syncs', verdict: 'BLOCKED' })],
      }),
    });
    expect(result.result).toBe('INCOMPLETE');
    expect(result.unchecked.map(u => u.what)).toEqual(['it works', 'it syncs']);
  });

  it('counts a criterion blocked in one lane and passed in the other as checked', async () => {
    const { result } = await run(
      {
        'qa-engineer': aQaResult({ items: [anItem({ criterion: '- [ ] It  works.', verdict: 'BLOCKED' })] }),
        'qa-web-engineer': aQaResult({ items: [anItem({ id: 'W01' })] }),
      },
      { qaTargets: ['mobile', 'web'] },
    );
    expect(result).toMatchObject({ result: 'PASSED', unchecked: [] });
  });

  it('keeps criteria that differ only by a symbol apart', async () => {
    const { result } = await run({
      'qa-engineer': aQaResult({
        items: [anItem({ criterion: 'shows > 5' }), anItem({ id: 'T02', criterion: 'shows < 5', verdict: 'BLOCKED' })],
      }),
    });
    expect(result.unchecked.map(u => u.what)).toEqual(['shows < 5']);
  });

  it('is INCOMPLETE when one targeted lane did not run, even if the other passes everything', async () => {
    const { result } = await run(
      { 'qa-web-engineer': aQaResult({ items: [], notPerformedReason: 'no web server' }) },
      { qaTargets: ['mobile', 'web'] },
    );
    expect(result).toMatchObject({
      result: 'INCOMPLETE',
      unchecked: [{ what: 'web QA', why: 'no web server' }],
    });
  });

  it('is NOT PASSED on a failed baseline check without a listed finding, and starts a fix round', async () => {
    const { result, calls } = await run({
      'qa-engineer': aQaResult({
        baseline: [{ check: 'App startup', pass: false }],
        report: '## Device QA: FAIL\n- App startup: red-box on launch',
      }),
    });
    expect(result).toMatchObject({ result: 'NOT PASSED', passed: false, fixAttempts: 1, stuck: true });
    expect(commentOf(calls)).toContain('issue #8 · NOT PASSED');
    expect(fixesOf(calls)[0].prompt).toContain(
      '1. [qa] Baseline check failed: App startup. QA report: - App startup: red-box on launch',
    );
  });

  it('is PASSED once a fix round clears the failed baseline check', async () => {
    const { result } = await run({
      'qa-engineer': (_prompt, count) => aQaResult({ baseline: [{ check: 'App startup', pass: count > 1 }] }),
    });
    expect(result).toMatchObject({ result: 'PASSED', fixAttempts: 1, outstanding: [] });
  });

  it('is NOT PASSED on a failed baseline check of a lane that then could not go on', async () => {
    const { result } = await run({
      'qa-engineer': aQaResult({
        items: [],
        baseline: [{ check: 'App startup', pass: false }],
        notPerformedReason: 'the app crashes on launch',
      }),
    });
    expect(result).toMatchObject({ result: 'NOT PASSED', qaVerdict: 'NOT_PERFORMED' });
  });

  it('is NOT PASSED on CHANGES-REQUESTED without a listed finding, and fixes from the report', async () => {
    const { result, calls } = await run({
      'code-reviewer': aReview({ verdict: 'CHANGES-REQUESTED', report: 'a.ts:1 drops the error' }),
    });
    expect(result).toMatchObject({ result: 'NOT PASSED', passed: false });
    expect(fixesOf(calls)[0].prompt).toContain('a.ts:1 drops the error');
    expect(commentOf(calls)).toContain(
      '- outstanding [review] The reviewer requested changes without listing a finding: see the code review report',
    );
  });

  it('is NOT PASSED on CHANGES-REQUESTED with neither a finding nor a report', async () => {
    const { result, calls } = await run({ 'code-reviewer': aReview({ verdict: 'CHANGES-REQUESTED', report: '' }) });
    expect(result.result).toBe('NOT PASSED');
    expect(fixesOf(calls)[0].prompt).toContain('its report is empty');
  });

  it('is NOT PASSED on a finding the reviewer listed next to a PASS verdict', async () => {
    const { result } = await run({ 'code-reviewer': aReview({ blockingFindings: ['a.ts:1 bug'] }) });
    expect(result.result).toBe('NOT PASSED');
  });

  it('is NOT PASSED on a suspect finding, without a fix round', async () => {
    const { result, calls } = await run({
      'qa-engineer': aQaResult({ items: [anItem({ verdict: 'FAIL', note: 'not tappable' })] }),
      'finding-vetter': { verdict: 'suspect', reason: 'needs a device' },
    });
    expect(result).toMatchObject({ result: 'NOT PASSED', fixAttempts: 0, unchecked: [] });
    expect(fixesOf(calls)).toEqual([]);
  });

  it('is PASSED when every problem behind CHANGES-REQUESTED was refuted', async () => {
    const { result } = await run({
      'code-reviewer': aReview({ verdict: 'CHANGES-REQUESTED' }),
      'finding-vetter': refuted,
    });
    expect(result).toMatchObject({ result: 'PASSED', reviewVerdict: 'CHANGES-REQUESTED', fixAttempts: 0 });
  });

  it('is PASSED when the finding of a failed baseline check was refuted', async () => {
    const { result } = await run({
      'qa-engineer': aQaResult({ baseline: [{ check: 'App startup', pass: false }] }),
      'finding-vetter': refuted,
    });
    expect(result).toMatchObject({ result: 'PASSED', fixAttempts: 0 });
  });

  it('is INCOMPLETE when a criterion has a refuted FAIL and no PASS', async () => {
    const { result } = await run({
      'qa-engineer': aQaResult({ items: [anItem({ verdict: 'FAIL', note: 'wrong label' })] }),
      'finding-vetter': refuted,
    });
    expect(result).toMatchObject({
      result: 'INCOMPLETE',
      fixAttempts: 0,
      unchecked: [{ what: 'it works', why: 'device QA FAIL, refuted by vetting (T01: wrong label)' }],
    });
  });

  it('is PASSED when a criterion has a refuted FAIL in one lane and a PASS in the other', async () => {
    const { result } = await run(
      { 'qa-engineer': aQaResult({ items: [anItem({ verdict: 'FAIL' })] }), 'finding-vetter': refuted },
      { qaTargets: ['mobile', 'web'] },
    );
    expect(result.result).toBe('PASSED');
  });

  it('does not let a refuted finding hide a failure QA did not list', async () => {
    const { result, calls } = await run({
      'qa-engineer': aQaResult({
        items: [
          anItem({ verdict: 'FAIL', note: 'a' }),
          anItem({ id: 'T02', criterion: 'it syncs', verdict: 'FAIL', note: 'b' }),
        ],
        baseline: [{ check: 'App startup', pass: false }],
        blockingFindings: ['[flow] T01: broken after App startup, unlike T02'],
      }),
      'finding-vetter': prompt => (prompt.includes('[flow] T01') ? refuted : { verdict: 'confirmed', reason: 'real' }),
    });
    expect(result.result).toBe('NOT PASSED');
    expect(result.outstanding.map(f => f.text)).toEqual(['T02 (it syncs): b', 'Baseline check failed: App startup']);
    expect(result.refuted).toHaveLength(1);
    expect(fixesOf(calls)).toHaveLength(1);
  });

  it.each([
    ['names the check in its category tag', '[navigation] T03: back button not tappable'],
    ['names the check without a colon', '[flow] T03 is broken after Navigation'],
    ['names the check next to an item id', '[flow] T03 Navigation: back button not tappable'],
    ['is a baseline finding of a longer check name', '[baseline] Navigation back: not tappable'],
  ])('does not let a refuted finding hide a failed baseline check when it %s', async (_case, listed) => {
    const { result, calls } = await run(
      {
        'qa-engineer': aQaResult({
          items: [anItem({ id: 'T03', verdict: 'FAIL', note: 'not tappable' })],
          baseline: [{ check: 'Navigation', pass: false }],
          blockingFindings: [listed],
        }),
        'finding-vetter': prompt =>
          prompt.includes('Baseline check failed: Navigation') ? { verdict: 'confirmed', reason: 'real' } : refuted,
      },
      { qaTargets: ['mobile', 'web'] },
    );
    expect(result).toMatchObject({ result: 'NOT PASSED', passed: false });
    expect(result.outstanding.map(f => f.text)).toEqual(['Baseline check failed: Navigation']);
    expect(fixesOf(calls)).toHaveLength(1);
  });

  it('does not let a refuted finding without a colon hide another failed item', async () => {
    const { result } = await run({
      'qa-engineer': aQaResult({
        items: [
          anItem({ verdict: 'FAIL', note: 'a' }),
          anItem({ id: 'T02', criterion: 'it syncs', verdict: 'FAIL', note: 'b' }),
        ],
        blockingFindings: ['[flow] T01 is broken, unlike T02'],
      }),
      'finding-vetter': prompt =>
        prompt.includes('T02 (it syncs): b') ? { verdict: 'confirmed', reason: 'real' } : refuted,
    });
    expect(result.result).toBe('NOT PASSED');
    expect(result.outstanding.map(f => f.text)).toEqual(['T02 (it syncs): b']);
  });

  it('vets a failure QA listed only once', async () => {
    const { calls } = await run(
      {
        'qa-engineer': aQaResult({
          items: [anItem({ verdict: 'FAIL' })],
          baseline: [{ check: 'App startup', pass: false }],
          blockingFindings: ['[flow] T01: broken', '[baseline] App startup: red-box'],
        }),
      },
      { maxFix: 0 },
    );
    expect(vetsOf(calls)).toHaveLength(2);
  });

  it('can be PASSED without QA when the explorer finds nothing to test at runtime', async () => {
    const { result, calls } = await run({ explorer: anExploration({ qaTargets: [] }) });
    expect(result).toMatchObject({ result: 'PASSED', passed: true, qaVerdict: 'skipped', unchecked: [] });
    expect(commentOf(calls)).toContain('_skipped: no mobile surface for this issue_');
  });

  it.each([
    [{ qa: false }, 'runtime QA', 'turned off by the caller (qa: false)'],
    [{ qaTargets: [] }, 'runtime QA', 'turned off by the caller (qaTargets: [])'],
    [{ review: false }, 'code review', 'turned off by the caller (review: false)'],
  ])('is at most INCOMPLETE with %j, and the comment says so', async (args, what, why) => {
    const { result, calls } = await run({}, args);
    expect(result).toMatchObject({ result: 'INCOMPLETE', passed: false, unchecked: [{ what, why }] });
    expect(commentOf(calls)).toContain(`- not checked: ${what}: ${why}`);
    expect(commentOf(calls)).toContain(`_skipped: ${why}_`);
  });

  it('is INCOMPLETE with qa: false even when the explorer finds nothing to test', async () => {
    const { result } = await run({ explorer: anExploration({ qaTargets: [] }) }, { qa: false });
    expect(result.result).toBe('INCOMPLETE');
  });

  it('is INCOMPLETE when the app cannot run QA on the surface the explorer chose', async () => {
    const { result } = await run(
      { explorer: anExploration({ qaTargets: ['web'] }) },
      { kitConfig: { ...kitConfig, qa: { targets: ['mobile'] } } },
    );
    expect(result).toMatchObject({ result: 'INCOMPLETE', unchecked: [{ what: 'runtime QA' }] });
  });

  it('is INCOMPLETE when one of the two surfaces the issue needs has no QA target', async () => {
    const { result, calls } = await run(
      {
        explorer: anExploration({ qaTargets: ['mobile', 'web'] }),
        'qa-engineer': aQaResult({
          items: [
            anItem(),
            anItem({ id: 'T02', criterion: 'the story renders', verdict: 'BLOCKED', note: 'web-only' }),
          ],
        }),
      },
      { kitConfig: { ...kitConfig, qa: { targets: ['mobile'] } } },
    );
    expect(result).toMatchObject({ result: 'INCOMPLETE', unchecked: [{ what: 'the story renders' }] });
    expect(commentOf(calls)).toContain(
      '_skipped: this issue needs web QA, but "web" is not in qa.targets of kit.config.json_',
    );
  });

  it('stays NOT PASSED when something is wrong and a lane is turned off', async () => {
    const { result } = await run(
      { 'code-reviewer': aReview({ verdict: 'CHANGES-REQUESTED', blockingFindings: ['a.ts:1 bug'] }) },
      { qa: false },
    );
    expect(result).toMatchObject({ result: 'NOT PASSED', unchecked: [{ what: 'runtime QA' }] });
  });

  it('reports ABORTED when a lane returns nothing', async () => {
    const prompts = [];
    await expect(
      run({
        'code-reviewer': null,
        report: prompt => {
          prompts.push(prompt);
          return 'posted';
        },
      }),
    ).rejects.toThrow('code-reviewer returned no result');
    expect(prompts[0]).toContain('issue #8 · ABORTED at verify');
  });
});

describe('implement-issue-pipeline: proposed decisions', () => {
  const builtWith = proposedDecisions => ({
    prUrl: 'https://github.com/acme/app/pull/12',
    summary: 'built',
    report: 'build report',
    ...(proposedDecisions ? { proposedDecisions } : {}),
  });
  const reportOf = calls => calls.find(call => call.key === 'report').prompt;

  it('lists every proposal under Needs attention, returns them and leaves passed alone', async () => {
    const { result, calls } = await runPipeline(
      { issue: 8, kitConfig },
      {
        'feature-builder': builtWith([
          {
            title: 'Cache in memory',
            decision: 'Keep the list in a store, not in SQLite',
            reason: 'one screen reads it',
          },
          { title: 'Sort by name', decision: 'Sort the list by name on the client', reason: 'the API has no order' },
        ]),
      },
    );
    const report = reportOf(calls);
    expect(report).toContain(
      '**Needs attention:**\n- proposed decision, needs a human yes or no: Cache in memory: Keep the list in a store, not in SQLite\n- proposed decision, needs a human yes or no: Sort by name: Sort the list by name on the client',
    );
    expect(result.proposedDecisions).toEqual([
      { title: 'Cache in memory', decision: 'Keep the list in a store, not in SQLite', reason: 'one screen reads it' },
      { title: 'Sort by name', decision: 'Sort the list by name on the client', reason: 'the API has no order' },
    ]);
    expect(result.passed).toBe(true);
    expect(report).toContain('issue #8 · PASSED');
  });

  it('adds the proposals of a fix round to the build ones', async () => {
    const { result, calls } = await runPipeline(
      { issue: 8, kitConfig },
      {
        'feature-builder': (_prompt, count) =>
          count === 1
            ? builtWith([{ title: 'A', decision: 'first', reason: 'r' }])
            : { ...builtWith([{ title: 'B', decision: 'second', reason: 'r' }]), summary: 'fixed' },
        'code-reviewer': (_prompt, count) =>
          count === 1
            ? { verdict: 'CHANGES-REQUESTED', blockingFindings: ['a.ts:1 bug'], report: 'r1' }
            : { verdict: 'PASS', blockingFindings: [], report: 'r2' },
      },
    );
    expect(result.proposedDecisions.map(d => d.title)).toEqual(['A', 'B']);
    expect(reportOf(calls)).toContain(
      'needs a human yes or no: A: first\n- proposed decision, needs a human yes or no: B: second',
    );
    expect(result).toMatchObject({ fixAttempts: 1, passed: true });
  });

  it('keeps the run comment unchanged when there is no proposal', async () => {
    const omitted = await runPipeline({ issue: 8, kitConfig });
    const empty = await runPipeline({ issue: 8, kitConfig }, { 'feature-builder': builtWith([]) });
    expect(reportOf(empty.calls)).toBe(reportOf(omitted.calls));
    expect(reportOf(omitted.calls)).not.toContain('Needs attention');
    expect(omitted.result.proposedDecisions).toEqual([]);
  });

  it('asks the builder to record only Decisions entries and to propose the rest', async () => {
    const { calls } = await runPipeline({ issue: 8, kitConfig });
    const build = calls.find(call => call.key === 'feature-builder').prompt;
    expect(build).toContain('decision record only for a `### Decisions` entry');
    expect(build).toContain('`proposedDecisions`');
  });

  it('hands the clarifications to the reviewer, so their Decisions entries count', async () => {
    const clarifications = '### Decisions\n#### Keep one store\n- **Decision:** one store';
    const { calls } = await runPipeline({ issue: 8, kitConfig, clarifications });
    expect(calls.find(call => call.key === 'code-reviewer').prompt).toContain('#### Keep one store');
    const plain = await runPipeline({ issue: 8, kitConfig });
    expect(plain.calls.find(call => call.key === 'code-reviewer').prompt).not.toContain('Clarifications');
  });
});

/** A vetter answer about a finding that a lint rule could have caught. */
const aVet = overrides => ({
  verdict: 'confirmed',
  reason: 'real',
  category: 'untagged-failure',
  lintable: 'yes',
  file: 'features/cart/useCases/pay.ts',
  line: 12,
  ...overrides,
});
const aReview = (...blockingFindings) => ({
  verdict: blockingFindings.length > 0 ? 'CHANGES-REQUESTED' : 'PASS',
  blockingFindings,
  report: 'review report',
});
const finding = 'pay.ts:12: fails with a plain string';
const candidate = {
  category: 'untagged-failure',
  file: 'features/cart/useCases/pay.ts',
  line: 12,
  text: finding,
};
const run = (overrides, args) =>
  runPipeline({ issue: 8, kitConfig, maxFix: 0, ...args }, { 'code-reviewer': aReview(finding), ...overrides });
const commentOf = calls => calls.find(call => call.key === 'report').prompt;

describe('implement-issue-pipeline: rule candidates', () => {
  it('lists a confirmed lintable finding in the run comment and in the result', async () => {
    const { result, calls } = await run({ 'finding-vetter': aVet() });
    expect(result.ruleCandidates).toEqual([candidate]);
    expect(commentOf(calls)).toContain('<summary>Rule candidates</summary>');
    expect(commentOf(calls)).toContain(
      '\n- `untagged-failure` `features/cart/useCases/pay.ts:12`: pay.ts:12: fails with a plain string\n',
    );
  });

  it('omits the section and returns an empty array when nothing was found', async () => {
    const { result, calls } = await run({ 'code-reviewer': aReview() });
    expect(result.ruleCandidates).toEqual([]);
    expect(commentOf(calls)).not.toContain('Rule candidates');
  });

  it.each([
    ['lintable: no', aVet({ lintable: 'no' })],
    ['lintable: unsure', aVet({ lintable: 'unsure' })],
    ['a refuted finding', aVet({ verdict: 'refuted' })],
    ['a suspect finding', aVet({ verdict: 'suspect' })],
  ])('lists no candidate for %s', async (_case, vet) => {
    const { result, calls } = await run({ 'finding-vetter': vet });
    expect(result.ruleCandidates).toEqual([]);
    expect(commentOf(calls)).not.toContain('Rule candidates');
  });

  it.each([
    ['answers without the lint fields', { verdict: 'confirmed', reason: 'real' }],
    ['returns nothing', () => null],
  ])('keeps a finding as uncategorised and unsure when the vetter %s', async (_case, vet) => {
    const { result } = await run({ 'finding-vetter': vet });
    expect(result.outstanding).toMatchObject([
      { text: finding, category: 'uncategorised', lintable: 'unsure', file: null, line: null },
    ]);
    expect(result.ruleCandidates).toEqual([]);
  });

  it('still lists a candidate that a fix round cleared', async () => {
    const { result, calls } = await run(
      {
        'code-reviewer': (_prompt, count) => (count === 1 ? aReview(finding) : aReview()),
        'finding-vetter': aVet(),
      },
      { maxFix: 2 },
    );
    expect(result).toMatchObject({ result: 'PASSED', fixAttempts: 1, outstanding: [], ruleCandidates: [candidate] });
    expect(commentOf(calls)).toContain('<summary>Rule candidates</summary>');
  });

  it('lists a finding that comes back once, next to the new one of that round', async () => {
    const other = 'cart.ts:3: logs in a use case';
    const { result } = await run(
      {
        'code-reviewer': (_prompt, count) => (count === 1 ? aReview(finding) : aReview(finding, other)),
        'finding-vetter': prompt =>
          prompt.includes(other) ? aVet({ category: 'misplaced-logging', file: 'cart.ts', line: 3 }) : aVet(),
      },
      { maxFix: 1 },
    );
    expect(result.ruleCandidates).toEqual([
      candidate,
      { category: 'misplaced-logging', file: 'cart.ts', line: 3, text: other },
    ]);
  });

  it('lists a finding that comes back on another line once', async () => {
    const moved = 'pay.ts:14: fails with a plain string';
    const { result } = await run(
      { 'code-reviewer': (_prompt, count) => aReview(count === 1 ? finding : moved), 'finding-vetter': aVet() },
      { maxFix: 1 },
    );
    expect(result.fixAttempts).toBe(1);
    expect(result.ruleCandidates).toEqual([candidate]);
  });

  it('lists the same mistake on two lines of one round twice, and an exact repeat once', async () => {
    const second = 'pay.ts:90: fails with a plain string';
    const { result } = await run({
      'code-reviewer': aReview(finding, second, finding),
      'finding-vetter': prompt => aVet({ line: prompt.includes(second) ? 90 : 12 }),
    });
    expect(result.ruleCandidates).toEqual([candidate, { ...candidate, line: 90, text: second }]);
  });

  it('lists a changes request without a listed finding once, by its label', async () => {
    const { result } = await run(
      {
        'code-reviewer': (_prompt, count) => ({
          verdict: 'CHANGES-REQUESTED',
          blockingFindings: [],
          report: `report ${count}\n\nwith several lines`,
        }),
        'finding-vetter': aVet(),
      },
      { maxFix: 1 },
    );
    expect(result.ruleCandidates).toEqual([
      { ...candidate, text: 'The reviewer requested changes without listing a finding: see the code review report' },
    ]);
  });

  describe('from QA', () => {
    const crash = '[functional] T01: crash on pay';
    const flicker = '[functional] T01: list flickers';
    const crashVet = aVet({ file: 'a.ts', line: 1 });
    const flickerVet = aVet({ category: 'unstable-row-handler', file: 'b.tsx', line: 2 });
    const crashCandidate = { category: 'untagged-failure', file: 'a.ts', line: 1, text: crash };
    const flickerCandidate = { category: 'unstable-row-handler', file: 'b.tsx', line: 2, text: flicker };
    const aQa = (...blockingFindings) => ({
      items: [{ id: 'T01', criterion: 'it works', class: 'flow', verdict: 'FAIL', note: 'broken' }],
      baseline: [{ check: 'App startup', pass: true }],
      blockingFindings,
      report: 'qa report',
    });
    const vetByText = prompt => (prompt.includes(flicker) ? flickerVet : crashVet);
    const runQa = (qa, vet, maxFix) =>
      run({ 'code-reviewer': aReview(), 'qa-engineer': qa, 'finding-vetter': vet }, { maxFix });

    it('lists two different findings on one item in the same round', async () => {
      const { result } = await runQa(aQa(crash, flicker), vetByText, 0);
      expect(result.ruleCandidates).toEqual([crashCandidate, flickerCandidate]);
    });

    it('lists two findings of one round on one item that share the category and the file', async () => {
      const refund = '[functional] T01: crash on refund';
      const { result } = await runQa(
        aQa(crash, refund),
        prompt => (prompt.includes(refund) ? { ...crashVet, line: 90 } : crashVet),
        0,
      );
      expect(result.ruleCandidates).toEqual([crashCandidate, { ...crashCandidate, line: 90, text: refund }]);
    });

    it('lists a different finding on the same item in a later round', async () => {
      const { result } = await runQa((_prompt, count) => aQa(count === 1 ? crash : flicker), vetByText, 1);
      expect(result.ruleCandidates).toEqual([crashCandidate, flickerCandidate]);
    });

    it('lists both when a finding comes back after a new one on the same item, category and file', async () => {
      const refund = '[functional] T01: crash on refund';
      const { result } = await runQa(
        (_prompt, count) => (count === 1 ? aQa(crash) : aQa(refund, crash)),
        prompt => (prompt.includes(refund) ? crashVet : { ...crashVet, lintable: 'no', place: 'unit test' }),
        1,
      );
      expect(result.ruleCandidates.map(c => c.text)).toEqual([refund]);
      expect(result.proposedPlaces.map(p => p.text)).toEqual([crash]);
    });

    it('lists a finding that comes back in other words once', async () => {
      const qa = (_prompt, count) => aQa(count === 1 ? crash : '[functional] T01: still crashes when paying');
      const { result } = await runQa(qa, crashVet, 1);
      expect(result.fixAttempts).toBe(1);
      expect(result.ruleCandidates).toEqual([crashCandidate]);
    });

    it('lists a finding without an item id once, also when the vetter names another category', async () => {
      const text = '[functional] the cart crashes on pay';
      const qa = { ...aQa(text), items: [{ ...aQa().items[0], verdict: 'PASS' }] };
      const { result } = await runQa(qa, (_prompt, count) => (count === 1 ? crashVet : flickerVet), 1);
      expect(result.fixAttempts).toBe(1);
      expect(result.ruleCandidates).toEqual([{ ...crashCandidate, text }]);
    });

    it.each([
      ['the same cause once', crashVet, ['untagged-failure']],
      ['another cause separately', flickerVet, ['untagged-failure', 'unstable-row-handler']],
    ])('lists a baseline check that fails again for %s', async (_case, laterVet, expected) => {
      const qa = {
        ...aQa(),
        items: [{ ...aQa().items[0], verdict: 'PASS' }],
        baseline: [{ check: 'App startup', pass: false }],
      };
      const { result } = await runQa(qa, (_prompt, count) => (count === 1 ? crashVet : laterVet), 1);
      expect(result.fixAttempts).toBe(1);
      expect(result.ruleCandidates.map(c => c.category)).toEqual(expected);
    });
  });

  it('shows the candidates of an aborted run in its comment', async () => {
    const comments = [];
    await expect(
      run(
        {
          'code-reviewer': (_prompt, count) => (count === 1 ? aReview(finding) : null),
          'finding-vetter': aVet(),
          report: prompt => {
            comments.push(prompt);
            return 'posted';
          },
        },
        { maxFix: 1 },
      ),
    ).rejects.toThrow('code-reviewer returned no result');
    expect(comments[0]).toContain('ABORTED at verify');
    expect(comments[0]).toContain('- `untagged-failure` `features/cart/useCases/pay.ts:12`');
  });

  it.each([
    ['Untagged Failure', 'untagged-failure'],
    ['`untagged_failure`', 'untagged-failure'],
    ['untaggedFailure', 'untagged-failure'],
    ['missingTSDoc', 'missing-tsdoc'],
    [' !! ', 'uncategorised'],
  ])('normalises the category %j to %s', async (category, expected) => {
    const { result } = await run({ 'finding-vetter': aVet({ category }) });
    expect(result.ruleCandidates.map(c => c.category)).toEqual([expected]);
  });

  it.each([
    ['no location', { file: undefined, line: undefined }, { file: null, line: null }, '(location not given)'],
    ['a blank file', { file: ' ', line: 4 }, { file: null, line: null }, '(location not given)'],
    ['a file only', { file: 'a.ts', line: undefined }, { file: 'a.ts', line: null }, '`a.ts`'],
    ['an impossible line', { file: 'a.ts', line: 0 }, { file: 'a.ts', line: null }, '`a.ts`'],
    ['the line in the file too', { file: 'a.ts:12', line: 12 }, { file: 'a.ts', line: 12 }, '`a.ts:12`'],
    ['the line only in the file', { file: 'a.ts:7-9', line: undefined }, { file: 'a.ts', line: 7 }, '`a.ts:7`'],
  ])('renders a candidate with %s', async (_case, location, expected, rendered) => {
    const { result, calls } = await run({ 'finding-vetter': aVet(location) });
    expect(result.ruleCandidates).toEqual([{ ...candidate, ...expected }]);
    expect(commentOf(calls)).toContain(`- \`untagged-failure\` ${rendered}: ${finding}`);
  });

  it('keeps the text of a candidate on one line', async () => {
    const { result } = await run({
      'code-reviewer': aReview(`first line\n\n- second line ${'x'.repeat(400)}`),
      'finding-vetter': aVet(),
    });
    const [{ text }] = result.ruleCandidates;
    expect(text).toMatch(/^first line - second line x+ \(truncated\)$/);
  });

  it('leaves the result alone', async () => {
    const outcomeOf = ({ result, passed, unchecked, fixAttempts, stuck }) => ({
      result,
      passed,
      unchecked,
      fixAttempts,
      stuck,
    });
    const withCandidate = await run({ 'finding-vetter': aVet() });
    const without = await run({ 'finding-vetter': aVet({ lintable: 'no' }) });
    expect(outcomeOf(withCandidate.result)).toEqual(outcomeOf(without.result));
  });

  it('asks the vetter for the lint fields without requiring them', async () => {
    const { calls } = await run({ 'finding-vetter': aVet() });
    const { prompt, options } = calls.find(call => call.key === 'finding-vetter');
    expect(prompt).toContain('`category`, `lintable`');
    expect(options.schema.properties).toMatchObject({
      category: { type: 'string' },
      lintable: { enum: ['yes', 'no', 'unsure'] },
    });
    expect(options.schema.required).toEqual(['verdict', 'reason']);
  });
});

describe('implement-issue-pipeline: proposed places', () => {
  const placed = (place, overrides) => aVet({ lintable: 'no', place, lessonsLog: true, ...overrides });
  const proposal = { ...candidate, place: 'unit test', fallback: false, lesson: null };
  const fallback = '(only a fallback: the vetter gave no clear place, so a human decides)';
  const noLog = 'This app has no lessons log (`docs/lessons/`)';
  const runTwice = (first, second) =>
    run({ 'finding-vetter': (_prompt, count) => (count === 1 ? first : second) }, { maxFix: 1 });

  it.each(['decision record', 'unit test', 'end-to-end test', 'lesson'])(
    'proposes a %s in the run comment and in the result',
    async place => {
      const { result, calls } = await run({ 'finding-vetter': placed(place) });
      expect(result.proposedPlaces).toEqual([{ ...proposal, place }]);
      expect(result.ruleCandidates).toEqual([]);
      expect(commentOf(calls)).toContain('<summary>Proposed places</summary>');
      expect(commentOf(calls)).toContain(
        `\n- **${place}** \`untagged-failure\` \`features/cart/useCases/pay.ts:12\`: ${finding}\n`,
      );
    },
  );

  it('lists a lint rule only as a rule candidate', async () => {
    const { result, calls } = await run({ 'finding-vetter': placed('lint rule', { lintable: 'yes' }) });
    expect(result.ruleCandidates).toEqual([candidate]);
    expect(result.proposedPlaces).toEqual([]);
    expect(commentOf(calls)).not.toContain('Proposed places');
  });

  it.each([
    ['a decision record wins over lintable: yes', placed('decision record', { lintable: 'yes' }), 'decision record'],
    ['lintable: yes wins over a unit test', placed('unit test', { lintable: 'yes' }), 'lint rule'],
    ['lintable: yes is enough without a place', aVet(), 'lint rule'],
  ])('settles a contradiction: %s', async (_case, vet, place) => {
    const { result } = await run({ 'finding-vetter': vet });
    expect(result.outstanding).toMatchObject([{ place, fallback: false }]);
    expect([result.ruleCandidates.length, result.proposedPlaces.length]).toEqual(
      place === 'lint rule' ? [1, 0] : [0, 1],
    );
  });

  it.each([
    ['answers without the place', { verdict: 'confirmed', reason: 'real' }],
    ['returns nothing', () => null],
    ['names an unknown place', placed('wiki page')],
    ['names a lint rule for a finding that is not lintable', placed('lint rule')],
  ])('falls back to a lesson, and says so, when the vetter %s', async (_case, vet) => {
    const { result, calls } = await run({ 'finding-vetter': vet });
    expect(result.proposedPlaces).toMatchObject([{ place: 'lesson', fallback: true, text: finding }]);
    expect(result.ruleCandidates).toEqual([]);
    expect(commentOf(calls)).toContain(`- **lesson** ${fallback} `);
  });

  it('does not call a lesson the vetter chose a fallback', async () => {
    const { calls } = await run({ 'finding-vetter': placed('lesson') });
    expect(commentOf(calls)).not.toContain(fallback);
  });

  it('omits the section and returns an empty array when nothing was found', async () => {
    const { result, calls } = await run({ 'code-reviewer': aReview() });
    expect(result.proposedPlaces).toEqual([]);
    expect(commentOf(calls)).not.toContain('Proposed places');
  });

  it.each(['refuted', 'suspect'])('proposes nothing for a %s finding', async verdict => {
    const { result, calls } = await run({ 'finding-vetter': placed('unit test', { verdict }) });
    expect(result.proposedPlaces).toEqual([]);
    expect(result.ruleCandidates).toEqual([]);
    expect(commentOf(calls)).not.toContain('Proposed places');
  });

  it('lists every confirmed finding of a round in exactly one of the two lists', async () => {
    const texts = { lint: 'a.ts:1: plain string', test: 'b.ts:2: wrong total', design: 'c.ts:3: a second store' };
    const { result } = await run({
      'code-reviewer': aReview(...Object.values(texts)),
      'finding-vetter': prompt => {
        if (prompt.includes(texts.lint)) return aVet();
        return placed(prompt.includes(texts.test) ? 'unit test' : 'decision record');
      },
    });
    expect(result.ruleCandidates.map(c => c.text)).toEqual([texts.lint]);
    expect(result.proposedPlaces.map(({ place, text }) => [place, text])).toEqual([
      ['unit test', texts.test],
      ['decision record', texts.design],
    ]);
  });

  describe('over several rounds', () => {
    it('still lists a finding that a fix round cleared', async () => {
      const { result } = await run(
        {
          'code-reviewer': (_prompt, count) => (count === 1 ? aReview(finding) : aReview()),
          'finding-vetter': placed('unit test'),
        },
        { maxFix: 2 },
      );
      expect(result).toMatchObject({ fixAttempts: 1, outstanding: [], proposedPlaces: [proposal] });
    });

    it('lists a finding that comes back on another line once', async () => {
      const { result } = await run(
        {
          'code-reviewer': (_prompt, count) => aReview(count === 1 ? finding : finding.replace('12', '14')),
          'finding-vetter': placed('unit test'),
        },
        { maxFix: 1 },
      );
      expect(result.fixAttempts).toBe(1);
      expect(result.proposedPlaces).toEqual([proposal]);
    });

    it('moves a finding to the rule candidates when a later round finds it lintable', async () => {
      const { result } = await runTwice(placed('unit test'), aVet());
      expect(result.ruleCandidates).toEqual([candidate]);
      expect(result.proposedPlaces).toEqual([]);
    });

    it('moves a rule candidate to a decision record when a later round calls it a design choice', async () => {
      const { result } = await runTwice(aVet(), placed('decision record'));
      expect(result.ruleCandidates).toEqual([]);
      expect(result.proposedPlaces).toEqual([{ ...proposal, place: 'decision record' }]);
    });

    it('replaces a fallback with a lesson the vetter chose', async () => {
      const { result } = await runTwice({ verdict: 'confirmed', reason: 'real' }, placed('lesson'));
      expect(result.proposedPlaces).toEqual([{ ...proposal, place: 'lesson' }]);
    });

    it.each([
      ['a weaker place', placed('lesson')],
      ['no answer', null],
    ])('keeps the earlier place when a later round gives %s', async (_case, second) => {
      const { result } = await runTwice(placed('unit test'), second);
      expect(result.proposedPlaces).toEqual([proposal]);
    });

    it('keeps the lesson that only a later round matched', async () => {
      const { result } = await runTwice(placed('unit test'), placed('lesson', { lesson: 'tagged-failures.md' }));
      expect(result.proposedPlaces).toEqual([{ ...proposal, lesson: 'tagged-failures.md' }]);
    });

    it('moves two findings that share an identity, when a later round finds both lintable', async () => {
      const second = finding.replace('12', '90');
      const { result } = await run(
        {
          'code-reviewer': aReview(finding, second),
          'finding-vetter': (_prompt, count) => (count <= 2 ? placed('unit test') : aVet()),
        },
        { maxFix: 1 },
      );
      expect(result.ruleCandidates.map(c => c.text)).toEqual([finding, second]);
      expect(result.proposedPlaces).toEqual([]);
    });

    describe('when the vetter gives no answer in one of them', () => {
      const crash = '[logic] T01: total is wrong';
      const flicker = '[visual] T01: list flickers';
      const aQa = (blockingFindings, overrides) => ({
        items: [{ id: 'T01', criterion: 'it works', class: 'flow', verdict: 'PASS', note: '' }],
        baseline: [{ check: 'App startup', pass: true }],
        blockingFindings,
        report: 'qa report',
        ...overrides,
      });
      const lanes = {
        'a QA item': { 'code-reviewer': aReview(), 'qa-engineer': aQa([crash]) },
        'a QA item in other words': {
          'code-reviewer': aReview(),
          'qa-engineer': (_prompt, count) => aQa([count === 1 ? crash : '[logic] T01: the sum is still off']),
        },
        'a baseline check': {
          'code-reviewer': aReview(),
          'qa-engineer': aQa([], { baseline: [{ check: 'App startup', pass: false }] }),
        },
        'the review label': {
          'code-reviewer': (_prompt, count) => ({
            ...aReview(),
            verdict: 'CHANGES-REQUESTED',
            report: `report ${count}`,
          }),
        },
      };
      const noAnswers = { nothing: null, 'no fields': { verdict: 'confirmed', reason: 'real' } };
      const cases = Object.keys(lanes).flatMap(lane =>
        Object.keys(noAnswers).flatMap(answer => [
          [lane, answer, 'later'],
          [lane, answer, 'first'],
        ]),
      );
      const runLane = (lane, first, second) =>
        run({ ...lane, 'finding-vetter': (_prompt, count) => (count === 1 ? first : second) }, { maxFix: 1 });

      it.each(cases)('lists %s once, with %s in the %s round', async (lane, answer, order) => {
        const inOrder = vet => (order === 'later' ? [vet, noAnswers[answer]] : [noAnswers[answer], vet]);
        const lintable = await runLane(lanes[lane], ...inOrder(aVet()));
        expect(lintable.result.fixAttempts).toBe(1);
        expect(lintable.result.ruleCandidates).toMatchObject([{ category: 'untagged-failure' }]);
        expect(lintable.result.proposedPlaces).toEqual([]);
        const testable = await runLane(lanes[lane], ...inOrder(placed('unit test')));
        expect(testable.result.ruleCandidates).toEqual([]);
        expect(testable.result.proposedPlaces).toMatchObject([{ place: 'unit test', fallback: false }]);
      });

      it.each(Object.keys(lanes))('lists %s once when no round has an answer', async lane => {
        const { result } = await runLane(lanes[lane], null, null);
        expect(result.fixAttempts).toBe(1);
        expect(result.proposedPlaces).toMatchObject([{ place: 'lesson', fallback: true }]);
      });

      const runItems = (rounds, vet, maxFix = 1) =>
        run(
          {
            'code-reviewer': aReview(),
            'qa-engineer': (_prompt, count) => aQa(rounds[count - 1]),
            'finding-vetter': vet,
          },
          { maxFix },
        );

      it('matches the finding with the same text first when an item has two', async () => {
        const { result } = await runItems([[crash, flicker], [flicker]], (_prompt, count) =>
          count <= 2 ? null : aVet(),
        );
        expect(result.ruleCandidates.map(c => c.text)).toEqual([flicker]);
        expect(result.proposedPlaces.map(p => p.text)).toEqual([crash]);
      });

      it.each([
        ['without an answer', null],
        ['with an answer', placed('unit test')],
      ])('still lists a new finding on the item next to one that came back %s', async (_case, crashVet) => {
        const { result } = await runItems([[crash], [flicker, crash]], prompt =>
          prompt.includes(flicker) ? null : crashVet,
        );
        expect(result.proposedPlaces.map(p => p.text)).toEqual([crash, flicker]);
      });

      it('still lists another cause after a round without an answer', async () => {
        const other = '[visual] the title is cut off';
        const cause = aVet({ category: 'unstable-row-handler', file: 'b.tsx' });
        const vets = [aVet(), null, placed('decision record'), cause];
        const { result } = await runItems([[crash], [crash, other], [flicker]], (_prompt, count) => vets[count - 1], 2);
        expect(result.fixAttempts).toBe(2);
        expect(result.ruleCandidates.map(c => c.text)).toEqual([crash, flicker]);
        expect(result.proposedPlaces.map(p => p.text)).toEqual([other]);
      });
    });
  });

  it('keeps the stronger place of an exact repeat in one round', async () => {
    const { result } = await run({
      'code-reviewer': aReview(finding, finding),
      'finding-vetter': (_prompt, count) => (count === 1 ? placed('lesson') : aVet()),
    });
    expect(result.ruleCandidates).toEqual([candidate]);
    expect(result.proposedPlaces).toEqual([]);
  });

  describe('for a finding that repeats a lesson', () => {
    const repeats =
      '(repeats `docs/lessons/tagged-failures.md`: add this PR to its "Found in", and use something stronger than a lesson)';

    it.each(['tagged-failures.md', 'docs/lessons/tagged-failures.md', '`tagged-failures.md`'])(
      'names the lesson, given as %s',
      async lesson => {
        const { result, calls } = await run({ 'finding-vetter': placed('unit test', { lesson }) });
        expect(result.proposedPlaces).toEqual([{ ...proposal, lesson: 'tagged-failures.md' }]);
        expect(commentOf(calls)).toContain(`${finding} ${repeats}\n`);
      },
    );

    it('names the lesson on a rule candidate too', async () => {
      const { result, calls } = await run({ 'finding-vetter': aVet({ lesson: 'tagged-failures.md' }) });
      expect(result.ruleCandidates).toEqual([{ ...candidate, lesson: 'tagged-failures.md' }]);
      expect(commentOf(calls)).toContain(`${finding} ${repeats}\n`);
    });

    it.each(['none', 'README.md', ''])('ignores %j, which is not a lesson file', async lesson => {
      const { result } = await run({ 'finding-vetter': placed('unit test', { lesson }) });
      expect(result.proposedPlaces).toEqual([proposal]);
    });
  });

  it.each([
    ['says how to add the log for a lesson in an app without one', placed('lesson', { lessonsLog: false }), true],
    ['says nothing about the log for another place', placed('unit test', { lessonsLog: false }), false],
    ['says nothing about the log when the app has one', placed('lesson'), false],
    ['says nothing about the log when the vetter does not know', placed('lesson', { lessonsLog: undefined }), false],
  ])('%s', async (_case, vet, isShown) => {
    const { calls } = await run({ 'finding-vetter': vet });
    expect(commentOf(calls).includes(noLog)).toBe(isShown);
    expect(commentOf(calls).includes('`npx config-presets init --yes`')).toBe(isShown);
  });

  it('shows the proposals of an aborted run in its comment', async () => {
    const comments = [];
    await expect(
      run(
        {
          'code-reviewer': (_prompt, count) => (count === 1 ? aReview(finding) : null),
          'finding-vetter': placed('unit test'),
          report: prompt => {
            comments.push(prompt);
            return 'posted';
          },
        },
        { maxFix: 1 },
      ),
    ).rejects.toThrow('code-reviewer returned no result');
    expect(comments[0]).toContain('ABORTED at verify');
    expect(comments[0]).toContain('- **unit test** `untagged-failure`');
  });

  it('leaves the result alone, whatever the place', async () => {
    const results = await Promise.all(
      [placed('decision record'), aVet(), placed('lesson'), { verdict: 'confirmed', reason: 'real' }].map(async vet => {
        const { result } = await run({ 'finding-vetter': vet }, { maxFix: 1 });
        const { passed, unchecked, fixAttempts, stuck, outstanding } = result;
        return { result: result.result, passed, unchecked, fixAttempts, stuck, open: outstanding.map(f => f.text) };
      }),
    );
    expect(results).toEqual(results.map(() => results[0]));
    expect(results[0]).toMatchObject({ result: 'NOT PASSED', fixAttempts: 1, open: [finding] });
  });

  it('dispatches no agent to write a proposal', async () => {
    const { calls } = await run({ 'finding-vetter': placed('lesson') });
    expect(keys(calls).filter(key => key === 'feature-builder')).toHaveLength(1);
  });

  it('asks the vetter for the place fields without requiring them', async () => {
    const { calls } = await run({ 'finding-vetter': placed('lesson') });
    const { prompt, options } = calls.find(call => call.key === 'finding-vetter');
    expect(prompt).toContain('`place`, `lessonsLog`, and `lesson`');
    expect(options.schema.properties.place).toEqual({
      enum: ['decision record', 'lint rule', 'unit test', 'end-to-end test', 'lesson'],
    });
    expect(options.schema.required).toEqual(['verdict', 'reason']);
  });
});

describe('implement-issue-pipeline: risk', () => {
  const PR_URL = 'https://github.com/acme/app/pull/12';
  const filesOf = (...files) => ({
    changedFiles: files.length,
    files: files.map(file => (typeof file === 'string' ? { path: file, previousPath: '' } : file)),
  });
  const runRisk = (files, { config = {}, args = {}, ...overrides } = {}) =>
    runPipeline(
      { issue: 8, kitConfig: { ...kitConfig, ...config }, maxFix: 0, ...args },
      { risk: files, ...overrides },
    );
  const riskOf = async (paths, config) => (await runRisk(filesOf(...paths), { config })).result.risk;
  const riskLineOf = calls => commentOf(calls).match(/^\*\*Risk: .*$/m)?.[0];

  it('shows the level and its reason right after the verdict line', async () => {
    const { result, calls } = await runRisk(filesOf('features/core/sqlite/data/migrations.ts', 'package-lock.json'));
    expect(commentOf(calls)).toMatch(
      /fix round\(s\)\*\*\n\n\*\*Risk: high\*\* \(database migration, new or updated dependencies\)\n/,
    );
    expect(result.risk).toEqual({ level: 'high', reasons: ['database migration', 'new or updated dependencies'] });
  });

  it.each([
    ['ios/Podfile', 'native code or config'],
    ['android/app/build.gradle', 'native code or config'],
    ['modules/scanner/index.ts', 'native code or config'],
    ['plugins/withScanner.js', 'native code or config'],
    ['targets/widget/index.swift', 'native code or config'],
    ['app.json', 'native code or config'],
    ['app.config.ts', 'native code or config'],
    ['package-lock.json', 'new or updated dependencies'],
    ['npm-shrinkwrap.json', 'new or updated dependencies'],
    ['yarn.lock', 'new or updated dependencies'],
    ['packages/one/pnpm-lock.yaml', 'new or updated dependencies'],
    ['bun.lock', 'new or updated dependencies'],
    ['bun.lockb', 'new or updated dependencies'],
    ['features/core/sqlite/data/migrations.ts', 'database migration'],
    ['db/migrations/0001.sql', 'database migration'],
    ['features/core/sqlite/data/__tests__/migrations.test.ts', 'database migration'],
    ['features/core/runtime/runtime.ts', '`core/runtime`'],
    ['features/auth/ui/LoginPage.tsx', 'login code'],
    ['features/login/index.ts', 'login code'],
    ['features/core/authentication/di/layer.ts', 'login code'],
    ['features/sign-in/domain/__tests__/rules.test.ts', 'login code'],
  ])('rates %s high: %s', async (path, reason) => {
    expect(await riskOf([path])).toEqual({ level: 'high', reasons: [reason] });
  });

  it.each([
    ['features/items/domain/entities/Item.ts', 'feature logic or data'],
    ['features/items/data/dtos/ItemRow.ts', 'feature logic or data'],
    ['features/items/useCases/addItem.ts', 'feature logic or data'],
    ['features/items/state/itemDraftStore.ts', 'feature logic or data'],
    ['features/items/di/layer.ts', 'feature logic or data'],
    ['features/core/error/appError.ts', '`core` features'],
    ['features/core/profile/ui/Avatar.tsx', '`core` features'],
    ['features/core/translations/hooks/useT.ts', '`core` features'],
  ])('rates %s medium: %s', async (path, reason) => {
    expect(await riskOf([path])).toEqual({ level: 'medium', reasons: [reason] });
  });

  it.each([
    ['features/items/useCases/__tests__/items.test.ts', 'only tests'],
    ['features/core/error/mapper.spec.ts', 'only tests'],
    ['features/items/ui/__snapshots__/row.snap', 'only tests'],
    ['docs/images/flow.png', 'only docs'],
    ['docs/ios/guide.md', 'only docs'],
    ['features/core/README.md', 'only docs'],
    ['features/core/translations/catalog/en.ts', 'only translations'],
    ['features/items/ui/ItemRow.tsx', 'only UI files'],
  ])('rates %s low: %s', async (path, reason) => {
    expect(await riskOf([path])).toEqual({ level: 'low', reasons: [reason] });
  });

  it.each([
    'eas.json',
    'package.json',
    'app/index.tsx',
    'app/docs/index.tsx',
    'features/items/facades/useItems.ts',
    'features/authors/index.ts',
    'features/items/ios/helper.ts',
    'features/items/app.json',
    'components/ui/Row.tsx',
    'src/immigrations.ts',
  ])('rates %s medium, because no other rule covers it', async path => {
    expect(await riskOf([path])).toEqual({ level: 'medium', reasons: ['files no other rule covers'] });
  });

  it('gives a low PR all its kinds of files as the reason', async () => {
    const paths = ['features/items/ui/ItemRow.tsx', 'README.md', 'features/items/domain/item.test.ts'];
    expect(await riskOf(paths)).toEqual({ level: 'low', reasons: ['only tests, docs and UI files'] });
  });

  it('gives a mixed PR the highest level, with the reasons of that level only', async () => {
    const paths = ['README.md', 'features/items/domain/entities/Item.ts'];
    expect(await riskOf(paths)).toEqual({ level: 'medium', reasons: ['feature logic or data'] });
    expect(await riskOf([...paths, 'app.json'])).toEqual({ level: 'high', reasons: ['native code or config'] });
  });

  it('does not depend on the order of the files', async () => {
    const paths = [
      'yarn.lock',
      'features/auth/index.ts',
      'ios/Podfile',
      'features/items/di/layer.ts',
      'db/migrations/1.sql',
    ];
    const expected = await riskOf(paths);
    expect(expected.reasons).toEqual([
      'native code or config',
      'database migration',
      'new or updated dependencies',
      'login code',
    ]);
    expect(await riskOf([...paths].reverse())).toEqual(expected);
    expect(await riskOf([...paths.slice(2), ...paths.slice(0, 2)])).toEqual(expected);
  });

  it('follows src/features', async () => {
    const config = { featuresRoot: 'src/features' };
    expect((await riskOf(['src/features/auth/index.ts'], config)).reasons).toEqual(['login code']);
    expect((await riskOf(['src/features/core/runtime/index.ts'], config)).reasons).toEqual(['`core/runtime`']);
    expect((await riskOf(['src/features/items/ui/Row.tsx'], config)).level).toBe('low');
    expect((await riskOf(['src/features/core/translations/catalog/en.ts'], config)).level).toBe('low');
    expect((await riskOf(['features/auth/index.ts'], config)).level).toBe('medium');
  });

  it('defaults to features when the config has no featuresRoot', async () => {
    expect((await riskOf(['features/auth/index.ts'], { featuresRoot: undefined })).level).toBe('high');
  });

  it('takes the translations from i18n.catalogPath', async () => {
    const config = { i18n: { catalogPath: './locales/', languages: ['en'] } };
    expect(await riskOf(['locales/en.json'], config)).toEqual({ level: 'low', reasons: ['only translations'] });
    expect((await riskOf(['features/core/translations/catalog/en.ts'], config)).level).toBe('medium');
  });

  it('does not take the whole repository for a catalog', async () => {
    expect((await riskOf(['eas.json'], { i18n: { catalogPath: './', languages: ['en'] } })).level).toBe('medium');
  });

  describe('with the extra paths of the app', () => {
    const risk = { highPaths: ['./features/payments/', 'app/(checkout)/[id].tsx'] };

    it.each([
      ['features/payments/ui/PayButton.tsx', '`features/payments`'],
      ['features/payments/domain/__tests__/rules.test.ts', '`features/payments`'],
      ['app/(checkout)/[id].tsx', '`app/(checkout)/[id].tsx`'],
    ])('rates %s high and shows the configured path', async (path, reason) => {
      expect(await riskOf([path], { risk })).toEqual({ level: 'high', reasons: [reason] });
    });

    it('matches whole path segments only', async () => {
      expect((await riskOf(['features/payments-history/ui/Row.tsx'], { risk })).level).toBe('low');
    });

    it('keeps the built-in paths, whose reasons come first', async () => {
      const paths = ['features/payments/data/migrations.ts'];
      expect((await riskOf(paths, { risk })).reasons).toEqual(['database migration', '`features/payments`']);
    });

    it('shortens a long list of reasons in the comment, not in the result', async () => {
      const highPaths = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
      const { result, calls } = await runRisk(filesOf(...highPaths.map(path => `${path}/x.ts`)), {
        config: { risk: { highPaths } },
      });
      expect(riskLineOf(calls)).toBe('**Risk: high** (`a`, `b`, `c`, `d`, `e` and 2 more)');
      expect(result.risk.reasons).toHaveLength(7);
    });

    it.each([
      ['no object', 'features/payments'],
      ['null', null],
      ['a list', ['features/payments']],
      ['an unknown field', { highPath: ['features/payments'] }],
      ['highPaths that is no list', { highPaths: 'features/payments' }],
      ['an entry that is no string', { highPaths: [3] }],
      ['an empty entry', { highPaths: [''] }],
      ['the whole repository', { highPaths: ['./'] }],
      ['a glob', { highPaths: ['features/*'] }],
      ['a brace glob', { highPaths: ['features/{auth,payments}'] }],
      ['an absolute path', { highPaths: ['/features/payments'] }],
      ['a path outside the repository', { highPaths: ['features/../../other'] }],
    ])('computes no level for a setting with %s, and still runs', async (_case, invalid) => {
      const { result } = await runRisk(filesOf('README.md'), { config: { risk: invalid } });
      expect(result).toMatchObject({ prUrl: PR_URL, risk: { level: 'not computed' } });
      expect(result.risk.reasons[0]).toContain('in kit.config.json');
    });

    it('checks a path with the pattern of the schema', () => {
      const schema = JSON.parse(readFileSync(new URL('../../schema/kit.config.schema.json', import.meta.url), 'utf8'));
      const { pattern } = schema.properties.risk.properties.highPaths.items;
      const [, inScript] = pipelineSource().match(/^const RISK_PATH_PATTERN = (.+);$/m);
      expect(inScript).toBe(String(new RegExp(pattern)));
    });
  });

  it('counts the old path of a renamed file, but only one file', async () => {
    const moved = { path: 'features/items/ui/Button.tsx', previousPath: 'features/auth/ui/Button.tsx' };
    expect((await runRisk({ changedFiles: 1, files: [moved] })).result.risk).toEqual({
      level: 'high',
      reasons: ['login code'],
    });
  });

  it.each([
    [
      'fewer files than the PR has',
      { changedFiles: 3, files: [{ path: 'README.md' }] },
      '1 changed file(s), but the PR has 3',
    ],
    [
      'a repeated file in place of a missing one',
      { changedFiles: 2, files: [{ path: 'README.md' }, { path: 'README.md' }] },
      '1 changed file(s), but the PR has 2',
    ],
    ['more files than the PR has', { changedFiles: 1, files: [{ path: 'a.md' }, { path: 'b.md' }] }, 'the PR has 1'],
    ['an empty list', { changedFiles: 0, files: [] }, 'is empty'],
    ['an entry without a path', { changedFiles: 1, files: [{ path: '' }] }, 'without a path'],
    ['no answer', () => null, 'could not be fetched'],
    [
      'a crash',
      () => {
        throw new Error('agent crashed');
      },
      'agent crashed',
    ],
  ])('says the level is not computed after %s, and carries on', async (_case, response, why) => {
    const { result, calls, logs } = await runRisk(response);
    expect(result).toMatchObject({ result: 'PASSED', passed: true, unchecked: [], risk: { level: 'not computed' } });
    expect(riskLineOf(calls)).toMatch(/^\*\*Risk: not computed\*\* \(.+\)$/);
    expect(riskLineOf(calls)).toContain(why);
    expect(logs).toContainEqual(expect.stringMatching(/^Risk level not computed/));
  });

  it('says the level is not computed when the PR url has no number', async () => {
    const { result, calls } = await runRisk(filesOf('README.md'), {
      'feature-builder': { prUrl: 'https://github.com/acme/app', summary: 'built', report: 'build report' },
    });
    expect(result.risk.level).toBe('not computed');
    expect(riskLineOf(calls)).toContain('no PR number in https://github.com/acme/app');
    expect(keys(calls)).not.toContain('risk');
  });

  it('shows the level of an aborted run in its comment', async () => {
    const comments = [];
    await expect(
      runRisk(filesOf('app.json'), {
        'code-reviewer': null,
        report: prompt => {
          comments.push(prompt);
          return 'posted';
        },
      }),
    ).rejects.toThrow('code-reviewer returned no result');
    expect(comments[0]).toContain('ABORTED at verify');
    expect(comments[0]).toContain('**Risk: high** (native code or config)');
  });

  it('reads the files once, after the fix rounds', async () => {
    const { calls } = await runRisk(filesOf('README.md'), {
      args: { maxFix: 1 },
      'code-reviewer': (_prompt, count) => (count === 1 ? aReview(finding) : aReview()),
    });
    expect(keys(calls).filter(key => key === 'risk')).toHaveLength(1);
    expect(keys(calls).slice(-2)).toEqual(['risk', 'report']);
  });

  it('leaves the result, the reviews and the QA alone, whatever the level', async () => {
    const lists = [filesOf('README.md'), filesOf('eas.json'), filesOf('app.json'), () => null];
    const runs = await Promise.all(lists.map(files => runRisk(files)));
    expect(runs.map(({ result }) => result.risk.level)).toEqual(['low', 'medium', 'high', 'not computed']);
    const rest = runs.map(({ result: { risk: _risk, ...result }, calls }) => ({ result, agents: keys(calls) }));
    expect(rest).toEqual(rest.map(() => rest[0]));
  });

  it('asks the agent for the list only, never for an opinion', async () => {
    const { calls } = await runRisk(filesOf('README.md'));
    const { prompt, options } = calls.find(call => call.key === 'risk');
    expect(prompt).toContain("gh api 'repos/{owner}/{repo}/pulls/12' --jq .changed_files");
    expect(prompt).toContain("gh api --paginate 'repos/{owner}/{repo}/pulls/12/files?per_page=100'");
    expect(prompt).toContain('.previous_filename');
    expect(`${prompt} ${JSON.stringify(options.schema)}`).not.toMatch(/risk|level|danger|severity/i);
    expect(options).toMatchObject({ agentType: 'general-purpose', effort: 'low' });
  });
});
