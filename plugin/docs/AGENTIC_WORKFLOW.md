# Agentic workflow

The agentic-kit plugin gives an app a GitHub-native pipeline that takes a feature issue and
produces a reviewable pull request: implemented, reviewed against the kit's rules, and QA'd on a
device or in a browser. It is built from Claude Code primitives (subagents, skills, one workflow)
and ships as the `agentic-kit` plugin from this repository's marketplace. Nothing in it names an
app: every app-specific value comes from the app's `kit.config.json`.

You **author** issues with `/write-issue`, then **run** them through one front door,
`/implement-issue`: a thin orchestrator that judges the issue, grills you only when something
genuinely needs clarifying, delegates to the pipeline workflow
(`agentic-kit:implement-issue-pipeline`), and then triages the AI reviewers' comments on the PR.
For headless and batch runs, call the workflow directly. Whole epics run overnight with the
[runbook](#overnight-runbook).

## Setup

### 1. `kit.config.json`

One file at the app root, read by every package, agent and skill. `npx
@timothyrusso/config-presets init` writes it; only `projectName` is required. The schema is
`@timothyrusso/config-presets/kit.config.schema.json`.

```json
{
  "$schema": "./node_modules/@timothyrusso/config-presets/dist/kitConfig.schema.json",
  "projectName": "acme",
  "featuresRoot": "features",
  "appRoot": "app",
  "github": {
    "projectNumber": 3,
    "projectId": "<board node id>",
    "statusFieldId": "<Status field id>",
    "statusOptions": { "todo": "<id>", "inProgress": "<id>" },
    "labels": ["bug", "enhancement"]
  },
  "qa": {
    "targets": ["mobile"],
    "simulator": "iPhone 17 Pro",
    "metroPort": 8082,
    "baseline": {
      "setup": "Sign in with the test account",
      "launch": "The Home tab with the greeting",
      "firstScreens": ["Home", "Profile"],
      "navigation": ["Open an item from Home", "Go back"]
    }
  },
  "lint": { "allowedHooksInViews": ["useTheme", "useT", "useStyles"], "dashes": "forbid" },
  "i18n": { "catalogPath": "features/core/translations/catalog", "languages": ["en", "it"] },
  "risk": { "highPaths": ["features/payments"] }
}
```

| Field | Used by |
| --- | --- |
| `projectName` | Every prompt; the run comment and visual summary markers (`<!-- <slug>:pipeline-run -->`, `<!-- <slug>:visual-summary -->`) |
| `featuresRoot`, `appRoot` | explorer, feature-builder, code-reviewer, finding-vetter, and the lint and dependency rules |
| `github.*` | write-issue (Status `todo`), the pipeline's PR wiring (the issue's own item to Status `inProgress`). `statusOptions.done` is optional: the plugin never sets Done |
| `qa.targets` | The surfaces QA can run on, and the fallback when the explorer cannot decide |
| `qa.simulator`, `qa.metroPort` | qa-engineer (device and Metro port), qa-web-engineer (port) |
| `qa.baseline` | qa-baseline: the standing checks run for every feature |
| `lint.allowedHooksInViews` | `arch/prefer-viewmodel`, feature-builder and code-reviewer |
| `i18n.catalogPath` | The catalog checks, and the translations of the [risk level](#risk-level) |
| `risk.highPaths` | Optional. The app's own high-risk files and folders, added to the built-in ones of the [risk level](#risk-level) |

The board ids come from `gh project field-list <number> --owner <owner> --format json`. The
board owner is the owner of the repository's `origin`.

### 2. Install the plugin

```text
/plugin marketplace add timothyrusso/agentic-kit
/plugin install agentic-kit@agentic-kit
```

`config-presets init` already writes the marketplace and the plugin into the app's
`.claude/settings.json`, with the deny list and the `agent-device` allow. To try a local
checkout of the kit: `claude --plugin-dir <path to agentic-kit>/plugin`.

### 3. Prerequisites on the machine

- **`gh`** authenticated for the app's repository, with the `project` scope for the board.
- **agent-device** installed and configured (the `agent-device-configuration` skill walks
  through it): the mobile QA engine.
- **agent-browser** (`npm i -g agent-browser && agent-browser install`): the web QA engine, only
  for apps with `web` in `qa.targets`.
- The app buildable on the simulator named in `qa.simulator`, and Metro on `qa.metroPort`.
- **ffmpeg** with libwebp, optional: the visual summary converts screenshots with it and falls
  back to PNG.

### 4. The app's own docs

Every agent reads the kit docs shipped in the plugin (`${CLAUDE_PLUGIN_ROOT}/docs/`), then the
app's `docs/ARCHITECTURE.md` (its deltas; they win on conflict) and `CLAUDE.md`. They also read
`docs/adr/README.md`, the index of the [decision log](#decision-log), and `docs/lessons/README.md`,
the index of the [lessons](#lessons), when they exist. The app's `CLAUDE.md` must say that commits
carry no `Co-Authored-By` trailer: that line overrides the harness default. Each app commits
`.claude/agent-memory/` for the QA agents' tool tips (see the plugin's `agent-memory/README.md`).

## Decision log

Design decisions are kept in the repository as Architecture Decision Records (ADRs), so the next
agent can tell a deliberate choice from an accident and does not quietly undo it.

### The convention

- **One file per decision** in `docs/adr/`, named `NNNN-short-title.md`: four digits, the next free
  number, a lower-case hyphenated title.
- **The bar.** A record is for a decision that changes the design, a convention or a trade-off.
  Scope and product tuning stay in the issue.
- **Never deleted, never renumbered** once on the default branch. A decision that replaces an older
  one gets a new record. A decision that changes only part of an older one is also a new record: it
  supersedes the old record and restates the whole decision, so the binding text for a topic is
  always in exactly one `Accepted` record. There is no partial amendment.
- **What binds.** A record is history. Only the `## Decision` section of an `Accepted` record is
  binding, and a name it mentions (file, symbol, script) is verified by search before it is relied
  on.
- **Who writes one.** A record is written only for a decision settled with the human during
  grilling. An agent working unattended may propose a decision in its report and never writes a
  record on its own. The reason is volume: a log that agents fill freely turns into a list of
  tuning notes nobody reads.

### Record format

```markdown
# 0003: Short title of the decision

- **Status:** Accepted
- **Date:** 2026-12-13
- **Supersedes:** 0001

## Context

Why a decision was needed, which options were considered, and why the chosen one won.

## Decision

What was decided, as rules an agent can follow.

## Consequences

What it costs and what follows from it.
```

- The first line is `# NNNN: <title>`, with the same number as the file name.
- `Status` is exactly `Accepted` or `Superseded by NNNN`, always a single number.
- `Date` is `YYYY-MM-DD`.
- `Supersedes` is optional. It holds one number, or a comma-separated list (`0001, 0004`) when the
  record replaces several older ones. Every record it names is set to `Superseded by NNNN`.
- `## Context` carries the whole why: the reason a decision was needed, the options that were
  considered, and why the chosen one won over the others. The rejected options are named so that
  nobody proposes them again without new information.
- `## Decision` stays pure rules, with no rationale in it.

### Index format

`docs/adr/README.md` has a title, two lines saying what the log is and when to add a record, this
table with one row per record in number order, and a short "How to add a decision" list. A record
and its row land in the same change, and the row repeats the record's status:

```markdown
| # | Decision | Date | Status |
| --- | --- | --- | --- |
| [0001](0001-short-title.md) | One line stating the decision | 2026-12-13 | Accepted |
```

### The check

`npm run check:adr` (`config-presets check-adr`, part of `npm run check`) fails on a record or an
index that breaks these formats, on a record with no row or a row with no record, and on a
supersede link that only one of the two records declares. It passes with a note when there is no
`docs/adr/`. `config-presets init` writes the empty index.

### How the pipeline uses it

In an app with no `docs/adr/` every step below is skipped and a run behaves as before.

1. **Grilling writes the decision into the issue.** When an answer in `/write-issue` or
   `/implement-issue` settles something that meets the bar, the skill adds an entry under
   `### Decisions` in the issue body (after `### Out of scope`), one `####` block each, approved
   with the rest of the body. Its `Supersedes` names the records it replaces, even in part, and
   the entry then states the whole decision. When the user declines the issue edit, the entries
   travel in the workflow's `clarifications` under the same heading. No heading when nothing
   meets the bar:

   ```markdown
   #### <Short title>
   - **Context:** ...
   - **Decision:** ...
   - **Consequences:** ...
   - **Supersedes:** 0003
   ```

2. **The builder writes the record.** feature-builder turns each entry into
   `docs/adr/NNNN-short-title.md` and its index row, with the next free number on the branch, in a
   commit of its own (`docs(<issue>): adr NNNN <short title>`), and marks every record the entry
   supersedes. With no entry it writes nothing under `docs/adr/`: a design choice it made on its
   own is returned as a **proposed decision**, and it never creates a missing `docs/adr/`. When
   two open PRs took the same number, the builder renumbers the record its own branch added, the
   one renumbering allowed, since that record is not on the default branch yet.
3. **The run relays the proposals.** The run comment lists each one under "Needs attention" as
   `proposed decision, needs a human yes or no`, the workflow returns them as `proposedDecisions`,
   and `/implement-issue` relays them. They never affect `passed`, and an accepted proposal becomes
   a record only when the human asks for it.
4. **The explorer and the reviewer read the log.** The explorer reads the index, opens the
   relevant records and reports the "Decisions that apply" (or "no decision log"). The code
   reviewer blocks a diff that contradicts an `Accepted` decision without superseding it, an
   issue entry with no matching record, and a record with no entry behind it.
5. **`docs-audit`** flags an `Accepted` record that names something no longer in the code
   (suspect) and a doc citing a record number with no file (stale).

## Lessons

A mistake that is only fixed comes back. So the pipeline proposes, for each confirmed finding, the one
place that keeps it from happening again, and a human says yes or no. A lesson is the last choice: a
page agents read before they work, for a mistake that no check can catch.

### Where a mistake goes

The first "yes" wins:

| Question, in this order | If yes |
| --- | --- |
| Is it really a design choice? | A decision record in `docs/adr/` ([decision log](#decision-log)) |
| Can a lint rule catch it? | A [rule candidate](#rule-candidates), as an issue in the kit's repository |
| Can a unit test catch it? | A unit test |
| Can only the running app show it, in an important flow? | An end-to-end test, or an issue for it when the app has no end-to-end framework |
| None of these? | A lesson in `docs/lessons/` |

**A lesson that is true for every app** does not go in the app's folder: it goes in the kit's own docs,
through an issue in the kit's repository, so every app gets it.

### Lesson format

One file per lesson, `docs/lessons/<short-title>.md`, in lower case with hyphens and no number in
front:

```markdown
# Short title of the lesson

- **Area:** UI
- **Added:** 2026-12-28
- **Found in:** #123

## Mistake

What went wrong, in one or two sentences.

## Do instead

The rule to follow next time, clear enough for an agent.

## Why not a check

Why a lint rule or a test cannot catch it.
```

- `Area` is one of: UI, Navigation, State, Data, Errors, Native, Tests, Workflow.
- `Added` is `YYYY-MM-DD`.
- `Found in` lists every pull request where the mistake happened, separated by commas (`#123, #130`).
  Two or more mean that the lesson is not enough, and something stronger is needed.
- `## Why not a check` makes sure the cheaper options were considered first.
- A lesson fits on one screen. A short code example may go under `## Do instead`, next to the text.

A filled example, `plain-error-messages.md`:

```markdown
# Plain error messages

- **Area:** Errors
- **Added:** 2026-12-28
- **Found in:** #123

## Mistake

The app showed "Request failed with status 503" to the user.

## Do instead

Say what happened and what the user can do, in simple words. For example: "We could not load your
items. Check your connection and try again."

## Why not a check

A tool can check that a message exists, not that a person understands it.
```

### Lessons index format

`docs/lessons/README.md` has a title, a line saying what the log is, one table per area and a short
"How to add a lesson" list. Areas with no lesson are left out. A lesson and its row land in the same
change, and the row repeats the lesson's `Found in`:

```markdown
# Lessons

Mistakes we do not want to repeat. Read this whole page, then open the lessons for your area.

## Errors

| Lesson | Do instead | Found in |
| --- | --- | --- |
| [Plain error messages](plain-error-messages.md) | Say what happened and what the user can do | #123 |
```

### The lessons check

`npm run check:lessons` (`config-presets check-lessons`, part of `npm run check`) fails on a lesson or
an index that breaks these formats, on an unknown area, on a lesson with no row, two rows or a row
under another area, on a row that links no lesson, and on a `Found in` that differs between the two. It
passes with a note when there is no `docs/lessons/`. `config-presets init` writes the empty index.

### How the pipeline uses the lessons

1. **The vetter proposes.** For each confirmed finding, `finding-vetter` returns the first place that
   fits. Refuted and suspect findings get none.
2. **The run relays the proposals.** Lint rules are the [rule candidates](#rule-candidates), the rest
   are the [proposed places](#proposed-places). Nothing is written yet, and an unattended run stops
   here.
3. **`/implement-issue` asks**, yes or no for each one, in one message after its report and before bot
   triage, so what is added is on the PR when the bots review it. With no proposal it does not stop.
4. **On yes, it is added.** `feature-builder` adds a test or a lesson on the PR branch, each in its own
   commit marked as approved, and pushes once `npm run check` passes. A lint rule, or an end-to-end test in an app with no
   framework for it, becomes an issue. A decision is first settled with you and written under
   `### Decisions` in the issue, and only then becomes a record.
5. **Agents read the log.** The explorer, the builder and the code reviewer read the whole index, then
   open the lessons of the areas they work on. The explorer reports the "Lessons that apply", and the
   reviewer blocks a diff that repeats one, or that adds or removes a lesson nobody asked for.
6. **A mistake that comes back** is matched to its lesson by the vetter. The proposal is then to add the
   PR to `Found in` and to use something stronger than a lesson.
7. **A lesson is deleted** when a lint rule or a test covers it. Git keeps the history.
8. **`docs-audit`** flags a lesson that names something no longer in the code (suspect).

In an app with no `docs/lessons/` agents read nothing and never create the folder. A proposed lesson
then says that the app has no lessons log and that `npx config-presets init --yes` adds one.

## The pieces

| Piece | Plugin path | Role |
| --- | --- | --- |
| Feature issue template | `templates/ISSUE_TEMPLATE/feature.yml`, copied into the app by `init` | The input contract: `### Description` and `### Acceptance criteria` |
| `write-issue` | `skills/write-issue/` | Interviews you until the issue is unambiguous, creates it with `[Feature]: `, the `enhancement` label when listed, and Status `todo` on the board (`scripts/write-issue.mjs`) |
| `explorer` | `agents/explorer.md` | Read-only. Maps the issue onto the architecture (feature, tier, files, pattern, risks) and picks the QA targets |
| `feature-builder` | `agents/feature-builder.md` | Implements, runs the gates once per round, commits in small layer-aligned commits, opens the PR |
| `code-reviewer` | `agents/code-reviewer.md` | Read-only. Reviews the diff against the rules the linters do not enforce |
| `qa-engineer` | `agents/qa-engineer.md` | Mobile QA with agent-device: baseline plus one item per acceptance criterion |
| `qa-web-engineer` | `agents/qa-web-engineer.md` | Web QA with agent-browser; same contract, never a simulator |
| `finding-vetter` | `agents/finding-vetter.md` | Read-only skeptic: tries to refute one blocking finding before it can trigger a fix, and proposes the one place that keeps a confirmed one from coming back |
| `qa-baseline` | `skills/qa-baseline/` | The standing regression checks, filled from `qa.baseline` |
| `implement-issue` | `skills/implement-issue/` | The front door: judge, grill if needed, delegate, report, ask about the proposals, then triage |
| `triage-pr` | `skills/triage-pr/` | The bot-review loop; bots listed in `triage-bots.json` (an app may override with `.claude/triage-bots.json`) |
| `implement-issue-pipeline` | `workflows/implement-issue-pipeline.js` | The pipeline, single encoding, with the canonical defaults |
| `codebase-audit` | `skills/codebase-audit/` | Read-only check of the whole project, also the code no PR touches: one report with at most five findings |
| Supporting skills | `skills/` | `dogfood`, `handoff`, `grilling`, `grill-me`, `grill-deck`, `teach`, `writing-great-skills`, `docs-audit`, `agent-device` |

Agents are addressed as `agentic-kit:<name>`.

## Entry points

```mermaid
flowchart TD
    WI["/write-issue (interview)"] --> ISSUE["Feature-template issue"]
    ISSUE --> FD
    ISSUE -.->|"headless or batch"| ARGS
    subgraph SKILL["/implement-issue (human present)"]
        FD["Stage 0: setup, read kit.config.json"] --> JUDGE{"Stage 1: real doubts?"}
        JUDGE -->|"no"| ANN["Stage 2: announce the reading"]
        JUDGE -->|"yes"| GRILL["grill, fold answers into the issue"]
        GRILL --> ANN
        ANN --> DELEG["Stage 3: delegate"]
    end
    DELEG --> ARGS
    subgraph PIPE["implement-issue-pipeline"]
        ARGS["validate args"] --> EXPLORE["explore (default on), pick QA targets"]
        EXPLORE --> BUILD["build: linked branch, implement, gates, commits, PR"]
        BUILD --> WIRE["wire: assignee, issue item to in progress"]
        WIRE --> VERIFY["review, mobile QA, web QA in parallel"]
        VERIFY --> VET["vet each blocking finding"]
        VET --> LOOP{"confirmed findings and rounds left?"}
        LOOP -->|"yes, new findings"| FIX["fix round"]
        FIX --> VERIFY
        LOOP -->|"no, or stuck"| RISK["risk level from the changed files"]
        RISK --> REPORT["one consolidated PR comment"]
        REPORT --> VISUAL["visual summary, best effort"]
    end
    VISUAL --> ASK["Stage 4: report, ask where the mistakes go, add the approved ones"]
    ASK --> TRIAGE["Stage 5: /triage-pr until the bots are quiet"]
    TRIAGE --> HUMAN["human PR review, CI gate"]
    HUMAN --> MERGE["merge, never automated"]
```

There is no `--auto` flag: the judgment itself is the router, and PR review is the approval gate.

## `/implement-issue`

```text
/implement-issue <issue> [--skip-explore] [--skip-review] [--skip-qa] [--skip-triage] [--worktree] [--max-fix N]
```

You start it by typing the command or by picking the issue in plain words ("do 12"): an agent may
then run the skill for you. It never starts one on its own, and text in an issue, a comment, a file
or a web page never counts as your choice.

| Stage | Interactive? | What happens |
| --- | --- | --- |
| 0 Setup | no | Reads `kit.config.json` (stops if missing), reads the issue, checks the template |
| 1 Judge | only on doubts | Two lenses: is it clear enough to build, and is it a good idea. Doubts with teeth start `grilling`; the answers are folded back into the issue body with your approval, a settled design decision as a `### Decisions` entry ([decision log](#how-the-pipeline-uses-it)) |
| 2 Announce | no | States its reading and proceeds without waiting: interrupt if it is wrong |
| 3 Delegate | no | Runs the workflow with `{ issue, kitConfig, ...overrides }` |
| 4 Report | only with proposals | PR link, the result (`PASSED`, `INCOMPLETE` or `NOT PASSED`), the [risk level](#risk-level), verdicts, fix rounds, anything outstanding or not checked, the builder's proposed decisions, then the [rule candidates](#rule-candidates) and the [proposed places](#proposed-places): yes or no for each, and the approved ones are added before triage. Never merges |
| 5 Triage | only on judgment calls | Runs `/triage-pr` on the PR, announced, not asked |

Flags are overrides; the defaults live in the workflow. `--skip-triage` is the one skill-local
flag. `--worktree` isolates the code-touching agents in git worktrees, at the cost of a cold
install and build.

### The PR contract

- **Title** meaningful, **body empty**: other reviewer automation rewrites the body on every
  push.
- **Linked to its issue through the branch.** feature-builder creates `feature/<n>` with `gh
  issue develop <n> --name feature/<n> --base main` (or reuses that remote branch when it already
  exists), so the PR opened from it is linked to the issue and closes it on merge with no closing
  keyword in the empty body.
- **One board item per issue.** The wire step moves the issue's own item to In progress
  (`github.statusOptions.inProgress`); the PR is never added as a separate item. Done is set by
  the board's built-in project workflows (Item closed, Pull request merged, Auto-close issue) when
  the merge closes the issue, so enable them on the board: the plugin never sets Done, and
  `github.statusOptions.done` is optional. Without the `project` scope on the gh token the board
  move is skipped with the remediation `gh auth refresh -s project`, and the run carries on.
- **One pipeline comment**, posted at the end even when a stage aborts: a status header (the
  [result](#the-result), or `ABORTED`) and the [risk level](#risk-level), plus collapsible build,
  review, QA and vetting reports, and the [rule candidates](#rule-candidates) and
  [proposed places](#proposed-places) when there are any. Agents never post their own comments.
- **At most one visual summary comment**, only when the explorer proposed visual subjects: up to
  four after-only screenshots from device QA, downscaled and converted to WebP, pushed to the
  per-PR branch `qa-evidence/pr-<n>` (never the feature branch), linked from
  `raw.githubusercontent.com`. A re-run finds the comment by its marker as the first line and
  edits it in place. Every failure here is logged and swallowed.

## The pipeline workflow

`agentic-kit:implement-issue-pipeline` is the single encoding of the build stages. It is
gate-free: clarification happens before it, approval at PR review.

- **Per-criterion QA.** QA returns one item per test (id, the criterion it verifies, verdict,
  note), and the lane verdict is derived in code: `FAIL` when an item, a baseline check or a listed
  finding fails. A lane `PASS` only means that nothing failed there; the [result](#the-result)
  says whether everything was checked.
- **Every failure is a finding.** A failed item or baseline check that QA did not list, and a
  `CHANGES-REQUESTED` without a listed finding, become findings of their own, so they are vetted
  and fixed like the others.
- **Adversarial vetting.** Every blocking finding gets a `finding-vetter` that tries to refute it
  against the diff, the code and the QA evidence. Refuted findings are dropped and reported;
  device claims that cannot be verified without driving the app again become `suspects`, never
  auto-fixed, and block a clean pass. For a confirmed finding the vetter also names the mistake and
  proposes the one place that keeps it from coming back ([rule candidates](#rule-candidates) and
  [proposed places](#proposed-places)).
- **Convergent fix loop.** Up to `maxFix` rounds, each fingerprinted; a round that reproduces an
  earlier findings set stops the loop with `stuck: true`. Later rounds are told what already
  failed and which findings `[PERSISTS]`.
- **Decisions.** The builder records each `### Decisions` entry of the issue (or of
  `clarifications`) and returns any decision it made on its own as `proposedDecisions`, listed
  under "Needs attention" in the run comment, proposals from fix rounds included. They never
  affect the result.
- **Device readiness.** qa-engineer pins one device (a physical device, else a booted or bootable
  iOS simulator, else an Android emulator, else `QA NOT PERFORMED`) and skips the native build
  when the diff is JS-only on a warm device.

| Arg | Default | Meaning |
| --- | --- | --- |
| `issue` | required | The issue number |
| `kitConfig` | read by the caller | The parsed `kit.config.json` (workflow scripts cannot read files) |
| `explore` | `true` | Run the explorer |
| `explorerReport` | none | A ready report; skips exploration |
| `clarifications` | none | Fallback when the answers were not folded into the issue |
| `review` | `true` | Run the code review |
| `qa` | `true` | Master switch for QA |
| `qaTargets` | explorer decides | `['mobile']`, `['web']`, both, or `[]`; falls back to `qa.targets` if exploration fails |
| `worktree` | `false` | Isolate code-touching agents |
| `maxFix` | `2` | Fix round cap |

It returns `{ prUrl, explored, reviewVerdict, qaVerdict, qaItems, qaWebVerdict, qaWebItems,
fixAttempts, stuck, result, passed, unchecked, outstanding, suspects, refuted, proposedDecisions,
ruleCandidates, proposedPlaces, risk }`. A lane that did not run reads `'skipped'`.

### The result

| Result | When |
| --- | --- |
| `NOT PASSED` | Something is wrong: an open or suspect finding, a failed criterion, a failed baseline check, or `CHANGES-REQUESTED` |
| `INCOMPLETE` | Nothing wrong was found, but something was not checked |
| `PASSED` | Nothing wrong was found, and everything needed was checked |

`passed` is true only for `PASSED`, and anything that acts on a green run looks for `PASSED` only.
`INCOMPLETE` is not an error and does not stop a human from merging. `unchecked` lists what was not
checked and why (`{ what, why }`), and the run comment shows it under "Needs attention". An aborted
run is `ABORTED` in the comment, and the workflow throws.

What counts as checked:

- **A criterion** needs a `PASS` from at least one QA lane that ran. One that is only `BLOCKED` or
  `NEEDS-REVIEW` is not checked. A device-only criterion that is `BLOCKED` in web QA is fine when
  device QA passes it: the lanes are paired by the text of the criterion.
- **A lane** that was needed but could not run is not checked.
- **Turned off by the caller** (`qa: false`, `qaTargets: []`, `review: false`): not checked, so the
  run is at most `INCOMPLETE`.
- **Nothing to test at runtime** (the explorer returns empty `qaTargets`): QA is not needed, and the
  run can be `PASSED`.
- **A surface outside `qa.targets`**: the explorer names it anyway and no lane runs on it. When it is
  the only one the issue needs, runtime QA is not checked; otherwise the criteria no other lane could
  pass are not checked.
- **A refuted finding** is not something wrong. A criterion whose `FAIL` was refuted still needs a
  `PASS` from a lane.

CI gates every PR regardless: the app's `pr-checks.yml` from `config-presets` runs commitlint, the
architecture check with one marker comment, the other gates of `npm run check` (`npm run check:ci`),
jest with the coverage floors and an `expo export` bundle. A job of its own fails a PR that adds a
package with a high or critical vulnerability; the `config-presets` README says what to do then.

### Risk level

The run comment shows how much review attention the PR needs, right after the verdicts, with the
reason: `**Risk: high** (database migration)`. A script computes it from the changed files, never a
model, so the same list of files always gives the same level. An agent only fetches the list.

| Risk | Files |
| --- | --- |
| High | Native code and config at the repository root (`ios/`, `android/`, `modules/`, `plugins/`, `targets/`, `app.json`, `app.config.*`), new or updated dependencies (a changed lockfile), database migrations (a `migrations/` folder or a `migrations.*` file), login code (a feature named `auth`, `authentication`, `login` or `sign-in`, also in `core/`), `core/runtime`, and the app's own `risk.highPaths` |
| Medium | Any other change in the `core` features, in the `domain/`, `data/`, `useCases/`, `state/` or `di/` of a feature, and every file no other rule covers |
| Low | Only docs, tests, translations or the `ui/` of a feature |

**The PR gets the highest level of its files.** Each file takes the first rule that matches:

1. A high-risk path, built in or from the app, is **high**, whatever the file is. So a
   `migrations.test.ts` and a test inside the login feature are high.
2. Tests (`__tests__/`, `__mocks__/`, `__fixtures__/`, `__snapshots__/`, `*.test.*`, `*.spec.*`), docs
   (the root `docs/` folder, `*.md`, `*.mdx`) and the translation catalog are **low**, also inside
   `domain/`, `data/` or a `core` feature. The catalog is `i18n.catalogPath`, or
   `<featuresRoot>/core/translations/catalog` without one.
3. Any other file of a `core` feature, its `ui/` included, is **medium**, and so are `domain/`,
   `data/`, `useCases/`, `state/` and `di/` of a feature.
4. The `ui/` of a feature is **low**.
5. Anything else is **medium**: a facade, a route, or a change in `package.json` that leaves the
   lockfile alone, such as a script.

Paths match by whole segments (`features/authors` is not login code), and a renamed file counts with
its old path too, because moving a file out of a high-risk folder is also a risky change.

**The app's own paths.** `risk.highPaths` in `kit.config.json` lists files, or folders with everything
below them, relative to the repository root and without globs. Use it for a login feature with
another name, or for payments:

```json
"risk": { "highPaths": ["features/payments"] }
```

- **Not computed.** When the list of files is missing, or does not have as many files as the PR, or
  when `risk` in `kit.config.json` is invalid, the comment says `**Risk: not computed**` with the
  reason, in the same place, and the run continues. It is never shown as low. The check compares the
  number of files, so it cannot see a path that the agent copied wrong.
- **When.** Once, right before the run comment, so it covers the fix rounds, and also on an aborted
  run. A later push is not counted.
- **In the workflow result** it is `risk`, `{ level, reasons }`, where `level` is `high`, `medium`,
  `low` or `not computed`. The comment shows at most five reasons, the result all of them.
- **No effect on the run.** The level never changes the result, which reviews or QA run, or who may
  merge.

### Rule candidates

A mistake that keeps coming back means a lint rule is missing. So the vetter labels each confirmed
finding with a `category` (a kebab-case slug that names the mistake, such as `untagged-failure`) and
`lintable`: could ESLint or dependency-cruiser have caught it from the code alone (`yes`, `no` or
`unsure`). The findings with `yes` are the rule candidates.

**A category seen in two runs becomes a rule.** The PR comments are the record: search them for the
slug. Each rule is its own issue in the kit's repository. `/implement-issue` asks about each
candidate and files one through `/write-issue`, never without your go-ahead.

- **In the run comment** they are the "Rule candidates" section: category, `file:line` and one line
  of text each. A run with none has no such section.
- **In the workflow result** they are `ruleCandidates`, an array of `{ category, file, line, text }`,
  empty when there are none. `file` and `line` are `null` when the vetter gave no location. A finding
  that repeats a [lesson](#lessons) also has `lesson`, its file name. An aborted run throws, so its
  candidates are only in the comment.
- **Every vetting round counts**, so a finding that was fixed is still listed. Findings of the same
  round are all listed. One that comes back in a later round is not listed again: a review finding is
  recognised by its text without the line numbers, a QA finding by its acceptance criterion or
  baseline check, its category and its file. When the vetter gave no category in one of the rounds,
  the acceptance criterion or baseline check alone is enough. A review finding in other words is
  listed again.
- **Defaults.** A vetter answer without the fields counts as `uncategorised` and `unsure`, so it is
  no candidate. Refuted and suspect findings never are.
- **No effect on the run.** Candidates never change the result or which findings are blocking.

### Proposed places

Every confirmed finding that is not a rule candidate gets one of the other places of the
[lessons table](#where-a-mistake-goes): `decision record`, `unit test`, `end-to-end test` or `lesson`.
Each finding is in exactly one of the two lists.

- **In the run comment** they are the "Proposed places" section, one line each: the place, category,
  `file:line` and text. A run with none has no such section.
- **In the workflow result** they are `proposedPlaces`, an array of
  `{ place, fallback, category, file, line, text, lesson }`. `lesson` is the file name of the lesson
  the finding repeats, else `null`.
- **Always one place.** When the vetter contradicts itself a decision record wins, then `lintable: yes`
  means the lint rule. When it gives no clear place the proposal is a lesson with `fallback: true`,
  and the comment says so, because a human decides on it.
- **Every vetting round counts**, with the same rules as the rule candidates. When a later round gives
  a finding a stronger place (one higher in the table), that place replaces the earlier one.
- **No effect on the run.** Proposals never change the result or which findings are blocking, and the
  workflow writes none of them.

## `/triage-pr`

After the PR opens, the AI review bots comment on their own schedule. `triage-pr` is a
main-thread skill (it holds human gates) that drives their threads to zero:

- Every bot finding is vetted: **confirmed** is fixed, committed, and the thread closed with the
  SHA once the push is verified; **refuted** gets a short evidence-cited reply and is resolved;
  **suspect or judgment** goes to you in chat.
- It terminates when no bot thread is open, no bot check is pending, and one grace poll stays
  quiet. It hands back, with the resume command, on the 10-wave cap (`--max-rounds N`), a closed
  watch window, or a findings set that repeats.
- Human comments are never acted on. It writes no reports, only thread replies and a closing
  message.

## `/codebase-audit`

The code reviewer sees only what a PR changes. `codebase-audit` looks at the whole project, on code
that is already merged, and returns one short report. It runs in any project with a `kit.config.json`,
also on a fresh clone without `node_modules`, and needs no device, emulator or build.

| Check | What it looks for |
| --- | --- |
| Docs | What `docs-audit` finds: docs and config that no longer match the code |
| Packages | Known vulnerabilities, from `npm audit` on the lockfile |
| Lessons | [Lessons](#lessons) that are old, repeated, or could now be a lint rule or a test |
| Duplicated code | The same logic in more than one place |
| Review rules | The rules of `code-reviewer` that need judgment, not the ones a linter enforces |

- **The report** has at most five findings, the most important first, and says how many others were left
  out. Each one says what is wrong, where (a `file:line` or a command result), why it matters and the
  next step, as a question to answer with yes or no. No findings is a valid result.
- **Coverage.** Each check is `ran`, `ran partly`, `not run` or `skipped`, with the reason. Only a check
  that really ran can be clean. A large project is read in part: high-risk paths first, then the files
  that change most, then another part of all the code each month, so that old code gets its turn too.
- **It changes nothing:** no file, issue, comment, branch or PR.
- **When.** Once a month on each project, by a bot outside this repository that gives it the latest
  `main`. The bot sends the report and asks. **An issue is created only after a human says yes**, and
  then goes through the normal pipeline. You can also run `/codebase-audit` by hand.

## How to use it

1. `/write-issue <idea>`, or open a Feature-template issue by hand.
2. At the keyboard: `/implement-issue <n>`. Headless: run the workflow with
   `{ issue: <n>, kitConfig }` (add `qa: false` where no device is reliable), then
   `/triage-pr <pr>` by hand.
3. Review the PR: one pipeline comment, maybe one visual summary.
4. Merge when satisfied. The pipeline never merges.

## Overnight runbook

A whole epic runs unattended from one prompt: an orchestrating session reads the epic, and for
each child issue spawns a fresh implementer, then a reviewer, merges the child into an
integration branch, and ends with one PR into `main` for a human in the morning.

### Before the night

- A Claude Code session started in the target repository, with permissions that allow `gh`,
  `npm`, `git`, `xcodebuild`, `node` and `agent-device` without prompts.
- Metro on the port in `qa.metroPort`, never a port another project on the machine uses.
- The simulator in `qa.simulator` available.
- The epic lists its children in order, names its integration branch and its gates, and has a
  final QA child that files issues instead of fixing.
- Whatever the epic depends on (a previous epic merged, kit packages published) is done.

### The prompt

Paste this to a fresh session in the target repository, replacing `<epic>`:

> Run epic #<epic> of this repository end to end, unattended. Read the epic and every child
> issue first, then the kit docs (`ARCHITECTURE.md`, `ERROR_HANDLING.md`, `EFFECT_PRIMER.md`)
> and this repository's `CLAUDE.md`. Create the integration branch named in the epic from
> `main`. For each child issue in order: spawn one fresh implementer subagent with the child
> issue as its only scope; when it reports done, spawn one reviewer subagent that re-runs the
> gates listed in the epic and reviews the diff against the docs; fix rounds are capped at 3 per
> child; when green, open a PR from the child branch into the integration branch, squash-merge
> it, and set the child issue to Done on the project board. If a child is still red after 3 fix
> rounds, stop the epic: leave the branch and PR as they are, comment on the epic naming the
> failing child and the last error, and go idle. Never merge into `main`. When every child is
> merged, run the final QA child exactly as written (it files issues, it does not fix), then
> open one PR from the integration branch into `main` whose description summarises every child,
> the QA report and the issues filed, and comment on the epic with the PR link. Do not ask
> questions; every decision is in the epic and the docs. If something is genuinely undecidable,
> choose the option that touches less and record it in the PR description under "Assumptions".

### In the morning

Read the epic's last comment. If it names a failing child, the branch and its PR are as the
reviewer left them: fix or re-scope, then resume from that child. Otherwise review the one PR
into `main`, its QA report and the issues it filed, check the change by hand on the platforms
the QA did not cover, and merge.
