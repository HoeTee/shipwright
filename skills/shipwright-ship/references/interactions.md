## Five interaction points

| Point | Actual actions and evidence |
|---|---|
| Create / reuse PR | Check source and target branches and the current commit; fill in the problem, behavior change, tests, risks, and recovery notes; save the PR link |
| Read CI | Get this run's required checks, status, failing steps, and logs; separate code, environment, or workflow causes and verify the fix |
| Read comments | Get technical reviews, inline comments, discussion, and handling status; check the basis, not just the summary |
| Submit rework | Reproduce, change, and verify locally on the matching branch, push new commits; update changed risks and evidence |
| Recheck before merge | Read the latest diff, checks, threads, conflicts, and human records; once the current version meets the bars, merge within the existing grant or hand the merge over |

An unmerged PR may contain several fix commits. Unrelated requests are recorded separately and do not widen rework scope; a new failure after merge needs a new fix PR.

## CI and merge rules

Reuse existing runners first. Create or update config from the verification matrix, and only after it actually runs successfully, bind the exact check names and account-compatible merge rules. Required checks that fail, time out, are unfinished, or do not match the established skip policy do not count as passing.

Record the PR source head, target base, and the commit CI actually verified, and check how they relate. The platform may test a simulated merge result, so the CI SHA cannot be required to always equal the source head. After the target branch or commit updates, verify the new impact per policy; do not reuse an old green result.

A thread marked "resolved" is a handling status and cannot replace code and test evidence. Platform bars come from actual configuration; comments or chat promises cannot automatically block a merge.
