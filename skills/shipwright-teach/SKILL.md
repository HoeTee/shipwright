---
name: shipwright-teach
description: "Combine how and why into one plain-language explanation. Use for: wanting to really understand something. Do not use for: just wanting the answer, which is how or why."
---

# shipwright-teach

When to use: wanting to really understand a piece of work, with a plain-language explanation that follows the person's pace.
When not to use: for just how it works use **shipwright-how**. For just the design reason use **shipwright-why**. For writing it into docs use shipwright-write.

This skill only explains. It does not change the repo or write plans. how and why do the digging; this skill does the synthesis.

## Steps

1. From the conversation, judge why the person is asking (about to change it, reviewing, debugging, or seeing it for the first time) and what they already know. Do not quiz them. Skip what they know. Put the depth on their question. First settle the few things they should understand when they leave.
2. Read only enough yourself to orient. Then run shipwright-how and shipwright-why in parallel and merge. For a subsystem, run both. A small change may need only one. why is narrowed by default: write the scope into the question you give it (one narrowed question, plus git and one or two sources), and let it record skipped sources per its own contract. Widen only when the reason itself is the point.
3. First define it in one plain sentence: what it is, using the common name if there is one. Then connect it to the example at hand ("In X, we use it to..."). Then explain how it works, the deeper reason, and edge cases. Make clear the problem it solves and how it actually happens. When the step the person is working on can ground the concept, follow that step. Listing functions and constants is reference, not explanation. First give a one- or two-sentence answer that stands on its own, then stop. Add a layer when they ask more.
4. This is a conversation, not a lecture. Offer to continue or switch topics, then follow them. Do not set exercises, do not make them repeat it back, do not announce "this part is key". Stop where it should stop and wait for them to speak. When no one is online, explain it all at once and put "can go further" at the end.
5. When you can open the diff, code, or debugger, open it. Do not draw more than three moving parts in one diagram. Each time, redraw the previous diagram and add only one piece, so the reader watches the system assemble. From A to B to C means three drawings: first A to B, then add C, then add the return or the next piece. Flows use mermaid. Spatial relations (layout, overlap, scrolling, before/after) get a short whiteboard-style annotated image when the host has an image tool; otherwise a set of mermaid or ASCII. A simple point needs no diagram.

The full list of banned stock phrases, sentence length, and target density is in `references/procedure.md`.

## Wording

Keep why's uncertainty wording as is. It is a finding, not style. One name per sentence. No long sentences with dashes, no mirrored sentences, no wrap-ups like "the rest follows naturally". Run concrete mechanisms through shipwright-write's expression rules.

## Stop

The reply is the explanation itself, not a work report. Give the main point first, then what it is, how it works, why, and threads still worth chasing with how or why. Do not change code. The result page goes to shipwright-recap. The explanation page itself is not screenshotted.
