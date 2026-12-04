---
name: shipwright-write
description: "Docs, PR descriptions, commit messages, removing AI tone. Use for: text meant for people. Do not use for: code comments, which is comments. Project README is shipwright-readme."
---

# shipwright-write

## When to use

When to use: docs, RFCs, PR descriptions, commit messages, and any explanation meant for people. Also for removing AI tone. A whole project README page goes to shipwright-readme.

When not to use: comments in code. That is shipwright-comments. Project README layout, evidence, and diagrams are not written here.

## Procedure

Pass all four layers, then do one more pass on wording. Layers and banned words for English writing are in Technical writing (`../../references/write/technical-writing.md`) and Unslop (`../../references/write/unslop.md`). Organization and language priority for Chinese and review materials are in Lifecycle technical writing (`../../references/write/lifecycle-technical-writing.md`) and Calibrate the wording (`../../references/write/lifecycle-unslop.md`).

1. First settle the genre: tutorial, how-to steps, reference, or explanation. One page does not mix genres, unless section headings say so.
2. Put the conclusion or task first. One idea per paragraph. Actions as imperative steps. Concepts before details. Comparisons in tables, sequences in lists.
3. Define abbreviations at first use. Put commands in copyable blocks. Write prerequisites separately. Point out irreversible steps. Flags state their default and range.
4. Read it once. Delete throat-clearing that does no work. Check every claim against the code or interface. Confirm paths by reading the repo; do not invent directory trees.
5. Scan again for AI tone. English material uses unslop's numbered rules; deleted numbers stay empty and are not renumbered. Chinese material uses the calibration section: sentences say who did what to what, separate done, verified, to be confirmed, failed, and not run, and keep negations, conditions, exceptions, and risks. Do not apply the English banned-word list to Chinese grammar.

## Language

When the user specified a language for this artifact, use it. Next, use the project's requirement for this kind of material. Otherwise follow the conversation language. One task may explain in Chinese and write the PR description in English. Commands, identifiers, paths, fields, and error messages stay in their original form.

A PR description states the final problem and behavior change, not the whole chat. Human review material makes clear what is verified, what checks will miss, and what the user must decide. Diagrams and HTML aid understanding and do not replace evidence.

## Do not

Calibrating wording does not authorize changing code, changing conclusions, or deleting unresolved problems. Do not delete failure conditions to make it shorter. Do not write checks that were not run as passed. When you find a new empty-phrase pattern, raise it; do not quietly change this skill mid-task. Skill changes go to shipwright-skillsmith.
