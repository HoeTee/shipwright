# Project setup and rule generation

Read only when first setting up the flow, when materials conflict, or when project conventions need updating. Ordinary fixes reuse existing results.

When the current repo lacks `CLAUDE.md` or `REVIEW.md`, follow Draft rules when they are missing (`review-rules.md`) to invoke the built-in methods for implementation and architecture facts, design rationale, verification, change impact, and technical writing. First give a complete draft of the missing file, then handle it by engagement per **shipwright-rules**: confirm asks the user and does not write before confirmation, own writes it in the same PR, and watch opens a rules-only PR; when only one is missing, add only that one, and prefer reusing equivalent rules. This step does not automatically authorize product changes or PR merges.

## 1. Identify the starting point and recover the facts

| Material | What to do |
|---|---|
| Only an idea | Distill user scenarios, inputs and outputs, goals and non-goals, failure feedback, and acceptance criteria; propose and mark architecture assumptions |
| Only documents | Mark requirement, design, interface spec, or reference uses; reuse complete parts and fill only gaps that affect the goal |
| An existing repo | Build the current profile from entry points, manifests, core calls, config, tests, CI, and delivery docs |
| A repo plus user documents | List current implementation, confirmed requirements, and this task's goal separately; check differences and compatibility impact |

First locate with directories, file search, and existing indexes, then investigate along the related code. Past conversations are leads and do not prove a defect still exists. When the path of material the user can provide is known, read it yourself; do not ask them to carry local content over.

The profile answers: how users complete tasks; modules and handoff contracts; state, data, and external dependencies; languages and actual check entry points; platforms, accounts, and review capabilities; how development, CI, build, release, and deployment environments relate.

Important conclusions record their source and status: proven, inferred, to be confirmed, planned. Reading a test only shows the case exists; an old record passing does not show the current version passes.

## 2. Handle conflicts

- Implemented behavior does not automatically equal the correct requirement; a document's claim does not automatically mean it is implemented.
- The explicit goal is right and the implementation does not match: record the defect and fix plan; do not change the requirement to hide the error.
- The implementation meets the confirmed goal and the notes are stale: update the matching notes.
- The user proposes a new goal: state the behavior difference, impact, and acceptance.
- A valid requirement cannot be decided: show the concrete conflict and the recommended trade-off, and ask only the necessary questions that affect business direction. File dates alone cannot decide authority.
- New user instructions, existing project rules, and past suggestions are kept apart by source and handled by applicable instruction priority.

## 3. One-page summary, then the full draft

The summary covers the current state, goal, reusable material, gaps, recommended next step, key assumptions, and what the user must decide. Do not first throw an empty technical table at the user to fill in.

When the existing design meets the goal, do not redesign the whole system. Only new or affected parts need expanding. Rule generation first gives a complete first draft and writes only after getting confirmation of the concrete content per Draft rules when they are missing (`review-rules.md`); an explicit confirmation already given for the same draft is reused directly. When the user asks only for a plan or a read-only check, do not write to the repo on your own.

## 4. How to write CLAUDE.md

Use the CLAUDE template (`CLAUDE.template.md`) as the structural reference and write actual project content from evidence:

- Briefly state goals, non-goals, and main inputs and outputs.
- State actual module responsibilities, key entry points, and cross-module conventions. With only an idea, mark it "proposed structure" and do not invent paths.
- Distill the working conventions and failure behavior implementers must follow; link authoritative sources for detailed design.
- List verified check entry points, run prerequisites, and triggers. Mark planned type checks or CI explicitly.
- Summarize the Git platform, human gates, deployment profile, and environment boundaries, linking detailed execution material.

Keep the entry short. When the full requirements, logging standards, or deployment runbook already have an authoritative source, cite it; do not copy a second one. Fit how the current agent actually loads instructions; entries such as AGENTS.md may cite the same source.

## 5. How to write REVIEW.md

Use the REVIEW template (`REVIEW.template.md`) as the structural reference and derive from actual contracts and risks:

- What important failures look like, which consequences block, and how minor suggestions are limited.
- Modules and related callers, conditions that must hold, required evidence, suitable automated verification, and human judgment.
- Each finding gives file, line, trigger condition, consequence, and basis; separate new, pre-existing, doubts, and false positives.
- State exclusion paths and reasons explicitly; do not exclude shared code or all protocol checks by broad labels.
- Define comment handling, re-review, the round cap, and the summary format. The round number is defined only in shipwright-fix, not written into AGENTS.md or into this file. When there are no findings, say so directly; do not manufacture comments to fill the report.

With only an idea, first write acceptance, failure modes, and evidence standards; add paths and concrete checks once modules form. It neither waits for the code to be finished nor manufactures review conclusions for an implementation that does not exist.

## 6. Project execution notes

You may maintain one lean workflow note, or reuse an existing file, carrying:

- Verification matrix: target, contract, method, dependencies, actual commands, triggers, pass conditions, and failure handling.
- Platform binding: instance, repo, branch, identity, runbook, chosen tools, and verified capabilities.
- Human review entry point, material, and version binding; AI rounds and where they are recorded.
- Deployment profile, delivery, target acceptance, and recovery entry point.

Do not force every project to add the same number of files. Each detailed rule has one authoritative source; other files cite it.

## 7. Deployment confirmation

When adopting a method for the first time or when the method changes, read the deployment profile (`../../skills/shipwright-deploy/references/deployment.md`). The agent investigates first, then gives a recommendation and the necessary questions, and lets the user confirm the target environment, delivery method, and important trade-offs. An existing explicit and unchanged decision is reused directly. With only an idea and deployment undecided, it may be recorded as pending without blocking unrelated design.

The templates fix only fields and generation requirements; one repo's architecture and tools cannot be reused just by swapping the project name.
