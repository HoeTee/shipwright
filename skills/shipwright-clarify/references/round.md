# Round format

One round is one message. It holds every question that can be asked now. Number the questions across rounds, so round 2 starts after the last number of round 1.

```text
Round 1 of at most 3. Reply "yes" to accept every recommendation, or answer by number.

Q1. <short title>
<the question, with the options when there are options>
Recommended: <answer>. Why: <one line>.

Q2. <short title>
<the question>
Recommended: <answer>. Why: <one line>.
```

Rules for each question:

- One decision per question. Split a question that asks two things.
- Word it so that "yes" accepts the recommendation. "Keep the old flag as an alias? Recommended: yes" is good. "Which flag behavior do you want?" is not.
- Put the options in the question when there are only a few. Do not ask an open question when a short list covers the real choices.
- Give a reason that a person who did not read the code can follow.
- Do not ask about a fact. Look it up and state it as a fact in the question when it matters.

Reading the reply:

- "Yes", "ok", "go", or "all good" accepts every recommendation in the round.
- "2: no" or "Q2 keep it" settles only that question. Other questions remain pending unless explicitly accepted or delegated.
- An answer that opens a new decision puts that decision in the next round.
- An explanation request, correction, or status question leaves the unresolved choices pending. Answer it and continue independent work. Do not ask whether it replaces the task unless it actually conflicts with the task.
- "What does B mean?" leaves B pending. "A is fine; I am still considering B" settles only A. "You decide B" delegates only B. Exhausting three rounds never accepts B automatically.

Example of a good round:

```text
Round 1 of at most 3. Reply "yes" to accept every recommendation, or answer by number.

Q1. Time zone for the daily report
The report groups orders by UTC today. The store setting holds Asia/Shanghai.
Use the store time zone for the grouping?
Recommended: yes. Why: the owners read the report in local time.

Q2. Old reports
Recompute the reports from before the change?
Recommended: no. Why: they were sent already, and a change would not match what people received.
```
