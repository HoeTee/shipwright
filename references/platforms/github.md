# GitHub branch: read only after GitHub is chosen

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

### Identity and repository verification

When login is needed, run `gh auth login --hostname HOST`.
With an existing login, first run `gh auth status --hostname HOST`; do not log in again.
Verify access to the target repo with `gh repo view HOST/OWNER/REPO`.
HOST, repo, and target branch are set by project facts; for GitHub.com the HOST is github.com.
Below, R stands for the settled HOST/OWNER/REPO; uppercase placeholders such as NUMBER are replaced before running and are not a default main.

The version and auth commands apply to both Windows and Linux; fill placeholders for the actual platform.

## Read the PR, checks, and comments

First read the PR's target branch, base, and head. After checking that the local Git repo matches the PR's target repo, generate the full diff from the two pinned commits:

```sh
gh pr view NUMBER --repo R --json number,url,state,baseRefName,baseRefOid,headRefName,headRefOid,reviewDecision,statusCheckRollup
git diff --no-ext-diff --no-textconv BASE_SHA...HEAD_SHA --
```

If objects are missing locally, fetch the target branch and `refs/pull/NUMBER/head` from the verified target remote, then confirm the original base and head objects are available. If the platform diff can only be obtained by number, record base and head before collecting it, run `gh pr diff NUMBER --repo R`, and query both again immediately. If either SHA changed, discard that diff and collect again with the new SHA. For example, if the author pushed a new commit after the query, fetch the diff and matching checks again.

Read checks and comments:

```sh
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

When authorized to post a technical comment, write the body into a UTF-8 file, then use:

```sh
gh pr comment NUMBER --repo R --body-file REVIEW_FILE
```

State the source of the technical comment and the version under review. Read the current merge bars and approval status; when human approval is required, a qualified person completes it on the platform.

Official references: gh api (`https://cli.github.com/manual/gh_api`) · gh pr view (`https://cli.github.com/manual/gh_pr_view`) · gh pr diff (`https://cli.github.com/manual/gh_pr_diff`).
