# 0001: Follow the agentic-kit architecture

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

The app is written largely by agents, which need one architecture they can read at run start and
that tools can check. Three options were considered:

- An architecture written for this app alone. Rejected: its rules would have to be documented,
  linted and kept current here, and the kit's agents would not know them.
- A copy of the kit docs in this repository. Rejected: a copy drifts from the rules the installed
  packages enforce.
- The agentic-kit architecture as it ships, with a short file for what this app does differently.
  Chosen: the docs, the lint rules and the agents come at one version, and the differences are in
  one place.

## Decision

- This app follows the agentic-kit architecture. The kit docs (`ARCHITECTURE.md`,
  `ERROR_HANDLING.md`, `EFFECT_PRIMER.md`, `TESTING.md`) are the authority.
- The app's own deltas live in `docs/ARCHITECTURE.md` and win on conflict.

## Consequences

- A kit upgrade can change the rules this app is checked against.
- A difference from the kit that is not written in `docs/ARCHITECTURE.md` is a defect, not a
  convention.
