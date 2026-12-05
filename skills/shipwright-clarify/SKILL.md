---
name: shipwright-clarify
description: "Ask a task's open decisions in numbered rounds, each with a recommended answer, at most three rounds, then write the Agreed brief. Use for: confirm engagement, when a wrong guess would change the result or be hard to undo. Do not use for: facts the repo or a tool can answer; own or watch engagement, which take the recommended answers."
---

# shipwright-clarify

When to use: **shipwright-flow** set the engagement to confirm. The user gave a requirement, the user is present, and at least one decision would change the result or be hard to undo if you guessed it wrong.
When not to use: the engagement is own or watch. Then each question you would ask takes its recommended answer and goes into the Run record as an assumption. A fact that the code, the docs, or a tool can answer is never a question.

This skill asks and records. It writes no product code and no plan body. When the brief is agreed, control goes back to **shipwright-flow**.

## Steps

1. Lay the open decisions out as a tree. Each decision sits under the decisions it depends on. A decision is open when the request does not settle it and the repo cannot settle it.
2. Find the facts yourself. When a decision needs a fact, such as a path, the current behavior, or a config value, look it up, or give the lookup to a fresh subagent. Do not wait for the lookup to ask the questions that do not depend on it.
3. Ask one round. A round holds every open decision whose parent decisions are settled. Number each question. Give one recommended answer and a one-line reason. Word the question so that "yes" accepts the recommendation. A question that depends on another question in the same round waits for the next round. The format is in `references/round.md`.
4. Read the reply in context. An explicit acceptance of the whole round settles all its recommendations. A numbered or partial answer settles only the identified items. A question about an option, a correction, or a status request does not accept other options. Update the tree; do not interpret "continue" as selecting unanswered options.
5. Stop asking new rounds after round 3, or sooner when no decision is open. Unanswered consequential decisions remain pending; the round cap does not grant permission. Continue useful work that does not depend on them and state the remaining dependency.
6. Only an explicit delegation, such as "you decide this option", transfers the named decision to own. Record its scope and assumptions. Silence or absence after a confirm question does not transfer it. An unattended task that started in own follows its original grant; it does not gain new permissions.
7. Write the Agreed brief in the Run record (`../shipwright-plan/references/template.md`): the goal, each decision with its answer and who settled it (user, recommended, or repo fact), what is out of scope, and the check that shows the work is done. Then go back to **shipwright-flow**.

## Terms and decision records

When the user uses a vague or overloaded term, or a term that disagrees with the code, put it in the round as a question. When the repo keeps a glossary or decision records, or a decision is worth recording, read `references/glossary.md`.

## Questions for someone else

When the person who holds the answer is not the user, for example the reporter of an issue in watch, write the questions per `references/ask-others.md`.

## Stop

Do not edit product code or write a plan here. Do not ask more than three rounds. Do not ask the user for a fact you can look up. Do not start the work before the Agreed brief exists, except work that no open decision affects.
