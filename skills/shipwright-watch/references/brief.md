# The brief for a picked issue

Write the brief before any code. It goes into the Run record as the Agreed brief and into the PR body. In watch, the issue and its answered questions are the agreement.

The brief states what the system must do. It does not state how to build it. Name types, function signatures, commands, and config shapes, which stay true when files move. Do not use line numbers.

## Fields

```markdown
**Issue:** #<number>
**Category:** bug | enhancement
**Summary:** one line: what must be true after the PR.

**Current behavior:**
What happens now. For a bug, the wrong result and how to trigger it.

**Wanted behavior:**
What happens after the PR. Name the edge cases and the error cases.

**Key interfaces:**
- the type, function, command, or config shape that changes, and how

**Acceptance checks:**
- [ ] each check can be run on its own and shows pass or fail

**Out of scope:**
- what this PR does not change, so the review can flag extra work

**Assumptions:**
- each recommended answer taken without a person, reversible or one-way
```

## Good and bad

- Good: "`report --tz` accepts an IANA zone name. An unknown name exits 2 and prints the bad name."
- Bad: "Add a parser in `cli.py` near line 40."
- Good acceptance check: "`report --tz Asia/Shanghai` on the fixture prints 3 rows for 2026-11-01."
- Bad acceptance check: "The time zone works."

Quote the issue line that each acceptance check comes from. The spec axis of **shipwright-review** checks the diff against these lines.
