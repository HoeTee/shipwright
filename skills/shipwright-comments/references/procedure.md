<!-- Host note: Codex, Claude Code, and OpenCode follow this procedure. Spawn a separate worker when the host has subagents. Models come from shipwright-setup. Verify on the product's real interface. -->

---
name: No Comments
description: >-
  Use when spawning Comment Sicko (or equivalent) to find bad comments, fix
  accepted findings, and offer encodings for claimed constraints (/no-comments).
---
# No comments

Spawn Comment Sicko. Act on accepted findings.

Defer to Comment Sicko's fresh perspective.

## Scope

Use the caller's files or diff. Otherwise use the current diff against the base branch, default `main`, including the working tree.

## Steps

1. Spawn a separate worker whose prompt is `comment-sicko.md` verbatim, then the scope. Codex uses a subagent or cloud agent, Claude Code uses the Agent tool, OpenCode uses task with subagent type general. Use the model recorded for this role. Do not restate the prompt. If the host has no subagent, run that prompt yourself in a fresh pass and say so.
2. Inspect its report and diff. Reject application-code edits, scope escapes, exception-protected deletions, and unsupported `MUST KILL` reasons. Audit scoped suppressions and investigate claimed constraints with nearby code and `/how` or `/why`. A valid constraint stays until an authorized replacement is implemented and verified. An uncertain constraint stays pending investigation; only a proven stale or redundant comment can be removed without replacement. Rerun one rejected report with the reason, then retain unresolved items and proceed with accepted findings.
3. Fix trivial accepted flags directly by deleting a dead path, dropping a parameter, or using the real API. If any fix needs a shape, run `/architect` once for the accepted set and surrounding code. Stop at the sketch. Architect shapes. Step 4 implements.
4. Implement the smallest root-cause fix in scope. Remove every named workaround. If the root cause is out of scope, land the smallest in-scope fix and report the rest open. The **principle-fix-root-causes** and **principle-redesign-from-first-principles** skills guide intent only. Neither authorizes widening the fence nor fixing instances outside it. Never bolt on symptom guards.
5. For constraint comments, offer the cheapest in-scope type, runtime, test, or lint. Reuse existing authorization; if more scope is needed, propose it. Encode and verify before deleting the corresponding valid comment. If declined, unverified, or uncertain, retain the comment and report the open constraint. Example: rejection of a proposed test does not authorize deleting its constraint comment.
6. Report the deletion count, restored comments, `REVIEW` keeps, reruns, architect sketch, fixes, encoding offers, encodings, unenforced constraints, and other open work.
