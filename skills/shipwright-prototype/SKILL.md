---
name: shipwright-prototype
description: "Answer which approach is better with a throwaway prototype; for visual decisions keep a screenshot per option. Use for: a fork an experiment can answer. Do not use for: pure preference questions; ask you directly."
---

# shipwright-prototype

When to use: there is a fork an experiment can answer, including layout, interaction, density, behavior, or timing.
When not to use: there is no decision to make. Pure preference, where an experiment cannot tell options apart: ask the other side directly and give options. One or two changes with an obvious approach go to shipwright-build.

A prototype is a throwaway instrument. The real implementation goes through shipwright-build. When the chosen direction still needs a shape, go to **shipwright-architect**.

## Steps

1. First write down what this prototype is meant to decide. No decision, no prototype.
2. While the design space is still open, first look for existing approaches and gather one set of references for theme, colors, and layout, and let the other side pick a direction before starting. Skip this if the direction is already set.
3. Work in a temp directory outside production source. Use `/tmp/shipwright-<plan-id>/prototype/`. Visual decisions use the lightest HTML, CSS, and JS. Behavior or timing decisions use the smallest script that reaches the problem. No production framework, no tests, no abstractions.
4. When comparing several options, put them behind one toggle, each labeled. Give at least one variant the other side did not name. This is the principle exhaust-the-design-space (`../../references/principles/exhaust-the-design-space.md`).
5. Verify on the matching interface. Visual decisions get one screenshot per option, path `/tmp/shipwright-<plan-id>/<sha7>/variant-<letter>-<slug>.png`, and are actually operated. Behavior or timing decisions record times, output, or frames. Observation here is the test, not assertions. Undecidable or a capture of the wrong interface does not pass. Mask secrets first.
6. Give the options, trade-offs, and recommendation. When there is a plan file, record branch, SHA, and screenshot links in the plan's evidence appendix. Then stop.

Details in `references/procedure.md`. Principle experience-first (`../../references/principles/experience-first.md`): make the decision in a prototype you throw away, not in production code.

## Stop

The reply states which options were explored, evidence, trade-offs, recommendation, and the temp directory, and says plainly the prototype is throwaway. Do not merge the prototype into the repo or treat it as shippable code. Result pages go to shipwright-recap. Prototype screenshots are product interfaces and may go into evidence. The explainer page itself is not screenshotted.
