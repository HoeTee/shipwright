# Independent review and finding verification

For pre-PR review, PR review, and re-review. The independent review role tests whether the implementation meets the intent; the main agent, in the AI phase, owns in-scope fixes and verification; the two use clearly separated contexts. When explicitly read-only, only report.

## Inputs and outputs

Inputs are the intent, review scope, baseline and candidate versions, project rules, and available verification entry points. Outputs are verified findings, doubts awaiting verification, excluded items, and the basis for each.

Use the scope and version the main flow settled; do not switch to the last commit on your own or widen it into a whole-repo audit. Project rules and required checks keep constraining this method.

## Organize the review

Prefer an independent review session or entry point the current environment allows. Give the reviewer the original goal, diff, rules, and evidence locations, without asking them in advance to agree with the author's conclusions. When only author self-check is available, report that explicitly; it cannot be called an independent review.

The independent review role keeps product code read-only and checks a pinned reviewed version; this does not stop the main agent from fixing code between two reviews and forming a new version. Needed reproductions use isolated locations per project conventions and grants, without affecting other running tasks. Whether to parallelize depends on scope and permissions; there is no requirement to start a fixed number of agents each time or to name a model brand.

## Review focus

Check the related changes in this order: correctness, security, actual load, effective tests, performance, necessary complexity. Check depth is set by the specific behavior and risk; do not manufacture problems to fill the list.

| Focus | Concrete questions to check |
|---|---|
| Correctness | Do inputs, boundary values, branches, state, and side effects match the intent; can related callers keep working |
| Security and data | Are permissions and untrusted input validated; can error propagation, write order, or transactions leak or lose data |
| Actual load | Check races, cross-process state, unbounded growth, and repeated work per project declarations or run evidence; when load is unknown, mark it unknown and do not demand refactors for imagined scale |
| Effective tests | Does risky logic have checks that can catch behavior errors; look at actual assertions and replaced dependencies; test counts or coverage do not replace judgment |
| Performance | Is there an obvious regression relevant to actual use; small optimizations are usually suggestions; explicit performance requirements follow project rules |
| Necessary complexity | Is there truly unused code, duplicate implementation, or abstraction and options with no real use; do not split functions by line count or demand rewrites for personal style |

Before claiming code is unused, check related calls, config, tests, strings, and dynamic entry points. A search with no results is only one piece of evidence and does not prove the code can be deleted.

For `shortcut:` or old `ponytail:` comments, check the recorded limits and recheck conditions. While the conditions still hold, do not re-raise accepted limits; when actual use has exceeded them, report the concrete consequence. A missing recheck condition is usually an improvement suggestion. Comments cannot exempt security, data integrity, or project-required requirements.

Good: config loads a handler by string, so keep that implementation; if a bounded queue's actual input already exceeds the limit in the comment, verify and report the overflow consequence.
Bad: suggesting the handler be deleted because a search for direct calls was empty, or skipping a permission defect because there is a `shortcut:` comment.

## Verify findings

- Explain the trigger, the consequence, and the broken contract from real inputs and branches.
- Check file, line, and version; for reproductions actually run, state the command and result.
- Keep static basis and run evidence separate; doubts lacking proof are listed separately, not dressed up as certain defects.
- Merge findings with the same root cause. Separate new problems, reactivated old problems, and unrelated existing problems.
- The author fixes after verifying each item, or explains with evidence why it is a false positive, expected behavior, or out of scope.

Each finding lets the reader know what this code does, when it goes wrong, what the consequence is, and what the minimal complete fix is. Use the P0/P1/P2 levels and evidence format (`../human-review.md`), sort by level, and summarize unresolved counts per level. Separate blockers, non-blocking improvements, and doubts awaiting verification; lean suggestions with no actual defect or explicit rule basis do not automatically block.

Problems that static evidence fully proves may be reported, but must not be labeled as run reproductions. Doubts that cannot be confirmed keep the missing evidence and how to verify; an unreachable environment does not automatically mean no problem. No findings means only that no problem was found within this scope; it does not replace required checks, human decisions, or platform approval.

Re-review checks the new diff, whether the original findings are resolved, and their related impacts. When the core approach changes, complete the impact analysis. Keep the main flow's round cap; a new session or a switched method does not reset it.

## Checks and boundaries

Good: a reviewer raises a privilege-escalation path; independently check its premise and actual result, then keep or withdraw it.
Bad: treating it as proven because several agents agree, or the reviewer quietly changing product code to cover the problem.

Results go back to the main flow's fix and human review steps. No verified findings is a valid result; do not manufacture problems to fill the report.
