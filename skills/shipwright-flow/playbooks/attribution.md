# Pstack attribution

The 22 routed playbooks adapt the matching files under `pstack/skills/poteto-mode/playbooks/` from Pstack 0.15.51, commit `aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb`. The source is `cursor-plugins-aa9d1df.zip`, SHA-256 `9b976ca8802495a748c311e643ffe32dbf573815de5027dfe49aae5130ccd0d9`.

Shipwright uses its native host tools, current setup and project verification entry points, and existing operator gates. Source `poteto-agent` dispatch maps to current scoped host workers with the version 1 brief. Source `/loop` maps to available event watchers or in-session checks. Source `control-ui` and `control-cli` map to the project's existing real-surface check or host driver. Source `create-skill`, `/deslop` and `/no-comments` map to `../../shipwright-skillsmith/SKILL.md`, `../../shipwright-write/SKILL.md` and `../../shipwright-comments/SKILL.md`.

- **Grok Bot UI.** Source `pstack/skills/make-bot-ui/SKILL.md` describes a custom page that wakes a Cursor webhook routine through a local server. The sender key stays on the server. Tailnet access is specific to that setup. This is a source reference outside the Shipwright router.
- **Benny.** Source `pstack/automations/benny/FOR_AGENTS.md` describes a dormant Cursor-only project pack. One automation triages Slack reports in their original thread. The other uses a configured product driver to reproduce confirmed bugs and can prepare a verified draft fix. Its user configuration and secrets stay outside the copied pack. This is a source reference. Enabling the pack, posting to Slack, or writing a tracker or PR requires the applicable grant and tooling.
- **Orchestrate.** The current archive uses Autopilot-full and Autopilot-stack. The older orchestration method survives as a historical local reference at `../../shipwright-autopilot/references/orchestrate.md`.

The upstream `pstack/LICENSE` follows.

MIT License

Copyright (c) 2026 Lauren Tan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
