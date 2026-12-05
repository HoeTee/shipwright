# Technical and human-review prose

For project explanations, PR descriptions, technical docs, and human review packets. Evidence requirements and presentation follow the main entry; using this method does not drop the core chat result or the specified page.

## Input and output

Inputs are the reader, the question to answer, the change and version, actual evidence, and the matters to be judged. Output is material the reader can understand or decide from, with no unsupported conclusions added.

## Arrange the material

Give the direct conclusion first, then the behavior and impact, the needed call chain, verification results, unknowns, and what the user must decide. When explaining a function, state its inputs and outputs; for existing project behavior, use the current source and verified locations.

Operating instructions give where to run, prerequisites, the action, the observable result, and failure handling. A PR description is written around the final problem and behavior change, not a record of the whole chat.

Human review cites the existing review packet requirements, stating which facts are verified, what checks will miss, and which decisions need the user. Diagrams and HTML are artifacts that aid understanding and cannot replace evidence.

## Language

The user's explicit language requirement for the artifact comes first, then the project's requirement for that kind of material; otherwise follow the conversation language. One task may have a Chinese explanation and an English PR description.

Organize grammar and terms by the target language; do not mechanically apply English word-count or word-list rules to Chinese and other languages. Commands, identifiers, paths, fields, and error messages keep their locatable original text, with explanations when needed.

Good: explain the behavior change in Chinese while keeping the real field names; the English PR description cites the same set of verification evidence.
Bad: deleting failure conditions to stay short, or writing checks that were not run as passed.
