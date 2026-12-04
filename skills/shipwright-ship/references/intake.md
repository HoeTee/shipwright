## Intake

Before review, obtain the trusted rules per trusted baseline (`../../shipwright-review/references/rules-baseline.md`) and pin the target and version. When root rule files are missing, give a complete draft per shipwright-rules and ask the user to confirm; candidate rules cannot automatically replace this round's trusted requirements.

First establish the repo, existing project instructions, task goal, grant scope, and whether this is a local change, an unmerged PR, or a post-merge failure.

- Identify the platform from the remote, project docs, or the user's description; ask only if unknown.
- Read only the matching branch: GitHub (`platforms/github.md`), Gitee (`platforms/gitee.md`). For other platforms, ask the user for the name, operating docs, or necessary notes, bind it the specified way, and do not force a particular CLI.
- Reuse a connector / API / CLI that already meets the task. Read the current system's commands only when installing is needed; when only Git is missing, read Git (`platforms/git.md`).
- Verify the capabilities needed for tool, authentication, repo, PR, and CI separately; a successful push does not replace the whole connection.
- When a user runbook or explicit instruction exists, follow it; when incompatible, point out the specific difference, add the necessary steps, and keep the basis.
- Record the chosen platform, instance, repo, branch, identity, runbook, operating method, and verified capabilities; credentials are stored only as auth references.

A first run as a user-started task is enough. Configure real workflows, agent invocation, and authentication only when events must trigger execution automatically; a Markdown file does not watch PRs continuously by itself. Staying unattended after the run ends needs a real service and trigger.

Reuse the confirmed connection method and current stage. For batches, structural migrations, or repeated checks, decide PR boundaries and the evidence that must be re-verified per PR boundaries (`boundaries.md`); do not mechanically open PRs per directory level.
