---
name: shipwright-roadmap
description: "Feature direction suggestions backed by repo evidence. Use for: which feature to build next. Do not use for: finding bugs, which is audit."
---

# shipwright-roadmap

When to use: asked which feature to build next, or the request contains `next`, `features`, or `roadmap`.
When not to use: bugs, security issues, and debt use **shipwright-audit**. An approach ready to become a plan uses **shipwright-plan**.

This skill is read-only. It gives options backed by repo evidence; it does not decide strategy or write code.

## Steps

1. Recon first. Intent docs beat directions guessed from code. The recon checklist is in the shared `../../references/recon.md`. Do not propose what decision docs already rejected; just record the contradiction.
2. Check only the direction category, deeper than an ordinary audit. The grounding rules and five kinds of signals are in `references/direction.md`. Every suggestion must cite evidence in the repo. A sentence that would hold for any similar project ("add dark mode", "add AI") is not a finding.
3. `next` / `features` / `roadmap` give 4 to 6 items. Directions handed over from an ordinary audit are at most 2 to 4, placed after the defect table, not mixed in with bugs.
4. Each item states evidence, trade-offs, and a rough effort, and says the effort is rough. Impact states who needs it and why now. Confidence states how solid the evidence is, not "this is surely the right product decision".
5. Items the other side picks go to shipwright-plan, usually written as design or probe plans: investigate, prototype, fix the interface, list open questions. Not a plan that finishes the whole feature. Forks an experiment can answer go to shipwright-prototype first. New modules or interfaces go to shipwright-architect.

When a trade-off pits "easy to implement" against "smoother for the people using it", choose the latter. The principle is experience-first (`../../references/principles/experience-first.md`), in the shared principles directory, not repeated here.

## Stop

Stop at the options and the other side's choice. Do not write directions as P0/P1/P2 defects. Do not start implementing. Result pages go to shipwright-recap.
