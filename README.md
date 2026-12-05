<h1 align="center"><img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-logo.png" width="64" height="64" alt="Shipwright" valign="middle"> Shipwright</h1>

<p align="center">
  <em>Shipwright takes one coding task from the first look to a human merge decision.</em>
</p>

<p align="center">
  <a href="https://github.com/HoeTee/shipwright/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/HoeTee/shipwright/ci.yml?style=flat-square&label=CI" alt="CI"></a>
  <a href="https://github.com/HoeTee/shipwright/releases/tag/v1.1.2-local.11"><img src="https://img.shields.io/badge/pre--release-1.1.2--local.11-111111?style=flat-square" alt="Pre-release 1.1.2-local.11"></a>
  <a href="references/platforms.md"><img src="https://img.shields.io/badge/packages-Codex%20%C2%B7%20Claude%20Code%20%C2%B7%20Cursor%20%C2%B7%20OpenCode-111111?style=flat-square" alt="Packages for Codex, Claude Code, Cursor, and OpenCode"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-111111?style=flat-square" alt="MIT license"></a>
</p>

<p align="center">
  <sub><a href="https://github.com/HoeTee/shipwright/blob/main/docs/README.zh-CN.md">Chinese</a> &middot; <a href="https://github.com/HoeTee/shipwright/blob/main/docs/README.ja.md">Japanese</a> &middot; <a href="https://github.com/HoeTee/shipwright/blob/main/docs/README.ko.md">Korean</a></sub>
</p>

<p align="center">
  <strong>Shipwright 1.1.2-local.11</strong> · 52 public skills · 22 playbooks<br>
  <a href="https://github.com/HoeTee/shipwright/releases/tag/v1.1.2-local.11">Download packages for Codex, Claude Code, Cursor, and OpenCode</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-workflow.gif" alt="Task, Plan, Build, then Review and Fix loop until clear, then Ship and a human merge.">
</p>

| What you're doing | Skill | Key principle |
| --- | --- | --- |
| Start a task | [shipwright-flow](skills/shipwright-flow/SKILL.md) | Choose a playbook and record the next step and delivery scope. |
| Write the plan | [shipwright-plan](skills/shipwright-plan/SKILL.md) | Write a plan a new agent can run. |
| Make the change | [shipwright-build](skills/shipwright-build/SKILL.md) | Bring back proof from the real product. |
| Check the change | [shipwright-review](skills/shipwright-review/SKILL.md) | Report findings. Do not edit. |
| Fix a blocker | [shipwright-fix](skills/shipwright-fix/SKILL.md) | Own the AI review limit. |
| Open the pull request | [shipwright-ship](skills/shipwright-ship/SKILL.md) | Follow CI. Do not merge. |
| Prepare the packet | [shipwright-signoff](skills/shipwright-signoff/SKILL.md) | A person reads this packet. |
| Merge | [shipwright-land](skills/shipwright-land/SKILL.md) | Land the verified commit in the authorized destination. |

The [skills directory](skills/) contains 52 public skills. Flow selects from 22 playbooks.

## Anatomy

Every skill file has the same two front matter fields.
The headings below are the common ones.
A skill keeps only the headings it needs.

```
┌────────────────────────────────────────────────────────────────────┐
│ skills/shipwright-*/SKILL.md                                       │
│                                                                    │
│ ┌─ frontmatter ──────────────────────────────────────────────────┐ │
│ │ name: shipwright-<skill>                                       │ │
│ │ description: when to use it, and when not                      │ │
│ └────────────────────────────────────────────────────────────────┘ │
│ # title                                                            │
│ When to use       -> first lines. A heading on some skills.        │
│ Steps / Procedure -> the work this skill does                      │
│ Handoff           -> who takes the next stage                      │
│ Stop              -> what this skill will not do                   │
│                                                                    │
│ references/*.md   -> most skills. A step names the file.           │
│ scripts/          -> some skills. Checkers and helpers.            │
└────────────────────────────────────────────────────────────────────┘
```

The plugin source includes these paths.

```
shipwright/
  skills/                 52 public skills, plus the OpenCode catalog
  references/             Shared task and verification procedures
  adapters/               Host dispatch and Orca adapter
  scripts/                Verification and reporting tools
  packaging/build.py      Builds four host packages from a Git commit
```

## Quick start

Download the ZIP for your host from [v1.1.2-local.11](https://github.com/HoeTee/shipwright/releases/tag/v1.1.2-local.11) and extract it to a persistent directory. Keep the package together so its skills can find their shared files. The release includes [SHA-256 checksums](https://github.com/HoeTee/shipwright/releases/download/v1.1.2-local.11/SHA256SUMS.txt) and the [build manifest](https://github.com/HoeTee/shipwright/releases/download/v1.1.2-local.11/release.json).

| Host | Load the extracted package | Start a task |
| --- | --- | --- |
| [Codex](https://github.com/HoeTee/shipwright/releases/download/v1.1.2-local.11/shipwright-1.1.2-local.11-codex.zip) | Run `codex plugin marketplace add "<Codex package directory>"`, then `codex plugin add shipwright@shipwright-local`. For an existing `shipwright-local` marketplace, update its registration to the new package path. | `$shipwright:shipwright-flow` in a new session |
| [Claude Code](https://github.com/HoeTee/shipwright/releases/download/v1.1.2-local.11/shipwright-1.1.2-local.11-claude-code.zip) | Run `claude --plugin-dir "<Claude Code package directory>"` to load it for one session. For a persistent install, add the directory with `claude plugin marketplace add` and run `claude plugin install shipwright@shipwright-local`. | `/shipwright:shipwright-flow` |
| [Cursor](https://github.com/HoeTee/shipwright/releases/download/v1.1.2-local.11/shipwright-1.1.2-local.11-cursor.zip) | Copy the Cursor package to `~/.cursor/plugins/local/shipwright` or `%USERPROFILE%\.cursor\plugins\local\shipwright` on Windows. Reload and check **Customize → Plugins**. Local plugin import depends on your account policy. | Ask for `shipwright-flow` |
| [OpenCode](https://github.com/HoeTee/shipwright/releases/download/v1.1.2-local.11/shipwright-1.1.2-local.11-opencode.zip) | Add the absolute path of the extracted `skills/` directory to the `skills` array in your config. Use forward slashes in Windows JSON paths. Run `opencode debug skill` to check discovery. | Ask for `shipwright-flow` |

Give Flow a task and a stopping point. For example, “Use Shipwright Flow to reproduce the orders export error, fix it locally, and verify the CSV through the browser. Stop after reporting the local result.”

### Build from source

Use Python 3.11 or newer and Git. HTML reports require Node.js 20 or newer.

```powershell
python -B packaging/build.py --commit (git rev-parse HEAD) --output ./shipwright-packages
```

In Bash, use `$(git rev-parse HEAD)` for the commit argument. Choose a new output directory.

## Evidence

### This release

GitHub CI builds and checks the Codex, Claude Code, Cursor, and OpenCode packages. The [release manifest](https://github.com/HoeTee/shipwright/releases/download/v1.1.2-local.11/release.json) records the source commit and package hashes.

This release adds a [local landing check](references/local-landing.md) that verifies each required worktree commit is in the destination history and checks the landed files. The delivery fixture exercises missing commits, stale files, and a successful combined landing. [Local landing CLI](scripts/check_local_landing.py)

### Earlier host acceptance

The earlier `1.1.2-local.9` host acceptance used the package source commit `9a25ddba642c01d6544dfbd6463cbc6eb0ab6298`.

| Target | What the acceptance exercised |
| --- | --- |
| Windows Codex CLI, desktop backend, and VS Code backend | All three binaries discovered 52 skills and zero Shipwright hooks and completed the same read-only Orders investigation. |
| Claude Code | An isolated profile registered the marketplace, installed the plugin, and discovered 52 skills. |
| Cursor | The package passed file and manifest checks. The isolated desktop reached the sign-in screen. |
| OpenCode | An isolated run using the OpenCode binary discovered 52 skills through relative and absolute configuration paths. |

### Historical Click benchmark

The benchmark compared an earlier Shipwright snapshot with the same agent running without skills on 16 Click fixes, with two runs per arm.

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence.png" width="880" alt="Share of the no-skills baseline. Python lines: no skills 100%, skills 56.6%, which is 43.4% fewer. The 95% interval is 27.0% to 57.4% fewer.">
</p>

The skills arm changed 43.4% fewer non-test Python lines on the report’s aggregate measure. Both arms passed 30 of 32 hidden-test runs. The 95% interval is 27.0% to 57.4% fewer.

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-count.png" width="880" alt="Fewer Python lines on 14 of 16 questions. Same pass rate.">
</p>

Fewer Python lines on 14 of 16 questions. The pass rate is the same.

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-tests.png" width="880" alt="Runs whose diff changed test lines. No skills 27 of 32, which is 84%. Skills 32 of 32, which is 100%.">
</p>

The diff changed test lines on 32 of 32 skill runs, and on 27 of 32 runs with no skills.

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-q03.png" width="880" alt="One sentinel run. Python lines, tests excluded: no skill 17, shipwright 4. Both edited src/click/_utils.py and the sentinel test. Both passed. Records do not include the diff.">
</p>

One sentinel run: 4 Python lines with skills, 17 without. Both passed. One example.

Method and limits: [Click round 2 report](https://github.com/HoeTee/shipwright/blob/36370a542a0fedc287739e00bf81f3ba7b91d182/eval/results/2026-11-round2/report.md).

## FAQ

- **How do I verify a package?** Run `python scripts/check_distribution.py --root .` from the extracted plugin root. In the Codex marketplace package, use the plugin root under `plugins/`.
- **What happens to old hooks?** This snapshot registers zero Shipwright hooks. Run `python scripts/migrate_codex_hooks.py PATH_TO_CONFIG` to preview retired entries in a legacy profile. Keep a backup and stop the host before applying an authorized migration with `--apply`.
- **How does a task resume?** Flow validates the saved brief and continues from the first unfinished step. The [verification lifecycle](references/verification-lifecycle.md) describes project checks and recovery.
- **Can it merge a PR?** Landing requires authorization and independent evidence for the current candidate. The [delivery procedure](references/delivery.md) specifies the checks.

## Philosophy

**Plan, then cut**

Write the plan before you touch the code.
The next agent should run it with no extra chat.
Then make the smallest change that does the job.
Smaller diff, fewer bugs. That's it.

**Prove it**

Don't write code you can't prove works.
Run a command on this change, because a saved screenshot is not proof.
Review finds the holes and does not edit.
Fix patches them, and the AI review stops at 3.

**You merge**

A non-author verifies the candidate. You authorize the merge.

**Show the run**

If we did not measure it, we do not claim it.
The numbers here come from a real run of this project.
Another project's numbers are not ours.
Extra modes stay off until you ask.

## How Shipwright compares

Each row says what you get from that repo, and what you get from Shipwright.

| | What you get from it | What you get from Shipwright |
| --- | --- | --- |
| [Ponytail](https://github.com/DietrichGebert/ponytail) | The agent writes only the code the task needs. A deferred shortcut is collected into a ledger. | You get that smallest change and that ledger. The task also runs from a plan to a pull request a person merges. |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack) by poteto | A daily mode runs a playbook for the task. It can check the product and prove one hard property. It can also run agents in parallel, or run overnight through a merge. | Shipwright adapts 22 playbooks from Pstack 0.15.51 to resumable task briefs, host dispatch, and commit-bound delivery evidence. |
| [improve](https://github.com/shadcn/improve) | You get an audit and a plan. A cheaper agent can implement that plan. This skill does not edit the product code, and you still merge. | The same task continues into the code change, the review, and an open pull request. A person merges. |
| [code-review-lifecycle](https://github.com/HoeTee/code-review-lifecycle-skill) | It reviews a change, fixes confirmed defects, and stops for a person. The AI review stops at 3 rounds. | The AI review still stops at 3, and a person still decides. The task also has a plan and a build before that review. |
| [agent-skills](https://github.com/addyosmani/agent-skills) | Commands move a task from a spec one slice at a time, test first, then through a review and a production launch check. An optional pass can do every slice after one plan approval, commit each slice, and pause on a failure or a risky step. | One path takes that task from a plan through the change, a review, and an open pull request. A person decides the merge. |

Ponytail publishes its own measurements. Those numbers are not Shipwright results.
The eval questions are 16 real fixes from [Click](https://github.com/pallets/click). The images use the design method in [garden-skills](https://github.com/ConardLi/garden-skills).

## Feedback and contributions

Report a problem in [Issues](https://github.com/HoeTee/shipwright/issues).
Send a change in [pull requests](https://github.com/HoeTee/shipwright/pulls).
See the [Pstack attribution](skills/shipwright-flow/playbooks/attribution.md) and the [vendored renderer notices](scripts/vendor/answer-me-with-html/README.md).

## License

MIT © HoeTee/shipwright
