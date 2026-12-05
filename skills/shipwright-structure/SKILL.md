---
name: shipwright-structure
description: "Architecture and tech debt: module depth, layering, duplication, deletion. Use for: refactors, new modules, tech debt. Do not use for: concrete design moves, which is architect."
---

# shipwright-structure

When to use: refactors, new modules, layering, duplicate implementations, dead code, tech debt.
When not to use: concrete design moves (write the caller first, at least two approaches, synthesize one design) go to shipwright-architect. The deliberate `shortcut:` ledger goes to shipwright-debt.

This skill only provides knowledge. It does not route, change code, or write plans.

## Rules

1. First look at how many layers the reader must cross and how much hidden state they must remember (principle minimize-reader-load (`../../references/principles/minimize-reader-load.md`)). Line counts and cyclomatic complexity are only proxies.
2. Settle the data shape first, then write logic (principles foundational-thinking (`../../references/principles/foundational-thinking.md`), model-the-domain (`../../references/principles/model-the-domain.md`)). Illegal states cannot be written with the types (principle type-system-discipline (`../../references/principles/type-system-discipline.md`)).
3. Delete before adding (principle subtract-before-you-add (`../../references/principles/subtract-before-you-add.md`)). Rethink a new requirement as if it had been there from the start, then deliver in small verifiable steps (principle redesign-from-first-principles (`../../references/principles/redesign-from-first-principles.md`)).
4. When replacing an internal API, migrate callers first, then delete the old API in the same change (principle migrate-callers-then-delete-legacy-api (`../../references/principles/migrate-callers-then-delete-legacy-api.md`)). Applies only with no external compatibility burden.
5. Validation and parsing live at the boundary; do not re-export transport types (principle boundary-discipline (`../../references/principles/boundary-discipline.md`)).
6. One writer per state, one way to do each task. Importing internals from outside the module makes the build fail.

The principle texts are in the shared directory: see principles (`../../references/principles/README.md`). Not repeated here.

## Stage checks

### Stage 0 — Understand

Look up the design rationale and the constraints at the time. When the rationale is unclear, first draw the current data shape and ownership, then talk about splitting.

### Stage 1 — Discover

Check for duplication, layering, dead code, three coexisting ways, and abstractions with only one implementation per Tech debt and architecture (`references/tech-debt.md`). Run candidate shapes through Design red flags (`../shipwright-architect/references/design-red-flags.md`). Deliberate shortcuts go to shipwright-debt for the ledger, not treated here as new defects.

### Stage 2 — Plan

Designs crossing function boundaries get at least two approaches, each screened against the red flags first. Out of scope names the modules not moved this time. Migrations are cut into small verifiable steps by caller, with the last step deleting the old entry point.

### Stage 3 — Build

A refactor first pins existing behavior, then deletes before adding. Large changes prove unchanged behavior with old/new output comparison or UI smoke tests. Delete the old API only after callers are migrated. Tests change to assert the new contract; delete tests that only protect old implementation details.

### Stage 4 — Review

Check whether this change made a module shallower, leaked internal decisions to multiple callers, or left a second way. Bad comments before review are handled per shipwright-comments: what can become a type, test, or lint does not stay in a comment.

### Stage 5 — Pull request

Structure and debt add no commit checks of their own. Red flags that should be handled before review are not patched with text in the merge description.

### Stage 6 — After merge

The `shortcut:` ledger is updated by shipwright-debt. The same class of structural error appearing twice is made to fail the build or types per shipwright-prevent. Workspace cleanup after the task does not delete the plan or delete evidence early.

## Read next

- Tech debt and architecture (`references/tech-debt.md`): full text of category 5.
- Design red flags (`../shipwright-architect/references/design-red-flags.md`): full text of the eight red flags.
