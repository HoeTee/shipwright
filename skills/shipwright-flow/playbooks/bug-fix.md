# Bug fix

Adapted from the Pstack 0.15.51 Bug fix playbook. See `./attribution.md`.

Use the task brief from `../../../references/flow-handoff.md`. The coordinator owns the plan, review and verification. Record the current step and its evidence before moving to the next step.

1. **`reproduce`**. On the existing product entry point, perform the user's failing operation and keep the exact command or steps and observed failure before editing. Use project verification assets when applicable. If the problem is intermittent, narrow the trigger or use instrumentation within scope. If setup fails before the affected behavior is reached, record that difference. After repeated setup failures use the nearest reproducible observation per `../../shipwright-test/references/tdd.md`. Record the original surface as a gap when it remains unreachable.
2. **`diagnose`**. Trace the entry point and callers. Test competing causes using observations that discriminate between them. Use `../../shipwright-how/SKILL.md` for an unfamiliar call path and `../../shipwright-why/SKILL.md` when history matters. Confirm the cause before planning the fix. Keep the evidence and discard any speculative edits contradicted by it.
3. **`repair`**. List the affected callers and files. Use `../../shipwright-architect/SKILL.md` if the repair requires a new interface decision. For substantial work, use the authorized host dispatch with the brief, configured bug-fix model and scoped acceptance. For an already-located repair, use the smallest complete change. When a cheap regression check applies, capture the failing test first and, if commits are authorized, stage it before the fix.
4. **`verify`**. Repeat the same product operation from `reproduce` on the candidate and assert the intended result. Save the observed failure and pass, with their respective revisions. A unit check or an inconclusive result cannot close this product gate. Record any other affected check or gap.
5. **`deliver`**. Return the root cause, fix and exact before-and-after evidence through the flow delivery step. Use `../../shipwright-ship/SKILL.md` only within an explicit PR grant.
