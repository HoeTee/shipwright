# Questions for someone else

Read this when the answer is held by a person who is not the user in this session. The main case is a watch run that asks an issue reporter in a comment. The same rules apply to a question for a maintainer or another team.

## Rules

- Ask the person who holds the answer. Do not ask the reporter about the code, and do not ask the maintainer about the reporter's setup.
- Put the most important question first. The person may answer only once.
- One idea per question. Split a question that asks two things.
- Give a recommended answer when you have one, so the person can reply "yes".
- Add a one-line "why this matters" only when the question can be misread or invites a throwaway answer.
- Say that "I don't know" and partial answers are useful.
- List what is already settled, so nobody answers it again.
- Group the questions under short headings only when there are more than five.
- Do not ask for a fact you can find in the repo, the logs, or the issue history.

## Comment format

Start every comment that an agent writes with the first line below. The person must see at once that an agent wrote it.

```markdown
> Written by an AI agent (shipwright-watch). A maintainer decides what is built.

**Settled so far**
- <fact or decision, with its source>

**Still needed**
1. <question>
   Recommended: <answer>.
   Why this matters: <one line, only when needed>
2. <question>

"I don't know" is a useful answer. Partial answers help too.
```

## After the reply

- Read the earlier agent comments first. Do not ask a settled question again.
- Move each answered question to "Settled so far" in the next comment.
- When every question is answered, remove `needs-info`. The issue goes back to intake on the next check.
