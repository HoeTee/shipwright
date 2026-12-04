# Design and Calibrate Project Verification

Read when creating or materially changing a project's verification entry point, selecting checks, or investigating a confirmed miss. Reuse valid tools. This reference governs verification assets, not product implementation, general review policy, or every ordinary edit.

## Derive the checks

For each relevant user promise, identify the failure risk, the condition that triggers checking it, the trusted expectation, the executable check, and the evidence to keep. Follow changed contracts and consumers as well as paths. A fixed checklist size is not a target; full maintenance still covers the registered feature map.

Choose the cheapest check that exposes the risk: an example for a known defect, generated-input properties for invariants or round trips, old-vs-new comparisons for behavior-preserving changes, or a user journey for interaction and side effects. Reuse the project's runner. List approved differences before comparing implementations; an old bug is not the oracle for its own fix.

Good: a storage-format change checks an older record with a missing field; serialization checks generate supported inputs and verify the agreed round trip. Bad: check only server startup, or run every remembered check on every diff.

## Calibrate the verifier

Expectations come from the confirmed contract, not merely from current output. A new or materially changed check must reject a representative broken case and accept a valid case. It should survive a behavior-preserving internal refactor. Use an isolated fixture or temporary copy for broken variants, within the write grant; do not damage shared instances or silently fix product code during calibration.

Good: a retry check detects a duplicated side effect and accepts one side effect. Bad: implementation and assertion use the same wrong formula, or the check passes without performing the operation.

Run the generated entry point. An initial smoke journey proves the tool can operate that journey; report the rest as uncovered until exercised. Unreachable, not started, failed assertion, and passed are separate outcomes.

With lifecycle enforcement active, make that first verification the canonical `check --spec -` execution rather than running it once outside the validator and repeating it for registration. The recipe in `lifecycle.md` gives the semantic JSON and commands. Use literal `argv` tokens with real inputs and verifier paths; the program supplies mechanical defaults. If the check has a known minimum number of tests, set `min_tests`; insufficient or unrecognized executed counts block. E2E, property, and differential checks remain methods selected for the risk, not mandatory stages.

## Retain reusable project tests

Keep confirmed failures as executable cases or properties in the project's existing test layout, with their trigger, input or seed, contract-based expectation, command, and failure evidence. Keep contextual usage decisions in project verification notes. Do not create a global principle for each incident, copy business cases into this plugin, or test only whether a prompt contains the rule.

Run stable checks as software. Measure duration and investigate inconsistent results; preserve the original failure rather than adding sleeps, weakening assertions, or retrying until green. A tool failure leaves a gap; one clean rerun does not erase it.

Good: replay a retained failing input with one documented command. Bad: ask a model to recreate a working script every run, or delete an unexplained failure to report success.

## Learn from misses

Before adding a check after a miss, replay it and legitimate counterexamples. Observe whether the check was selected, the operation ran, and the result was interpreted correctly. Repair that stage rather than adding a reminder. Use known broken and adjudicated valid controls; separate development and held-out acceptance cases when assessing verifier quality.

A candidate cannot silently replace its judging rules or approved expectations. Follow the trusted rule source in `../../../references/scope.md`. Maintenance may fix drivers, maps, and checks, but may not weaken a business expectation to accommodate a product defect. Remove redundant instructions only with evidence that coverage remains valid; no recent incidents alone is insufficient.

Good: a missed compatibility failure becomes a narrowly triggered regression that accepts valid old records. Bad: generalize one ambiguous failure into a universal restriction, or change an expected result until the product passes.

## Hand back evidence

Record checked content, including uncommitted inputs, verifier version, environment, command, assertion result, and evidence path. A skill invocation or copied artifact does not prove current code passed. Reuse evidence only while inputs and contract remain equivalent.

List verified journeys, gaps, calibration results, and tool failures. Verification changes still obey scope, budget, retry limits, and authorization. This reference adds no universal retry count or commit gate.
