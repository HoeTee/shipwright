# Gitee branch: read only after Gitee is chosen

First read the user's runbook or the notes that apply to this instance, and identify the existing connector, CLI, API, or web entry point.
The user's specified method comes first, and a connection already verified to work is reused; do not assume a unified official Gitee CLI must exist.
Code transfer uses Git; read Git install (`git.md`) only when Git is missing. Verify Git transfer and PR/CI capability separately.

## Optional Python API runner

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

## Read-only checks and feedback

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

## Comments and CI

When authorized to post a comment, submit it to the matching PR's comment endpoint per the instance runbook. State the source of the technical comment and the version under review. Read back the actual thread state and approval requirements.

Read the existing pipeline's required checks, runs, and logs. Check how the checks relate to the version under review. When it can only be viewed on the web, use the currently allowed browser entry point.

References: Gitee OpenAPI (`https://gitee.com/api/v5/swagger`), API spec (`https://gitee.com/api/v5/swagger_doc`), Pipelines (`https://help.gitee.com/enterprise/pipeline`), Windows Python (`https://learn.microsoft.com/en-us/windows/dev-environment/python`).
