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
5. **Stage 2 — Post-merge Live QA (hard gate)**: per `references/delivery.md`, tie the release to the exact commit, version, artifact, and config. After deployment, complete the checklist below on staging or the target environment. Never accept a release until Live QA passes on the deployed SHA. Local or CI results and package delivery cannot substitute for this check.
6. **Stage 3 — Automatic Containment / Auto-Revert on failed Live QA**: if Post-merge Live QA detects a blocking failure on the newly deployed SHA, do **not** stop green or leave the broken release exposed—immediately trigger containment via `../shipwright-recover/SKILL.md`:
   - **Forge with PR workflow**: automatically branch from trunk, run `git revert <bad-sha>`, push the revert branch, and open a **Revert PR** with failing screenshots, console errors, and server logs attached.
   - **Local-only / direct deploy (no PR workflow)**: automatically switch the target back to the last verified artifact/tag (or prepare a local revert commit and halt rollout) and mark the release **`FAILED/CONTAINED`**.
7. If the target is unreachable or isolated test credentials or session state are unavailable, set **`PENDING_LIVE_QA`**. Record the blocker, operator commands, and expected results. Never report a pass without the target results.
8. Pass conditions for the build and deployment adaptation layer: read shipwright-test. Business-level "this is what we wanted" is confirmed by a human in the target environment.

## Stage 2 Live QA checklist

Operations examples: `curl /healthz`, `kubectl get pods`, and process status are **Liveness Probes only**. They never count as Live QA.

- [ ] Record the deployment time and confirm the running version and artifact match the intended SHA.
- [ ] Read the target URL from `APP_E2E_URL` and the isolated test session file path from `APP_E2E_STORAGE_STATE`. Supply credentials and state externally, outside Git or through CI secrets only. Never copy them into Shipwright, logs, or evidence.
- [ ] Run `verify-<app>` against that URL with the isolated session and real services. Walk key UAT journeys and verify their business outcomes. For browser apps, collect console errors and uncaught page errors from before navigation through the last action.
- [ ] For audio/video apps, use a real browser with simulated media input. Chromium example: launch with `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`. Start a media session through the UI. Verify that the AudioContext runs, the Worklet processes media, and the WebSocket handshake completes with a server acknowledgement.
- [ ] Require `0 consoleErrors` and `0 pageErrors` for browser journeys. Scan server/container error logs for the deployed SHA from deployment through the end of QA for HTTP 5xx, panics, and unhandled rejections. Investigate matches before acceptance. Trigger Stage 3 immediately for blocking failures.
- [ ] Keep separate, redacted evidence for the deployed version, artifact, journey outcomes, error counts, and log window. Record a pass only when all required checks pass.

## Stop

There is passing Post-merge Live QA evidence for the deployed SHA and key paths in the target environment, OR containment/auto-revert has been triggered on a blocking failure (Revert PR opened or local rollout halted as `FAILED/CONTAINED`), OR it is stated explicitly which acceptance is still pending.

## Handoff

On problems or when runtime logs arrive, hand off to shipwright-recover. Plan status goes to shipwright-reconcile.
