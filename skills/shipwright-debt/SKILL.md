---
name: shipwright-debt
description: "Collect shortcut: comments into a tech-debt ledger. Use for: taking stock of deliberate shortcuts. Do not use for: finding new problems, which is audit."
---

# shipwright-debt

When to use: taking stock of deliberate shortcuts, or you want to see how many `shortcut:` / `ponytail:` markers there are now.
When not to use: finding new defects, security issues, or structure problems. That is shipwright-audit and the matching domain skill. Rewriting code goes to shipwright-lean.

This skill is read-only. It does not change code unless you agree to write the ledger to a file.

## Steps

1. Run `scripts/scan_shortcuts.py` at the repo root. It uses `git grep --no-index --exclude-standard`, skips `.git` and files covered by `.gitignore`, and still sees untracked files.
2. When you named another marker word (for example `TODO`), add `--marker TODO`. When the stack has other comment prefixes, add `--prefix`.
3. Each hit is one line. The comment prefix excludes prose that merely mentions the convention. You then drop hits that are not deferrals, such as keyboard shortcut descriptions.
4. Take the ceiling and upgrade condition from the comment and write: `<file>:<line>, <what-it-simplifies>. ceiling: <ceiling>. upgrade: <when-to-revisit>.` "What it simplifies" comes from the line of code you read.
5. Add `--blame` when an owner is needed.
6. Mark markers with no upgrade or trigger condition `no-trigger`. These rot silently.
7. End with `<N> markers, <M> with no trigger.` With no hits, write `No shortcut debt. Clean ledger.`

## Boundaries

A marker whose ceiling still holds is a decision, not a new finding, unless expected load has already crossed the ceiling. Once crossed, report the concrete consequence; the rules are in shipwright-lean. A comment cannot exempt security or data integrity.

No file is written by default. In confirm, ask first when the ledger should be kept, and write only after you agree. In own or watch, write it in the same PR and say so in the PR body. When the repo already has `plans/`, write `plans/shortcut-debt.md`; otherwise `PONYTAIL-DEBT.md` is fine.

Codex, Claude Code, and OpenCode all use the command above. Read code with the host's file tools and run the script with the host's shell.

## Read next

Shortcut ledger (`references/ledger.md`) is the full text of ponytail-debt.
