## Merge and release

- Record the PR, merge commit, matching checks, human verdict, and risk / recovery notes.
- Check the check evidence for the actual merged combination; if the new combination is unverified, add the needed checks instead of mechanically rerunning every test.
- Enter the project's release process only when a release is needed, tied to the exact commit, version, artifact, and config. Not every PR must be released.
- Reread the deployment profile (`deployment.md`) and check the target and method. First adoption or a change needs user confirmation; necessary code adaptation goes back to a PR first.
- Keep separate evidence for the target's actual version, key business paths, and artifact acceptance. Passing in development, a Git platform release, or passing on a delivery package is not the same as deployed or accepted on the target.
- Merge queues, feature flags, and staged rollouts are added only when real risk and need call for them; do not copy a team's whole setup.
