# Visual parity

Pixel-level parity is decided by image diff. The baseline is the spec. Once a baseline is set, it stays put. Do not declare parity by eye.

Evidence goes in `/tmp/shipwright-<plan-id>/<sha7>/`. Baseline screenshots use `baseline-<slug>.png`, diff images use `diff-<slug>.png`. Rules: see `../../../references/evidence.md`.

## Steps

1. Build the baseline before migrating. Screenshot each state of the current component with a visual regression tool; when comparing two implementations, screenshot the target implementation too. Without a baseline you cannot claim parity. This is a blocking condition before starting.
2. These three always hold: do not change the test tooling to get a pass, do not change the baseline to get a pass, do not change the component structure to get a pass. When the baseline looks wrong, stop and ask; do not change it.
3. Migrate one component at a time. You may parallelize by component, one owner per component, each in a separate workspace. Shared primitives migrate first; component migration does not start until that phase is done. In parallel, each writes its own directory, so no one changes the same state at once. Principle separate-before-serializing-shared-state (`../../../references/principles/separate-before-serializing-shared-state.md`), see the shared principles directory (`../../../references/principles/README.md`).
4. Each component is compared against the baseline by image diff in the matching interface. A non-zero diff is a failure. Find where the pixels differ. Finish only when this component's diff is back to zero.
5. A component, or a batch of components that can merge safely, goes to shipwright-ship to open a PR.

## Reply

The reply states: which components were migrated, each one's diff result, where the baseline tool is, and what remains.
