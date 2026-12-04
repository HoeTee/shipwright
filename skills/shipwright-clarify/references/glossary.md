# Terms and decision records

Read this when a term in the request is vague, overloaded, or disagrees with the code, or when a decision may need a record.

## Where they live

Use the place the repo already uses. Look for `GLOSSARY.md`, `CONTEXT.md`, a terms section in the README or docs, and `docs/adr/` or `docs/decisions/`. Use that place and its format.

When the repo has none, create a file only when there is something to write. Create `GLOSSARY.md` at the root when the first term is settled. Create `docs/adr/` when the first decision record is needed.

Writing needs a change or deliver mode. In read-only and plan mode, list the proposed entries in the reply or the plan instead.

## During the questions

- A term in the request disagrees with the glossary: say so in the round. "The glossary says an order is cancelled as a whole. You wrote a partial cancel. Which one holds?"
- A term is vague or has two meanings: propose one precise term in the round. "Account: do you mean the customer or the login user?"
- A claim about how the code works: check it in the code. When the code disagrees, put both in the round with the file path.
- A boundary between two ideas is unclear: give one concrete case at the edge and ask which side it falls on.

## Glossary entries

Write an entry when the term is settled, not at the end. One term, one meaning, in words a new team member understands. Add the words to avoid when they cause confusion.

```markdown
## Order

A customer's request to buy one or more items, paid once.
Avoid: purchase, cart (a cart is not paid yet).
```

The glossary holds meanings only. It holds no implementation detail, no plan, and no decision log.

## Decision records

Write a record only when all three hold:

1. Hard to undo. Changing the decision later costs real work.
2. Surprising without context. A later reader would ask why it was done this way.
3. A real trade-off. There were real options and one was chosen for a reason.

When one of the three is missing, do not write a record.

Reuse the existing decision or allocate a free identifier using `../../../references/project-work.md`. If the project uses sequential numbers, choose the next one, for example `docs/adr/0004-orders-are-cancelled-whole.md`. One short paragraph is enough: the context, the decision, and the reason. Add the rejected options only when someone is likely to propose them again.

## By engagement

- confirm: write the entry or record after the user settles the decision, inside the write grant.
- own and watch: write it with the scoped change. When a PR is authorized, name each new entry or record under `## Tradeoffs`.
