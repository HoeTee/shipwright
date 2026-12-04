# Batch check for parallel PRs

Several PRs that are each green on their own can still turn trunk red once merged. Checks in a later merge scan content from an earlier merge.

Before merging this batch, look at the combined result. Pick one of two paths:

1. After each merge, rebase the PRs not yet merged onto the latest trunk and run CI again.
2. Merge all branches into one temporary branch first and run full CI on it. Once it passes, merge in the original order.

A PR that adds a check or rule must scan the whole repo with that check, including the content of other unmerged PRs. Or merge that PR first and rebase the other PRs onto it before running CI.

Only after the whole batch is on trunk and trunk CI is confirmed green can you say it is done.
