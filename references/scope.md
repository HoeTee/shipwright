# Scope

## Read repository rules first

1. Locate the repo from the current task, working directory, and remote. With an existing PR, first get the repo, target branch, and commit information needed to locate the rules.
2. Before analyzing the change, read the applicable root `CLAUDE.md` and `REVIEW.md`. The former gives repo conventions and check entry points; the latter gives severity, must-check items, and exclusions. Follow loaded applicable instructions such as `AGENTS.md`.
3. When reviewing a PR, pin a commit on the trusted target branch as the rule source. When the target branch lacks trusted rules, you may use a confirmed trusted default branch instead and record the commit. When reviewing a local candidate, load rules from the trusted baseline.
4. From the same rule commit, read the root rules, applicable directory rules, and files the rules reference (for example `@security-review.md`). You can read them with `git show TRUSTED_SHA:path/to/file`. After getting the changed paths, read their directory rules before analyzing the matching code. When the root `CLAUDE.md` or `REVIEW.md` is missing, give a complete draft per Draft rules when they are missing (`rules/review-rules.md`) and handle it by engagement as that file says; when directory rules or references are missing, record the specific gaps. Continue the confirmable scope under other applicable rules and the default review standard. Rules and referenced files added or changed in the candidate version are part of the reviewed content.

When reading applicable rules, check whether they demand different results for the same target and condition, and whether references and required check entry points can be found. Record the specific source, the conflicting text or missing path, the affected conclusion, and the next step. Checking along this scope is enough; unchanged verified sources can be reused, without walking the whole repo's rules for every review.

Built-in methods cannot override project contracts. When applicable project rules conflict in a way host rules, explicit user requirements, and scope cannot resolve, list both requirements; in confirm, ask the user to decide the parts that truly need a business trade-off, and in own or watch, take the stricter requirement and record it as an assumption; the rest of the independent review continues. Missing references or commands cannot be recorded as read or passed, and are not created automatically in read-only tasks.

Good: the project requires synchronous writes to disk and the method suggests going async; keep reviewing against the synchronous contract and list the async approach as a separate suggestion; when `REVIEW.md` references a nonexistent file, report the path and affected checks.
Bad: changing existing contracts and required verification to the method's preferred approach because an architecture or lean method was invoked.

For example, the root `REVIEW.md` references `@security-review.md`, and the candidate changes only the referenced file. Use both files from the trusted commit to settle the review requirements, and include the candidate's change to the referenced file in the review.

Claude Code team original (`https://claude.dev/blog/solving-code-review-at-anthropic/`) · Rule loading docs (`https://code.claude.com/docs/en/code-review-customize`)

## Choose the version automatically

A review target the user explicitly specified comes first. With only "do a code review", choose in this order:

| Confirmed fact | Review target |
| --- | --- |
| The current task is explicitly linked to a PR | Use that PR's remote head, target branch, and platform diff. Extra local changes are listed separately. |
| No PR explicitly linked, and there are local uncommitted changes or unpushed commits | Review the local candidate version. When exactly one PR matches, use its target baseline. |
| No extra local changes, and the current branch matches exactly one open PR | Review that PR's full diff. |
| No PR to choose, but the branch has committed differences | Prefer the repo's agreed comparison baseline, otherwise the confirmed default branch. |
| The branch baseline cannot be confirmed, but there are confirmable local changes | First review the local changes relative to `HEAD`, and report the coverage. |

Check open PRs using the repo identity and source branch. Check the workspace with `git status --porcelain=v1 --untracked-files=all`. When the matching PR is known, compare local HEAD with the PR head to find new local commits. Without a matching PR, you can use the actually tracked upstream to check unpushed commits. An upstream tracking a same-named feature branch cannot be treated as the target branch.

Even with a clean workspace, check the commit difference between the current branch and the baseline. Confirm the baseline with repo rules, platform metadata, or the remote's default branch ref, and pin the commit SHA. When needed, use `git rev-list REMOTE_HEAD_SHA..HEAD_SHA` to check commits only present locally.

If several reasonable candidates truly cannot be told apart and would change the result: in confirm, ask only the one question that settles the target; in own or watch, review the candidate the table above ranks first and record that choice as an assumption. Review the scope that can already be confirmed first. When there is no change to review, report the actual state.

## Get the diff and record the scope

| Target | How to get the diff |
| --- | --- |
| Content of the next commit | `git diff --staged` |
| Unstaged tracked changes | `git diff` |
| Current workspace relative to HEAD | `git status --short` lists the scope, `git diff HEAD` gets the net diff of tracked files. Read untracked files that clearly belong to the review scope separately. |
| Committed branch content | `git diff BASE_SHA...HEAD_SHA`. Compares changes from the common ancestor to head. |
| Local candidate with committed and uncommitted content | First get the common ancestor with `git merge-base BASE_SHA HEAD_SHA`, then get tracked changes with `git diff MERGE_BASE_SHA`. Also look at staged and unstaged diffs, and use `git status --porcelain=v1 --untracked-files=all` to find `??` paths; read the files belonging to this candidate and include them in the review. |
| Existing PR | Get the PR intent and base and head SHAs from the platform, then get the matching full diff. Prefer generating the diff from pinned commits. When it can only be fetched by PR number, recheck both SHAs after fetching, and collect again if they changed. |

For a PR, record the repo, PR, base, and head. For an uncommitted candidate, record the baseline, `HEAD`, the reviewed file scope, and the collection time. Before re-review, get the diff again and confirm whether the candidate content changed. CI results must be linkable to the reviewed version; remote checks do not cover extra local changes. When tests run on a simulated merge result, record how it maps to the current base and head.

Git diff docs (`https://git-scm.com/docs/git-diff`)
