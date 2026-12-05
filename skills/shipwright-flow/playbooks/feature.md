# Feature

Adapted from the Pstack 0.15.51 Feature playbook. See `./attribution.md`.

Use the task brief from `../../../references/flow-handoff.md`. The coordinator owns the design, review and verification. Record the current step and its evidence before moving to the next step.

1. **`trace`**. Identify the existing product entry point, callers, behavior and data shape. Reuse a version-bound explanation or use `../../shipwright-how/SKILL.md` where the subsystem is unfamiliar. Read the applicable project history and identify the relevant verification assets with `../../../references/project-work.md`. Record observable acceptance before editing.
2. **`design`**. Use `../../shipwright-architect/SKILL.md` for a new interface or unresolved structural choice. A settled, small change proceeds with its brief. Choose the data shape before implementation, for example a state model for conflicting flags or a registry for repeated dispatch. Record four throughput checks, using `n/a` with a reason when applicable.
   - Blocking first steps and the checks they must pass.
   - Independent workstreams with disjoint write scope.
   - Shared mutable state and which invariant requires serialization.
   - Smallest safe decomposition, including why one owner may be enough.
3. **`implement`**. Follow `../../shipwright-build/references/feature.md`. List callers and files. Give code-coupled work one owner and hand substantial implementation or disjoint streams to authorized workers with the brief, named shape, acceptance and configured role. The owner fans out after the blocking steps and updates the throughput checks at phase boundaries. A small settled change or a worker without delegation permission can implement directly. Keep review independent when required. Use `../../shipwright-arena/SKILL.md` for competing implementation shapes and `../../shipwright-interrogate/SKILL.md` for a contested design. Check the pinned source for any upstream-derived edits. Update and verify each consumer of shared behavior.
4. **`verify`**. Apply the project verification dispatch, then run the affected product entry point with input that distinguishes the new behavior from the previous behavior. Check existing defaults and affected consumers. Capture the command, observed result and candidate. Build and verify in small units per `../../../references/principles/sequence-verifiable-units.md`. Record an inconclusive or unreachable surface as a gap.
5. **`deliver`**. Return the change, decisions, throughput checks, evidence and open choices through the flow delivery step. Present material design alternatives and their tradeoffs. Keep authorized commits in dependency order and use `./opening-a-pr.md` only with a PR grant.
