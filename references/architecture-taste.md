# Architecture Taste (8-Dimension Interrogation)

Use this rubric to interrogate a whole project, RFC, or cross-system architecture before locking in direction or during an overall design audit. Skip it for single-module edits or routine bug fixes.

## Rules

1. **Adapt to the project shape.** First classify the target (local CLI/plugin, web/API service, distributed platform, or regulated system). Mark genuinely non-applicable questions `N/A` with a one-line reason instead of forcing artificial findings.
2. **Anchor every claim in evidence.** Cite exact repo files, configs, dependencies, or measurements. When a question cannot be answered from the repo, mark it `Missing / needs owner decision` rather than guessing.
3. **Keep architecture critiques separate from code-level defects.** Do not mix strategic or architectural risks into P0/P1/P2 bug tables.

## Eight Dimensions

### 1. Necessity
- Do mature open-source solutions already solve this problem? What concrete gap does this project close that they do not?
- Could the same goal be achieved with a thin extension or small patch on top of an existing project?
- Is this solving a pseudo-demand or a temporary friction that upstream platforms/models will absorb soon?

### 2. Tech Stack
- Does the chosen stack fit the target workload and long-term vision, or does it reflect habit and narrow familiarity?
- With AI coding assistants in the loop, is the stack maintainable long term without near-term platform deprecation or excessive multi-runtime friction?
- If parts of the stack age out, how cleanly can existing data, interfaces, and external integrations migrate?

### 3. Semantic Abstraction
- Which upstream or public architectures were borrowed, and were their historical constraints or custom workarounds cleanly stripped away?
- Are core abstractions minimal and grounded in clear compute, storage, concurrency, and type/invariant models?
- Were ill-fitting patterns forced in, resulting in bloated compatibility layers or duplicated concepts?

### 4. Performance & Scale Constraints
- Can the architecture scale to its stated target load or breadth?
- What is the maintenance complexity and resource/token overhead of scaling horizontally or adding features vertically?
- Are there structural bottlenecks (super-linear resource growth, heavy single-instance overhead, or unnecessary payload bloat)?

### 5. Production Resilience
- Can the system achieve the availability level its scenario requires, with clear observability and diagnosis paths?
- Does it provide simple circuit-breaking, fallback, fast recovery, and graceful shutdown/upgrade without prolonged downtime?
- Could failures or upgrades cause a severe blast radius on neighboring systems or host environments?

### 6. Security & Compliance
- Does the design meet network and application security needs for its target surface, with minimal accidental exposure?
- Are the control plane and data plane cleanly separated so untrusted data cannot reflexively hijack control flow?
- Does it avoid broken or homemade cryptography, support external security monitoring/controls, match permissions to real risk, and stay clear of regulatory/compliance red lines (or provide a framework for regulated deployment)?

### 7. User Experience
- Who is the actual target user, and does the entry point match their real workflow?
- Are there high-friction setup steps, misleading or entangled concepts, or cognitive overload that discourage adoption?

### 8. Extensibility
- Does the project need to integrate with external systems or adapt across diverse environments?
- Can new adapters, rules, or scenarios be added with minimal edits to core semantics?

## Output Format

1. **Verdict & Kill/Pivot Signals**: Name the top 1–3 structural risks (or state if none are fatal). Call out any `Kill`, `Pivot`, or `Narrow scope` signal plainly.
2. **8-Dimension Scorecard**: One concise entry per dimension with `Rating` (`Strong` / `Watch` / `Risk` / `N/A`), concrete repo evidence, and the exact decision or question it raises.
3. **Next Reversible Steps**: Route concrete follow-ups to `shipwright-prototype` (test a stack/abstraction fork), `shipwright-architect` (redraw boundaries), or `shipwright-plan` (sequence refactors).
