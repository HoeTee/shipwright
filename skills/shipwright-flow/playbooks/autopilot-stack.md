# Autopilot-stack

Adapted from Pstack 0.15.51. See `./attribution.md`.

1. **`gates`**. Require explicit enablement of multi-PR orchestration. Freeze scope, grants and operator stops. Apply the shared owner, proof, audit and hold steps from `./autopilot-full.md` as support. Keep this primary route and use the existing host capabilities. See `../../shipwright-autopilot/references/stack.md` for the current stack constraints.
2. **`topology`**. Stack only genuine dependencies. The root branches from trunk. Each child PR targets its required parent's branch and rebases onto the parent's new head when the lower PR moves. Independent PRs stay off trunk. Only the authorized owner updates a branch. On each affected PR compare the `git patch-id` to its verified patch and check the new head's CI. Carry verdicts only under the evidence rules in `./shipping.md`.
3. **`handoff`**. Replace Full's landing step with verified-and-green handoff. Each wake or owner brief names this Stack playbook and its stop rule. When each PR is verified and green at its current head, return the PR list, heads, verdicts and reachable receipts to the operator. Stop all subsequent pushes until a fresh grant. No merge step runs in this playbook.
