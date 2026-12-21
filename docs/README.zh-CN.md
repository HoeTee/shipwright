<h1 align="center"><img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-logo.png" width="64" height="64" alt="Shipwright" valign="middle"> Shipwright</h1>

<p align="center">
  <em>以 pstack 为底座，面向多宿主动态路由、零 Hook 交付与人工合并门禁持续拓展。</em>
</p>

<p align="center">
  <a href="https://github.com/HoeTee/shipwright/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/HoeTee/shipwright/ci.yml?style=flat-square&label=CI" alt="CI"></a>
  <a href="https://github.com/HoeTee/shipwright/releases/tag/v1.2.0"><img src="https://img.shields.io/badge/release-v1.2.0-111111?style=flat-square" alt="发行版 v1.2.0"></a>
  <a href="../references/platforms.md"><img src="https://img.shields.io/badge/packages-Codex%20%C2%B7%20Claude%20Code%20%C2%B7%20Cursor%20%C2%B7%20OpenCode-111111?style=flat-square" alt="Codex、Claude Code、Cursor 和 OpenCode 构建包"></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-111111?style=flat-square" alt="MIT 许可证"></a>
</p>

<p align="center">
  <sub><a href="../README.md">English</a> &middot; <a href="README.ja.md">日本語</a> &middot; <a href="README.ko.md">한국어</a></sub>
</p>

<p align="center">
  <strong>Shipwright v1.2.0</strong> · 55 个公开技能 · 23 条工作流 · 基于 pstack 演进<br>
  <a href="https://github.com/HoeTee/shipwright/releases/tag/v1.2.0">下载 v1.2.0 四端安装包（Codex / Claude Code / Cursor / OpenCode）</a>
</p>

<p align="center">
  <img src="media/shipwright-pstack-layer.png" width="880" alt="Shipwright v1.2.0 以 pstack 0.15.51 为底座（22 条 Playbook、原则、Statechart、Eval、reframe、no-prose），在其上扩展动态模型路由、宿主漂移探测、Orca 2x2 并行工作树与安全门禁，打包为 4 端零 Hook 发行包并保留显式人工合并。">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-workflow.gif" alt="任务、计划、构建，然后审查与修复循环到通过，再交付和人工合并。">
</p>

## 核心技能

Shipwright 以 `pstack` 的工程方法论与 Playbook 体系为基础，在此之上持续扩展多宿主适配、动态模型路由、并行工作树编排以及显式交付门禁。

| 你在做什么 | 技能 | 核心原则 |
| --- | --- | --- |
| 启动任务 | [shipwright-flow](../skills/shipwright-flow/SKILL.md) | 从 23 条 Playbook 中择一路由，记录交付范围与停止边界。 |
| 配置宿主与动态路由 | [shipwright-setup](../skills/shipwright-setup/SKILL.md) | 按宿主可用模型动态分配规划/执行/评审席位与思考预算，无可用模型时触发人工确认门禁。 |
| 探测宿主漂移 | [shipwright-sync-hosts](../skills/shipwright-sync-hosts/SKILL.md) | 探测本机 OpenCode、Codex、Claude Code 的 CLI 与模型目录变化，仅修补受影响文件。 |
| 重述模糊需求 | [shipwright-reframe](../skills/shipwright-reframe/SKILL.md) | 在写计划和改代码前，先把口语化想法翻译成准确领域术语。 |
| 编写计划 | [shipwright-plan](../skills/shipwright-plan/SKILL.md) | 写一份新代理不看上下文也能执行的计划。 |
| 实现改动 | [shipwright-build](../skills/shipwright-build/SKILL.md) | 从真实运行面带回验证证据，不只靠口头结论。 |
| 审查与修复 | [shipwright-review](../skills/shipwright-review/SKILL.md) / [shipwright-fix](../skills/shipwright-fix/SKILL.md) | Review 只读找问题；Fix 严格执行 AI 审查 3 轮上限。 |
| 形式化验证与盲测评测 | [shipwright-statechart](../skills/shipwright-statechart/SKILL.md) / [shipwright-eval](../skills/shipwright-eval/SKILL.md) | 用 TLC/Mermaid 验证状态转移，用盲测与消融实验评估技能收益。 |
| 根治复发与提示词瘦身 | [shipwright-prevent](../skills/shipwright-prevent/SKILL.md) / [shipwright-no-prose](../skills/shipwright-no-prose/SKILL.md) | 把规则下沉到类型/lint/测试并证明默认生效，通过消融删去冗余文本。 |
| 交付、签收与落地 | [shipwright-ship](../skills/shipwright-ship/SKILL.md) / [shipwright-signoff](../skills/shipwright-signoff/SKILL.md) / [shipwright-land](../skills/shipwright-land/SKILL.md) | 跟进 CI、输出人读签收包，未经明确授权绝不自动合并。 |

[技能目录](../skills/)包含 55 个公开技能；Flow 支持 23 条 Playbook（22 条改编自 `pstack` 0.15.51，另新增 [ui-design](../skills/shipwright-flow/playbooks/ui-design.md)）。

## 结构

每个技能使用统一的两个 front matter 字段，正文只保留必要章节。

```
┌────────────────────────────────────────────────────────────────────┐
│ skills/shipwright-*/SKILL.md                                       │
│                                                                    │
│ ┌─ frontmatter ──────────────────────────────────────────────────┐ │
│ │ name: shipwright-<skill>                                       │ │
│ │ description: when to use it, and when not                      │ │
│ └────────────────────────────────────────────────────────────────┘ │
│ # title                                                            │
│ When to use       -> 触发条件与排除边界                            │
│ Steps / Procedure -> 执行步骤与验证门禁                            │
│ Handoff           -> 下一阶段技能                                  │
│ Stop              -> 明确不做的事                                  │
│                                                                    │
│ references/*.md   -> 领域规则与模板                                │
│ scripts/          -> 校验脚本、模型解析与执行器                    │
└────────────────────────────────────────────────────────────────────┘
```

插件源码目录结构：

```
shipwright/
  skills/                 55 个公开技能、23 条 Flow Playbook 与 OpenCode 索引
  references/             任务、模型路由、漂移核对与交付规范
  adapters/               宿主派工与 Orca 2x2 分屏适配
  scripts/                验证、本地落地检查、worktree 清理与 HTML 渲染工具
  packaging/build.py      从固定 Git 提交构建四端零 Hook 安装包
```

## 快速开始

最快方式：从 [v1.2.0 Release](https://github.com/HoeTee/shipwright/releases/tag/v1.2.0) 下载对应宿主的 ZIP 并解压到固定目录（保持整个目录完整以便读取共享文件）。可对照 [SHA-256 校验和](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/SHA256SUMS.txt) 与 [构建清单](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/release.json) 验真。

### Codex

1. 下载并解压 [shipwright-1.2.0-codex.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-codex.zip)。
2. 注册本地市场并安装插件：
   ```powershell
   codex plugin marketplace add "<Codex 包目录>"
   codex plugin add shipwright@shipwright-local
   ```
   若已存在 `shipwright-local`，将登记路径更新到新版包目录。
3. 开启新会话后输入 `$shipwright:shipwright-flow`。

### Claude Code

1. 下载并解压 [shipwright-1.2.0-claude-code.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-claude-code.zip)。
2. 单次会话试用：`claude --plugin-dir "<Claude Code 包目录>"`。
3. 持久化安装：
   ```bash
   claude plugin marketplace add "<Claude Code 包目录>"
   claude plugin install shipwright@shipwright-local
   ```
4. 使用 `/shipwright:shipwright-flow` 启动任务。

### Cursor

1. 下载并解压 [shipwright-1.2.0-cursor.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-cursor.zip)。
2. 复制到 `~/.cursor/plugins/local/shipwright`（Windows 对应 `%USERPROFILE%\.cursor\plugins\local\shipwright`）。
3. 重载 Cursor，在 **Customize → Plugins** 确认加载后即可调用 `shipwright-flow`（需账号或组织策略允许本地导入）。

### OpenCode

1. 下载并解压 [shipwright-1.2.0-opencode.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-opencode.zip)。
2. 将解压后的 `skills/` 绝对路径（Windows JSON 中使用正斜杠 `/`）加入 OpenCode 配置的 `skills` 数组。
3. 运行 `opencode debug skill` 确认发现结果，随后直接让 Agent 调用 `shipwright-flow`。

### 从源码构建

需要 Python 3.11+ 与 Git；HTML 报告及 statechart 单测需要 Node.js 20+。

```powershell
python -B packaging/build.py --commit (git rev-parse HEAD) --output ./shipwright-packages
```

在 Bash 中使用 `$(git rev-parse HEAD)` 并指定新的输出目录。安装完成后可运行 `shipwright-setup` 配置各宿主的动态模型路由（见[模型路由说明](../references/setup/models.md)）。

## 实测证据

### 当前版本（`v1.2.0`）

GitHub CI 在 Node.js 20 与 Node.js 24 下自动构建并校验四端零 Hook 发行包（Codex、Claude Code、Cursor、OpenCode），核验 55 个公开技能、OpenCode 目录索引以及零遗留 hooks。

`v1.2.0` 新增并由仓库测试套件覆盖的核心能力：

- **动态模型路由与宿主健康检查**：[resolve_models.py](../skills/shipwright-setup/resolve_models.py) 实现规划/执行/评审解耦、跨宿主 reasoning effort 映射、声明式 `orca-seats:` 席位（[orca-seats.md](../references/arena/orca-seats.md)）及无可用模型时的 ask-human 兜底门禁（[test_resolve_models.py](../skills/shipwright-setup/test_resolve_models.py) 与 [test_resolver.py](../tests/setup-models/test_resolver.py) 共 33 项测试通过）。
- **宿主漂移探测与 Orca 编排**：[probe_hosts.py](../skills/shipwright-sync-hosts/scripts/probe_hosts.py) 探测 OpenCode/Codex/Claude Code CLI 漂移；[split_panes.py](../adapters/orca/split_panes.py) 将 Orca worker 标签限制为 2×2 编号分屏；[check_local_landing.py](../scripts/check_local_landing.py) 与 [cleanup_merged_worktrees.py](../scripts/cleanup_merged_worktrees.py) 加固提交级本地落地校验与 Windows/WSL worktree 清理。
- **Statechart、评测与交付加固**：[spec.ts](../skills/shipwright-prove-create/scripts/statechart/frontends/spec.ts)、[dot.ts](../skills/shipwright-prove-create/scripts/statechart/frontends/dot.ts) 与 [messages.ts](../skills/shipwright-prove-create/scripts/statechart/frontends/messages.ts) 修复 SANY XML CDATA 注释解析并兼容 TLC 1.8.0 带参数动作名（`spec.test.ts`、`messages.test.ts`、`pipeline.test.ts` 19/19 通过）；[shipwright-deploy](../skills/shipwright-deploy/SKILL.md) 要求打包前检查旧版本号复用；[shipwright-prevent](../skills/shipwright-prevent/SKILL.md) 要求 opt-in 检查提供默认激活证明；[eval.md](../skills/shipwright-flow/playbooks/eval.md) 与 [numbers.md](../skills/shipwright-eval/references/numbers.md) 补齐盲测、阴性对照、消融及 4 类统计陷阱。

### 早期宿主验收

此前 `1.1.2-local.9`（提交 `9a25ddba642c01d6544dfbd6463cbc6eb0ab6298`）在 Windows Codex（CLI、桌面端、VS Code）、Claude Code、Cursor 和 OpenCode 完成了隔离安装、技能发现与零 Hook 验收。

### 历史 Click 对照评测

旧版 Shipwright 与无技能的同一 Agent 各在 16 个 Click 真实缺陷上运行两次。

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence.png" width="880" alt="无 skill 基线的份额。Python 行数：无 skill 为 100%，有 skill 为 56.6%，少 43.4%。95% 区间是少 27.0% 到 57.4%。">
</p>

按报告汇总口径，技能组改动的非测试 Python 行数少 43.4%（95% 区间：少 27.0% 到 57.4%），两组隐藏测试均通过 30/32 次。

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-count.png" width="880" alt="16 题里有 14 题的 Python 行数更少。通过率相同。">
</p>

16 题里有 14 题代码更少，通过率相同。

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-tests.png" width="880" alt="diff 改到测试行的运行。无 skill 是 32 次里的 27 次，即 84%。有 skill 是 32 次里的 32 次，即 100%。">
</p>

diff 改到测试行：有 skill 为 32/32，无 skill 为 27/32。

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-q03.png" width="880" alt="一次 sentinel 运行。Python 行数不含测试：无 skill 17，Shipwright 4。两边都改了 src/click/_utils.py 和 sentinel 测试。两边都通过。记录里没有 diff。">
</p>

单题示例（sentinel 运行）：有 skill 改动 4 行 Python，无 skill 为 17 行，双方均通过。方法与局限见[报告](https://github.com/HoeTee/shipwright/blob/36370a542a0fedc287739e00bf81f3ba7b91d182/eval/results/2026-11-round2/report.md)。

## 常见问题

- **Shipwright 和 pstack 是什么关系？** Shipwright 以 `pstack`（0.15.51 及持续跟进的上游修复）为工程工作流底座，并在此之上扩展四端零 Hook 打包（Codex、Claude Code、Cursor、OpenCode）、动态模型与思考预算路由、宿主漂移探测、Orca 2×2 并行工作树以及显式合并/发布门禁。
- **多宿主下怎么配置模型路由？** 运行 `shipwright-setup`。它会探测宿主可用模型、为规划/执行/评审角色分配模型与 effort；若无合规模型则触发人工确认，不会静默降级。
- **怎么验包或检查宿主 CLI 漂移？** 在解压后的插件根目录（Codex 位于 `plugins/` 下）运行 `python scripts/check_distribution.py --root .`。宿主 CLI 升级后运行 `shipwright-sync-hosts` 探测标志与模型目录漂移。
- **旧版 hooks 怎么处理？** 当前版本零 Hook。旧版 Codex 配置可用 `python scripts/migrate_codex_hooks.py PATH_TO_CONFIG` 预览待清理项，留好备份并停掉宿主后再用 `--apply` 迁移。
- **会自动合并 PR 吗？** 不会。远端合并与发布都需要明确的人工确认，并提供当前候选提交的独立验收证据（见[交付流程](../references/delivery.md)）。

## 理念

**站在成熟的工程底座上，继续往外长**

好用的工作流不需要每周推倒重来。
以久经验证的深度 Playbook 为根基，持续吸收上游修复，把精力花在真正缺的地方：跨宿主通用、动态路由，以及 Windows/WSL 下的实战稳定性。

**按任务路由，不绑死宿主和模型**

规划、写代码和审查，本来就不该硬编码在同一套模型或同一个编辑器里。
让配置和实时健康探测来决定每个席位和思考预算；没有合规模型就停下来问人，别瞎猜。

**拿真实运行说话**

没在这个确切提交上跑出命令、测试或模型检查，就不算证明过。
可选开关的防错规则，必须证明在正常流程里真的会被触发。
也别用旧版本号去发新的二进制或包字节。

**零侵入，合并权归人**

不往你的宿主里塞隐蔽 Hook。
代理可以规划、改动、验证并开 PR，但最后那一下合并永远由人点。

## 对比

| | 你从它得到什么 | Shipwright 在此基础上增加什么 |
| --- | --- | --- |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack)（[Lauren Tan / poteto](https://github.com/poteto)，底座） | 面向 Cursor 的深度工程 Playbook、原则体系、`/reframe`、`/no-prose`、盲测评测与 TLA+ `statechart`。 | 直接以 `pstack` 为底座，扩展四端零 Hook 发行（Codex、Claude Code、Cursor、OpenCode）、动态模型/effort 路由与人工兜底门禁、`shipwright-sync-hosts` 漂移探测、Orca 2×2 并行工作树、`ui-design` 工作流、本地落地与版本号防重校验，以及强制人工合并确认。 |
| [Ponytail](https://github.com/DietrichGebert/ponytail) | 最小改动原则与技术债 shortcut 台账。 | 将最小改动和台账纳入完整的多宿主工作流、评审与人工签收闭环。 |
| [improve](https://github.com/shadcn/improve) | 代码库审计与执行计划，不直接修改业务代码。 | 从审计与计划继续走到隔离构建、审查修复循环并打开 PR。 |
| [code-review-lifecycle](https://github.com/HoeTee/code-review-lifecycle-skill) | 只读审查、3 轮 AI 修复上限与人工签收。 | 保留 3 轮上限和人工闸门，补齐前置规划、验证与多宿主派工。 |
| [agent-skills](https://github.com/addyosmani/agent-skills) | 按切片从规格到测试与发布检查。 | 结合 `pstack` Playbook、动态宿主路由、形式化状态机与零 Hook 打包。 |
| **Shipwright** | — | **以 `pstack` 为底座的零 Hook 多宿主工程插件（55 个技能、23 条 Playbook），把任务从需求重述与规划一路带到有证据的交付与人工合并决策。** |

核心 Playbook 与工程原则基于 [Lauren Tan（poteto）](https://github.com/poteto) 的 MIT 开源项目 [pstack](https://github.com/cursor/plugins/tree/main/pstack)（完整许可见 [attribution.md](../skills/shipwright-flow/playbooks/attribution.md)）；内置 HTML 渲染基于 [answer-me-with-html](../scripts/vendor/answer-me-with-html/README.md)；`ui-design` 工作流在安装 `impeccable` 时可无缝联动。历史评测题目取自 16 个 [Click](https://github.com/pallets/click) 缺陷修复；配图参考 [garden-skills](https://github.com/ConardLi/garden-skills) 的设计方法。其他项目公布的实测数据仅代表各自项目。

## 反馈与贡献

在 [Issues](https://github.com/HoeTee/shipwright/issues) 报告问题，通过 [pull requests](https://github.com/HoeTee/shipwright/pulls) 提交改动。
参见 [Pstack 来源说明](../skills/shipwright-flow/playbooks/attribution.md) 与 [渲染器许可说明](../scripts/vendor/answer-me-with-html/README.md)。

## 许可证

MIT © HoeTee/shipwright
