# @timothyrusso/config-presets

Everything an Expo app copies or extends to join the kit: Biome, commitlint, lefthook, tsconfig,
Jest and CI presets, the `kit.config.json` loader, the check scripts and an `init` command that
wires them all into an app.

## Init

At the root of an Expo app (for example a fresh `npx create-expo-app --template blank-typescript`):

```sh
npx @timothyrusso/config-presets init          # asks a few questions
npx @timothyrusso/config-presets init --yes    # takes the defaults, for agents and CI
npm run check
```

`init` writes `kit.config.json` and the config files, merges `package.json`, `tsconfig.json` and
`.claude/settings.json`, then installs the tools (`npm install`), `jest-expo` with `jest` and
`@types/jest` at the app's SDK versions (`npx expo install --dev`), formats what it wrote and
installs the git hooks. Nothing the app already has is overwritten without `--force`; a rival
config (say `eslint.config.js`) is kept and reported.

| Flag | Default |
| --- | --- |
| `--yes`, `-y` | ask (the defaults are also used when stdin is not a terminal) |
| `--project-name <name>` | `package.json` `name` |
| `--features-root <features\|src/features>` | `src/features` when `src/app` exists, else `features` |
| `--app-root <dir>` | `src/app` when it exists, else `app` |
| `--i18n <catalog folder\|none>` | `none` |
| `--languages <en,it>` | `en` (the first is the reference) |
| `--dashes <forbid\|allow>` | `forbid` |
| `--force` | keep what exists |
| `--no-install` | install, format and install the hooks |

On create-expo-app's untouched blank entry, `init` also rewrites `index.ts` to import `App` through
the `@/` alias without plain comments, and replaces em and en dashes in the root Markdown files
(the template's `AGENTS.md` has some), so `npm run check` passes on day one.

### What it writes

| File | Content |
| --- | --- |
| `kit.config.json` | the answers, validated against the schema |
| `biome.json` | `extends: ["@timothyrusso/config-presets/biome"]` |
| `commitlint.config.cjs` | `extends: ['@timothyrusso/config-presets/commitlint']` |
| `lefthook.yml` | copy of [`lefthook.yml`](lefthook.yml) |
| `eslint.config.mjs` | `arch.configs.recommended(loadKitConfig())` from `@timothyrusso/eslint-plugin-arch` |
| `.dependency-cruiser.mjs` | `createDependencyCruiserConfig(loadKitConfig())` from `@timothyrusso/arch-rules` |
| `jest.config.cjs` | `require('@timothyrusso/config-presets/jest')` |
| `.github/workflows/pr-checks.yml` | copy of [`github/pr-checks.yml`](github/pr-checks.yml) |
| `.github/ISSUE_TEMPLATE/feature.yml`, `config.yml` | the Feature issue template the agents parse, synced from the plugin's `templates/ISSUE_TEMPLATE/` |
| `docs/adr/README.md` | the decision log index with an empty table, copy of [`templates/adr-index.template.md`](templates/adr-index.template.md) |
| `docs/lessons/README.md` | the lessons log index with no lesson yet, copy of [`templates/lessons-index.template.md`](templates/lessons-index.template.md) |
| `.nvmrc` | `22` |
| `tsconfig.json` | `extends` the preset, plus the `@/*` path for Metro and Jest |
| `.claude/settings.json` | the deny list, the `agent-device` allow and the kit's marketplace, merged |
| `package.json` | the scripts below, `prepare: lefthook install` and the tools |

The ESLint and dependency-cruiser files are templates that import the sibling packages by name,
so this package depends on neither at runtime (they are optional peers).

### Scripts

```text
lint               biome check . && eslint .
typecheck          tsc --noEmit
check:text         config-presets check-text
check:arch         config-presets check-deps
check:i18n         config-presets check-i18n
check:unused-keys  config-presets check-unused-keys
check:hooks        config-presets check-hooks
check:adr          config-presets check-adr
check:lessons      config-presets check-lessons
test               jest --passWithNoTests
test:coverage      jest --coverage --passWithNoTests
check:ci           lint, typecheck and every check:* above except check:arch
check              check:ci, check:arch and test
```

`check` is the one to run locally. `check:ci` is for `pr-checks.yml`, which runs `check:arch` in a step
of its own and jest as `test:coverage`, so each runs once. An app's own gate goes in `check:ci`:
`check` and CI both pick it up.

The catalog checks print `SKIP` until `kit.config.json` has an `i18n` section, `check:arch` passes
with a note until `featuresRoot` or `appRoot` exists, `check:adr` while there is no `docs/adr/`, and
`check:lessons` while there is no `docs/lessons/`, so no script needs editing as the app grows.

## Presets

| Import | What |
| --- | --- |
| `@timothyrusso/config-presets/biome` | Biome base: formatting, the recommended rules, `noConsole`, `noExplicitAny`, native and build folders ignored, `package.json` expanded as npm writes it |
| `@timothyrusso/config-presets/commitlint` | `type(issue): message`; types `feat fix chore docs refactor test ci perf build`; the scope must be the issue number |
| `@timothyrusso/config-presets/tsconfig/expo.json` | `expo/tsconfig.base` plus `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `noUnusedLocals`, `noUnusedParameters`, `verbatimModuleSyntax` and `@/*` |
| `@timothyrusso/config-presets/jest` | `preset: 'jest-expo'`, `@/` mapped to the app root, tests in `__tests__/**/*.test.*` |
| `lefthook.yml` | pre-commit, one at a time on staged files: Biome check and format (restaged), then ESLint, then the dash check; commit-msg: commitlint, the issue-number check and the dash check |
| `github/pr-checks.yml` | ubuntu: `npm ci`, commitlint over the PR's commits, the architecture check, `npm run check:ci`, `npm run test:coverage`, `npx expo export --platform ios`; a separate job, the only one with a write permission, keeps one marker comment with the violations on the PR; another blocks [vulnerable packages](#the-dependency-review); macOS: a path-filtered simulator build template for native and watch targets |

An app that already has these files moves to a newer version by hand: see "Re-syncing the CI and
lefthook presets" in the kit's `MIGRATION_GUIDE.md`.

### The dependency review

The `dependency-review` job of `pr-checks.yml` runs
[`actions/dependency-review-action`](https://github.com/actions/dependency-review-action) on every pull
request. It fails when the pull request adds a package, or a version of one, with a known vulnerability of
`high` or `critical` severity, whether a runtime or a development dependency, direct or not. It reads the
change through GitHub's API: it installs nothing and needs only `contents: read`. It does not check licenses.

A vulnerable version that is already on the base branch does not fail a pull request: Dependabot alerts
cover those. Moving from one vulnerable version to another does fail, because the new version is added.

**When it fails**, open the run's summary: it lists every vulnerable package with its advisory, while the
log may name only the first. Then, in this order:

1. Update the package, or the parent that brings it in (`npm ls <package>` shows which), to a version
   without the vulnerability.
2. Only when no version of the parent accepts a fixed one, force it with an
   [`overrides`](https://docs.npmjs.com/cli/configuring-npm/package-json#overrides) entry in `package.json`.
   JSON has no comments, so write the reason in the commit message, and remove the entry once the parent
   is fixed.
3. As a last resort, when no fixed version exists and a human has agreed, allow that one advisory by its
   GHSA id, with the reason next to it. Never raise `fail-on-severity` or drop a scope instead.

   ```yaml
        with:
          # NOTE: no fixed version yet, and the app never parses untrusted input with it.
          allow-ghsas: GHSA-xxxx-xxxx-xxxx
   ```

**What the repository needs:** the dependency graph turned on. A public repository needs nothing more; a
private one must also belong to an organization with GitHub Code Security or GitHub Advanced Security,
which are paid ([GitHub's documentation](https://docs.github.com/en/code-security/concepts/supply-chain-security/dependency-review)).
Without them the job fails on every pull request, so such an app removes it from its copy of the workflow.

TypeScript: the tools support TypeScript 5.9 and 6.x. dependency-cruiser 18 does not support
TypeScript 7, so `init` adds `typescript ~5.9.3` when the app has none and warns on 7.

## Checks

Each reads `kit.config.json` (nearest one above the working directory) and exits non-zero on a
problem.

- `check-text [files]`: no em or en dash in any file the repository tracks or would track (code,
  Markdown, JSON, YAML, Swift, ...), when `lint.dashes` is `forbid`. ESLint's `no-dashes` covers
  JavaScript and TypeScript only; this covers the rest. `--message <file>` checks a commit
  message; `--fix` replaces the dashes with hyphens.
- `check-i18n`: every key in every language of `i18n.languages`, plural pairs (`_one`, `_other`)
  complete, `{placeholder}` slots matching the first language, and no plain prose typed into JSX.
  Catalogs are `<catalogPath>/<language>.ts` (or `.js`, `.json`) exporting the catalog as the
  language code or as the default export.
- `check-unused-keys`: every key of the first language is read somewhere, as a quoted string, in
  `appRoot`, `featuresRoot` or `src`.
- `check-hooks`: no `useMemo` or `useCallback` calling `t()` without depending on it, no memoised
  component calling `tr()` instead of `useT()`.
- `check-deps [--config <file>]`: runs the app's dependency-cruiser over `featuresRoot` and
  `appRoot` with the generated architecture rules.
- `check-adr`: the decision log in `docs/adr/`. Every record is `NNNN-*.md` with a unique number, a
  matching `# NNNN:` title, its `Status` and `Date` lines and its three sections; the index
  `README.md` has a row per record with the same status; and a superseded record and the one that
  replaces it name each other. The formats are in the kit's `AGENTIC_WORKFLOW.md` ("Decision log").
- `check-lessons`: the lessons log in `docs/lessons/`. Every lesson is `short-title.md` with a title, its
  `Area` (from a closed list), `Added` and `Found in` lines and its three sections with text; the index
  `README.md` has one row per lesson, under the heading of its area and with the same `Found in`. The
  formats are in the kit's `AGENTIC_WORKFLOW.md` ("Lessons").

## Loader

```ts
import { loadKitConfig } from '@timothyrusso/config-presets';

const config = loadKitConfig(); // nearest kit.config.json, schema defaults applied
```

It throws `KitConfigError` listing every problem at once. The schema ships as
`@timothyrusso/config-presets/kit.config.schema.json`.
