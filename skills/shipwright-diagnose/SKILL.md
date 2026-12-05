---
name: shipwright-diagnose
description: "Reproduce a problem on the real interface and locate the root cause; read-only, no fix. Use for: a bug or abnormal behavior. Do not use for: a known root cause that needs fixing, which is build."
---

# shipwright-diagnose

When to use: there is a bug or abnormal behavior, and you need to reproduce it on the real interface and find the root cause.
When not to use: the root cause is already known and needs fixing: use shipwright-build. To understand how a piece of code works, use **shipwright-how**. For read-only investigation with no failure symptom yet, follow how's `../shipwright-how/references/investigation.md`.

This skill is read-only. It writes no fix, makes no commit, and opens no PR.

## Steps

1. Reproduce it yourself on the interface the user actually hit. Page, desktop app, or command line: use whichever is the failing interface. Even when told "you reproduce it", do not switch to having the other side operate it. Ask them to add a step only after driving this interface to where it cannot go further, with the specific reason written down. If it does not reproduce, tighten the conditions or add observation until it appears. Steps and evidence file names are in `references/reproduce.md`.
2. Bisect the cause. First use shipwright-how on the affected subsystem and shipwright-why on regression history, list candidates, then eliminate them one by one with runtime evidence. Each round cuts the largest remaining space. When program state is unclear, add observation and read live records. Do not guess. Live processes follow `references/runtime-forensics.md`. When a trace, profile, or heap snapshot already exists, follow `references/trace-forensics.md` and do not rerun that fixed artifact. Load large files into sqlite with `scripts/trace_to_sqlite.py` first, then query.
3. Confirm the one surviving mechanism with runtime evidence, down to `file:line`. Do not hand it to someone else to design a fix before it is confirmed.

Dispatch: see `../shipwright-how/references/hosts.md`. Parsing of large artifacts stays with the worker; the main thread keeps only the narrowed findings. The principle is guard-the-context-window (`../../references/principles/guard-the-context-window.md`).

## Evidence

For a visible interface, save the repro to `/tmp/shipwright-<plan-id>/<sha7>/before-<slug>.png`, plus a same-named `.aria.txt` when an ARIA snapshot is available. For command line or API, save `.txt` or `.json`. Mask secrets first. Undecidable, or a capture of the wrong interface, does not count as passing; say so explicitly. A unit test cannot replace this repro. What counts is written in the shared `../../references/evidence.md`.

Throughput checkpoint, one line: `throughput checkpoint: n/a, read-only diagnosis`. For forensics, replace diagnosis with `read-only forensics`.

## Stop

The reply states what is broken, the surviving mechanism, the runtime evidence, the source location, and the artifact paths. Hand the fix to shipwright-build. Re-verifying before and after the fix on the same interface, at the same step, is build's job. Design across a function boundary also goes to shipwright-architect only after leaving this skill. Report ordinary diagnoses in chat with direct evidence references. Requested HTML reports or substantial visual review packets go to shipwright-recap.
