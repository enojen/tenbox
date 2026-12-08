---
name: handoff
description: Hand a Tenbox lane over to the next lane session, so that it continues from tenbox lane start alone. Use in a lane session when the context gets full, when the user asks for a handoff, or before the session ends with work left.
allowed-tools: Bash(tenbox handoff *)
---

# Handoff

A handoff is what this lane session writes for the session that continues the lane. The next
session reads only the lane (its phases and tasks) and this handoff: nothing of your context.

1. **End the small step you are in.** Finish it, or do not start it: never leave a half edit,
   a task that is half added, or a phase that is half planned. When a step cannot end now,
   write it in `next` with what is done of it.
2. **Write the handoff in plain words**, for a new teammate who knows the lane but not this
   session:
   - `summary`: what this session did, and why.
   - `next`: the first thing the next session does, as a step it can start with at once.
   - `traps`: what cost you time or can break the work, with the reason; one per `--trap`.
   - `open_questions`: what only the user can decide; one per `--question`.
3. **Send it**, in the lane dir:
   `tenbox handoff --summary S --next N [--trap T]... [--question Q]...`.
   It needs no lane id: the lane dir names the lane and its organization.
4. **Tell the user** in plain words what you did and what the handoff says comes next. Then
   give the command that continues: `tenbox lane start <lane>`. Say that this session must end
   first, because `tenbox lane start` keeps a lane session that runs (it answers `exists`).
