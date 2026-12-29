# Decision log

The decisions that shape this repository, one file each: what was decided, why, and what was rejected.
Add a record when a decision changes the design, a convention or a trade-off; scope and product tuning stay in the issue.

| # | Decision | Date | Status |
| --- | --- | --- | --- |
| [0001](0001-records-come-from-grilling.md) | A record is written only for a decision settled with the human during grilling | 2026-12-17 | Accepted |
| [0002](0002-passed-means-that-everything-needed-was-checked.md) | PASSED means that everything needed was checked | 2026-12-28 | Accepted |
| [0003](0003-lessons-have-their-own-log.md) | An approved mistake goes to the first place that fits; lessons live in `docs/lessons/` | 2026-12-29 | Accepted |

## How to add a decision

1. Create `NNNN-short-title.md` here with the next free number, in the format of
   [AGENTIC_WORKFLOW.md](../../AGENTIC_WORKFLOW.md#decision-log).
2. Never renumber or delete a record.
3. When it replaces an older record, even in part, restate the whole decision, name the old one in
   `Supersedes`, and set the old one's status to `Superseded by NNNN`, in its file and in its row.
4. Add the index row in the same change, then run `npm run check:adr`.
