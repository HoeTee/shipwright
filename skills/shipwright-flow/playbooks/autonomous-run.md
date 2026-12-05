# Autonomous run

Adapted from Pstack 0.15.51. See `./attribution.md`.

1. **`predicate`**. Write a checkable exit condition before the first iteration. Examples include the original repro passing, every named test green, or zero image diff. Freeze the condition.
2. **`wake`**. Use `../../shipwright-autopilot/SKILL.md`. Prefer an available event watcher for CI, merge or an advancing ref, with a coarse heartbeat if supported. Without an event, recheck at an interval suited to meaningful change. Use existing worker role settings. Cursor's original `/loop` is host-specific. If the host cannot wake after this session, report that limit and continue the work current tools can observe.
3. **`iterate`**. Make the smallest change the evidence supports. Check it against the predicate. Keep progress and commit it if authorized. Revert the attempt's changes when they did not help. Verify each unit before the next per `../../../references/principles/sequence-verifiable-units.md`. Checkpoint each round through `../../shipwright-trail/SKILL.md` with the change and whether the predicate moved.
4. **`recover`**. Handle related broken tools, flaky verifiers, review noise, and reversible repairs within scope. Keep unrelated fixes in separate work. Stop each action at its grant. Ask only for an unresolved product decision or a required grant. Return to the predicate after a side fix.
5. **`stop`**. Stop when the recorded condition holds, the user explicitly pauses, or a real dead end remains after changing approach. A plateau warrants a pivot. Report the condition, rounds, kept and reverted work, final result and evidence.
