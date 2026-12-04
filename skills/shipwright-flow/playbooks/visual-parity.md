# Visual parity

Adapted from Pstack 0.15.51. See `./attribution.md`.

1. **`baseline`**. Discover the project checks with `../../../references/project-work.md` and establish the spec before migration. Use a visual regression harness across component states, with a target capture when matching two implementations. Record the check, environment and baseline paths. Stop if a required baseline is missing or disputed. Resolve a suspect baseline with the user before editing.
2. **`migrate`**. Hold the baseline and harness fixed. Keep component structure intact when a structural change would hide a discrepancy. Migrate required shared primitives first. Then migrate one component per change. Disjoint components can use separate worktrees and owners under `../../shipwright-swarm/SKILL.md`.
3. **`diff`**. Apply the project verification dispatch. Use `../../shipwright-test/references/visual.md` and the real product surface. A nonzero image diff fails. Investigate the discrepancy and repeat per component until the diff is zero. If a driver or required comparison cannot run, report the missing evidence. Use `../../shipwright-prototype/SKILL.md` only for an isolated, bounded experiment that helps resolve the gap.
4. **`deliver`**. Report component coverage, pixel-diff result for each state, harness location and gaps. With an explicit PR grant, use `./opening-a-pr.md` per component or safe batch.
