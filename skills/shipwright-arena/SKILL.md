---
name: shipwright-arena
description: "N candidates do the same task; pick a base and graft the strengths. Use for: an artifact whose shape is easy to get wrong in one pass. Do not use for: parallel slices, which is swarm."
---

# shipwright-arena

## When to use

When to use: doing it in one pass would lock in the shape, so you need several independent candidates and a synthesis.

When not to use: splitting the investigation by slice. That is shipwright-swarm.

## Procedure

There are six stages: Frame, Fan out, Cross-judge, Pick, Graft, Verify. Full text in Arena procedure (`../../references/arena/procedure.md`).

1. Frame. Every candidate gets the same task, and the task is the contract. Separately write 3 to 6 scorable criteria, shown only to the picker, never to candidates. Runners come from the `arena runners` line of the setup file. Each candidate has its own worktree, or `/tmp/arena-<slug>/candidate-<n>/`.
2. Fan out. Use the [shared dispatch method](../../adapters/dispatch.md) for the competition workers in the same round. The brief has the task, shared material paths, its own output path, and what was considered and rejected. When running inside Orca and the active `shipwright-models.md` declares `orca-seats:`, also launch those cross-harness seats alongside native runners per `../../references/arena/orca-seats.md`. If one drops out, use the rest and record it. Without parallelism, do the authorized work in sequence and report the independence gap.
3. Cross-judge. After all candidates finish, use the shared dispatch method for a read-only review worker from `arena cross-judge pool` whose model family differs from the parent's. The judge scores by path label and recommends a base. If judging is unavailable, pick the base yourself and record the gap.
4. Pick. Read every candidate yourself, score each criterion, then compare with the judge. If you agree, confirm. If not, read both rationales first: either the judge is biased or the criteria are vague. On a tie, pick the one with cleaner boundaries or a smaller interface.
5. Graft. Usually take only one or two strengths from each losing candidate and fold them into the base by hand, keeping one mental model. If they all converge on one shape, adopt it without grafting. If they differ too much, go back to Frame; do not average.
6. Verify. Verify the synthesis as usual, see Evidence (`../../references/evidence.md`). If verification finds a problem arena missed, redo Frame or go back to Graft. Do not cover the problem up.

## Output

One synthesized artifact plus a short note: which candidate is the base and why, the judge's verdict or that the judge was skipped, which candidate each graft came from, what was rejected, whether they converged or any dropped out, and the verification result.

shipwright-eval borrows the parallelism and cross-family judge from here when comparing several versions at once. The eval steps are still written by shipwright-eval.
