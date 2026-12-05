# Prototype

Adapted from Pstack 0.15.51. See `./attribution.md`.

1. **`decision`**. State the decision the experiment must answer, such as layout, density, behavior or timing. Use `../../shipwright-prototype/SKILL.md`. If a decision remains but no experiment can settle it, ask the user. If there is no decision and the user wants a build, use `./feature.md`.
2. **`references`**. When the design space is open, gather examples and summarize plausible directions for the user. Skip this step when the direction is settled.
3. **`build`**. Work in authorized scratch space outside production. Use the lightest rendering stack for a visual decision and the smallest script for a behavioral one. Avoid production scaffolding. Put alternatives behind a single labeled switcher and try a credible option the user did not name. See `../../../references/principles/exhaust-the-design-space.md`.
4. **`observe`**. Operate each variant on its intended surface. For visuals, save one screenshot per variant. For behavior or timing, record observed outputs, timings or frames. Flag an undecidable result. Record where the scratch experiment can be opened.
5. **`recommend`**. Report variants, evidence, tradeoffs and recommendation. The scratch artifact is throwaway. Use `../../shipwright-architect/SKILL.md` if the selected direction still needs a shape, then use `./feature.md` when building is authorized.
