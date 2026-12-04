# Project working notes

> This is an output structure template. When generating, write each section as grounded project content and remove this note; write unknown content explicitly as "to be confirmed" or "proposed", and never invent paths, commands, or pass status. Prefer citing existing equivalent sources.

## Goal and scope

State who it serves, what it must accomplish, the main inputs and outputs, and what counts as acceptable; list explicit non-goals. Link the authoritative requirements and their scope.

## Status and constraints

State the current project stage, confirmed decisions, and important assumptions. Keep existing implementation, goals, and plans apart.

## Modules and responsibilities

List actual modules, entry points, handoffs, and sources; when there are only ideas, write a proposed structure. Link maintained material for detailed design.

## Implementer conventions

Write the conventions in force for this project on coding, data, config, state, side effects, and failure behavior. Reuse existing sources such as AGENTS.md; do not copy in contradictory rules.

## Verification entry points

| Object | Command or entry | Environment and dependencies | When it runs | Pass bar and status |
|---|---|---|---|---|
| Fill complete entries from project facts | If a command is not built yet, state it is to be built | Mark unreachable parts | Required or triggered by impact | Record whether it actually ran this time |

State the boundaries of type, syntax, and behavior checks, and link the full verification matrix. Template rows cannot be treated as existing valid checks.

## Platform and review

Record the chosen platform / runbook and the bound operation entry points, how author and review tasks are loaded, human gates, version binding, and AI round-trip rules. Link the project's flow for detailed PR operations.

## Deployment and delivery

Summarize the confirmed deployment profile: management method, required runtimes, target environment, artifacts / transfer, executor, acceptance, and recovery entry point. Confirm the first time or on change; list explicitly what is undecided. Separate development, CI, release, and target acceptance; credentials are only referenced.

## Maintenance

List authoritative requirements, design, verification, review, and deployment material. When implementation, rules, or environment change, update the affected sources and keep needed evidence.
