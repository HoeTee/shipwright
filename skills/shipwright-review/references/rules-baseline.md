## Read rules from the trusted baseline

1. Locate the repo from the current task, working directory, and remote. When a PR exists, first fetch the repo, target branch, and commit information needed to locate rules.
2. Before analyzing the change, read the applicable root `CLAUDE.md` and `REVIEW.md`. The former gives repo conventions and check entry points; the latter gives severity, required checks, and exclusions. Follow applicable loaded instructions such as `AGENTS.md`.
3. When reviewing a PR, pin the trusted target branch's commit as the rules source. When the target branch lacks trusted rules, you may use a confirmed trusted default branch instead and record the commit. When reviewing a local candidate, load rules from the trusted baseline.
4. From the same rules commit, read the root rules, applicable directory rules, and files the rules reference (e.g. `@security-review.md`). You can use `git show TRUSTED_SHA:path/to/file`. Once the changed paths are known, read their directory rules before analyzing the matching code. When the root `CLAUDE.md` or `REVIEW.md` is missing, give a complete draft per shipwright-rules and handle it by engagement as that skill says; when directory rules or references are missing, record the specific gaps. Continue the confirmable scope under other applicable rules and default review standards. Rules and referenced files added or changed in the candidate are part of the content under review.

When reading applicable rules, check whether they demand different results for the same object and condition, and whether references and required check entry points can be found. Record the specific source, the conflicting text or missing path, the affected conclusions, and the next step. Checking along this scope is enough; unchanged, already verified sources may be reused, and there is no need to traverse every rule in the repo for each review.

Built-in methods cannot override the project contract. When applicable project rules conflict in a way that host rules, explicit user requirements, and scope cannot resolve, list both requirements; in confirm, ask the user to decide the parts that truly need a business trade-off, and in own or watch, take the stricter requirement and record it as an assumption; the rest of the independent review continues. Missing references or commands cannot be recorded as read or passed, and are not auto-created in read-only tasks.

Good: the project requires synchronous persistence and the method suggests going async; keep reviewing under the synchronous contract and list the async approach as a separate suggestion; when `REVIEW.md` references a file that does not exist, report the path and the affected checks.
Bad: changing existing contracts and required verification to the method's preferred approach because an architecture or lean method was invoked.

For example, the root `REVIEW.md` references `@security-review.md`, and the candidate only changes the referenced file. Determine the review requirements from both files in the trusted commit, and include the candidate's change to the referenced file in the review.

Claude Code team original (`https://claude.dev/blog/solving-code-review-at-anthropic/`) · Rule loading notes (`https://code.claude.com/docs/en/code-review-customize`)
