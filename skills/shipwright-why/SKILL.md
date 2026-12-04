---
name: shipwright-why
description: "Look up design reasons and history, split into confirmed, inferred, and speculative. Use for: wanting to know why it was written this way. Do not use for: how it works, which is how."
---

# shipwright-why

When to use: wanting to know why it was written this way, including design trade-offs, regression archaeology, thresholds, and historical decisions.
When not to use: for how it works use **shipwright-how**. For a combined explanation use **shipwright-teach**.

This skill is read-only. Investigators do not write product code. The synthesizer cites and spot-checks, does not commit, and does not change external state.

## Steps

1. Frame the question: whose decision, which interface, and whether the "why" here is history, constraint, incident, or trade-off. First pin the behavior and symbols with the current code, to avoid investigating the wrong version.
2. Choose sources from `references/source-playbook.md`. Each source has a playbook in sources/ (`references/sources/`). Query only systems already connected. Source history is always checked. When the code looks defensive (null checks, retries, timeouts, rate limits, flags, egress guards, memory exhaustion), add `references/sources/incident-postmortem.md`. Git queries in the repo use `scripts/code_archaeology.py`.
3. Dispatch one independent investigator per source, with the prompt from `references/investigator-prompt.md` and that source's playbook attached. Dispatch all in the same round. Investigators only collect; they do not conclude. Sources that cannot connect or are not authorized are recorded as gaps, never invented.
4. The synthesizer first reads all of `references/epistemics.md`, then uses `references/synthesizer-prompt.md`. First write the motive with the strongest evidence, then list competing hypotheses. When two records conflict, keep both.
5. Output gives a short answer first, then evidence with sources, and finally the unknowns. Keep wording that expresses uncertainty. Do not invent organizational history.

Dispatching: see `../shipwright-how/references/hosts.md`. Full posture, the five confidence levels, and review usage: see `references/procedure.md`. Steps for the review scenario are in `references/method.md`.

## Confidence

Every judgment carries a level. Keep all five levels; do not collapse them into one "probably".

| Level | Word in the reply | Requirement |
| --- | --- | --- |
| Direct | confirmed | The author wrote the reason; cite it right next to it |
| Supported | supported | Several pieces of indirect evidence converge; cite each |
| Inferred | inferred | Not written in the record; use "looks like" or "may" and write out the reasoning chain |
| Speculative | speculative | Evidence is thin; as plausible as other explanations |
| Unknown | unknown | State what was searched, where, and what was not found |

Code can only say what it does; it is not evidence of "what the author wanted at the time". Guesses the user tucks into the question are only candidates and must be checked separately.

## Stop

Hand back the cited answer. Do not write code, open a plan, or start designing. A past reason does not mean it should still be so now, nor that the user has proposed a new goal. To change the approach, go back to shipwright-flow. The result page goes to shipwright-recap.
