# 0001: Records come from grilling

- **Status:** Accepted
- **Date:** 2026-12-17

## Context

The decision log exists so that the next agent knows a choice was deliberate. Agents do most of the
work in this repository and in the apps on the kit, often unattended, so the log needs a rule for
who may write in it. Two options were considered:

- Any agent writes a record when it makes a choice. Rejected because of volume: a log that agents
  fill freely turns into a list of tuning notes nobody reads, and a record nobody agreed to would
  bind the next agent.
- Only decisions settled with the human during grilling become records. Chosen: each record has been
  questioned and agreed by a person, and the log stays short enough to read before a design change.

## Decision

- A record is written only for a decision settled with the human during grilling.
- An agent working unattended may propose a decision in its report. It never writes a record on its
  own.

## Consequences

- A decision an agent takes unattended is not in the log until a human settles it.
- The human has to read the proposals in a run's report, or they are lost.
