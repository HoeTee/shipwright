# Feature

Adapted from the Pstack 0.15.51 Feature playbook. See `./attribution.md`.

Use the task brief from `../../../references/flow-handoff.md`. The coordinator owns the design, review and verification. Record the current step and its evidence before moving to the next step.

1. **`trace`**. Identify the existing product entry point, callers, behavior and data shape. Reuse a version-bound explanation or use `../../shipwright-how/SKILL.md` where the subsystem is unfamiliar. Record observable acceptance before editing.
2. **`design`**. Use `../../shipwright-architect/SKILL.md` for a new interface or unresolved structural choice. A settled, small change proceeds with its brief. Record four throughput checks, using `n/a` with a reason when applicable.
   - Blocking first steps and the checks they must pass.
   - Independent workstreams with disjoint write scope.
   - Shared mutable state and which invariant requires serialization.
   - Smallest safe decomposition, including why one owner may be enough.
3. **`implement`**. List the affected callers and files. Hand substantial implementation or independent streams to an authorized worker with the task brief, named data shape, acceptance and configured model. A small settled change or a worker without delegation permission can implement directly. Keep review independent when required. Use `../../shipwright-arena/SKILL.md` for alternatives that need an experiment and `../../shipwright-interrogate/SKILL.md` for a contested design. Update and verify each consumer of any shared behavior you change.
4. **`verify`**. Run the affected product entry point with input that distinguishes the new behavior from the previous behavior. Check existing defaults and affected consumers. Capture the command, observed result and candidate. Build and verify in small units per `../../../references/principles/sequence-verifiable-units.md`. Record an inconclusive or unreachable surface as a gap.
5. **`deliver`**. Return the change, decisions, throughput checks and evidence. Keep authorized commits in dependency order. Use `../../shipwright-ship/SKILL.md` only within an explicit PR grant. Use `../../shipwright-recap/SKILL.md` for requested HTML or a substantial review packet.
