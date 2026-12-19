# Decision log

The decisions that shape this repository, one file each: what was decided, why, and what was rejected.
Add a record when a decision changes the design, a convention or a trade-off; scope and product tuning stay in the issue.

| # | Decision | Date | Status |
| --- | --- | --- | --- |
| [0001](0001-agentic-kit-architecture.md) | The app follows the agentic-kit architecture; its own deltas live in `docs/ARCHITECTURE.md` and win on conflict | 2026-12-17 | Accepted |

## How to add a decision

1. Create `NNNN-short-title.md` here with the next free number, in the format of the kit's
   `AGENTIC_WORKFLOW.md` ("Decision log").
2. Never renumber or delete a record.
3. When it replaces an older record, even in part, restate the whole decision, name the old one in
   `Supersedes`, and set the old one's status to `Superseded by NNNN`, in its file and in its row.
4. Add the index row in the same change, then run `npm run check:adr`.
