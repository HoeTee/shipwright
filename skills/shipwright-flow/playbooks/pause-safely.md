# Pause safely

Adapted from Pstack 0.15.51. See `./attribution.md`.

1. **`boundary`**. Run only on an explicit pause or stop request. “Keep going” and “I'm going to bed, keep going” continue the task. Stop safely at the current atomic step. Prevent any new action, and stop active nested workers through the permitted host controls. Honor an immediate zero-write hold.
2. **`preserve`**. Use the current pause procedure in `../../shipwright-autopilot/references/pause.md` within the brief's permissions. With commit authorization, use one clear `wip:` commit for attributable edits and state if the tree is broken. Otherwise leave the existing diff intact. Do not create a PR, push, discard user changes, or take any irreversible action as part of the pause.
3. **`checkpoint`**. Save intent, progress, evidence, working tree and candidate, first unfinished step, input paths and caveats in the authorized location. Use the task checkpoint in `../../../references/project-work.md` with the v1 brief and point to the existing trail from `../../shipwright-trail/SKILL.md` if present. When no write location is authorized, include the checkpoint in the reply.
4. **`stop`**. Give the user the paths, working tree state, checkpoint commit if any, and first next action. Preserve the paused route. Resume only when instructed, using `./session-pickup.md` or the current brief directly.
