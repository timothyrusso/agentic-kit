# 0003: Lessons have their own log

- **Status:** Accepted
- **Date:** 2026-12-29

## Context

Mistakes need a place that agents read before they work. Two options were rejected:

- Putting them in `docs/adr/`. A decision record is kept forever, while a lesson is deleted once a
  check covers it, and mixing them makes the decision log long.
- Linking lessons to file patterns, for now. A wrong pattern hides a lesson without anyone noticing.

## Decision

- A mistake approved by the human goes to the first place that fits: decision record, lint rule, unit
  test, end-to-end test, lesson.
- Lessons live in `docs/lessons/`, one file each, with an index grouped by area.
- An agent proposes and never writes one on its own.
- A lesson is deleted when a lint rule or a test covers it.

## Consequences

- There is a second index to read and check.
- The human has to answer the proposals of each run.
