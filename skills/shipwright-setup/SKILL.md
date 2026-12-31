---
name: shipwright-setup
description: "Check required host capabilities, configure worker models by role, and check Git platform connections. Use directly to change local settings or from Flow when a step needs setup."
---

# shipwright-setup

## Flow check

1. Keep the current Flow brief and its pinned playbook and step. Identify the actual host and active provider configuration. List only the capabilities needed for this step. Use `local` when the step needs the local project tools. Add a Git platform check only when the step needs that operation. Resolve a worker role only before an authorized dispatch, or a media capability when the step needs it.
2. Run the `check` action in `./resolve_models.ts` as described in `../../references/setup/models.md`. For `setup-required`, verify the missing capabilities on the current host, then pass those observations to `setup` if the grant permits updating the user profile. Otherwise use `check` with the observations in this run. Explicitly rejected capabilities go through the same check with only the affected entries marked for refresh.
3. During the same check, collect sanitized `host_health` signals for the actual host as described in the model reference and pass them with the request. Record only booleans, numeric limits and model or effort identifiers. Never copy API keys, tokens, credentials, headers or private base URLs or endpoints into `host_health`, the profile file or the evidence.
4. Read `warnings` and `host_health.status` from the result. `warning` keeps the step status; fix the listed remediation when it affects the step. `setup-required` stops the dispatch: apply the remediation, then run the same check again. Pass `strict: true` in `host_health`, or `strict_host_health: true` beside it, when every warning must stop the step. An intercepted Codex model or effort, or an unhealthy OpenCode custom provider limit, is never dispatched around by guessing a default.
5. Keep the main session's launch model strictly in the Lead role. Resolve worker `(model, cli, fallback-policy)` with the 4-step Model-First + Ordered-CLI protocol (`worker-agent-order`, default `opencode` → `codex` → `claude` → `native`; heavy implementation/review work vs lightweight read-only `explore` tiering) in `../../references/setup/models.md`. Before dispatch, recheck the current worker tool, its input schema, and the proposed worktree and access. Under `fallback-policy: ask-human`, never silently swap models or fall back to Lead execution on mid-run failure; stop with `human-decision-required` and ordered `next_candidates`. Record unavailability as a gap and allow direct Lead execution only when the user explicitly requests local execution in the current turn or no worker tool exists.
6. Return to the same step with the same route, bundle, project, and authorization. Use the new observations for this invocation even when they cannot be saved.

## Direct setup

Resolve only the roles, connections, capabilities or settings the user asked to check or change. Read existing role lines, `worker-agent-order` / `worker-agent` / `fallback-policy` directives, aliases and profile records using the model reference. Show what will change when a choice is needed. Apply explicitly requested preference edits to their own lines in the existing model file. Run discovery across installed CLIs in `worker-agent-order` before accepting a concrete worker model. For OpenCode custom providers, read the model's `limit.context` and `limit.output`; for Codex, intersect the chosen slug and effort with `codex debug models`; for Claude Code, confirm the model in `/model` or `supportedModels()` and that the Agent tool is ready. Pass these as sanitized `host_health` booleans and identifiers with the request and resolve every warning before saving a choice. Leave other roles, aliases, old budget notes and user comments intact. Report the settings path, any `warnings` and any unresolved capability. Project instruction and verification files belong to their respective skills.

## Git host

For a required Git operation or a direct request to check Git, use `../../references/platforms.md`. Reuse all applicable local Git settings and the existing connection. Identify the platform from the remote, project docs or user instructions. Verify tool, login, repository, PR and CI as separate capabilities for the applicable platform or repository. Use the existing record when it still applies. Keep credentials in their existing stores and record references only. A connection check grants no push, PR, deployment or installation.
