# Reproduce and locate

This covers reproduction and cause only. Planning the fix and the steps after it (plan the fix, verify the fix on the same surface, commit the failing repro first, open the PR) belong to shipwright-build. This skill stops when the mechanism is confirmed.

Be scientific. Every later line of a fix has to trace to runtime evidence. A belt-and-suspenders change that "might help" is a hypothesis, not a diagnosis. When evidence refutes a hypothesis, drop what it motivated. Do not ship a guess from this skill. This skill ships nothing.

## Step 1. Reproduce on the real surface

Reproduce it yourself on the matching surface, even when a debug or instrumentation note says to ask the user to reproduce. The surface is the one the user actually hits: the page, the desktop app, or the CLI.

Ask the user only with a stated, specific reason that surface cannot be reached, and only after driving it as far as it goes. In own, record what you tried and stop at the closest repro you have. In watch, the request goes to the issue as a `needs-info` comment that lists what you ran and the one artifact or step you need. If it will not reproduce directly, synthesize the trigger, tighten the conditions, or instrument. When repeated attempts fail before reaching the affected behavior, distinguish setup failure from environment limits and reuse an existing runnable fixture or narrower entry point per `../../shipwright-test/references/tdd.md`. Keep missing original-surface evidence explicit. Continue when an attempt produces new business evidence; this is not a fixed retry cap.

The repro is done when it is one command that anyone can run, you ran it at least once and saw the bad result, it gives the same result each time, and it finishes in seconds. Make it faster and sharper before you hunt: skip unrelated setup, assert on the exact symptom and not on "did not crash", and pin time, random seeds, and the network.

A bug that shows only some of the time needs a higher rate, not one clean run. Loop the trigger many times, run it in parallel, add load, or narrow the timing window, until it fails often enough to test a hypothesis. A bug that fails half the time can be hunted. A bug that fails once in a hundred cannot, so keep raising the rate.

Save the repro under `/tmp/shipwright-<plan-id>/<sha7>/before-<slug>.png` when the surface is visible, plus a same-named `.aria.txt` snapshot when the surface has one. A CLI or API fault saves the terminal record or response body as `.txt` or `.json` instead. The shared rules for what counts live in `../../../references/evidence.md`. Mask secrets before any shot. An inconclusive result, or a shot of the wrong surface, is not a pass. Say so. A unit test does not mean the bug has been seen.

## Step 2. Binary-search the cause

Form 3 to 5 candidate hypotheses before you test any of them. Each one names the run result that would prove it wrong. A hypothesis that no result can refute is not one. Then rule them out until one survives. Seed them with shipwright-how over the affected subsystem and shipwright-why for the regression history.

Each pass, take the split that cuts the most remaining problem space, get runtime evidence, and eliminate. When program state is unclear, add instrumentation or logging and read it as the code runs. Give every temporary log line the same tag, for example `[sw-debug]`, so one search finds and removes them all before the handoff. Do not guess. If the hunt is long, write the next split down and keep going. Do not wait on a person for a reversible read.

Confirm the surviving mechanism with runtime evidence before anyone plans a fix. If that later fix would cross a function boundary, the handoff says so. When no test location can reach the bug, because the code offers no place to call it in isolation, report that as a finding of its own. It tells the fix where the design is hard to test. shipwright-architect is not run here.

## Throughput

One line: `throughput checkpoint: n/a, read-only diagnosis`.

## Reply

What is broken, the surviving mechanism, the runtime evidence, and the `file:line`. No fix unless the user separately routes to shipwright-build. Paste the repro output verbatim.
