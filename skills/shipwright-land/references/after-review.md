## After human review

CI and AI review can run in parallel. The human final check covers the version whose fixes, verification, and re-review are complete; it does not approve routine fixes item by item; when changes are requested, return to the AI stage and carry over the original round cap. Deliver the material per the human packet (`../../shipwright-signoff/references/packet.md`) and wait for the user's explicit verdict. When the platform requires human approval, a person actually qualified does it; AI does not substitute; investigate self-review limits on single-person accounts to avoid configuring rules that cannot be satisfied.

Before merging, read the current head, the matching checks, and the human-review scope again. When a new commit affects the verdict, add verification and reconfirm the affected parts; follow the platform's actual rules on stale approvals. Do not let one past "agree" approve all later commits.

After the user merges, record the actual merge commit and later status per shipwright-deploy and shipwright-recover.
