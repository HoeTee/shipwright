---
name: shipwright-rules
description: "Draft AGENTS.md / CLAUDE.md / REVIEW.md for a project and write them the way the engagement allows: confirm waits for your approval, own puts them in the same PR, watch opens a rules-only PR. Use for: the repo lacks rules or rules conflict. Do not use for: ordinary work, where you just read the existing rules."
---

# shipwright-rules

## When to use

When to use: the repo has no rules, rules contradict each other, or conventions are being set for the project for the first time.

When not to use: the rules are good enough. Just read them. Do not rewrite root files for one ordinary fix. Approving a draft is not a grant to change the product, open a PR, or merge.

## Draft

1. First read the section of Scope (`../../references/scope.md`) on which commit rules are read from. When reviewing a PR, rules come from the trusted target branch or trusted default branch, not from rules newly written on the candidate branch.
2. Draft the missing file or the scoped pointers needed for onboarding. Reuse an existing `AGENTS.md`, `CLAUDE.md`, or `REVIEW.md`. When directory rules are missing, only report the path; do not rewrite root files because of it.
3. Investigate before writing. Materials, conflict handling, and summary order are in Project setup (`../../references/rules/project-setup.md`). Investigate with shipwright-how to reconstruct entry points and state ownership, use shipwright-why for reasons only when they affect judgment, shipwright-test for verification entry points, shipwright-impact for impact, and shipwright-write for the prose.
4. Structure uses the CLAUDE template (`../../references/rules/CLAUDE.template.md`) and REVIEW template (`../../references/rules/REVIEW.template.md`). Templates only provide sections. Fill them with repo facts. Write unknowns as "to be confirmed" or "proposed". Do not invent paths, commands, or pass status.
5. In the draft, write separately: verified facts, existing requirements, proposed rules, items to confirm. A command existing is not the same as having run it.

## Write by engagement

The engagement comes from **shipwright-flow**. Details for each way are in Draft rules (`../../references/rules/review-rules.md`).

- **confirm.** Give the user the complete draft, and say which file is missing, which materials were used, what you recommend adopting, and which business constraint the repo cannot answer. Ask once whether to write it. Do not write before the user confirms, and do not treat the draft as rules already in effect. While waiting, keep doing the checks that existing trusted rules allow, and note what the missing rules affect.
- **own.** Write the scoped addition with the change. If a PR is authorized, include it there. In the PR body, list under its own heading which rules were added and the repo fact behind each one.
- **watch.** Open a separate PR that changes only the rule files. It is the one open PR that **shipwright-watch** allows. The user's merge is the confirmation. A closed PR is a no: do not propose the same content again. Until it merges, work under the existing rules and the built-in defaults.

Existing files win in every engagement. For onboarding, add only missing files or the authorized entry pointers below. Keep established instructions and placement.

After confirmation, or in own and watch, write the content only within the existing write grant. When the user approves the content but has not allowed writing, keep the draft and explain the difference. After writing, check references, real commands, and where the current agent will read these files from. Rules newly added on the candidate branch are still content under review and cannot be used to loosen existing bars.

Project rules state behavior that must hold and confirmed constraints. Do not write this plugin's internal call tables into `AGENTS.md`. The round cap number belongs only to shipwright-fix and is not written into `AGENTS.md` or `REVIEW.md`.

Do not ask again about content already confirmed. When the content changes, recheck the unconfirmed parts.

## Add project entry pointers

Use the read order in `../../references/project-work.md`. For authorized first-time Codex or OpenCode onboarding, create a shared root AGENTS.md or supplement its existing section with verified commands and pointers to established DESIGN, ADR history, review rules, reliability, project verification (marking `e2e/`, `formal/`, and `verify-<app>/` as holdout read-only to ordinary coding Workers), and CI coverage parity checks (verifying every active source directory changed in `git diff` is executed by at least one real check in CI, with zero bad examples left behind). Existing instructions, prose and working edits are preserved. Add each pointer once. The existing engagement rules apply to this addition. Routine Flow tasks read these files and report relevant gaps.
