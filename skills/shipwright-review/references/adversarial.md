# Independent review

Used for pre-PR review, PR review, and re-review. The independent reviewer role checks whether the implementation meets the intent; the main agent owns in-scope fixes and verification during the AI phase; the two use clearly separated contexts. When explicitly read-only, only report.

## Inputs and outputs

Input is the intent, review scope, baseline and candidate versions, project rules, and available verification entry points. Output is verified findings, doubts to verify, ruled-out items, and the basis for each.

Use the scope and version the main flow already fixed; do not switch to the last commit on your own or widen it into a whole-repo audit. Project rules and required checks still constrain this method.

## Organize the review

Prefer an independent review session or entry point the current environment allows. Give the reviewer the original goal, diff, rules, and evidence locations, without asking it in advance to agree with the author's conclusions. When only author self-check is available, report that clearly; do not call it an independent review.

The independent reviewer role keeps product code read-only and checks the pinned version under review; this does not stop the main agent from fixing code between two reviews and producing a new version. Necessary repros use an isolated location per project convention and grant, without affecting other running tasks. Whether to parallelize depends on scope and permissions; there is no fixed number of agents to start each time and no required model brand.

## Review focus

Check the related changes in this order: correctness, security, real load, effective tests, performance, necessary complexity. Depth is decided by the concrete behavior and risk; do not manufacture problems to fill every item.

| Focus | Concrete questions to check |
|---|---|
| Correctness | Do inputs, boundary values, branches, state, and side effects match the intent; can related callers keep working |
| Security and data | Are permissions and untrusted input validated; can error propagation, write order, or transactions leak or lose data |
| Real load | Check races, cross-process state, unbounded growth, and duplicate work per project statements or runtime evidence; when load is unknown, mark it unknown and do not demand refactors for imagined scale |
| Effective tests | Does risky logic have checks that can find wrong behavior; look at the actual assertions and replaced dependencies, not test count or coverage |
| Performance | Is there an obvious regression relevant to real use; small optimizations are usually suggestions; explicit performance requirements follow project rules |
| Necessary complexity | Is there truly unused code, duplicate implementation, or abstractions and options with no real use; do not split functions by line count or demand rewrites for personal style |

Before claiming code is unused, check related calls, config, tests, strings, and dynamic entry points. An empty search is only one piece of evidence, not proof the code can be deleted.

For `shortcut:` or old `ponytail:` comments, check the recorded limitation and recheck condition. While the condition still holds, do not raise the accepted limitation again; when actual use exceeds the limit, report the concrete consequence. A missing recheck condition is usually an improvement suggestion. A comment cannot exempt security, data integrity, or project requirements.

Good: config loads a handler through a string, so keep that implementation; if a bounded queue's actual input already exceeds the limit in its comment, verify and report the overflow consequence.
Bad: suggesting the handler be deleted because a direct-call search came up empty, or skipping a permission defect because of a `shortcut:` comment.

## Verify findings

- Explain the trigger, consequence, and broken contract from real input and branches.
- Check file, line number, and version; for repros actually run, write down the command and result.
- Before writing a repro, check fixtures against the real signatures, input schema, and existing tests you read; prefer reusing existing valid input, then change only the field that triggers the problem. When you confirm a fixture violates the real input contract and this run is not verifying that validation behavior, fix the fixture first and keep the failure record; do not count the fixture error as a product defect, and do not rerun an unrelated full regression. When valid input is wrongly rejected, or the validation logic itself is under review, keep investigating; do not infer the fixture is invalid from the rejection.
- Separate static grounds from runtime evidence; list doubts without proof separately, not packaged as confirmed defects.
- Merge findings with the same root cause. Distinguish new problems, activated old problems, and unrelated existing problems.
- The author verifies each item, then fixes it or explains with grounds why it is a false positive, expected behavior, or out of scope.

Good: reuse a request fixture that already passed validation, and change only the resource ownership under test. Bad: building a request from guessed fields, missing a required field, and treating the validation rejection as a privilege defect, or guessing fields again and retrying repeatedly.

Each finding lets the reader know what this code does, when it goes wrong, what the consequence is, and what the smallest complete fix is. Follow severity (`../../shipwright-signoff/references/packet.md`), sort by level, and summarize unresolved counts per level. Distinguish blockers, non-blocking improvements, and doubts to verify; lean suggestions with no actual defect or explicit rule basis are not automatically blockers.

Problems that static grounds fully prove may be reported, but must not be marked as runtime repros. Doubts that cannot be confirmed keep the missing evidence and verification method; do not automatically judge them fine because the environment is unreachable. No findings only means no problem was found in this scope; it does not replace required checks, human decisions, or platform approvals.

Re-review checks the new diff, whether the original findings are resolved, and their related impact. When the core approach changes, complete the impact analysis. Keep the main flow's round cap; do not reset it by starting another session or switching method.

## Checks and boundaries

Good: the reviewer raises a privilege-escalation path; verify its premise and actual result independently, then keep or withdraw it.
Bad: treating agreement among several agents as proof, or the reviewer quietly changing product code to cover up a problem.

Results go back to the main flow's rework and human-review steps. No verified findings is a valid result; do not manufacture problems to fill the report.
