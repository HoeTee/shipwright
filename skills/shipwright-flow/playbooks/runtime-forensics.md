# Runtime forensics

Adapted from Pstack 0.15.51. See `./attribution.md`.

1. **`capture`**. Capture the live signal on the matching surface. Examples include a CPU profile for a spinning process, heap snapshot for a leak, or browser trace for a visual glitch. Use the diagnostic tools available to the project, with `../../shipwright-diagnose/SKILL.md` for read-only investigation.
2. **`reduce`**. Isolate the hot function, retainer chain to a root, or loop firing without input. Delegate bulky parsing to an authorized read-only worker if available. For supported formats use `../../shipwright-diagnose/scripts/trace_to_sqlite.py`.
3. **`prove`**. Seek independent runtime evidence for the mechanism. Instrumentation that changes live code or state requires an explicit grant and a safe target, such as a disposable reproduction. With read-only scope, use non-mutating observation. If safe observation cannot confirm the mechanism, report the hypothesis and limit. Reverting a live change would still be a write.
4. **`report`**. Map the mechanism to file, symbol and allocation or scheduling line. Report capture, reduced result, proof or gap, and paths. Throughput checkpoint `n/a, read-only forensics` applies to read-only runs. A subsequent authorized code change uses `./bug-fix.md` or `./perf-issue.md`. Post-merge incident triage can use `../../shipwright-recover/SKILL.md` within its grants.
