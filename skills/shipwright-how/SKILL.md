---
name: shipwright-how
description: "Explain how a piece of code works: entry point, call chain, state ownership. Use for: before changing unfamiliar code. Do not use for: design reasons, which is why."
---

# shipwright-how

When to use: before changing unfamiliar code, or when a piece of code's workings must be explained.
When not to use: design reasons use **shipwright-why**. A plain-language walkthrough uses **shipwright-teach**. What a change could break uses **shipwright-impact**.

This skill is read-only. It does not change the repo, write plans, or start design. Architecture facts are gathered to answer the question or to hand to rule drafting; they are not written into `AGENTS.md`, `CLAUDE.md`, or `REVIEW.md`.

## Steps

1. Take in the question, repo, and version. When scope is vague, state your understanding before digging. When unsure, take the simple path.
2. Simple questions (one module, a small tool, one function) dispatch no explorers. Dispatch one explainer with `references/explainer-prompt.md` minus the Explorer Findings section; it reads the code itself and writes the whole answer. Then go to step 5.
3. Complex questions (across several files or services, cross-cutting features, a whole stretch of architecture) split into 2 to 4 non-overlapping angles. Dispatch all explorers in the same round, each carrying only its own angle and `references/explorer-prompt.md`.
4. After all explorers return, dispatch one explainer with each set of findings filled into `references/explainer-prompt.md`. The explainer resolves contradictions itself and does not redo the search from scratch.
5. Present the explainer's text as is. Light clarification is fine; do not rewrite the whole thing. Delete sections that do not apply: Overview, Key Concepts, How It Works, Where Things Live, Gotchas.

Dispatch: see `references/hosts.md`. Without independent workers, play the same roles yourself in order. Division of work, facts that must be stated, and boundaries are in `references/procedure.md`.

## What to establish

From the real entry point, trace inputs, branches, state, return values, and side effects. Across APIs, processes, or scripts, check the fields on both ends, data ownership, and failure propagation. Organize the answer by behavior the user can observe, with `file:line`. What the code cannot settle is written as uncertain. Keep using existing context. Run the entry point within the grant only when new behavioral evidence is needed. Static inference cannot be written as having run.

Domain checklists are not here. For tracing call chains and state ownership read **shipwright-bugs**. For finding existing tests and commands read **shipwright-test**. For finding hot paths read **shipwright-perf**. Large raw output stays with the worker. This is guard-the-context-window (`../../references/principles/guard-the-context-window.md`) in the shared principles directory.

## Architecture facts

When mapping existing structure for a rules draft, go beyond the call chain to complete modules and responsibilities, interfaces and data handoffs, state ownership, and constraints and unknowns. Tables and good/bad examples are in `references/architecture-facts.md`. Structure with no code or document support is marked to-be-confirmed. Do not invent directories, interfaces, or verified results. Output goes to shipwright-rules; no file is written automatically.

## Investigation

Read-only investigation follows `references/investigation.md`. The output is an explanation with citations, or a recommendation with a trade-off table. Write one throughput checkpoint line: `throughput checkpoint: n/a, read-only investigation`. No code, no PR. If the premise is wrong, say so.

## Stop

Design motives go to shipwright-why. If the investigation shows code really must change, hand the conclusion back and let shipwright-flow reroute. This skill does not call shipwright-architect. Report the explanation with direct evidence references. Requested HTML reports or substantial visual review packets go to shipwright-recap.
