---
name: shipwright-deploy
description: "Deployment profile, release, and acceptance in the target environment. Use for: a merge that needs releasing. Do not use for: production problems, which is recover."
---

# shipwright-deploy

When to use: the PR is merged and this change needs releasing to the target environment.
When not to use: production problems use shipwright-recover. Not every merge needs a release. Closing an unmerged PR does not come here.

## Procedure

1. Record the PR, merge commit, matching checks, human verdict, and recovery notes. Check the checks on the actual merge result first; do not rerun every test without reason.
2. Per `references/deployment.md`, separate the management layer, container runtime, build artifact, and operating client. Docker on this machine does not prove the target uses Docker. Check existing runbooks first, then ask the user to confirm the target environment and delivery method. Reuse what is already confirmed and unchanged.
3. When release differences require changing the image, startup, paths, config, or code, go back to the development branch and PR first, complete CI, review, and the human final review, then deliver. Passing locally is not deployed.
4. Before building a release image or delivery package, check whether the repo's current version string was already deployed or shipped for an earlier commit. If so, ask the user whether to bump the version and update every version source, image tag, package name, and checksum together rather than shipping new bytes under an old version.
5. Per `references/delivery.md`, tie the release to the exact commit, version, artifact, and config. Keep separate evidence for the actual version on the target, the key business paths, and the artifact. Passing in development, a platform release, or handing over an install package does not mean the target is accepted.
6. When the target is not reachable right now, write the commands the operator must run and the expected results, and mark it pending deployment or pending acceptance. Without a report back, do not write it as done.
7. Pass conditions for the build and deployment adaptation layer: read shipwright-test. Business-level "this is what we wanted" is confirmed by a human in the target environment.

## Stop

There is evidence of the version and key paths in the target environment, or it is stated explicitly which acceptance is still missing. Do not put restoring an old version and this release in the same step.

## Handoff

On problems or when runtime logs arrive, hand off to shipwright-recover. Plan status goes to shipwright-reconcile.
