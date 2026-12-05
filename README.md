<p align="center"><img src="assets/shipwright-icon.svg" width="64" height="64" alt=""></p>

# Shipwright

Shipwright guides a coding task from investigation through verified delivery and a human merge decision. Start with `shipwright-flow`. It selects a playbook, records the current step and acceptance conditions, and carries them through setup, delegation, and resumption.

[简体中文](https://github.com/HoeTee/shipwright/blob/main/docs/README.zh-CN.md)

**Source snapshot `1.1.2-local.9`** · 52 public skills · 22 playbooks · four buildable host packages

## Workflow

| What you are doing | Skill | What you get |
| --- | --- | --- |
| Start or resume a task | `shipwright-flow` | One primary playbook and a task brief with the next unfinished step |
| Investigate or plan | `shipwright-how`, `shipwright-diagnose`, `shipwright-plan` | A traced explanation, a reproduced problem, or a plan another agent can run |
| Build and check a change | `shipwright-build`, `shipwright-test` | A bounded change and evidence from the affected interface or checks |
| Review and fix | `shipwright-review`, `shipwright-fix` | Findings tied to a candidate commit and a review of any fixes |
| Open or follow a PR | `shipwright-ship` | A pull request and, when requested, its review and CI status |
| Prepare or land a candidate | `shipwright-signoff`, `shipwright-land` | A review packet and a merge of the independently verified commit when authorized |

The [Flow brief](references/flow-handoff.md) carries the scope, acceptance criteria, and evidence. Delegated steps use [native workers or an eligible Orca coordinator](adapters/dispatch.md). The [delivery procedure](references/delivery.md) checks the exact commit before an external operation and defines how to produce a chat summary and standalone HTML report from the same evidence.

## Anatomy

```text
skills/                    Public skills and Flow playbooks
references/                Task, verification, and delivery procedures
adapters/                  Host dispatch and the Orca adapter
scripts/                   Verification, migration, and reporting tools
packaging/build.py         Four host packages from a pinned Git commit
```

## Quick start

Use Python 3.11 or newer and Git to build the packages from a checkout containing this README. HTML reporting requires Node.js 20 or newer.

```powershell
python -B packaging/build.py --commit (git rev-parse HEAD) --output ./shipwright-packages
```

Choose a new output directory. The build produces extracted directories, ZIPs, file manifests, and a `release.json` with their source commit and checksums. Keep the entire extracted package in a persistent directory so the skills can resolve their shared files.

| Host | Load the extracted package | Start a task |
| --- | --- | --- |
| Codex | Run `codex plugin marketplace add "<Codex package directory>"`, then `codex plugin add shipwright@shipwright-local`. For an existing `shipwright-local` marketplace, update its registration to the new package path. | `$shipwright:shipwright-flow` in a new session |
| Claude Code | Run `claude --plugin-dir "<Claude Code package directory>"` to load it for one session. For a persistent install, add the directory with `claude plugin marketplace add` and run `claude plugin install shipwright@shipwright-local`. | `/shipwright:shipwright-flow` |
| Cursor | Copy the Cursor package to `~/.cursor/plugins/local/shipwright` or `%USERPROFILE%\.cursor\plugins\local\shipwright` on Windows. Reload and check **Customize → Plugins**. Local plugin import depends on your account policy. | Ask for `shipwright-flow` |
| OpenCode | Add the absolute path of the extracted `skills/` directory to the `skills` array in your config. Use forward slashes in Windows JSON paths. Run `opencode debug skill` to check discovery. | Ask for `shipwright-flow` |

Give Flow a task and a stopping point. For example, “Use Shipwright Flow to reproduce the orders export error, fix it locally, and verify the CSV through the browser. Stop after reporting the local result.”

## Evidence

The `1.1.2-local.9` acceptance used the package source commit `9a25ddba642c01d6544dfbd6463cbc6eb0ab6298`.

| Target | What the acceptance exercised |
| --- | --- |
| Windows Codex CLI, desktop backend, and VS Code backend | All three binaries discovered 52 skills and zero Shipwright hooks and completed the same read-only Orders investigation. |
| Claude Code | An isolated profile registered the marketplace, installed the plugin, and discovered 52 skills. |
| Cursor | The package passed file and manifest checks. The isolated desktop reached the sign-in screen. |
| OpenCode | An isolated run using the OpenCode binary discovered 52 skills through relative and absolute configuration paths. |

The historical [Click benchmark](https://github.com/HoeTee/shipwright/blob/36370a542a0fedc287739e00bf81f3ba7b91d182/eval/results/2026-11-round2/report.md) compared an earlier Shipwright snapshot with the same agent running without skills. Both arms passed 30 of 32 hidden-test runs. The skills arm changed 43.4% fewer non-test Python lines on the report's aggregate measure. Those results describe that benchmark, its tasks, and that snapshot.

## FAQ

- **How do I verify a package?** Run `python scripts/check_distribution.py --root .` from the extracted plugin root. In the Codex marketplace package, use the plugin root under `plugins/`.
- **What happens to old hooks?** This snapshot registers zero Shipwright hooks. Run `python scripts/migrate_codex_hooks.py PATH_TO_CONFIG` to preview retired entries in a legacy profile. Keep a backup and stop the host before applying an authorized migration with `--apply`.
- **How does a task resume?** Flow validates the saved brief and continues from the first unfinished step. The [verification lifecycle](references/verification-lifecycle.md) describes project checks and recovery.
- **Can it merge a PR?** Landing requires authorization and independent evidence for the current candidate. The [delivery procedure](references/delivery.md) specifies the checks.

## Built on

- [Pstack 0.15.51](skills/shipwright-flow/playbooks/attribution.md) supplied the source playbooks. Shipwright adapts them to its task brief, host dispatch, and delivery procedures.
- [Vendored HTML renderer notices](scripts/vendor/answer-me-with-html/README.md)

[MIT](LICENSE) © HoeTee/shipwright
