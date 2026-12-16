# GitHub

First follow the operating method the user explicitly specified.
When a connection already exists that meets the current task's needs and is verified to work, reuse it directly.
Only when taking the CLI path, check and prepare local `git` and `gh`.
Do not put CLI binaries into the skill or the project repo.

## Tool and auth

```powershell
git --version
gh --version
```

When Git is missing, first pick the current system's steps from the Git install branch (`git.md`).
Only when `gh` is missing and the CLI path is taken, run the applicable set of install commands below.
When an existing version meets the task's needs, reuse it and do not upgrade proactively.

### Windows / PowerShell

Prerequisite: WinGet is available; without it, pick the installer for your architecture from the official page.

```powershell
winget --version
winget install --id GitHub.cli --source winget
```

After installing, open a new terminal window, then run `gh --version`.
GitHub CLI official Windows install guide (`https://github.com/cli/cli/blob/trunk/docs/install_windows.md`)

### Linux / shell

First read `/etc/os-release`, the architecture, and the needed package manager version, and run only the matching branch.
Debian / Ubuntu: the steps below use the official package source, assuming sudo is available and the source is reachable.

```sh
sudo apt-get update
sudo apt-get install -y wget ca-certificates
sudo install -d -m 755 /etc/apt/keyrings
task_keyring="$(mktemp)"
wget -nv -O "$task_keyring" https://cli.github.com/packages/githubcli-archive-keyring.gpg
sudo install -m 644 "$task_keyring" /etc/apt/keyrings/githubcli-archive-keyring.gpg
sudo install -d -m 755 /etc/apt/sources.list.d
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" | sudo tee /etc/apt/sources.list.d/github-cli.list > /dev/null
sudo apt-get update
sudo apt-get install -y gh
```

Run step by step; if any step fails, stop the rest of the install and deal with the cause.
Before reusing this source, check the existing config; do not overwrite other sources the user deliberately set.

Fedora / RPM: first run `dnf --version`. DNF5 branch:

```sh
sudo dnf install dnf5-plugins
sudo dnf config-manager addrepo --from-repofile=https://cli.github.com/packages/rpm/gh-cli.repo
sudo dnf install gh
```

DNF4 branch:

```sh
sudo dnf install 'dnf-command(config-manager)'
sudo dnf config-manager --add-repo https://cli.github.com/packages/rpm/gh-cli.repo
sudo dnf install gh
```

Other distributions: complete per the GitHub CLI official Linux install guide (`https://github.com/cli/cli/blob/trunk/docs/install_linux.md`).
When running, check the official source and signature notes; after installing, run `gh --version`.
This document covers common system branches and does not treat every Linux distribution as the same environment.

### Identity and repository

When login is needed, run `gh auth login --hostname HOST`.
With an existing login, first run `gh auth status --hostname HOST`; do not log in again.
Verify access to the target repo with `gh repo view HOST/OWNER/REPO`.
HOST, repo, and target branch are set by project facts; for GitHub.com the HOST is github.com.
Below, R stands for the settled HOST/OWNER/REPO; uppercase placeholders such as NUMBER are replaced before running and are not a default main.

The version and auth commands apply to both Windows and Linux; fill placeholders for the actual platform.

## Only the operation you need

First check the local repo and branch; pushing is an authorized write operation:

```sh
git status --short
git remote -v
git branch --show-current
git rev-parse HEAD
git push -u REMOTE FEATURE_BRANCH
```

Query and review:

```sh
gh pr view NUMBER --repo R --json number,url,state,baseRefName,baseRefOid,headRefName,headRefOid,reviewDecision,statusCheckRollup
gh pr diff NUMBER --repo R
gh pr checks NUMBER --repo R --required
gh run view RUN_ID --repo R --log-failed
gh pr view NUMBER --repo R --comments
gh api --hostname HOST --paginate repos/OWNER/REPO/pulls/NUMBER/reviews
gh api --hostname HOST --paginate repos/OWNER/REPO/pulls/NUMBER/comments
```

Comment lists and reviews are not thread resolution status. When thread status is needed, use the chosen connector, or run the bundled read-only GraphQL query.
The absolute path of the query file (`../../assets/github-review-threads.graphql`) is determined from the current skill location; replace QUERY_FILE:

```sh
gh api graphql --hostname HOST --paginate -F owner=OWNER -F repo=REPO -F number=NUMBER -F "query=@QUERY_FILE"
```

The query fetches only each thread's first comment for locating; read full inline comments with the paginated endpoints above.
When the instance lacks a needed capability, state what is missing; do not assume every thread is handled.
Required checks being unset or an empty result list does not automatically satisfy the project's verification list.
For pending jobs, wait or report per job status; do not burn rounds by rerunning endlessly.

The write operations below run only when the matching task is authorized. Multi-line bodies are written by the agent into a UTF-8 file, then passed via --body-file, to avoid shell escaping errors:

```sh
gh pr create --repo R --base BASE_BRANCH --head FEATURE_BRANCH --title "TITLE" --body-file BODY_FILE
gh pr edit NUMBER --repo R --body-file BODY_FILE
gh pr comment NUMBER --repo R --body-file REVIEW_FILE
```

When `gh pr create` fails with a GraphQL refusal (for example HTTP 403 behind a cloud-session GitHub proxy), push the branch first, write the title and body to UTF-8 files to avoid shell escaping, and open the PR via GitHub's REST endpoint (using `$(cat TITLE_FILE)` so no trailing newline leaks into the title, and naming `HEAD_OWNER:FEATURE_BRANCH` for same-org or fork heads):

```sh
gh api --hostname HOST "repos/OWNER/REPO/pulls" -f title="$(cat TITLE_FILE)" -f head="HEAD_OWNER:FEATURE_BRANCH" -f base="BASE_BRANCH" -F body=@BODY_FILE
```

AI comments are posted as clearly labeled technical comments. User acceptance recorded on their behalf states its source and commit, and cannot impersonate a user Approve.
A truly qualified person completes the approvals the platform requires; existing branch rules must be satisfied.
Report the reviewed head and merge method. A separate landing grant uses `../../../shipwright-land/SKILL.md` and GitHub's exact-head precondition.
After the user says it is merged, read back the actual state:

```sh
gh pr view NUMBER --repo R --json state,mergedAt,mergeCommit
```

Do not use --admin to bypass bars, and do not delete branches by default.
For async paths such as a merge queue, read back the actual state; do not claim merged before the state says so.

## When CI must be configured

Reuse the project's existing CI first.
With Actions, edit `.github/workflows/*.yml` using the project's registered checks, dependencies, and actual commands; commit and push within the grant.
Do not treat this skill's format checks or example script tests as business CI.
After it actually runs successfully, check the check names and required status, and separately verify that the matching branch rules really take effect.
Read the actual runs and failure logs with the chosen connector or `gh`.
Prepare runners per their docs only when a self-hosted runner is needed.
The concrete test commands come from the project's verification list and are not hard-coded in this platform guide.

Official references:
- https://github.com/cli/cli/blob/trunk/docs/install_windows.md
- https://cli.github.com/manual/gh_auth_login
- https://cli.github.com/manual/gh_pr
- https://docs.github.com/en/actions/tutorials/build-and-test-code/python

More references: gh api (`https://cli.github.com/manual/gh_api`), PR view (`https://cli.github.com/manual/gh_pr_view`), merge (`https://cli.github.com/manual/gh_pr_merge`).
