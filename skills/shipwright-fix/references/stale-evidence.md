## Which evidence is stale

For every rework, first list: what changed → which check inputs changed → what must be rerun → which original evidence still holds. Judge by actual call / input relations, not by file extension or lines changed alone.

| Actual change | Verify first | Reuse condition |
|---|---|---|
| Explanatory text or doc commands | Links, the commands as written, stated prerequisites | Product / build inputs unchanged; existing run proof may be reused |
| Production logic, state, or protocol | Related normal / failure / concurrency cases, then regression per project rules | Evidence for unaffected independent components may be kept |
| Build, deployment, or resource inputs | Artifact content, config consumption, and affected startup paths | Do not keep an old artifact just because business source is unchanged |
| Only a merge commit added, tree identical | Check the combination, target baseline, and required merge checks | Do not rebuild an identical image; platform-required CI must still be met |

The project's established local and CI checks run as usual. An independent reviewer may check the author's exact-version evidence and run key targeted probes separately; with no new risk, do not duplicate the full regression just to prove independence. Locate failures first and keep the original result; a flaky case may be rechecked on its own, but cannot overwrite the failure record or claim a full pass that did not run.

Good: when only a doc command was fixed, run the command and check the new CI, keeping the verified image whose inputs did not change.
Bad: rebuilding the same image and rerunning all tests on every discussion turn, or skipping required CI because it passed locally.
