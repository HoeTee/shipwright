# Dispatch the current step

Use the package root that supplied this skill. Carry the [Flow v1 task brief](../references/flow-handoff.md) and the caller's scoped assignment, evidence directory and role. Ask for delegation only when required by the current grant. When already assigned as a worker, execute the assigned brief and report through the assignment's return path. A worker preamble takes precedence over workspace or host detection.

At an authorized dispatch step, run the shared host check from the loaded package:

```text
python <package>/adapters/orca/dispatch.py route
```

Add `--orca` for an explicit Orca request. Add `--worker` if the host supplied a worker preamble. When the current conversation already has an Orca Run, add `--run <id>` to require its exact binding. Run this in the current agent's shell. An installed executable, a workspace path or a session ID pasted into a conversation does not identify the caller.

| Result | Continue the original dispatch step |
| --- | --- |
| `native` | Use the existing [platform delegate](../references/platforms.md) and [role model resolution](../references/setup/models.md). If unavailable, use the caller's existing local execution path when permitted. Record the native tool, assignment and actual receipt. |
| `orca` | Read the private skill at the exact `skill` path returned by the check. Keep the caller's original role, procedure and acceptance criteria. |
| `worker` | Execute the current assignment. Use its existing question and report path. |
| `blocked` | Report the returned reason. An explicit Orca request with unverifiable identity cannot fall back. |

Record the host result alongside the task step. On return, reconcile the evidence and continue that caller's procedure.
