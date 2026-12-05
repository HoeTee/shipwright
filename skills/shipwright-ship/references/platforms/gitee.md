# Gitee

First read the user's runbook or the notes that apply to this instance, and identify the existing connector, CLI, API, or web entry point.
The user's specified method comes first, and a connection already verified to work is reused; do not assume a unified official Gitee CLI must exist.
Code transfer uses Git; read Git install (`git.md`) only when Git is missing. Verify Git transfer and PR/CI capability separately.

## Optional API helper

Only when using an HTTP path compatible with Gitee API v5, use the bundled `../../scripts/gitee_api.py`.
It uses the Python standard library; when an existing connector or the user's CLI can do the job, do not install Python separately.
Before running, determine the script's absolute path from the current SKILL.md path; SCRIPT_FILE, OWNER, REPO, NUMBER, and API_BASE below are filled in from the actual task.

Check for an existing Python and prefer reusing the current project's compatible interpreter. Install only when a standalone tool runtime is missing.
Windows / PowerShell, example of a standalone Python 3.14 when WinGet is available:

```powershell
winget install --id Python.Python.3.14 -e --source winget
```

After installing, open a new terminal and run python --version. This version does not replace the runtime version the project declares.
Linux / Debian, Ubuntu:

```sh
sudo apt-get update
sudo apt-get install -y python3
python3 --version
```

Fedora / dnf:

```sh
sudo dnf install python3
python3 --version
```

For environments not covered, complete the steps from their Python docs. On Linux, replace later python with the confirmed python3 or the interpreter's absolute path.
Authentication is injected through the GITEE_TOKEN environment variable per the chosen runbook, never in command arguments, body files, or output. Without a token you can only preview, and cannot claim to be connected.
The default API_BASE is https://gitee.com/api/v5; intranet instances must check path, network, authentication, and protocol compatibility.

## Read-only checks

```sh
python SCRIPT_FILE --api-base API_BASE --path user --select login,id
python SCRIPT_FILE --api-base API_BASE --path repos/OWNER/REPO --select full_name,default_branch
python SCRIPT_FILE --api-base API_BASE --path repos/OWNER/REPO/pulls/NUMBER
python SCRIPT_FILE --api-base API_BASE --path repos/OWNER/REPO/pulls/NUMBER/commits
python SCRIPT_FILE --api-base API_BASE --path repos/OWNER/REPO/pulls/NUMBER/comments
```

Endpoint names and response fields must match the current instance's docs; when the actual diff, review status, and CI do not come from these APIs, bind their actual read entry points.
The helper does not paginate automatically; for lists, pass page/per_page as the instance supports through a JSON parameter file to --body-file, and keep reading to the end; do not treat the first page as complete.
Record the source commit, target base, and how this check relates to them as returned by the API. When a required bar cannot be checked, keep it unverified.

## Authorized writes

Before creating a PR, the agent writes PR_JSON_FILE from the current branch, target branch, and verified facts, with fields title, head, base, body.
Preview first, then actually send within the existing grant:

```sh
python SCRIPT_FILE --api-base API_BASE --path repos/OWNER/REPO/pulls --method POST --body-file PR_JSON_FILE --select number,html_url --dry-run
python SCRIPT_FILE --api-base API_BASE --path repos/OWNER/REPO/pulls --method POST --body-file PR_JSON_FILE --select number,html_url
```

Updating the description uses PATCH repos/OWNER/REPO/pulls/NUMBER per the instance contract; comments use POST repos/OWNER/REPO/pulls/NUMBER/comments, with JSON file fields set by that contract.
Read back comments and changes separately to confirm; AI technical comments and human acceptance recorded on someone's behalf state their source and matching version.
Merge endpoints, approval limits, and thread handling follow that instance's runbook; they cannot be inferred from GitHub commands or one successful HTTP call.
The helper does not implement automatic retries of write requests, CI configuration, or permission inference; after a failure, check the remote state first to avoid duplicate creation.
HTTPS by default; a private CA can use --ca-file. Use --allow-http only for local / intranet HTTP the runbook explicitly names.
The query token requirement comes from the API v5 contract; avoid logging request URLs that contain credentials; the helper's output is redacted, and do not use verbose to export raw credentials.

## CI binding

Identify the Gitee pipeline or other CI actually in use, then read only the needed runbook.
Project docs state the config location, triggers, runners, required checks, the actual query tools / commands for runs and logs, and account capabilities.
When API/CLI steps are missing, complete them from official or user runbooks and save them; do not just write "connect CI" or claim the helper set up the pipeline automatically.
When only the web UI can do it, use the browser tools currently allowed; prepare tools only when missing.
Read back records per actual operation: authenticated, repo accessible, PR write, CI trigger, and rules effective are each confirmed separately.

References: Gitee OpenAPI (`https://gitee.com/api/v5/swagger`), API spec (`https://gitee.com/api/v5/swagger_doc`), Pipelines (`https://help.gitee.com/enterprise/pipeline`), Windows Python (`https://learn.microsoft.com/en-us/windows/dev-environment/python`).
