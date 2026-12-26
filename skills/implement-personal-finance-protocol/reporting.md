# Step 5: The implementation report

The protocol changes based on what implementers find. Draft `plan/implementation-report.md` for the engineer to review
and file as an "Implementation report" issue at https://github.com/SafeRate/personal-finance-protocol/issues/new/choose. The issue form asks for the same headings
as the template below, so the engineer can paste each part.

**You don't file it.** The engineer decides what to share. Leave out anything confidential: no customer data, no
secrets, no internal hostnames, no vendor contracts or rate sheets. Name the company only if the engineer says so.

## Template: `plan/implementation-report.md`

```markdown
# Implementation report

## Role
<provider: lender | broker | wholesale lender | bank | credit union | carrier | agency; self-hosted or managed host>

## Capabilities and records
<capabilities in the manifest; record kinds published; schema v0.103, capability version 2026-11-18>

## What passed in the checker
<file checks: each kind of file and its result. Live check: paste the summary line and every check that didn't pass,
with the reason. Say what was skipped and is therefore not verified. Then the checklist: how many items in scope were
done, not applicable, and open, with the open ones by id.>

## What was hard
<from plan/feedback.md: each Gap, Unclear, Contradiction and Hard entry, with the spec section or checklist id. End
with anything that worked well and should stay as it is.>

## Feedback on the kit
<each Kit entry from plan/feedback.md>
```
