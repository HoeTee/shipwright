# Spec axis

Read this in step 4 of `../SKILL.md`. The spec axis asks whether the change does what was asked. The standards findings ask whether the change is built well. Report the two lists apart, so one cannot hide the other.

## Requirement source

Build the effective requirement set from all applicable sources:

1. The original user request and later explicit amendments from this task. Include them in reviewer handoffs; reviewers do not inherit the chat.
2. The current Agreed brief, linked issue with answered questions, and applicable plan.
3. Mark explicitly replaced requirements as superseded. A later user correction overrides the earlier plan on that point; keep unaffected requirements. If sources conflict without a clear amendment, report the conflict rather than silently choosing the first document.

A chat request is a requirement source even without a document. Try to retrieve missing handoff context before writing `spec axis: no requirement source`; report the resulting verification gap. Do not write new repo files during this read-only check.

Example: the user changes A to B after the plan was written; check B and mark A superseded. A request to change button text does not authorize changing its click behavior, even when no issue exists.

## Three checks

Quote the requirement line for every finding.

- **Missing or partial.** A requirement asks for it, and the diff does not do it, or does only part of it.
- **Extra.** The diff does something no requirement asks for. Extra scope is a finding even when the code is good, because nobody agreed to it.
- **Wrong.** The diff seems to do it, but behaves differently from the requirement. Give the concrete input and the wrong result, as for every finding.

## Report

Put the findings under `### Spec`, next to `### Standards`. Use the same P0 / P1 / P2 levels. Do not merge or rerank the two lists. End with one line per list: the count and the worst finding.

A change can pass one list and fail the other. Code that meets every standard can still build the wrong thing. Code that does exactly what was asked can still break the project rules.
