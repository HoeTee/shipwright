# Settings that watch infers

Watch has no config file of its own. It reads each setting from the repo and the machine at the start of every check. When the repo already has `.github/repo-ops.yml` or a similar automation config, its values win over the values below.

## Default branch

GitHub: `gh repo view --json defaultBranchRef --jq .defaultBranchRef.name`. Other hosts, or no CLI: `git symbolic-ref --short refs/remotes/origin/HEAD`, then remove the `origin/` prefix. When neither answers, stop the check and report it. Do not guess `main`.

## Test command

1. The commands that CI runs, read from the CI config, for example `.github/workflows/*.yml`.
2. When CI runs nothing useful, the project files: the `test` script in `package.json`, `pytest` or `python -m unittest` from `pyproject.toml` or `setup.cfg`, `go test ./...` for `go.mod`, `cargo test` for `Cargo.toml`, or a `test` target in a `Makefile`.
3. When nothing is found, the PR says so under `## Tradeoffs`, and the review has no test evidence. Do not invent a command.

## Commit identity

Use the local `git config user.name` and `git config user.email`. When either is empty, stop the check and report it. Do not invent an identity.

## Trusted people

A person is trusted when they have write access or higher. GitHub: `gh api repos/<owner>/<repo>/collaborators/<login>/permission --jq .permission` returns `admin`, `maintain`, or `write`. Everyone else is external.

## Protected paths

These paths are never changed by watch:

- CI config, for example `.github/workflows/**`, `.gitlab-ci.yml`, and `.circleci/**`
- secrets and environment files: `.env*`, `*.pem`, `*.key`, and any file named in the repo's secret scanning config
- release config, for example publish workflows, `.releaserc*`, and version tags
- permissions: `CODEOWNERS`, branch protection, and access lists
- `LICENSE`

An existing config's protected paths are added to this list. They do not replace it.

## Labels

Create them on the first run. GitHub: `gh label create "<name>" --description "<meaning>" --force`. The `--force` flag makes a second run safe.

| Label | Meaning |
| --- | --- |
| `shipwright:ready` | A trusted person allows watch to take this external issue. |
| `shipwright:running` | Watch is working on it. Its PR is linked in a comment. |
| `needs-info` | Watch asked numbered questions. It waits for an answer. |
| `needs-human` | Watch stopped. A person must decide. The comment says why. |
| `blocked` | The work needs a protected path or access that watch does not have. |

When the repo already has labels with the same meaning, use them and do not create a second set.

## Branch and PR

- Branch: `shipwright/<issue-number>-<short-slug>` from the latest default branch.
- PR body: `## Why` with the goal, the brief from `brief.md`, the verification that ran, and `## Tradeoffs` with each assumption and whether it is reversible or one-way. End with `Closes #<issue-number>`.
- The PR is ready for review, not draft, when it is mergeable. A person merges.
