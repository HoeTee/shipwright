<!-- Host note: Codex, Claude Code, and OpenCode follow this procedure. Spawn a separate worker when the host has subagents. Models come from shipwright-setup. Verify on the product's real interface. -->

### Feature

**You own the design. Plan, review, verify.** Reuse the current execution brief and its valid findings.

1. Use `how` when the affected subsystem or call chain is unfamiliar. Reuse a current, version-bound explanation when it already covers the change.
2. Use `architect` when a new interface, ownership boundary, or unresolved structural choice needs design exploration. An already-settled small change proceeds with its execution brief.
3. Write the throughput checkpoint as four todo items. A dimension that genuinely does not apply (single file, no fan-out) keeps its item with `n/a: <reason>` rather than being dropped:
   - **Blocking first steps.** Gates run before fan-out.
   - **Independent workstreams.** Disjoint files, services, or layers parallelize. Shared writes serialize.
   - **Shared mutable state.** Default to splitting the target (the **separate-before-serializing-shared-state** (`../../../references/principles/separate-before-serializing-shared-state.md`) principle skill). Serialize only for real invariants.
   - **Smallest safe decomposition.** If one worker is best, name why.
4. Delegate a substantial implementation or an independent workstream when permitted. Give the worker a specific scope, named data shape, success criteria, and the configured feature model. A small, already-located change can be implemented directly. Keep independent review when the task requires it. Use **arena** when competing implementation shapes need an experiment to choose between them. Comments per **Comments**. Surgical edits, re-ground against the source for upstream-derived files. Port shared-primitive improvements to all consumers and verify each.
5. Verify on the matching surface. "Inconclusive" or wrong-surface is not a pass. Flag it.
6. Use **sequence-verifiable-units** (`../../../references/principles/sequence-verifiable-units.md`) to build and verify small units. When commits are authorized, arrange them in dependency order. Otherwise hand back the verified local diff.
7. If the design is contested, `interrogate` before shipping.
8. When PR creation is authorized, run **Opening a PR**. Otherwise report the local result and its evidence.

Code-coupled work (one feature, one migration) goes to a single owner with the checkpoint inline. That owner fans out internally after the blocking phase. Parent-level fan-out is for slices that produce independent artifacts (audits, cross-subsystem investigations, competing experiments). Rewrite the checkpoint at phase boundaries. Spawn a fresh owner rather than chaining interrupts.

**Reply:** what you built, what you chose and why, the throughput checkpoint, open decisions. Tables for design alternatives.
