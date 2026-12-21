<h1 align="center"><img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-logo.png" width="64" height="64" alt="Shipwright" valign="middle"> Shipwright</h1>

<p align="center">
  <em>Built on pstack, extended for multi-host routing, zero-hook delivery, and human-gated merges.</em>
</p>

<p align="center">
  <a href="https://github.com/HoeTee/shipwright/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/HoeTee/shipwright/ci.yml?style=flat-square&label=CI" alt="CI"></a>
  <a href="https://github.com/HoeTee/shipwright/releases/tag/v1.2.0"><img src="https://img.shields.io/badge/release-v1.2.0-111111?style=flat-square" alt="Release v1.2.0"></a>
  <a href="references/platforms.md"><img src="https://img.shields.io/badge/packages-Codex%20%C2%B7%20Claude%20Code%20%C2%B7%20Cursor%20%C2%B7%20OpenCode-111111?style=flat-square" alt="Packages for Codex, Claude Code, Cursor, and OpenCode"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-111111?style=flat-square" alt="MIT license"></a>
</p>

<p align="center">
  <sub><a href="https://github.com/HoeTee/shipwright/blob/main/docs/README.zh-CN.md">Chinese</a> &middot; <a href="https://github.com/HoeTee/shipwright/blob/main/docs/README.ja.md">Japanese</a> &middot; <a href="https://github.com/HoeTee/shipwright/blob/main/docs/README.ko.md">Korean</a></sub>
</p>

<p align="center">
  <strong>Shipwright v1.2.0</strong> · 55 public skills · 23 playbooks · Built on pstack<br>
  <a href="https://github.com/HoeTee/shipwright/releases/tag/v1.2.0">Download v1.2.0 packages for Codex, Claude Code, Cursor, and OpenCode</a>
</p>

<p align="center">
  <img src="docs/media/shipwright-pstack-layer.png" width="880" alt="Shipwright v1.2.0 builds on pstack 0.15.51 (22 playbooks, principles, statechart, eval, reframe, no-prose) and extends it with model routing, host sync, Orca 2x2 parallel worktrees, and safety gates into 4 zero-hook host packages (Codex, Claude Code, Cursor, OpenCode) with explicit human merge.">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-workflow.gif" alt="Task, Plan, Build, then Review and Fix loop until clear, then Ship and a human merge.">
</p>

## Core skills

Shipwright uses `pstack` as its workflow foundation and extends it across hosts, model routing, parallel worktrees, and explicit delivery gates.

| What you're doing | Skill | Core principle |
| --- | --- | --- |
| Start a task | [shipwright-flow](skills/shipwright-flow/SKILL.md) | Choose one of 23 playbooks and record scope and stopping rules. |
| Configure host & model routing | [shipwright-setup](skills/shipwright-setup/SKILL.md) | Route planning, execution, and review to live host models with effort caps and ask-human fallback. |
| Check host CLI or catalog drift | [shipwright-sync-hosts](skills/shipwright-sync-hosts/SKILL.md) | Probe installed OpenCode, Codex, and Claude Code CLIs and patch only drifted files. |
| Reframe a vague brief | [shipwright-reframe](skills/shipwright-reframe/SKILL.md) | Map informal goals to domain vocabulary before planning or editing. |
| Write the plan | [shipwright-plan](skills/shipwright-plan/SKILL.md) | Write a plan a new agent can run without chat history. |
| Make the change | [shipwright-build](skills/shipwright-build/SKILL.md) | Bring back proof from the real product, not mocks alone. |
| Check and fix defects | [shipwright-review](skills/shipwright-review/SKILL.md) / [shipwright-fix](skills/shipwright-fix/SKILL.md) | Review is read-only; Fix owns the 3-round AI review cap. |
| Verify models or skills | [shipwright-statechart](skills/shipwright-statechart/SKILL.md) / [shipwright-eval](skills/shipwright-eval/SKILL.md) | Prove state transitions with TLC/Mermaid and test skill edits with blinded evals. |
| Prevent repeat bugs & prune prose | [shipwright-prevent](skills/shipwright-prevent/SKILL.md) / [shipwright-no-prose](skills/shipwright-no-prose/SKILL.md) | Encode rules into types, lints, or tests with activation proof; ablate leftover prose. |
| Ship, sign off, and land | [shipwright-ship](skills/shipwright-ship/SKILL.md) / [shipwright-signoff](skills/shipwright-signoff/SKILL.md) / [shipwright-land](skills/shipwright-land/SKILL.md) | Follow CI, hand a person the packet, and never merge without explicit confirmation. |

The [skills directory](skills/) contains 55 public skills. Flow routes 23 playbooks (22 adapted from `pstack` 0.15.51 plus [ui-design](skills/shipwright-flow/playbooks/ui-design.md)).

## Anatomy

Every skill file uses the same two front matter fields and keeps only the sections it needs.

```
┌────────────────────────────────────────────────────────────────────┐
│ skills/shipwright-*/SKILL.md                                       │
│                                                                    │
│ ┌─ frontmatter ──────────────────────────────────────────────────┐ │
│ │ name: shipwright-<skill>                                       │ │
│ │ description: when to use it, and when not                      │ │
│ └────────────────────────────────────────────────────────────────┘ │
│ # title                                                            │
│ When to use       -> entry triggers and exclusions                 │
│ Steps / Procedure -> ordered work and verification gates           │
│ Handoff           -> next stage skill                              │
│ Stop              -> explicit boundary and non-goals               │
│                                                                    │
│ references/*.md   -> domain rules and templates                    │
│ scripts/          -> checkers, resolvers, and runners              │
└────────────────────────────────────────────────────────────────────┘
```

The plugin source tree:

```
shipwright/
  skills/                 55 public skills, 23 flow playbooks, OpenCode catalog
  references/             Shared task, model routing, drift, and delivery rules
  adapters/               Host dispatch and Orca 2x2 split-pane adapter
  scripts/                Verification, local landing, cleanup, and HTML renderers
  packaging/build.py      Builds four zero-hook host packages from a Git commit
```

## Quick start

Fastest path: download the ZIP for your host from [v1.2.0](https://github.com/HoeTee/shipwright/releases/tag/v1.2.0), extract it to a persistent directory, and keep the folder intact so skills resolve shared references and scripts. Verify archives with [SHA-256 checksums](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/SHA256SUMS.txt) and [release.json](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/release.json).

### Codex

1. Download [shipwright-1.2.0-codex.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-codex.zip) and extract it.
2. Register the local marketplace and add the plugin:
   ```powershell
   codex plugin marketplace add "<Codex package directory>"
   codex plugin add shipwright@shipwright-local
   ```
   If `shipwright-local` already exists, update its registered path to the new package directory.
3. Start a new session and run `$shipwright:shipwright-flow`.

### Claude Code

1. Download [shipwright-1.2.0-claude-code.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-claude-code.zip) and extract it.
2. For a single session, run `claude --plugin-dir "<Claude Code package directory>"`.
3. For a persistent install:
   ```bash
   claude plugin marketplace add "<Claude Code package directory>"
   claude plugin install shipwright@shipwright-local
   ```
4. Start a task with `/shipwright:shipwright-flow`.

### Cursor

1. Download [shipwright-1.2.0-cursor.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-cursor.zip) and extract it.
2. Copy the folder to `~/.cursor/plugins/local/shipwright` (`%USERPROFILE%\.cursor\plugins\local\shipwright` on Windows).
3. Reload Cursor, check **Customize → Plugins**, and ask the agent to use `shipwright-flow`. Local imports require account or org permission.

### OpenCode

1. Download [shipwright-1.2.0-opencode.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-opencode.zip) and extract it.
2. Add the extracted `skills/` path (forward slashes on Windows) to the `skills` array in your OpenCode config.
3. Run `opencode debug skill` to confirm discovery, then ask the agent to use `shipwright-flow`.

### Build from source

Requires Python 3.11+ and Git. HTML reports and statechart tests require Node.js 20+.

```powershell
python -B packaging/build.py --commit (git rev-parse HEAD) --output ./shipwright-packages
```

In Bash, pass `$(git rev-parse HEAD)` to `--commit` and choose a new output directory. After installation, run `shipwright-setup` to configure host-scoped model routing ([models reference](references/setup/models.md)).

## Evidence

### Current release (`v1.2.0`)

GitHub CI builds and validates all four zero-hook host packages (Codex, Claude Code, Cursor, OpenCode) on Node.js 20 and Node.js 24, verifying 55 public skills, the OpenCode index, and zero retired hooks.

Capabilities verified by the repo's test suites in `v1.2.0`:

- **Dynamic model routing & host health**: [resolve_models.py](skills/shipwright-setup/resolve_models.py) decouples planning, execution, and review seats, maps reasoning effort across hosts, supports declarative `orca-seats:` ([orca-seats.md](references/arena/orca-seats.md)), and enforces an ask-human fallback gate when no eligible model matches (33 tests in [test_resolve_models.py](skills/shipwright-setup/test_resolve_models.py) and [test_resolver.py](tests/setup-models/test_resolver.py)).
- **Host drift & Orca execution**: [probe_hosts.py](skills/shipwright-sync-hosts/scripts/probe_hosts.py) probes OpenCode, Codex, and Claude Code CLI drift; [split_panes.py](adapters/orca/split_panes.py) caps Orca worker tabs at 2×2 with numbering; [check_local_landing.py](scripts/check_local_landing.py) and [cleanup_merged_worktrees.py](scripts/cleanup_merged_worktrees.py) enforce commit-bound landing and Windows/WSL worktree hygiene.
- **Statechart, eval, and delivery hardening**: [spec.ts](skills/shipwright-prove-create/scripts/statechart/frontends/spec.ts), [dot.ts](skills/shipwright-prove-create/scripts/statechart/frontends/dot.ts), and [messages.ts](skills/shipwright-prove-create/scripts/statechart/frontends/messages.ts) handle SANY XML CDATA comments and TLC 1.8.0 parameterized action names (19/19 Node tests in `spec.test.ts`, `messages.test.ts`, and `pipeline.test.ts`); [shipwright-deploy](skills/shipwright-deploy/SKILL.md) checks for version reuse before packaging; [shipwright-prevent](skills/shipwright-prevent/SKILL.md) requires activation proof for opt-in checks; [eval.md](skills/shipwright-flow/playbooks/eval.md) and [numbers.md](skills/shipwright-eval/references/numbers.md) cover blinding, negative controls, ablation, and four measurement traps.

### Earlier host acceptance

The `1.1.2-local.9` host acceptance tested commit `9a25ddba642c01d6544dfbd6463cbc6eb0ab6298` across Windows Codex (CLI, desktop, VS Code), Claude Code, Cursor, and OpenCode, confirming skill discovery and zero Shipwright hooks.

### Historical Click benchmark

An earlier Shipwright snapshot was compared against the same agent with no skills on 16 Click bug fixes (2 runs per arm).

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence.png" width="880" alt="Share of the no-skills baseline. Python lines: no skills 100%, skills 56.6%, which is 43.4% fewer. The 95% interval is 27.0% to 57.4% fewer.">
</p>

The skills arm changed 43.4% fewer non-test Python lines on the report's aggregate measure (95% interval: 27.0% to 57.4% fewer). Both arms passed 30 of 32 hidden-test runs.

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-count.png" width="880" alt="Fewer Python lines on 14 of 16 questions. Same pass rate.">
</p>

Fewer Python lines on 14 of 16 questions. Same pass rate.

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-tests.png" width="880" alt="Runs whose diff changed test lines. No skills 27 of 32, which is 84%. Skills 32 of 32, which is 100%.">
</p>

Diffs touched test lines on 32 of 32 skill runs versus 27 of 32 runs without skills.

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-q03.png" width="880" alt="One sentinel run. Python lines, tests excluded: no skill 17, shipwright 4. Both edited src/click/_utils.py and the sentinel test. Both passed. Records do not include the diff.">
</p>

One example (sentinel run): 4 Python lines with skills versus 17 without; both passed. Method and limits: [Click round 2 report](https://github.com/HoeTee/shipwright/blob/36370a542a0fedc287739e00bf81f3ba7b91d182/eval/results/2026-11-round2/report.md).

## FAQ

- **How does Shipwright relate to pstack?** Shipwright uses `pstack` (0.15.51 and ongoing upstream fixes) as its engineering workflow foundation, then extends it for Codex, Claude Code, Cursor, and OpenCode with zero-hook packaging, dynamic model routing, host-drift checks, Orca 2×2 worktrees, and explicit merge/release gates.
- **How do I configure models across multiple hosts?** Run `shipwright-setup`. It probes available host models, maps planning/execution/review roles and reasoning effort, and stops at an ask-human gate instead of silently falling back to an unapproved model.
- **How do I verify a package or detect host CLI drift?** Run `python scripts/check_distribution.py --root .` from the extracted plugin root (under `plugins/` for Codex). After upgrading Codex, Claude Code, or OpenCode, run `shipwright-sync-hosts` to check for CLI or catalog drift.
- **What happens to legacy hooks?** Shipwright registers zero hooks. Preview retired hook entries in an older Codex profile with `python scripts/migrate_codex_hooks.py PATH_TO_CONFIG`, keep a backup, stop the host, and apply only with `--apply`.
- **Can Shipwright merge a PR on its own?** No. Remote merges and releases require explicit human confirmation plus independent verification evidence for the exact candidate commit ([delivery procedure](references/delivery.md)).

## Philosophy

**Stand on deep playbooks, then extend them**

Don't reinvent engineering rigor from scratch every week.
Start from battle-tested playbooks, keep absorbing upstream fixes, and spend your energy extending what's missing: multi-host portability, model routing, and real-world Windows/WSL reliability.

**Route the work, don't hardcode the harness**

Planning, coding, and reviewing don't belong on one rigid model or one editor.
Let config and live host health pick the right seat and reasoning budget.
When no eligible model is available, stop and ask a human instead of silently guessing.

**Prove it on the real run**

If you can't show a command, a test, or a model check on this exact commit, it's not proven.
Opt-in checks need proof they actually run in the normal workflow.
And never ship new bytes under an old version string.

**Zero hooks, human merge**

No hidden hooks hijacking your editor lifecycle.
An agent can plan, build, verify, and open the pull request.
A person still owns the final merge button.

## How Shipwright compares

| | What you get from it | What Shipwright adds |
| --- | --- | --- |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack) by [Lauren Tan (poteto)](https://github.com/poteto) (foundation) | Deep engineering playbooks, principles, `/reframe`, `/no-prose`, blinded evals, and TLA+ `statechart` verification built for Cursor. | Shipwright builds directly on `pstack` and extends it with zero-hook 4-host packaging (Codex, Claude Code, Cursor, OpenCode), dynamic model/effort routing with ask-human gates, `shipwright-sync-hosts` drift probes, Orca 2×2 parallel worktrees, `ui-design` playbook, local landing and version-bump checks, and mandatory human merge confirmation. |
| [Ponytail](https://github.com/DietrichGebert/ponytail) | Minimal-diff discipline and a tech-debt shortcut ledger. | Keeps minimal diffs and the shortcut ledger inside a full multi-host playbook flow through review, CI, and human sign-off. |
| [improve](https://github.com/shadcn/improve) | Codebase audit and an implementation plan without editing product code. | Continues from audit and plan through isolated builds, review/fix loops, and an open PR. |
| [code-review-lifecycle](https://github.com/HoeTee/code-review-lifecycle-skill) | Read-only review, bounded 3-round AI fix cap, and human sign-off. | Retains the 3-round review cap and human gate while adding upstream planning, verification, and multi-host dispatch. |
| [agent-skills](https://github.com/addyosmani/agent-skills) | Sliced spec-to-test delivery with launch checks. | Combines sliced execution with `pstack` playbooks, dynamic host routing, formal statecharts, and zero-hook packaging. |
| **Shipwright** | — | **A `pstack`-based, zero-hook, multi-host engineering plugin (55 skills, 23 playbooks) taking tasks from reframing and planning through verified delivery to a human merge decision.** |

Core playbooks and workflow principles build on [pstack](https://github.com/cursor/plugins/tree/main/pstack) by [Lauren Tan (poteto)](https://github.com/poteto) (MIT; see [attribution.md](skills/shipwright-flow/playbooks/attribution.md)). Bundled HTML reporting builds on [answer-me-with-html](scripts/vendor/answer-me-with-html/README.md); the optional `ui-design` playbook integrates with `impeccable` when installed. Historical eval questions came from 16 [Click](https://github.com/pallets/click) fixes; media assets followed [garden-skills](https://github.com/ConardLi/garden-skills). Other projects' published measurements belong to those projects, not Shipwright.

## Feedback and contributions

Report issues in [Issues](https://github.com/HoeTee/shipwright/issues) and send changes via [pull requests](https://github.com/HoeTee/shipwright/pulls).
See [Pstack attribution](skills/shipwright-flow/playbooks/attribution.md) and [vendored renderer notices](scripts/vendor/answer-me-with-html/README.md).

## License

MIT © HoeTee/shipwright
