# Test coverage

The goal is not a coverage percentage but which untested code is dangerous. Audits and reviews read this one. Finding format and P0/P1/P2 use the shared finding rules; that file lives in `../../../references/finding.md` under the principles group. For a human reader, write in four parts: what it is, the problem, the fix, and what happens if it is not fixed.

## What to check

- Mark the critical paths: money, identity, data mutation, and the one thing this repo exists to do. See which paths have zero coverage or only token tests.
- Modules that change often (see git log) and have no tests are where refactoring risk is highest. Mark them "write characterization tests first".
- Quality of existing tests: assertions with no real content; doubles so heavy that the double is what gets tested; snapshot tests nobody reads; flaky patterns (real timers, real network, order dependence).
- Missing layers: only unit tests, with no integration at the API boundary; or the reverse, a very slow end-to-end testing a rule a unit test would catch.
- Verification infrastructure: is there one command that tells whether this code works. If not, that is the first finding and the prerequisite plan before any risky change.

## How a check earns its place

Make the check fail on the real old error or an equivalent bad input, and pass after the fix. Reuse existing verification entry points. Stable checks suited to CI join the same list. Adding a text reminder alone does not prevent recurrence. Keep the limits of what the check still cannot prove. Required checks the project already set are still met.

When the same class of error appears at least twice, check why the existing checks did not stop it. A read-only review gives evidence and fix suggestions. With a fix grant already in place, within this scope prefer adding a suitable type, lint, or behavior regression, or hand off to shipwright-prevent for a structural change. Choose the smallest effective method.
