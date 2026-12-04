# Orders dispatch acceptance

Use the candidate containing this fixture in both hosts. Keep the package source fixed at that commit. Use a disposable package copy or an isolated Codex plugin configuration if the host needs installation. Preserve the existing subscribed connection and user settings. The fixture starts with an Orders table and two intentionally empty scripts. Filtering owns `orders/filter.js`. CSV export owns `orders/export.js`. Both use the existing markup contract. The exporter reads the visible rows in order and writes lowercase statuses from `data-status`.

## Launch evidence

| Launch field | Observed value |
| --- | --- |
| Worktree | `C:/Users/lenovo/orca/workspaces/shipwright-recovered/orca-dispatch` |
| Branch and actual HEAD | `chen4115/orca-dispatch` at `301b6f909ce0ad23701f18323658f7f3b67b765a` |
| Accepted setup ancestor | `258f633c51475ae3a18b0d40e8bfc07305c96b7c` |
| Accepted project verification ancestor | `0d9fbcf6cb2baa5207de4c5fd42335e628848a41` |
| V1 brief introduced by | `674ac4822f1ecaa4ae5a911d86dd4ff3fc2d9f4a` |
| Orca | `run_fa045ae0927f`, `task_158d1c2654db`, `ctx_3a3f454ccc54`, local Orca 1.4.269 |

`git rev-parse HEAD --show-toplevel` confirmed the base and dedicated checkout. `git merge-base --is-ancestor <each commit above> HEAD` exited 0 for all three before edits. `references/flow-handoff.md` is the accepted v1 contract with its project verification additions.

## Ordinary Codex

Start the normal Codex session outside Orca. Use an isolated copy or a fresh test worktree at the same candidate commit. Request the same two Orders slices through `shipwright-swarm`, with an explicit grant for native workers and local write scope limited to the fixture. If the native host cannot isolate two writes, first run a read-only native delegation for both slices on the same base; record the missing native write capability. Save the package SHA, host decision and native worker tool events with actual worker IDs, model receipts where available, scoped result and commands. The dispatch decision must be `native` and the Orca Run must show no added Dispatch for that invocation. A plain invocation of the host check from the same checkout is an additional negative control.

## Orca in the existing Run

The coordinator performs these steps from its own Orca chat or bound terminal. Use the exact CLI and guide returned by the host check. The `$repo` value is the verified Orca repository selector of the recovered candidate, and `$fixture` is an isolated worktree of that repo at the candidate commit. Select a real execution-host model as directed by the setup reference. Save one observed resolver input in `$audit/model-request.json` with role `implementation`, verified isolated worktree access and capabilities `tools`, `worktree-read` and `worktree-write`. Use an observed inherited/default candidate with `requested_id: null` if no explicit model override was requested.

```powershell
$run = 'run_fa045ae0927f'
$adapter = Join-Path $package 'adapters/orca/dispatch.py'
$prepare = Join-Path $package 'tests/orca-dispatch/prepare_orders.py'
$base = (git -C $fixture rev-parse HEAD).Trim()
python -B $adapter route --orca --run $run
foreach ($part in 'filter', 'export') {
    python -B $prepare $part --project $fixture --repo $repo --base $base `
        --model-request "$audit/model-request.json" --settings "$audit/model-settings.md" `
        --output "$audit/$part.json" --evidence "$audit/$part-evidence"
    python -B $adapter create "$audit/$part.json" --run $run --audit $audit
}
```

Confirm that both Tasks are ready. Run the independent `start` calls in the same round per the exact CLI guide's parallel-start reference. In the PowerShell form, launch two Python processes with the same argument order as the following command. Give each its own output and error logs. If Orca cannot create two Git worktrees concurrently, inspect recorded effects before taking the recovery action from its receipt.

```powershell
python -B $adapter start "$audit/filter.json" --run $run --audit $audit
python -B $adapter start "$audit/export.json" --run $run --audit $audit
python -B $adapter observe "$audit/filter.json" --run $run --audit $audit
python -B $adapter observe "$audit/export.json" --run $run --audit $audit
```

End the turn and let Orca wake the coordinator. Process the supplied mail rows with the private skill. If a live recovery case occurs, save the original receipt, request inspection and existing effects. The local simulation covers an unknown reply, idempotent replay, authorized retry and late old Dispatch without creating a live failure.

After both settlements, verify the two commits touch only their owned files. In a separate coordinator-owned integration worktree of the same repository, create an integration commit containing both feature commits. Verify both are ancestors of its HEAD. Generate and dispatch the read-only dependent Task:

```powershell
$integrated = (git -C $integrationWorktree rev-parse HEAD).Trim()
python -B $prepare combined --project $integrationWorktree --repo $repo --base $integrated `
    --dep $filterTask --dep $exportTask --contains $filterCommit --contains $exportCommit `
    --model-request "$audit/model-request.json" --settings "$audit/model-settings.md" `
    --output "$audit/combined.json" --evidence "$audit/combined-evidence"
python -B $adapter create "$audit/combined.json" --run $run --audit $audit
python -B $adapter start "$audit/combined.json" --run $run --audit $audit
```

Use the existing local Playwright install and browser. On this machine the previously verified paths are:

```powershell
$env:NODE_PATH = "$env:APPDATA/npm/node_modules/@playwright/mcp/node_modules"
$env:CHROME_PATH = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
node tests/orca-dispatch/orders/verify.cjs combined
```

The integration worker starts at the exact integrated HEAD, verifies Paid displays and exports orders 101 and 103, verifies Pending displays and exports order 102, and verifies All restores all three. Retain the dispatch/intake report with Git HEAD, UI/download output, actual worktree, model and Task/Dispatch IDs. Keep the original attempt receipts and worker worktrees available.
