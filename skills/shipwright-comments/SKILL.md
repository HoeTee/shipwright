---
name: shipwright-comments
description: "Clean up bad comments; turn constraint comments into types, tests, or lint. Use for: before review. Do not use for: writing docs, which is write."
---

# shipwright-comments

When to use: before review, to remove narrating comments, commented-out dead code, and evasions where a comment stands in for structure.
When not to use: docs for people use shipwright-write. This skill does not widen feature scope.

## Procedure

1. Scope is the files or diff the caller gave. Without one, use the current diff against the baseline, including the working tree.
2. Dispatch one independent worker with the full text of `references/comment-sicko.md` as its prompt, plus the scope. Steps and rejection rules are in `references/procedure.md`. Codex uses a subagent or cloud agent, Claude Code uses the Agent tool, OpenCode uses task with subagent type general. Without subagents, do a separate pass yourself with that prompt and say so.
3. Check its report. Reject it when it changes product logic, goes out of scope, deletes comments that guard an exception, or writes a wrong MUST KILL. For a vague `IMPORTANT` or `do not remove`, read **shipwright-how** or **shipwright-why** first. Rerun a rejected report once, naming the reason.
4. For accepted small issues, delete dead code, remove unused parameters, or switch to the real API directly. When the shape must change, have shipwright-architect produce only a sketch, then make the smallest root-cause change within scope. Principles fix-root-causes (`../../references/principles/fix-root-causes.md`) and redesign-from-first-principles (`../../references/principles/redesign-from-first-principles.md`) only guide intent; they do not authorize widening scope. See principles (`../../references/principles/README.md`).
5. When a constraint comment can become a type, test, or lint, propose the cheapest option within the existing grant. Keep a valid constraint until its replacement is authorized, implemented, and verified. If the replacement is declined or remains unverified, retain the comment and report the gap. Delete a stale or redundant comment only with evidence. Uncertain constraints remain pending investigation; unattended work does not invent agreement. Example: a declined lint replacement leaves the verified constraint comment in place.
6. Report the number of deletions, restored comments, REVIEW keep items, reruns, sketches, changes made, and constraints still open.

## Stop

Stop once comments are cleaned. No feature review here, and no PR.
