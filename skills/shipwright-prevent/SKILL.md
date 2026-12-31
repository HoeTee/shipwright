---
name: shipwright-prevent
description: "When the same class of error appears twice, change the structure so it cannot happen again. Use for: the same class of problem being corrected repeatedly. Do not use for: one-off bugs, which use fix."
---

# shipwright-prevent

When to use: the same class of error has appeared at least twice, or you corrected the same error yet again.
When not to use: one-off defects go to shipwright-fix. Drafting the repo's `AGENTS.md`, `CLAUDE.md`, `REVIEW.md` goes to shipwright-rules. Distilling skill changes from a conversation goes to shipwright-reflect; writing skills goes to shipwright-skillsmith.

This skill changes repo structure so the next person, who only opens nearby files, cannot make the mistake again. It does not rewrite the whole architecture.

## Steps

1. Read recent commits, reverts, review comments, agent instruction files, and comments explaining workarounds. Sort errors into classes. A class needs two occurrences to count.
2. Pick the highest layer that works, from high to low: architecture, types, lint or CI, behavior tests, docs. Docs are only for things that need judgment. See Make the mistake impossible (`references/correct.md`).
3. **Zero Bad Examples (Clean-Slate Enforcement)**: when fixing a recurring defect class or anti-pattern, search the entire impact scope for sibling bad examples, remove or migrate every confirmed instance in the same pass, and add a mechanical lint, type, fuzz, or CI check. Agents mimic nearby code; leaving old bad examples guarantees recurrence. The full rule text is in Repeated defect class (`references/repeated-class.md`).
4. Fix the most common class now, one commit per class. A new check must fail on the real old error or an equivalent bad input and pass after the fix. Local and CI run the same command. **CI Coverage Parity Self-Check (Anti-Hollow-CI)**: every repository guardrail/CI check MUST verify that every active source directory modified in `git diff` is actually executed by at least one real check in CI; failing to cover a touched active directory MUST fail the guardrail script. For a check behind an opt-in switch, prove that the switch is enabled in the configuration the normal workflow uses and that the workflow runs the check; a replay with the switch forced on does not count as activation proof. If the check is inactive or lacks activation proof, record it as pending, not shipped.
5. Exceptions are written on the offending line: reason, expiry date, and human approval.
6. Keep a rule table in the agent instruction file, with English headers `Rule` and `Enforcement`. Run `scripts/check_rule_table.ts`. Rows held only by docs, comments, or reminders make the script fail.
7. When you correct again, fix this occurrence first, then add the rule. A rule already written but without enforcement is a recurrence: raise it to a higher layer in the same change. When a class of error has become impossible, delete its rule.

The principle encode-lessons-in-structure (`../../references/principles/encode-lessons-in-structure.md`) is in the shared directory, see principles (`../../references/principles/README.md`). When structure can stop it, keep only the structure; do not add a reminder paragraph too.

## Reply

For each class write: evidence, the chosen layer, and why a higher layer cannot do it.

## Platforms

Codex, Claude Code, and OpenCode use the same ladder. Wire checks into the lint, type, or test commands the repo already runs.
