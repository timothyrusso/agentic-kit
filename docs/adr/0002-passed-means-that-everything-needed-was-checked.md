# 0002: PASSED means that everything needed was checked

- **Status:** Accepted
- **Date:** 2026-12-28

## Context

A run was `PASSED` when no finding was open, even when nobody had looked. For a run where the human
turns off QA or review with a flag, two results were considered: `PASSED`, because the human chose
it, and `INCOMPLETE`. `PASSED` was rejected, because it would say "all good" about something nobody
tried.

## Decision

- The pipeline has three results: `PASSED`, `INCOMPLETE` and `NOT PASSED`.
- Missing evidence is never a pass.
- A run with QA or review turned off is at most `INCOMPLETE`.
- An issue with nothing to test at runtime can be `PASSED`.
- A finding that the vetter refuted is not a problem, but a criterion whose `FAIL` was refuted still
  needs a `PASS` to count as checked.

## Consequences

- `INCOMPLETE` is not an error and does not stop a human from merging.
- Anything that acts on a green run must look for `PASSED` only.
