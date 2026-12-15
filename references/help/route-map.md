# Route map

Help does not start the work. Answer, then hand back a prompt the user can send. If the user already asked you to do the work, say once that shipwright-flow is the entry, and stop.

Do not invent a chat channel, a repository id, or a model slug. Do not start a hosted worker or a browser session on a help-only turn.

## Find the need

Infer from the message. If it is unclear, ask one multiple-choice question: Get set up / Start a task / Pick a skill / Models and autonomy / Writing and review / Something else.

## Shipwright routes

- Setup and models → shipwright-setup. Project rule files → shipwright-rules.
- Start the work → shipwright-flow.
- "Ask me first" → shipwright-flow, which asks in rounds through shipwright-clarify. "You decide" → shipwright-flow in own engagement. "Watch this repo" → shipwright-watch.
- How a piece runs → shipwright-how. Why it is shaped this way → shipwright-why. Teach me → shipwright-teach. Learn the expert domain vocabulary for a vague idea → shipwright-reframe.
- Design before code → shipwright-architect. Frontend UI design, redesign, audit, or polish → shipwright-flow (`ui-design` playbook, delegating to `impeccable` when installed). Several candidates → shipwright-arena. Adversarial review → shipwright-interrogate.
- Fan-out → shipwright-swarm. Catch me up on this chat, restate the last message in plain words, or a short subtitled video of that catch-up → shipwright-recap. An earlier session → shipwright-recall.
- A real-app verification skill → shipwright-verify-create or shipwright-verify-maintain. A formal proof → shipwright-prove-create or shipwright-prove-maintain.
- Prose → shipwright-write. A project README → shipwright-readme. Comments in code → shipwright-comments. Audit and prune bloated agent-facing prose top-down → shipwright-no-prose (whereas recurring mistakes start in shipwright-prevent).
- A personal mode skill → shipwright-skillsmith, automate me (`../skillsmith/automate-me.md`).
- Decision trail → shipwright-trail. Reflect → shipwright-reflect.
- Prompt shape → prompting (`prompting.md`), recipes (`recipes.md`), sharpen (`sharpen.md`).
- Levels → ponytail card (`ponytail-card.md`), applied by shipwright-lean.

## Reply shape

1. Direct answer in plain words.
2. A copy-paste prompt the user can send next, unless they already asked you to run it.
3. The skill or reference the answer came from.
