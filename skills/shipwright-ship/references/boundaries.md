## One PR per acceptable change

One user goal defaults to one PR that can be independently accepted, merged, and recovered; implementation may use several commits. When splitting a large change lowers review risk, first state each PR's independent acceptance point and dependencies; do not mechanically split into several PRs just because the directories have several layers.

Follow user-specified batches, platform limits, or genuinely independent delivery boundaries. Stacked PRs keep an explicit order; prepare all necessary material first to avoid repeating the same investigation serially. When merging, check the new target base and platform bars; unchanged source content and evidence that still holds may be reused; an identical tree cannot bypass checks the platform requires.

Good: a module reorganization may be implemented in several commits and reviewed as one PR with the complete result; an independently releasable API-compatible change and the later client migration may be separate PRs.
Bad: opening one PR each for the rules layer, execution layer, and integration layer of one approach that cannot be used independently, without explaining how that split lowers risk.
