---
name: shipwright-help
description: "Quick reference card and ready-to-send prompts; does not start the work. Use for: how to use it, which one to use. Do not use for: real work, which is flow."
---

# shipwright-help

## When to use

When to use: the user asks how to use it, which skill to use, or wants a prompt they can send as is.

When not to use: the user wants real work started. That goes to shipwright-flow. This skill does not change the repo, dispatch workers, or write plans.

## Reply

1. First decide which kind of question it is. If unclear, ask only one multiple-choice question: install and models, starting work, choosing a skill, writing and review, other.
2. Read the matching reference before answering. Do not invent channels, repo numbers, or model slugs.
3. The reply has three parts: a plain-language answer, one copyable next prompt (omit it when the user already asked for execution), and which reference the answer came from.
4. Answer usage only. Do not open a browser or create cloud tasks.

## Card

Lean levels are in shipwright-lean: lite does what was asked first and points out a smaller approach, full is the default smallest complete change, ultra questions the request first. The level stays until the user changes it. Saying stop lean turns it off. The comparison table is in Ponytail card (`../../references/help/ponytail-card.md`).

| The user wants | Open |
| --- | --- |
| Does not know where to start | shipwright-flow |
| "Ask me first" | shipwright-flow, which asks through shipwright-clarify |
| "You decide" | shipwright-flow in own engagement: no questions, assumptions recorded |
| "Watch this repo" | shipwright-watch |
| Local models and Git platform | shipwright-setup |
| Repo lacks rules or rules conflict | shipwright-rules |
| How the code runs, or why it is this way | shipwright-how, shipwright-why; to explain it clearly use shipwright-teach |
| Turn a vague idea into expert domain terms before planning | shipwright-reframe |
| Pick up the previous session | shipwright-recall |
| Catch up on this conversation | shipwright-recap |
| Parallel by slice | shipwright-swarm |
| Several candidates for the same task | shipwright-arena |
| Decision log for a long task | shipwright-trail |
| Prose for people | shipwright-write |
| Project README | shipwright-readme |
| Audit bloated agent-facing docs/rules/skills and prune dead prose | shipwright-no-prose (`shipwright-prevent` starts from recurring mistakes; `shipwright-no-prose` audits top-down and deletes prose that fails blinded ablation) |
| Design, redesign, critique, or polish a frontend UI / design system | shipwright-flow (`ui-design` playbook; delegates to `impeccable` when installed) |
| Write or change a skill | shipwright-skillsmith |
| Workspace piled up, or task ended | shipwright-cleanup |

The full routes, prompt recipes, and the four questions for "make the task deeper, not bigger" are in the references. To make a task deeper: first say what extra step a professional would take, which raw material they start from, which method they use, and which external result proves it right; then rewrite the prompt, leaving blank the choices the user should decide.

## References

- Route map (`../../references/help/route-map.md`)
- Prompting (`../../references/help/prompting.md`)
- Recipes (`../../references/help/recipes.md`)
- Sharpen (`../../references/help/sharpen.md`)
