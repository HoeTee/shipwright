# Schedule, selected host, and repository lock

Read on initial setup and when the user stops watching. Keep the host and permissions the user selected. The default interval is 30 minutes. No scheduler is installed merely by reading this file.

## One check

Use `../scripts/run_watch.py` as the schedule's entry point. It calls the selected host with an argument array, writes a log, and holds an OS file lock for the whole child process. Run `--dry-run` first; it prints the repository identity and argv without invoking an agent or acquiring a lock.

```text
python <plugin-root>/skills/shipwright-watch/scripts/run_watch.py --repo <absolute-repo-path> --host <host> --dry-run
```

Host values: `claude`, `codex`, `opencode`, `cursor-agent`. The corresponding commands are `claude -p`, `codex exec`, `opencode run`, and `cursor-agent -p`. Use the selected host; the examples do not choose one for the user. Use its existing permission settings; do not add bypass flags.

Remove `--dry-run` only for the authorized live schedule. The child is told the runner already holds its lock and must not take a second one. The default state directory is `~/.shipwright/watch/`; `--state-dir` can select another local directory.

## Repository identity and lock

The key hashes the canonical Git common-directory path, not the clone's basename. Worktrees of one repository share one lock; unrelated clones with the same name do not collide. Save the dry-run key as `<repo-key>` in schedule names.

The OS releases a lock when its owner exits, including a crash. A running check retains its lock even beyond two hours. Never reclaim a lock by file age, remove an active lock file, or delete an old directory lock without checking its owner. Persistent `.lock` and `.owner.json` files are diagnostic records, not proof a check is still running. The runner uses the OS lock to decide. Stop schedules and active checks before migrating old directory locks.

## Linux

Create the state directory, then add one cron entry. Replace every placeholder with the verified absolute value; quote paths and use the selected host.

```bash
*/30 * * * * "/absolute/python3" "/plugin-root/skills/shipwright-watch/scripts/run_watch.py" --repo "/absolute/repo path" --host <host> # shipwright-watch-<repo-key>
```

## macOS

Use launchd with `StartInterval` 1800 and `ProgramArguments` as separate strings: Python executable, absolute runner path, `--repo`, absolute repo path, `--host`, selected host. XML-escape path characters. Do not embed a shell command with nested quoting. Use label `dev.shipwright.watch.<repo-key>` and save its exact plist path for removal. Verify the argument array before loading the plist.

## Windows

Write a separate PowerShell runner script, then schedule that file. This keeps task arguments separate from the agent prompt and handles paths with spaces. Fill in the Python executable, plugin path, repository path, selected host, and dry-run repository key. The following creates a schedule only when the watch task authorizes installation.

```powershell
$watchFolder = Join-Path $env:USERPROFILE '.shipwright'
New-Item -ItemType Directory -Force -Path $watchFolder | Out-Null
$watchScript = Join-Path $watchFolder 'watch-<repo-key>.ps1'
@'
& '<python-executable>' '<plugin-root>/skills/shipwright-watch/scripts/run_watch.py' --repo '<absolute-repo-path>' --host '<host>'
exit $LASTEXITCODE
'@ | Set-Content -LiteralPath $watchScript -Encoding utf8
$watchShell = (Get-Process -Id $PID).Path
$watchAction = New-ScheduledTaskAction -Execute $watchShell -Argument ('-NoProfile -NonInteractive -File "{0}"' -f $watchScript)
$watchTrigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 30)
Register-ScheduledTask -TaskName 'shipwright-watch-<repo-key>' -Action $watchAction -Trigger $watchTrigger
```

For a path containing a single quote, double it in the generated PowerShell literal. Before registering, parse the generated script with PowerShell's parser and inspect the action's executable and arguments; test with a fake agent that only prints its argv. Do not use `\"` as a PowerShell string escape.

## Stop

Remove only the schedule identified by this repository key. Linux: remove the exact cron line carrying `shipwright-watch-<repo-key>`. macOS: boot out `gui/<uid>/dev.shipwright.watch.<repo-key>` and remove its recorded plist. Windows: `Unregister-ScheduledTask -TaskName 'shipwright-watch-<repo-key>' -Confirm:$false`.

Do not unlink a running lock or kill an active check just because its age is high. Report any active child and follow the user's stop instruction. Leave logs, labels, branches and PRs available for review.
