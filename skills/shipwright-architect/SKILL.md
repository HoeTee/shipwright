---
name: shipwright-architect
description: "Design across a function boundary: write the caller's usage first, then fix types and interfaces, with at least two approaches. Use for: a new module or a new interface. Do not use for: small changes or when the approach is already settled."
---

# shipwright-architect

When to use: a new module or a new interface, or jumping into code would lock in the wrong shape.
When not to use: a small change, or the approach is already settled. To map existing structure read-only, use **shipwright-how**, not this flow.

This skill produces types, signatures, and trade-offs. `plan` mode stops at the sketch. Only `change` mode fills the sketch with code, and it needs a local-edit grant.

## Phase A. Ground

First understand every system the new code will touch. Run shipwright-how on each relevant subsystem and produce the architecture notes it requires. Naming one file does not count as grounding. When the design changes ownership or layering, also run shipwright-why so existing reasons become constraints instead of guesses. True greenfield work with no surrounding system to plug into may skip this phase.

## Phase B. Sketch

Write how callers use it first: README-style usage plus two or three real call sites. Derive the types from the usage; when the two disagree, change the types. Then hand off to shipwright-arena, with `references/runner-prompt.md` as each candidate's prompt. At least two structurally different approaches, even when the first looks good enough. This is the principle exhaust-the-design-space (`../../references/principles/exhaust-the-design-space.md`). Before synthesis, screen each one with `references/design-red-flags.md`; for a whole project, new service, or cross-system design, also run the 8-dimension check in `../../references/architecture-taste.md`. Compare interface depth and prefer hiding complexity behind a smaller public surface. Ongoing structure checks live in shipwright-structure; this list is the screen for the design step.

## Phase C. Agree

No human gate by default; keep going. When the other side explicitly says "show me before you write", hand over the synthesis and stop. When they reject the shape, treat the objection as new evidence for Phase A, redo Phase B, and only then write code. To add pressure before writing, use shipwright-interrogate.

## Phase D. Implement

Replace `not implemented` with code and pseudocode with logic. The sketch is the contract. Say out loud when you deviate; do not absorb it quietly. `plan` mode does not enter this phase; hand the sketch and rationale to shipwright-plan.

## Phase E. Scrap

When implementation keeps producing friction the sketch cannot absorb, throw the sketch away instead of patching a wrong design. The signal is a recurring pattern, not a single edge case. Criteria, redo order, and principle names are in `references/procedure.md`.

## Output

A small change gets one set of types and signatures. A large change adds a module diagram. Rationale follows `references/rationale-template.md`, including usage and the synthesis decision. The full phases and the extra constraints arena must follow are in `references/procedure.md`.

## Stop

Without two different approaches, do not synthesize. If a red flag is not cleared, do not implement. In `plan` mode, write no product code. Result pages go to shipwright-recap.

## Record a durable decision

When a design choice has real alternatives and would be expensive to reverse, read and reuse project decision history as described in `../../references/project-work.md`. Record the agreed choice in the existing ADR sequence when the write is authorized. Reuse a record for the same decision. Create a linked replacement for a changed accepted decision. Record a pending choice in the brief while the choice is unresolved.
