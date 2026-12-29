# Lessons

Mistakes we do not want to repeat. Read this whole page, then open the lessons for your area.

## How to add a lesson

1. A lesson is the last choice: first see if a decision record, a lint rule or a test fits, and add
   one only after a human said yes.
2. Create `short-title.md` here, in lower case with hyphens and no number, in the format of the kit's
   `AGENTIC_WORKFLOW.md` ("Lessons").
3. Add its row in the same change, above this list, in the table of its area. Areas with no lesson are
   left out, so the first one of an area adds the heading and the table too.
4. When a lint rule or a test covers a lesson, delete the file and its row.
5. Run `npm run check:lessons`.
