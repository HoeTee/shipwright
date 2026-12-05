---
name: shipwright-security
description: "Security: boundary validation, permissions, injection, secret handling (mask secrets in screenshots too). Use for: user input, permissions, secrets. Do not use for: process questions, which go to the stage skills."
---

# shipwright-security

When to use: the change or review involves user input, permissions, injection, secrets, uploads, cookies, CORS, or Ponytail's Risk (including data loss).
When not to use: how the process moves forward belongs to the matching stage skill. Correctness and load behavior go to shipwright-bugs.

This skill only supplies knowledge. It does not route, change code, or write plans.

## Rules

1. Report only problems with code evidence. The pattern, production impact, and fix go in the finding.
2. Security findings describe a safer API or validation boundary. No runnable demo strings, no step-by-step misuse instructions. Plans stop at code, config, and tests.
3. For secrets write only `file:line` and type. The fix includes rotation, not just deletion from the file. A committed secret is treated as already leaked.
4. Secret values and personal data never appear in screenshots, evidence, plans, or replies. Mask before uploading.
5. Validation sits at the system boundary (principle boundary-discipline (`../../references/principles/boundary-discipline.md`)). Inside the boundary, trust already-validated types.
6. `shortcut:` or the old `ponytail:` cannot exempt security, data integrity, or project requirements. While a capacity ceiling still holds, keep that decision and report the security problem separately.
7. Dependency audits run read-only and report only critical / high that affect reachable runtime code or the build-and-release path. Filter with `scripts/filter_advisories.py`; do not install packages or pull exploit details.

The principle texts live in the shared directory, see principles (`../../references/principles/README.md`). They are not repeated here.

## Stage checks

### Stage 0 — Understand

Read trade-offs already recorded in ADRs and decision docs. When docs and code disagree, report decision drift. Docs cannot be used to suppress drift.

### Stage 1 — Discover

Check per Security checks (`references/security-checks.md`) and Risk (`references/risk.md`). Guesses without a code location do not enter the findings table. Standard platform conventions (e.g. proxy environment variables, local dev tools calling the configured package manager) are not findings in themselves.

### Stage 2 — Plan

Put validation at the boundary: parse external data, check identity and ownership, limit upload type and size. Secret fixes in a plan state rotation and a safer config source.

### Stage 3 — Build

Validation at trust boundaries, error handling that prevents data loss, and security-related branches are not deleted for leanness. shipwright-lean's never-cut list applies here. When moving or merging code, existing validation and error handling move with it.

### Stage 4 — Review

Security is the second priority after correctness. Check user input, permissions, secrets, write order, and transactions. High-risk or contested designs need, as knowledge, an adversary proving problems with run results (the shipwright-interrogate case).

### Stage 5 — Pull request

Security items enter the human final-review packet and are seen by a human. When triaging bot comments, do not auto-dismiss security comments because the description already has screenshots.

### Stage 6 — After merge

When the same class of security error appears twice, lock it down with types, lint, or a build failure (shipwright-prevent). Only adding a reminder to the notes is not done.

## Read next

- Security checks (`references/security-checks.md`): full text of category 2.
- Risk (`references/risk.md`): Ponytail Risk, and the rule that comments cannot exempt security.
