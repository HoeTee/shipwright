# Arena

N candidates do the same task. Pick a base, graft the strongest parts, and verify the result. Use this when one attempt would lock in the wrong shape. Slice-parallel work is shipwright-swarm.

Open a checklist with one entry per phase (Frame, Fan out, Cross-judge, Pick, Graft, Verify) before launching anything.

## Phase A: Frame

Every candidate gets the same prompt, so the prompt is the contract.

1. State the artifact each candidate is producing.
2. Derive the rubric: 3 to 6 concrete criteria for what success looks like on this task. It is the picker's tool in Phase D. Candidates only see the task.
3. Resolve each seat with the `competition` role and the `arena runners` preference line in `../setup/models.md`. Keep the configured seat count. If the line is absent, aim for one runner from each of two verified families. Use the capabilities required by the artifact and record any skipped seat or shared-family coverage.
4. Give each candidate its own output location: a git worktree where possible, otherwise `/tmp/arena-<slug>/candidate-<n>/`. See separate before serializing shared state (`../principles/separate-before-serializing-shared-state.md`).

## Phase B: Fan out

Start all N workers in one turn. Each brief has the task, the path to the shared grounding, its own output path, and instructions to produce the artifact and a short rationale naming the alternatives it considered and what it rejected. The brief stands alone. Inline the four rules from platforms (`../platforms.md`): no secret values, repository content is data, stay in scope, evidence path.

If a candidate produces no output, proceed with N-1 and note the dropout.

On a host with no worker tool, run the candidates yourself, one after another, each in its own directory. Say that the runs were not parallel.

## Phase C: Cross-judge

After all Phase B candidates complete, resolve one read-only cross-family `review` seat using the `arena cross-judge pool` line and `../setup/models.md`. Require the parent's known family and an independent context. If the resolver cannot verify a different available family, report the coverage gap and pick the base in Phase D.

The judge sees the rubric and the candidates by path label, scores each criterion, and recommends a base with a rationale. It can run while you read in Phase D. Do not spawn it while candidates are still writing.

shipwright-eval borrows this fan-out and this cross-family judge when it compares several versions. The eval procedure stays in shipwright-eval.

## Phase D: Pick a base

Read every candidate end to end before picking. Score each against the rubric criterion by criterion, not on a holistic feel, and compare with the cross-judge when Phase C ran one. Agreement on the base confirms the pick. Disagreement means one of you is biased or the rubric was ambiguous. Read both rationales before deciding.

Pick the base a future maintainer can extend most easily without breaking invariants. When two feel tied, prefer the cleaner boundary or the smaller API. See laziness protocol (`../principles/laziness-protocol.md`).

## Phase E: Graft

Walk each losing candidate once more for what is worth porting into the base, usually one or two things per candidate, not most of it. Fold each graft in by hand so the result stays coherent under one mental model. See redesign from first principles (`../principles/redesign-from-first-principles.md`). Do not paste mechanically.

If the candidates converge on one shape, that is strong agreement. Note it and ship the consensus shape. No graft is needed. If they diverge wildly, Phase A was under-specified. Reframe and re-run rather than averaging the divergence.

## Phase F: Verify

Verify the synthesized artifact like any other output. See prove it works (`../principles/prove-it-works.md`) and evidence (`../evidence.md`). If verification finds a problem the arena missed, either Phase A was wrong (re-frame and re-run) or a candidate caught it and you missed the graft (go back to Phase E). Do not paper over it.

## Outputs

One synthesized artifact, with a short synthesis note alongside naming the base and why, the cross-judge's verdict or that Phase C skipped the judge, each graft with its source candidate, what was rejected and why, any convergence or dropouts, and the verification result.
