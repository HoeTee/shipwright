---
name: shipwright-recall
description: "Recover earlier progress and decisions before starting or taking over. Use for: continuing in a new session. Do not use for: current-session progress, which is recap."
---

# shipwright-recall

When to use: a new session must continue earlier work, or before starting you need to recover recent progress and decisions.
When not to use: the current session's progress page uses shipwright-recap. Turning habits into a personal skill uses shipwright-skillsmith.

This skill is read-only. It rebuilds context; it does not change the repo or redo finished work.

## Steps

1. Classify first. To continue one specific earlier session, follow `references/session-pickup.md`, not the broad search below. When the user already gave the full state (path, branch, changes), use it directly without digging through logs.
2. Pin the scope before searching: time window ("recent" defaults to 7 days), topic, workspace (default the current one). Say the scope back. Never quietly shrink "all" to "the last N". Do not read other projects' sessions unless explicitly asked.
3. Search your own session logs in parallel shards. Sort by modification time, not by UUID name. Search the topic first, then read only the matching sessions and relevant passages. Skip the current session and worker, eval, and test sessions. Each shard returns the same format: topic, user goal, decisions, unfinished threads, where it got stuck or was corrected, artifacts (PRs, tickets, branches), citing session ids. With only one or two sessions, search yourself without dispatching. Raw text stays with the worker. Session file locations and the search script are in `references/procedure.md`; the command is `scripts/find_sessions.py`.
4. When the topic names a feature, file, subsystem, area, or bug, also scan shared records. This is the default, not optional. "What I did on X" is not exempt either. Hand it to shipwright-why's investigator, with the question changed to: what is the state now, what was tried and did not hold, what are users still reporting. Use why's source playbooks. Run it in parallel with the session search. Sources not connected are recorded as gaps. Skip this step only for pure activity recall like "what did I do this week".
5. Check the PRs, branches, and tickets you dug up with `git` and the host's git client. When the answer depends on what actually ran then, read the full session, not a trimmed copy.
6. Write the brief per the contract below. Group by thread. Stop at the named topic.

Dispatch: see `../shipwright-how/references/hosts.md`. When resuming a review or a handoff, establish current facts first, then fill in history; steps in `references/method.md`.

## Output

- **Capsule.** At most 5 items. What this work is, and where it stands overall.
- **Threads.** One line per thread, with exactly one status label: `[merged #N]`, `[open PR #N]`, `[in flight <branch>]`, `[verified, uncommitted]`, `[reverted #N]`, `[planned, not started]`. Without a label it is not finished.
- **Problems.** At most 5 recurring problems. Include symptoms users still report, and fixes that shipped and were then reverted.
- **Next move.** The single most useful next step, concretely.

Unrelated features and tickets are left out unless they block this one. When space is short, cut detail before cutting threads. Cite session findings by session id; cite shared records by PR number, ticket number, chat link, or error-tracker id. Remove private context before public output.

## Stop

Hand the brief back to shipwright-flow, which routes the remaining work. Resuming a session does not reset the review count or widen the grant. Old reports are only leads. Do not rerun the previous round's repro or redo finished steps. Inherited conclusions are checked on real artifacts; the principle is prove-it-works (`../../references/principles/prove-it-works.md`). An earlier self-reported pass is not proof.
