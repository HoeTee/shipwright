# Local Orca adapter

Run the adapter from the package that supplied the current Shipwright step and from the actual coordinator shell. Keep one common audit directory outside the project. The coordinator must already own the Run. Placement on another machine requires the owning coordinator to resolve it using the installed guide.

```text
python <package>/adapters/orca/dispatch.py route --orca --run <run>
python <package>/adapters/orca/dispatch.py create <assignment.json> --run <run> --audit <dir>
python <package>/adapters/orca/dispatch.py start <assignment.json> --run <run> --audit <dir>
python <package>/adapters/orca/dispatch.py observe <assignment.json> --run <run> --audit <dir>
python <package>/adapters/orca/dispatch.py event <assignment.json> --run <run> --audit <dir> --input <mail-row.json>
python <package>/adapters/orca/dispatch.py reply <assignment.json> --run <run> --audit <dir> --target <message-id> --input <answer.txt>
python <package>/adapters/orca/dispatch.py recover <assignment.json> --run <run> --audit <dir>
python <package>/adapters/orca/dispatch.py retry <assignment.json> --run <run> --audit <dir> --input <retry-grant.json>
```

`recover --target task-create` replays a known creation. Plain `recover` addresses the current launch attempt. For an unconfirmed reply, use `recover --target reply-<message-id>` for its original request. On a truncated launch receipt without an ID, inspect the Run's worker list. If an exact matching Dispatch exists, `recover --target <dispatch-id>` checks its Run, Task, retry chain and launch parameters before recording the existing attempt. Leave an unresolved start pending and report the evidence gap.

## Assignment JSON

| Key | Input |
| --- | --- |
| `feature` | Unique stable slug for each feature, read-only slice or arena seat in the Run. |
| `instructions`, `evidence_dir` | Self-contained scoped work and absolute evidence path. Include expected outcomes and the report format. |
| `brief` | Existing Flow v1 record. Pin the Flow entry, handoff, playbook, model resolver, adapter script, private skill and instructions used. Project baseline and candidate are full commits. The candidate is the required starting HEAD. |
| `inputs` | Optional map of uncommitted inputs from worktree-relative paths to SHA-256 digests. Use a verified existing worktree containing the inputs. |
| `deps` | Orca Task IDs. Verify Git ancestry separately. |
| `placement` | `mode`, `reason` and placement details. For `new-top-level`, give `repo: "id:<registered-repo>"`. For `new-child`, the caller's repo is the default. For `existing` or read-only `current`, give absolute `path` and `owner` matching the feature. For `reuse`, also give the exact `terminal` and `prior_dispatch` confirmed by Orca after prior settlement. |
| `agent`, `role`, `model_request` | Orca agent, Shipwright role and setup resolver input backed by actual execution-host evidence. Optional `model_settings` points to an isolated profile. Use `requested_id: null` with verified inheritance/default and the observed model fields when launch overrides are unavailable. An override requires `user_named_model` with the exact request ID. An OpenCode override also needs `execution_host_cli_verified: true`. |

Use `spec` to render the exact cold brief without making Orca calls. The worker runs `worker-check` before editing and saves its output. This checks the pinned package bytes, Git project, actual starting HEAD and required uncommitted inputs. A matching mirror of the package works if its files match every pin.

The retry file supplies `authorized: true`, `same_task`, `cause_changed`, `effects_reconciled`, explicit `placement` and optional fresh `model_request`. Refer to evidence in the cause and effects fields. Keep the original brief and any exact workspace path it pins.

## Evidence

Save the host decision, caller, Run and package pin. The journal preserves the plan, operation intent, original stdout and stderr, preflight model selection, recovered requests, worker observations, mail and per-Dispatch settlement. Save the pre-edit worker check, effective host/workspace and model from Orca, exact product commands and outputs, and candidate SHAs. The adapter returns null for an unobserved effective model.

## Split-pane Lead & Workers view

`split_panes.py` opens one `Lead (Neon)` tab alongside one or more `Workers (glm-5.4)` tabs, with at most **4 workers (2×2 split panes)** per Worker tab. When more than 4 workers run simultaneously, additional Worker tabs are created automatically and numbered (`Workers (glm-5.4) #1`, `Workers (glm-5.4) #2`, ...). Every pane runs the same script in `watch` mode: the Lead pane refreshes `git branch -vv`, each worker's log size and event count and the lead log tail; each Worker pane formats OpenCode JSONL events (`step_start`, `tool_use`, `text`, `error`, `step_finish`). Bearer tokens, `sk-` keys, `apiKey`/`token`/`secret`/`password` values and every `http(s)://` URL are replaced with `[REDACTED]` before anything reaches a pane.

```text
python <package>/adapters/orca/split_panes.py layout --repo <path> --log-dir <path> --worker <slug> [--worker <slug> ...] [--lead-title "Lead (Neon)"] [--workers-title "Workers (glm-5.4)"] [--lead-log <path>] [--shell wsl.exe] [--orca-cli <path>] [--environment local] [--worktree current]
python <package>/adapters/orca/split_panes.py watch --mode lead --repo <path> --log-dir <path> --workers <slug,slug> [--lead-log <path>] [--once]
python <package>/adapters/orca/split_panes.py watch --mode worker --log-dir <path> --name <slug> [--once]
```

Worker slugs match `<log-dir>/<slug>*.jsonl`. The Orca CLI resolves from `--orca-cli`, then `$ORCA_CLI_COMMAND`, then `orca-ide` or `orca` on `PATH`; without one, `layout` prints `{"ok": false, "reason": "orca_cli_unavailable"}` and exits 1. The Lead tab runs the `lead` watch command; Worker tab #1 is created with `--focus` and every pane receives `set-pane-title` with its slug. Inside each Worker tab (capped at 4 panes, 2×2), two workers split Worker 1 `horizontal`, three split Worker 1 `horizontal` then `vertical`, and four complete the 2×2 grid with a `vertical` split on the right pane; worker 5+ spills into a new numbered Worker tab (`#2`, `#3`, ...). `--shell wsl.exe` (the default) rewrites `C:\` paths in the pane commands to `/mnt/c/`. The result is `{"ok": true, "lead_handle": "term_...", "workers": [{"name": "...", "handle": "term_..."}], "worker_tabs": [{"index": 1, "title": "...", "workers": [...]}]}`, reading each `term_...` handle from wherever the Orca response places it.
