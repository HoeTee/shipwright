# Restore the current task

Used for resuming a session, a handoff, or explaining current progress. Establish current facts first, then use historical material to fill in context.

## Input and output

Input is the target repo, the task or PR identifier, and the scope to restore. Output is the goal, current version and stage, confirmed grant, evidence that is still valid, unfinished items, and the next step.

## Steps

1. Check the current repo, branch, HEAD, working tree, and existing task records.
2. Look up related history and artifacts by task identifier; investigate only this project, and do not treat other projects' habits as facts.
3. Compare each historical conclusion's version, environment, and inputs item by item. Old reports are only leads.
4. Keep the scope, approvals, and review rounds the user already settled. Resuming a session cannot reset counts or widen the grant.
5. Give a summary of the current state, listing invalid or missing evidence separately. Unfinished original goals remain.

## Checks and boundaries

Good: explain that the old report targeted an old commit, and which parts of the current change need added verification.
Bad: claiming the current PR passed or the target environment was updated because of the latest success message.

When only asked about progress, answer progress; when resuming execution, hand this summary back to the original stage.
