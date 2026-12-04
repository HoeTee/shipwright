---
name: shipwright-setup
description: "Check required host capabilities, configure worker models by role, and check Git platform connections. Use directly to change local settings or from Flow when a step needs setup."
---

# shipwright-setup

## Flow check

1. Keep the current Flow brief and its pinned playbook and step. Identify the actual host and active provider configuration. List only the capabilities needed for this step. Use `local` when the step needs the local project tools. Add a Git platform check only when the step needs that operation. Resolve a worker role only before an authorized dispatch, or a media capability when the step needs it.
2. Run the `check` action in `./resolve_models.py` as described in `../../references/setup/models.md`. For `setup-required`, verify the missing capabilities on the current host, then pass those observations to `setup` if the grant permits updating the user profile. Otherwise use `check` with the observations in this run. Explicitly rejected capabilities go through the same check with only the affected entries marked for refresh.
3. Keep the main session's launch model. Before dispatch, recheck the current worker tool, its input schema and the proposed worktree and access. Use the resolution and receipt procedure in the model reference. Record unavailability as a gap for the affected step. Continue locally when its scope and independence requirements permit.
4. Return to the same step with the same route, bundle, project, and authorization. Use the new observations for this invocation even when they cannot be saved.

## Direct setup

Resolve only the roles, connections, capabilities or settings the user asked to check or change. Read existing role lines, aliases and profile records using the model reference. Show what will change when a choice is needed. Apply explicitly requested preference edits to their own lines in the existing model file. Run discovery before accepting a concrete worker model. Leave other roles, aliases, old budget notes and user comments intact. Report the settings path and any unresolved capability. Project instruction and verification files belong to their respective skills.

## Git host

For a required Git operation or a direct request to check Git, use `../../references/platforms.md`. Reuse all applicable local Git settings and the existing connection. Identify the platform from the remote, project docs or user instructions. Verify tool, login, repository, PR and CI as separate capabilities for the applicable platform or repository. Use the existing record when it still applies. Keep credentials in their existing stores and record references only. A connection check grants no push, PR, deployment or installation.
