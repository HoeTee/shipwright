# Host drift checklist

Use with `../../skills/shipwright-sync-hosts/scripts/probe_hosts.py` (the shipwright-sync-hosts skill). The probe prints one JSON snapshot; this file turns its fields into drift items and names the Shipwright files each item reaches. Snapshot keys used below: `hosts.<host>` with `installed`, `command_name`, `version`, `subcommands`, `flags_sample`, `models` and `probe_errors`; `opencode_config` with `status`, `providers`, `missing_limit_context_models` and `skills_paths`.

## Drift classes

| Class | Probe evidence | Change-mode action |
| --- | --- | --- |
| Breaking CLI or flag change | `version` moved, `flags_sample` lost a watched flag, `subcommands` lost a command, `probe_errors` is non-empty | Patch the mapped script or adapter and its tests |
| Model or effort schema change | `models.status` is not `ok`, `models[]` lost `slug` or `supported_reasoning_levels`, `models.providers` changed | Patch the resolver and the catalog reference |
| Config health gap | `opencode_config.missing_limit_context_models` is non-empty, `opencode_config.skills_paths.all_readable` is `false` | Report the gap and patch only the mapped reference or resolver |
| No drift | Every watched signal matches this checklist | Record the snapshot; change nothing |

## Baseline recorded by Plan 001

A difference from this row is a drift item, not automatically a bug. Confirm it against the host's release notes before patching.

| Host | `version` | `subcommands` must still contain | `flags_sample` must still contain |
| --- | --- | --- | --- |
| OpenCode | 1.19.6 | `run`, `models`, `session`, `serve`, `attach`, `agent` | `--dir`, `--format`, `--model`, `--session`, `--continue`, `--auto`, `--agent`, `--variant`, `--attach`, `--file`, `--fork`, `--port`, `--title` |
| Codex | codex-cli 0.174.0 | `debug`, `exec`, `resume`, `app-server`, `mcp` | `--model`, `--config`, `--profile`, `--sandbox`, `--cd`, `--ask-for-approval`, `--dangerously-bypass-approvals-and-sandbox`, `--enable`, `--disable`, `--strict-config` |
| Claude Code | 2.1.201 (Claude Code) | `agents`, `mcp`, `plugin`, `update` | `--model`, `--print`, `--output-format`, `--permission-mode`, `--dangerously-skip-permissions`, `--agents`, `--agent`, `--allowed-tools`, `--resume`, `--continue`, `--session-id`, `--add-dir`, `--settings`, `--background`, `--bare`, `--effort` |

## Mapping table

| Host | Drift signal | Probe field | Affected Shipwright files | What to update |
| --- | --- | --- | --- | --- |
| OpenCode | `run` flag removed or renamed (`--dir`, `--format json`, `--session`, `--model`, `--continue`) | `hosts.opencode.flags_sample`, `hosts.opencode.subcommands` | `../../scripts/run_opencode_verified.py` | `base_args` built for `opencode run`, the `--session` resume arguments, and `opencode_command` for `.cmd`/`.bat` shims |
| OpenCode | JSON event schema changed (`type`, `properties`, `sessionID`) | new release notes plus a failing verified run | `../../scripts/run_opencode_verified.py` | `session_from` field candidates and the event validation that feeds the verification state |
| OpenCode | `opencode models` output or provider list changed | `hosts.opencode.models.status`, `models.providers`, `models_count` | `../setup/models.md` | Catalog discovery command and the OpenCode row of the host table |
| OpenCode | Custom provider model lacks a positive numeric `limit.context` | `opencode_config.missing_limit_context_models` | `../setup/models.md`, `../../skills/shipwright-setup/resolve_models.py` | `opencode_missing_limit_context` health check, `limit_context` / `limit_output` signals; never the user's config |
| OpenCode | Non-positive or non-numeric `limit.output` | `opencode_config.providers.<p>.models.<m>.has_limit_output` | `../setup/models.md`, `../../skills/shipwright-setup/resolve_models.py` | `opencode_invalid_limit_output` health check |
| OpenCode | A configured skills path is unreadable | `opencode_config.skills_paths.all_readable` | `../setup/models.md`, `../../skills/shipwright-setup/resolve_models.py` | `skills_paths_readable` signal and `opencode_skills_path_unreadable` |
| OpenCode | Config file moved, renamed or changed shape | `opencode_config.status` (`missing`, `invalid`, `refused`) | `../../skills/shipwright-sync-hosts/scripts/probe_hosts.py`, `../setup/models.md` | `default_config_paths` candidates and the allowlisted extraction; keep `../setup/models.md` in step with the health field names |
| OpenCode | Session or mode lifecycle changed (`--session`, `--continue`, `--fork`, `session` subcommand) | `hosts.opencode.flags_sample`, `hosts.opencode.subcommands` | `../process.md` | Stages and Run record handoff that assume exact-session resumption |
| Codex | `codex debug models` schema or reasoning levels changed | `hosts.codex.models.status`, `models[].slug`, `models[].supported_reasoning_levels` | `../setup/models.md`, `../../skills/shipwright-setup/resolve_models.py` | Codex catalog evidence row, `live_models` normalization, `codex_model_not_in_live_catalog`, `codex_effort_unsupported` |
| Codex | Catalog command fails on a `CODEX_HOME` mismatch | `hosts.codex.probe_errors` contains `debug models:error` | `../setup/models.md`, `../../skills/shipwright-setup/resolve_models.py` | `codex_home_matches_host` signal; record only the boolean |
| Codex | `debug`, `exec`, `resume` or `app-server` subcommand removed or renamed | `hosts.codex.subcommands` | `../setup/models.md`, `../process.md` | Catalog evidence alternatives (App Server `model/list`) and session lifecycle assumptions |
| Codex | Config or hook layout changed (`config.toml`, `[hooks.state.*]`, `CODEX_HOME`) | `hosts.codex.version` major or minor bump | `../../scripts/migrate_codex_hooks.py` | The seven retired hook state keys and the `[hooks.state."..."]` section pattern it edits |
| Claude Code | CLI or SDK model surface changed (`supportedModels()`, Agent tool) | `hosts.claude.version`, `hosts.claude.subcommands`, `hosts.claude.flags_sample` | `../setup/models.md`, `../../adapters/dispatch.md` | Claude Code catalog evidence row, `agent_tool_ready` dispatch evidence, worker dispatch wrapper |
| Claude Code | Worker flags changed (`--print`, `--output-format`, `--agents`, `--permission-mode`, `--dangerously-skip-permissions`) | `hosts.claude.flags_sample` | `../../adapters/dispatch.md`, `../process.md` | Worker dispatch wrapper and the grants a non-interactive worker needs |
| Claude Code | No model list is probed by design | `hosts.claude.models.catalog_source` = `interactive-or-sdk` | `../setup/models.md` | Keep `/model` or the SDK as the only catalog evidence; never add an interactive call to the probe |
| All | Executable resolution changed (`.exe`, `.cmd`, PATH, WSL fallback paths) | `hosts.<host>.installed`, `hosts.<host>.command_name`, `is_wsl` | `../../adapters/orca/dispatch.py`, `../../scripts/run_opencode_verified.py` | `resolved_cli` (`shutil.which` names) and `opencode_command` shim handling |
| All | Resolver warning codes renamed | a new code in a resolver result | `../../skills/shipwright-setup/resolve_models.py`, `../setup/models.md` | Keep the reference table and the warning codes identical, with `../../skills/shipwright-setup/test_resolve_models.py` |
| All | Help layout changed so a parser misses commands | `subcommands` empty while `probe_errors` is empty | `../../skills/shipwright-sync-hosts/scripts/probe_hosts.py`, `../../skills/shipwright-sync-hosts/scripts/test_probe_hosts.py` | `parse_help_subcommands` and its fixtures for the new layout |

## Per-host checklist

### OpenCode

- [ ] `hosts.opencode.installed` is `true`; otherwise record the host as absent and stop its rows.
- [ ] `version` matches the baseline, or the jump is listed as a breaking CLI change candidate.
- [ ] `flags_sample` still contains `--dir`, `--format`, `--model`, `--session` and `--continue`; a missing `--dir` breaks `../../scripts/run_opencode_verified.py` immediately.
- [ ] `subcommands` still contains `run`, `models` and `session`.
- [ ] `models.status` is `ok`; `models.providers` still lists every provider that `../setup/models.md` names.
- [ ] `opencode_config.status` is `ok` and `missing_limit_context_models` is empty.
- [ ] `skills_paths.all_readable` is `true`.

### Codex

- [ ] `hosts.codex.installed` is `true` and `version` matches the baseline.
- [ ] `subcommands` still contains `debug`, `exec` and `resume`.
- [ ] `models.status` is `ok`; otherwise `probe_errors` names the failing call and the item is a catalog schema or `CODEX_HOME` finding.
- [ ] Every `models[]` entry keeps `slug` and `supported_reasoning_levels`; a renamed field is a model schema change.
- [ ] The reasoning level names are the ones `../setup/models.md` uses in the candidate order (`low` to `ultra`).
- [ ] `flags_sample` still contains `--model`, `--config` and `--profile`.

### Claude Code

- [ ] `hosts.claude.installed` is `true` and `version` matches the baseline.
- [ ] `models.catalog_source` is `interactive-or-sdk` and `models.status` is `not-probed`.
- [ ] `subcommands` still contains `agents` and `mcp`.
- [ ] `flags_sample` still contains `--model`, `--print`, `--output-format`, `--agents` and `--permission-mode`; a missing worker flag is a dispatch-wrapper change for `../../adapters/dispatch.md`.

## Zero-secret rules

- Probe output carries identifiers, counts and booleans only. Never add raw command output, error text, environment values, config file paths, provider display names, headers or options to a snapshot or report.
- Never open or quote `auth.json`, `.env` files, key files, tokens, API keys, authorization headers, base URLs or endpoints. Record a secret's location and type only.
- The config extraction is an allowlist: provider name, model name, numeric `limit.context` and `limit.output`, and skills path counts. Any new field needs a mapped consumer, a unit test and a zero-secret assertion in `../../skills/shipwright-sync-hosts/scripts/test_probe_hosts.py` before it is added.
- Redact the snapshot before attaching it to evidence: keep `version`, `subcommands`, `flags_sample`, `models_count`, `providers`, `missing_limit_context_models`, `skills_paths` and `probe_errors`.

## Human signoff rules

- Read-only mode returns the Drift Report and stops.
- Change mode needs an isolated worktree and an explicit grant for every mapped file; patch only those files.
- Stop at human approval before any merge, `git push`, or update of an installed host package. A host upgrade is the user's action, never this skill's.
- Behavioral skill changes go to the shipwright-eval skill before signoff; the snapshot and test output are the evidence.
