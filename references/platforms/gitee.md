# Gitee branch: read only after Gitee is chosen

First read the user's runbook or the notes that apply to this instance, and identify the existing connector, CLI, API, or web entry point.
The user's specified method comes first, and a connection already verified to work is reused; do not assume a unified official Gitee CLI must exist.
Code transfer uses Git; read Git install (`git.md`) only when Git is missing. Verify Git transfer and PR/CI capability separately.

## Optional API helper

Only when using an HTTP path compatible with Gitee API v5, use the bundled `../../scripts/gitee_api.ts`.
It uses Node.js 22+ built-ins with no third-party packages; when an existing connector or the user's CLI can do the job, do not install Node.js separately.
Before running, determine the script's absolute path from the current SKILL.md path; SCRIPT_FILE, OWNER, REPO, NUMBER, and API_BASE below are filled in from the actual task.

Check for an existing Node.js 22+ runtime with `node --version` and prefer reusing it. Install only when a standalone Node.js runtime is missing.
Windows / PowerShell, example of installing Node.js LTS when WinGet is available:

```powershell
winget install --id OpenJS.NodeJS.LTS -e --source winget
```

After installing, open a new terminal and run `node --version`.
Linux / shell:

```sh
node --version
```

If missing or older than Node 22, install Node.js 22+ using the distribution's package manager or official Node.js docs, then confirm `node --version`.
Authentication is injected through the GITEE_TOKEN environment variable per the chosen runbook, never in command arguments, body files, or output. Without a token you can only preview, and cannot claim to be connected.
The default API_BASE is https://gitee.com/api/v5; intranet instances must check path, network, authentication, and protocol compatibility.

## Read-only checks and feedback

```sh
node SCRIPT_FILE --api-base API_BASE --path user --select login,id
node SCRIPT_FILE --api-base API_BASE --path repos/OWNER/REPO --select full_name,default_branch
node SCRIPT_FILE --api-base API_BASE --path repos/OWNER/REPO/pulls/NUMBER
node SCRIPT_FILE --api-base API_BASE --path repos/OWNER/REPO/pulls/NUMBER/commits
node SCRIPT_FILE --api-base API_BASE --path repos/OWNER/REPO/pulls/NUMBER/comments
```

Endpoint names and response fields must match the current instance's docs; when the actual diff, review status, and CI do not come from these APIs, bind their actual read entry points.
The helper does not paginate automatically; for lists, pass page/per_page as the instance supports through a JSON parameter file to --body-file, and keep reading to the end; do not treat the first page as complete.
Record the source commit, target base, and how this check relates to them as returned by the API. When a required bar cannot be checked, keep it unverified.

## Comments and CI

When authorized to post a comment, submit it to the matching PR's comment endpoint per the instance runbook. State the source of the technical comment and the version under review. Read back the actual thread state and approval requirements.

Read the existing pipeline's required checks, runs, and logs. Check how the checks relate to the version under review. When it can only be viewed on the web, use the currently allowed browser entry point.

References: Gitee OpenAPI (`https://gitee.com/api/v5/swagger`), API spec (`https://gitee.com/api/v5/swagger_doc`), Pipelines (`https://help.gitee.com/enterprise/pipeline`), Node.js (`https://nodejs.org/`).
