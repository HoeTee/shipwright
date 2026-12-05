# Deployment profile

Read on first delivery, when the deployment method changes, or when a change affects how things run. Investigate existing docs and config first, then confirm with the user; do not install tools first or pick a platform by default.

## Separate the layers

Record the deployment management layer, container runtime, build artifact, and operating client separately. Docker, Kubernetes, and containerd are not a mutually exclusive choice of three; for example, Kubernetes can manage while containerd runs. The actual operating entry point is decided by the management layer and existing runbooks; seeing containerd alone does not justify switching to low-level commands on a service managed by an orchestrator.
Container runtime notes (`https://kubernetes.io/docs/setup/production-environment/container-runtimes/`).

Docker on this machine does not prove the target uses Docker; Kubernetes manifests in the source do not prove the current intranet has adopted them.

## Investigate before confirming

| Field | What to investigate |
|---|---|
| Environment boundary | Development, CI, build, test, and the real usage environments, and how they connect |
| Platform and runtime | Management layer, runtime, versions, and operating entry point; collect only details that affect the current task |
| Systems | OS, architecture, network, and permissions of the executing machine and the target machine, separately |
| Artifact and transfer | Image or program package, exact version / digest, registry or offline import method |
| Startup and config | Start command, config sources, mounts, ports, dependencies, and resource requirements |
| Update and acceptance | Executor, target / context / namespace, actual version check, key paths and artifact checks |
| Recovery | Known-good version, recovery method, data and config compatibility conditions |

Fill in a complete technical first draft from existing material. The user confirms the actual target environment, delivery method, and important trade-offs in one go; do not have them fill in the technical table first.

On first adoption or a change, show "what was found, what is suggested, which point needs confirming", and update project docs after the user's explicit decision. When an explicit user decision already exists and nothing changed, reuse it. When there is only an idea and deployment is not decided, record it as pending without blocking unrelated design; the build / deploy parts tied to that decision stay undecided.

## Branch and tools

| Confirmed method | Entry point |
|---|---|
| Docker / Compose | The user's existing Docker context / host and Docker or Compose runbook; check the client against the actual server |
| Kubernetes | The user's chosen cluster and kubectl, Helm, or existing release tooling; state the context, namespace, and workload |
| Standalone containerd | The client, service address, and namespace named in the user's runbook; do not infer Kubernetes or install another runtime |
| Other methods | Get the user's docs or necessary notes, record the equivalent version, update, acceptance, and recovery operations, then extend the current project branch |

Prepare only the client the current branch is missing. Connecting to an existing environment is not reinstalling all of Docker, Kubernetes, or containerd locally.

For each chosen tool, write into the project runbook: executing OS / architecture, version requirements, check commands, the actual Windows or Linux install commands, network and permission prerequisites, identity / target verification, and the next step on failure. Reuse an applicable runbook first; fill systems it does not cover from current official sources. Delivering only a download link does not count as connected.

For example, when kubectl is chosen, check the cluster version and compatibility requirements first; on Windows use its official install branch, on Linux the download / verify branch for the matching architecture and version. Run the commands only after they are written into the project. Do not blindly install the latest version or record a working local client as cluster access.

Read the official entry points as needed: Docker (`https://docs.docker.com/engine/install/`), kubectl Windows (`https://kubernetes.io/docs/tasks/tools/install-kubectl-windows/`), kubectl Linux (`https://kubernetes.io/docs/tasks/tools/install-kubectl-linux/`), containerd (`https://containerd.io/docs/getting-started/`).

## Adapt in the PR

When deployment differences require changing the Dockerfile, image dependencies, startup, paths, mounts, config, or code:

1. List the differences between the current and target method, the proposed change scope, and behavior impact.
2. Once the plan fits the target the user confirmed, implement it on a development branch and update the necessary deployment config.
3. Verify build, dependencies, startup, config consumption, health, and related business paths under target conditions.
4. When shared logic, protocols, state, or artifacts are affected, add the matching tests and, when needed, real target acceptance.
5. Put config and code changes for the same target into one PR, complete CI, AI, and human review, then deliver.
6. When the target is not reachable now, keep the pending acceptance items and prepare operator commands and expected results; do not turn it into "passed locally, so deployed".

Keep maintaining the target range existing project conventions support. A new method states its support range first and must not break old targets by accident. The mapping between versions, build parameters, config, and deliverables must be traceable.

## Execution

Before actual delivery, reread the confirmed profile; if the method changed, confirm and update the difference, and if not, do not ask again. Per the chosen runbook, state for each command which machine runs it, what it reads, what it produces, and how to check the result.

Before on-site write operations, check the target and the existing grant; if insufficient, pause only that action and keep preparing a reviewable plan. For an unreachable intranet, prepare the deliverables and steps for the operator to run and report back. Without a report, record only delivered, pending deployment / pending acceptance.

Recovery: see shipwright-recover. Do not mix restoring an old image, reverting repo commits, and restoring data into one step.
