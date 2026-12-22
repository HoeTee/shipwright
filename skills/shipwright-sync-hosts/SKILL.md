---
name: shipwright-sync-hosts
description: "Probe the installed OpenCode, Codex and Claude Code hosts for CLI, model catalog and config drift, map each drift item to the Shipwright files that depend on it, and patch only those files. Use for: a host upgrade; a removed or renamed CLI flag such as --dir; a changed model or effort schema; a custom provider model missing limit.context; a broken worker dispatch. Do not use for: picking a model for one dispatch (shipwright-setup), proving a skill change works (shipwright-eval), or installing and upgrading the hosts."
---

# shipwright-sync-hosts

## When to use

When to use: OpenCode, Codex or Claude Code changed its version, CLI surface, model catalog or local config, and Shipwright has to follow. Also use it on a schedule, so drift is found before a dispatch fails.

When not to use: choosing a model for one dispatch (shipwright-setup), proving that a skill change works (shipwright-eval), or installing and upgrading the hosts themselves, which needs its own grant.

## Loop

1. **Probe.** Run `./scripts/probe_hosts.py` from this directory. It is read-only and deterministic: `--version`, `--help` and model catalog commands only, plus the structural fields of the OpenCode config. The snapshot carries versions, subcommands, watched flags, model IDs, limit numbers and path counts. It never carries a key, token, header, base URL, endpoint, local path or raw command output. Every subprocess has a timeout, reads no stdin, and the whole run stays inside `--budget` (default 8 s). Pass `--opencode-config <path>` to inspect a fixture instead of the standard config locations.
2. **Drift Report.** Compare the snapshot with `../../references/sync-hosts/drift-checklist.md`. For each row record the probe field, the observed value, the class and the mapped Shipwright file. The classes are breaking CLI or flag change, model or effort schema change, config health gap, and no drift. Always include `elapsed_ms` and every `probe_errors` entry. **In read-only mode, stop here and return the Drift Report.**
3. **Scoped Patch** (change mode only). Require an isolated worktree and an explicit grant that names the mapped files. Apply the smallest patch to only those files. Follow `../shipwright-skillsmith/SKILL.md` for a skill edit. After any change under `skills/`, run `python scripts/build_opencode_index.py` from the package root and never hand-edit `skills/index.json`. Then run `python scripts/check_distribution.py`, the affected unit tests and `skills/shipwright-sync-hosts/scripts/test_probe_hosts.py`.
4. **Eval & Human Signoff.** Hand a behavioral skill change to `../shipwright-eval/SKILL.md`. Attach the redacted snapshot and the test results to the signoff request. **Stop at human approval** before a merge, a push or any change to an installed host package.

## Drift classes

| Class | Evidence in the snapshot | Where the patch lands |
| --- | --- | --- |
| Breaking CLI or flag change | A watched flag or subcommand is missing from `flags_sample` or `subcommands` | The wrapper and adapter files named in the checklist |
| Model or effort schema change | `models.status` is not `ok`, a slug or reasoning level changed, `models_count` dropped | Model resolution and the setup resolver |
| Config health gap | `missing_limit_context_models` is not empty, or `skills_paths.all_readable` is `false` | Host health checks and the setup resolver |
| No drift | Every watched field matches the last verified run | Nothing |

## Drift Report shape

Return one line per checklist row, then the verdict.

```text
hosts.opencode.flags_sample | --dir missing | breaking CLI or flag change | scripts/run_opencode_verified.py
opencode_config.missing_limit_context_models | 15 entries | config health gap | skills/shipwright-setup/resolve_models.py
hosts.claude.version | 2.1.201 (Claude Code) | no drift | -
verdict: 1 breaking, 1 health gap, no patch applied (read-only)
```

## Guardrails

- Zero secrets and zero endpoints in the snapshot, the Drift Report and the signoff packet. Record the location and type of a secret only.
- Never open `auth.json`, `.env` or a key file. The probe refuses them by name.
- No `git push`, merge, or install, upgrade or uninstall of a host package without an explicit grant. A probe is always allowed; it changes nothing.
- Keep the watchlists in `./scripts/probe_hosts.py` current: add a flag there whenever a Shipwright file starts to depend on it.
- A skill found broken mid-task is fixed in its own PR via shipwright-skillsmith.
