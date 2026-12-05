# Flow task brief, version 1

Pass this record to the next skill, a cold worker, or a resumed session. Keep it in the conversation for a short task. Use the existing run record when a persistent handoff is needed and authorized. A read-only task keeps all reports, logs and test writes outside the target project.

| Field | Value |
| --- | --- |
| `version` | `1` |
| `goal`, `latest_instruction` | The original requested outcome and the latest applicable user instruction. Preserve earlier constraints still in force. |
| `authorization` | `read_only`, allowed `operations`, write `scope`, and `constraints` including any explicit stop point. A route or host capability grants no additional operations. |
| `project` | Logical project `id`, actual absolute `worktree`, starting `baseline`, and current `candidate`. For Git use full commits. When delivering into a local checkout from multiple worktrees, pin `local_destination` with the absolute `worktree`, `branch`, and pre-merge `head`. Until a local change is committed, identify it by HEAD and an exact diff or content hash. For a non-Git target, use a reproducible snapshot identifier. |
| `bundle` | Actual loaded `root`, optional package source `revision` when established by the launcher or checkout, and `files` mapping package-relative instruction paths to SHA-256 digests. Include the loaded flow entry, this contract, the primary playbook and any supporting skill or reference sent to a worker. |
| `route` | Primary `playbook` (package-relative path), current `step` (the playbook's step ID), and any pending decision or handoff reason. |
| `acceptance` | `conditions`, exact `checks` or read-only observations, `evidence`, and `gaps`. Each evidence item records the condition covered, project revision or snapshot, command or inspected entry point, observed result and reachable artifact path when saved. |

Resolve every instruction path inside the package that supplied the loaded entry, regardless of the working directory. Use a single source checkout or installed package for the run. A worker can use another absolute package root when the same relative files match the pinned digests. Verify the required files against the brief before using them. If a file is missing or differs, report the path and pin and obtain the matching package before executing that step. A source revision, an installed version label, and the target project's commit refer to different things. Preserve the bundle pin when the project candidate changes.

Before handing work off, include any required uncommitted inputs and check the recipient's actual working directory and revision. Reconcile the brief's `project`, `route` and `acceptance` against the returned diff, commands and evidence. A new user instruction takes effect before any affected step continues. Update `latest_instruction` and any affected authorization, assumptions, checks or steps. Retain valid evidence and rerun invalidated checks. Keep the baseline fixed unless the user changes the target or starting point.

Record only authorized operations. A request to fix or add behavior normally permits scoped local edits and verification. Commit, push, external publication, deployment and destructive operations follow the actual user grant and `./process.md`. Read-only permits project inspection and non-mutating checks. Report any verification-asset or setup work that would require a write outside the grant.

## Project reads and verification

When Flow reads applicable project instructions, follow the staged order in `./project-work.md`. Apply the same read order at a direct skill entry. Resolve project locations against the actual worktree and package locations against the pinned bundle. Add loaded supporting references to `bundle.files`. Put discoveries and missing checks in the existing brief fields.

Before a stateful or otherwise high-impact write and again at candidate verification, use the verification dispatch in that reference. Carry the selected check through the existing playbook step. Evidence goes in `acceptance.evidence` with its own candidate, including a graph or counterexample where applicable. Use the same evidence for review, recap and PR verification under `./delivery.md`. A pause and pickup use the task-specific checkpoint in that reference. The v1 brief still travels unchanged in shape.
