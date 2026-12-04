# Explain the implementation from the current code

Applies to project introductions, call chains, field passing, responsibilities, and function behavior questions. Stay within the scope of this question; do not start review execution automatically.

## Input and output

Input is the user's question, the repo location, and the relevant version. Output is the direct answer, the real entry point and call chain, inputs and outputs, key conditions, the final consumer, and file locations that can be checked. Say explicitly what cannot be determined from existing code.

## Steps

1. First read the project entry points and existing indexes, and locate the modules the user's actual operation touches.
2. From the entry point, trace input sources, branches, state changes, return values, and side effects; when explaining a function, state its inputs and outputs.
3. Across APIs, processes, or scripts, check the fields on both ends, data ownership, and failure propagation. Do not just list function names.
4. Organize the answer by user-observable behavior, with current file and line numbers. Design motives are verified with the design-rationale method.
5. Keep using valid existing context. Run the related entry points within the grant only when new behavioral evidence is needed.

## Architecture facts for a rules draft

When generating a `CLAUDE.md` or `REVIEW.md` draft, complete the table below on top of the call chain above. Map only the existing structure relevant to the current review; do not start design, implementation, or multi-option comparison.

| Element | Check |
|---|---|
| Modules and responsibilities | Real entry points, what each module does, and its callers; with source or document locations |
| Interfaces and data handoffs | Producers, consumers, real fields or signatures, and normal and failure returns |
| State ownership | Who creates, reads, changes, and cleans up state; whether it is shared across processes or concurrency |
| Constraints and unknowns | Confirmed compatibility or permission requirements; design reasons without basis go to the design-rationale method |

Structure with no code or document support is marked to-be-confirmed; do not invent directories, interfaces, or verified results. Output goes to the rule-drafting step; no project file is written automatically.

Good: check task fields, consumer entry points, and state writers from the router and Worker, then write them into the rules draft.
Bad: asserting the project implements task isolation because a queue dependency exists, or redesigning the architecture because a docs file is missing.

## Checks and boundaries

Good: explain how an upload request creates a task, who consumes the task, and how the result returns, pointing at the actual code.
Bad: making up a story from module names alone, or writing static inference as having run successfully.

Return to the question and give the answer; for investigation that belongs to an execution stage, hand back the evidence and continue the original stage.
