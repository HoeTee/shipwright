---
name: shipwright-impact
description: "Find what a change could break elsewhere, and prove the key premise by running it. Use for: changing shared interfaces, state, or config. Do not use for: just wanting the call chain, which is how."
---

# shipwright-impact

When to use: a change touches shared interfaces, persisted data, config, state, concurrency, or delivered artifacts, and you need to know what breaks elsewhere. Also use it when review hits such a boundary.
When not to use: just wanting the call chain uses **shipwright-how**. Asking why it was written this way uses **shipwright-why**.

This skill is read-only, except for a one-off script written to prove that one premise. That script calls real code in the repo, does not change product code, and is not committed.

## Steps

1. Read the diff. Look at the symbols it adds, changes, and deletes, and at the parts the diff does not show whose behavior has changed anyway. When motive matters, pull the PR and commits with shipwright-why.
2. Find "it is safe because of this one thing". Whether most dangerous-looking changes are safe depends on one fact. If the fact holds, a whole swath of risk is ruled out at once. Spend the time here, not on a long list of maybes.
3. Searching callers is only the start. Keep looking where the search stops: the called library's source, pinned versions, local patches, microtask and unmount timing, JSON returned by APIs, database columns, wire formats, another language reading the same bytes, feature flags, code three hops down.
4. For each risk write the real likelihood and the real cost. Keep the confirmed ones. List the checked-and-ruled-out ones separately. Cite real `file:line`. Not finding anything is also an answer. Do not invent callers or APIs.
5. Prove the premise to the deepest level that is cheap to reach below, and state where you stopped. What did not run cannot be written as reproduced.
6. When the change is large and wide, hand it to shipwright-arena to ask several models the same question, then merge. Do not copy arena's process here.

The five levels of certainty, the five sections to hand back, and the review steps are in `references/procedure.md` and `references/method.md`.

## How sure

1. You say so. This level alone is worth nothing.
2. You pointed at the line. A real `file:line`, or the library's own source.
3. You walked the failure path, and the bad case cannot be reached.
4. You ran it. A script or test calls the real code and fails loudly if the judgment is wrong.
5. You reproduced it in the running app.

Level 4 is usually a tiny script that imports the library the app actually ships and calls the function you worry about. Save the output to `/tmp/shipwright-<plan-id>/<sha7>/`. A new head needs a new run.

## Stop

Hand back: what changed, the safety premise and the level it stopped at, the risks, what was ruled out, and the cheapest repro before merge. If the premise is unproven, write unproven. New product direction does not automatically become rework scope; hand it back to shipwright-flow. Result pages go to shipwright-recap.
