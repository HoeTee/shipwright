# Investigation

Adapted from the Pstack 0.15.51 Investigation playbook. See `./attribution.md`.

Use the task brief from `../../../references/flow-handoff.md`. Keep the project read-only, including its config, generated files and Git state. Trace the question and return a cited explanation or recommendation. Throughput checkpoint `n/a, read-only investigation`.

1. **`trace`**. Begin at the observed entry point and follow relevant calls, parameters and branches. Use `../../shipwright-how/SKILL.md` for an unfamiliar path and `../../shipwright-why/SKILL.md` for a question about motivation. Read project instructions and inspect relevant verification assets using `../../../references/project-work.md`. Use only checks that leave the project untouched. Put any necessary artifacts outside the target and inside the grant.
2. **`corroborate`**. Compare the explanation against source locations and any available read-only runtime observation. Report what you observed, inferred, or could not verify. If the explanation invalidates the user's premise, cite the evidence. For a decision, describe the alternatives and their tradeoffs.
3. **`report`**. Return the entry, call chain, relevant locations and gotchas, with limits and the inspected revision. If asked “are we sure?”, give a judgment with evidence. Use `../../shipwright-write/SKILL.md` to edit the answer. Keep missing verification assets and proposed changes in the report. A subsequent authorized change goes to `./bug-fix.md` or `./feature.md`.
