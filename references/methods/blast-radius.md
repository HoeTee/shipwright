# Check the change impact

For boundary changes to shared interfaces, persistent data, config, state, concurrency, or delivered artifacts. The goal is to check the consumers the current change actually affects.

## Inputs and outputs

Inputs are the change goal, the diff, the baseline and candidate versions, and related contracts. Output is the actual impact chain, the key conditions that must hold, verified risks, the basis for exclusions, and unverified items.

## Procedure

1. From the changed fields, interfaces, or state, trace producers and consumers, continuing to user-observable behavior.
2. Beyond callers, check related handoffs such as serialization, databases, config taking effect, reads by older versions, errors, and cleanup.
3. Make explicit the key premises the judgment depends on, for example that some state will not be overwritten by a late callback.
4. For each premise choose the smallest effective evidence: a condition provable from source, a check that calls the real implementation, or a reproduction while running.
5. Report the boundaries actually checked, separating what is ruled out from what is not yet verified. Without a run, nothing can be marked reproduced.

## Checks and boundaries

Good: a field rename checks writes, persistence, and the final readers together, then verifies the result for the same input.
Bad: listing only the callers found by search and declaring no impact, or inventing downstream users and risk probabilities.

New product directions found during the check do not automatically become fix scope; hand them back to the main flow to decide.
