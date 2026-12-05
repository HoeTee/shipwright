# Trace forensics

Adapted from Pstack 0.15.51. See `./attribution.md`.

1. **`identify`**. Keep the existing capture read-only. Identify its format and use an appropriate parser or viewer. See `../../shipwright-diagnose/references/trace-forensics.md`. For a large capture use an authorized worker in read-only scope and keep the reduced evidence in the main thread.
2. **`transform`**. Convert the raw artifact into a queryable form in authorized scratch space. For example, load supported JSON traces into SQLite with `../../shipwright-diagnose/scripts/trace_to_sqlite.py`.
3. **`narrow`**. Ask the question the capture can answer. Query the frames that hold elapsed time or follow the retainer chain and wait reason.
4. **`attribute`**. Map hot frames to files, symbols and lines. If source symbols are unavailable, identify the mapping gap. Diff paired captures when present. Otherwise state the strongest supported hypothesis and its limits.
5. **`report`**. Return format, path, finding, source attribution and whether the paired capture confirmed it. Throughput checkpoint `n/a, read-only forensics`. If authorized later, use `./bug-fix.md` or `./perf-issue.md` once the cause is known.
