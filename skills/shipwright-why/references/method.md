# Check the design record

For questions about design trade-offs, regression causes, historical decisions, and the basis for thresholds. The current implementation states facts; it cannot alone prove the motive at the time.

## Input and output

Inputs are the question, code anchors, and version. Outputs are proven reasons, supporting material, separately listed inferences and unknowns, and how this information affects the current review.

## Steps

1. First use the related code to pin the behavior under discussion, to avoid investigating the wrong version or a similar name.
2. As needed, check commits, linked PRs, issue records, design notes, and existing decisions. Access only sources that are relevant to the task and available.
3. Match each reason to an explicit source. When contrary evidence exists, state the conflict; do not pick the convenient version yourself.
4. When the motive cannot be found, say it is uncertain; you may offer an explanation derived from current constraints, labeled as inference.
5. Separate why it was done this way in the past, whether it is still reasonable now, and whether the user has proposed a new goal.

## Checks and boundaries

Good: commits and design records state a compatibility requirement, then check whether current consumers still depend on it.
Bad: seeing cache code and asserting the author did it for performance, or treating a current suggestion as a confirmed historical decision.

This method does not automatically authorize a redesign; when the approach needs to change, go back to the main flow's plan review.
