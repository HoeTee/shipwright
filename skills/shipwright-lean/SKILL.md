---
name: shipwright-lean
description: "Lean: smallest complete change, nothing unrequested, the shortcut: convention. Use for: writing any code (on by default). Do not use for: turned off when you say stop lean."
---

# shipwright-lean

When to use: writing code. On by default at level full, until you say `stop lean`, `stop ponytail`, or `normal mode`.
When not to use: after you say stop. Read-only understanding, audits, and reviews may read this skill's checklists, but do not change code because of them.

This skill is knowledge about how to write. It does not decide stages, merge, or replace a review report.

## Rules

1. Do the job with the smallest complete change. Name unrequested features, options, and flexibility, then skip them.
2. Take the first approach on the six-step ladder that fully works: don't do it, already in the repo, standard library or platform, an installed dependency, a one-liner readable at a glance, otherwise the least code. See Smallest complete change (`references/smallest-change.md`).
3. Be lazy in the approach, not in the change itself. Callers, tests, and fixtures it breaks are finished in the same change.
4. These are never cut to be shorter: validation at trust boundaries, error handling that prevents data loss, security, accessibility, on-device calibration, and anything you explicitly asked for.
5. A shortcut with a known ceiling is written `shortcut: <ceiling>, <when-to-upgrade>`. `ponytail:` in old code counts the same. A ceiling that still holds is a decision, not a finding; when actual load already exceeds the ceiling, report the concrete consequence. A comment cannot exempt security, data integrity, or project requirements.
6. The level stays until you change it: `lean lite`, `lean full`, `lean ultra` (the old forms `ponytail lite|full|ultra` still work). When handing to an independent worker, write these rules into the brief.

The principle laziness-protocol (`../../references/principles/laziness-protocol.md`) is in the shared directory, see principles (`../../references/principles/README.md`). The ladder in this skill is authoritative.

## Stage checks

### Stage 0 — Understand

Read-only. Lean does not change how things are written here. First see clearly the callers, tests, fixtures, config, and exports the change must reach.

### Stage 1 — Discover

In a quick audit, list deletable dead code, options nobody sets, abstractions with one implementation, and near-copies that must change together. Checklist in Lean checks (`references/lean-checks.md`). A `shortcut:` with a ceiling goes to shipwright-debt first and is not double-counted as a defect.

### Stage 2 — Plan

Write what is not done this time under out of scope, each with a one-line reason.

### Stage 3 — Build

Default full. lite does what was asked first and writes a smaller approach in one line for you to choose. ultra objects to ungrounded parts before starting. New nontrivial logic leaves a small test or self-check. When moving code, validation and error handling move with it.

### Stage 4 — Review

Look through the "one change" checklist in Lean checks (`references/lean-checks.md`). Split by responsibility, not by line count. Lean suggestions with no actual defect are marked non-blocking suggestions.

### Stage 5 — Pull request

Rework keeps to the smallest complete change: add the callers and tests this change must reach; do not use rework to add unrequested layers.

### Stage 6 — After merge

shipwright-debt collects `shortcut:` into a ledger. Markers with no upgrade condition rot silently and are marked `no-trigger` in the ledger.

## Read next

- Smallest complete change (`references/smallest-change.md`): the six-step ladder, never cut, the three levels of behavior.
- Lean checks (`references/lean-checks.md`): the change and whole-repo lean checklists, and the shortcut rules.
