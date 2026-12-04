---
name: shipwright-statechart
description: "Explain a workflow's states, events and guards with Mermaid. Check an applicable model and publish its scoped counterexamples, or trace a real operation and cite the observations. Use independently or from formal verification."
---

# shipwright-statechart

1. Use the project read order in `../../references/project-work.md`. Identify the object, user-facing states, events, guards, and boundary in the current request. Pin the actual candidate and map the relevant states and transitions to implementation, an agreed design, or a live reproduction.
2. For an applicable TLA+ model, use `../shipwright-prove-create/references/statechart.md` for modeling, view modules, results and limits. Use the candidate's existing model and project tools when available. Verify the mapping before interpreting a passing result. Read and keep each counterexample, including any path missing from the chart. Replay a claimed product defect against the real entry point when possible.
3. For a live observation, record the actual entry point, steps, input, result and candidate. Mark which arrows were observed and which were inferred or expected. Mark unsupported claims as unverified. An observation or design sketch can be useful without a model. For a review disagreement, show the expected and observed paths for the same candidate.
4. Return Mermaid and its source, scope and assumptions, exact check or observation, model bounds and gaps, and any counterexample with the condition that failed. Cite the result and evidence in the current brief. Use the same paths in recap and review. Keep a confirmed rule failure even if chart rendering fails. Boundary examples include cancellation with a late completion, retry without accepting an old callback, and a verified path that a renderer omits because of its state budget.

## Candidate-bound TLA+ evidence

Use `./scripts/check_model.py` with Python 3.10 or later and Node 22.18+ (22.x) or Node 23.6+. It invokes the existing TLC/Mermaid tool. Use the project's pinned Java and TLC when available by setting `JAVA` and `TLA2TOOLS`. The engine can also resolve TLC through mise. In read-only work, use existing tools, an empty external output path and a temporary working directory. View modules execute as code, so use a trusted view.

```sh
python <skill-dir>/scripts/check_model.py --worktree PROJECT --scope "PROPERTY AND BOUNDS" --out NEW_EVIDENCE_DIR MODEL.tla
```

The config defaults to MODEL.cfg. Use `--config` and `--view` for explicit files, and repeat `--input` for additional model or view dependencies, including ignored or external files. The wrapper records the Git HEAD, a fingerprint of tracked changes and untracked content, scope, input hashes, engine command and artifact hashes in candidate.json. Keep the tool's report and logs with that manifest. Exit 0 reports a check with no violated rule, 1 reports a counterexample, and other codes leave the check incomplete. When inputs or the candidate change during the run, discard the model result as candidate evidence and rerun in a new directory. The run binds evidence to a snapshot. The model-to-code mapping still needs review.

For a non-Git candidate or another checker, record a reproducible project snapshot ID, the model inputs and checker version, exact commands and reachable outputs in the brief. For an observation without a model, cite the source or reproduction and identify untested transitions. Never describe the whole implementation as proven by a bounded model.
