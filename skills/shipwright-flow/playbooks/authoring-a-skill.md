# Authoring or modifying a skill

Adapted from Pstack 0.15.51. See `./attribution.md`.

1. **`author`**. Own the skill's voice. Use `../../shipwright-skillsmith/SKILL.md` for authoring. State the outcome and point at the types, configuration, or project instructions that define the behavior. Keep rules that change a decision. Link to another skill by its local path where that skill owns the method. If a recurring workflow has no home, propose a skill.
2. **`validate`**. Verify the `name` and `description` frontmatter, referenced files, and cross-skill paths. Run a targeted case for a structural change, for example a changed route or a missing-reference branch. Skip the case for a subjective wording edit. Report package checks that depend on missing release tooling.
3. **`deliver`**. Report the skill, design choices and check results. Use `./opening-a-pr.md` only with a PR grant. For a requested comparison of instruction variants, open `./eval.md` and preserve its cost gate.
