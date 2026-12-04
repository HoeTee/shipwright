# Check what a change reaches

Used for boundary changes in shared interfaces, persisted data, config, state, concurrency, or delivered artifacts. The goal is to check the consumers the current change actually affects.

## Input and output

Input is the change goal, diff, baseline and candidate versions, and related contracts. Output is the actual impact chain, key conditions that must hold, verified risks, grounds for exclusions, and unverified items.

## Steps

1. From the changed field, interface, or state, trace producers and consumers, continuing to user-observable behavior.
2. Besides callers, check related handoffs such as serialization, databases, config taking effect, old versions reading, errors, and cleanup.
3. State the key premise the judgment depends on, e.g. a state is never overwritten by a late callback.
4. For the premise, choose the smallest valid evidence: a condition the source proves, a check that calls the real implementation, or a live reproduction.
5. Report the boundaries actually checked, separating what is ruled out from what is not yet verified. Without running it, do not mark it reproduced.

## Checks and boundaries

Good: for a field rename, check the writer, persistence, and the final reader together, then verify the result for the same input.
Bad: listing only the callers a search found and declaring no impact, or inventing downstream users and risk probabilities.

New product direction found during the check does not automatically become rework scope; hand it back to the main flow to decide.
