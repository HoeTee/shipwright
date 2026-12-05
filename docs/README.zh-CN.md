<h1 align="center"><img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-logo.png" width="64" height="64" alt="Shipwright" valign="middle"> Shipwright</h1>

<p align="center">
  <em>Shipwright 把一项编码任务从第一次查看到人工合并决定。</em>
</p>

<p align="center">
  <a href="https://github.com/HoeTee/shipwright/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/HoeTee/shipwright/ci.yml?style=flat-square&label=CI" alt="CI"></a>
  <a href="https://github.com/HoeTee/shipwright/releases/tag/v1.1.2-local.11"><img src="https://img.shields.io/badge/pre--release-1.1.2--local.11-111111?style=flat-square" alt="预发行版 1.1.2-local.11"></a>
  <a href="../references/platforms.md"><img src="https://img.shields.io/badge/packages-Codex%20%C2%B7%20Claude%20Code%20%C2%B7%20Cursor%20%C2%B7%20OpenCode-111111?style=flat-square" alt="Codex、Claude Code、Cursor 和 OpenCode 构建包"></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-111111?style=flat-square" alt="MIT 许可证"></a>
</p>

<p align="center">
  <sub><a href="../README.md">English</a> &middot; <a href="README.ja.md">日本語</a> &middot; <a href="README.ko.md">한국어</a></sub>
</p>

<p align="center">
  <strong>Shipwright 1.1.2-local.11</strong> · 52 个公开技能 · 22 条工作流<br>
  <a href="https://github.com/HoeTee/shipwright/releases/tag/v1.1.2-local.11">下载 Codex、Claude Code、Cursor 和 OpenCode 安装包</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-workflow.gif" alt="任务、计划、构建，然后审查与修复循环到通过，再交付和人工合并。">
</p>

| 你在做什么 | Skill | 关键原则 |
| --- | --- | --- |
| 开始一项任务 | [shipwright-flow](../skills/shipwright-flow/SKILL.md) | 记录阶段，以及你允许的操作。 |
| 写计划 | [shipwright-plan](../skills/shipwright-plan/SKILL.md) | 写一份新代理可以执行的计划。 |
| 做改动 | [shipwright-build](../skills/shipwright-build/SKILL.md) | 从真实产品带回证据。 |
| 检查改动 | [shipwright-review](../skills/shipwright-review/SKILL.md) | 报告发现。不改代码。 |
| 修复阻断项 | [shipwright-fix](../skills/shipwright-fix/SKILL.md) | 持有 AI 审查上限。 |
| 打开 pull request | [shipwright-ship](../skills/shipwright-ship/SKILL.md) | 跟进 CI。不合并。 |
| 准备审查包 | [shipwright-signoff](../skills/shipwright-signoff/SKILL.md) | 由一个人阅读这份包。 |
| 合并 | [shipwright-land](../skills/shipwright-land/SKILL.md) | 非作者验证并且你允许之后才合并。 |

[技能目录](../skills/)含 52 个公开技能。Flow 可选择 22 条主流程。

## 结构

```
shipwright/
  skills/                 52 个公开技能和 OpenCode 目录索引
  references/             任务、验证和交付流程
  adapters/               宿主派工和 Orca 适配
  scripts/                验证和报告工具
  packaging/build.py      从固定 Git 提交构建四套包
```

## 快速开始

从 [v1.1.2-local.11 Release](https://github.com/HoeTee/shipwright/releases/tag/v1.1.2-local.11) 下载并解压对应的 ZIP。把整个包保存在固定目录，技能会读取包里的共享文件。下载后可核对 [SHA-256 校验和](https://github.com/HoeTee/shipwright/releases/download/v1.1.2-local.11/SHA256SUMS.txt) 和 [构建记录](https://github.com/HoeTee/shipwright/releases/download/v1.1.2-local.11/release.json)。

| 宿主 | 加载方式 | 任务入口 |
| --- | --- | --- |
| [Codex](https://github.com/HoeTee/shipwright/releases/download/v1.1.2-local.11/shipwright-1.1.2-local.11-codex.zip) | 用 `codex plugin marketplace add "<Codex 包目录>"` 注册本地市场，再执行 `codex plugin add shipwright@shipwright-local`。已有同名市场时，将登记路径指向新版包。 | 在新会话用 `$shipwright:shipwright-flow` |
| [Claude Code](https://github.com/HoeTee/shipwright/releases/download/v1.1.2-local.11/shipwright-1.1.2-local.11-claude-code.zip) | 用 `claude --plugin-dir "<Claude Code 包目录>"` 为本次会话加载插件。需持久安装时，用 `claude plugin marketplace add "<Claude Code 包目录>"` 注册本地市场，再执行 `claude plugin install shipwright@shipwright-local`。 | `/shipwright:shipwright-flow` |
| [Cursor](https://github.com/HoeTee/shipwright/releases/download/v1.1.2-local.11/shipwright-1.1.2-local.11-cursor.zip) | 将 Cursor 包复制到 `~/.cursor/plugins/local/shipwright`，Windows 对应 `%USERPROFILE%\.cursor\plugins\local\shipwright`。重新加载后打开 **Customize → Plugins** 查看。账户策略须允许本地导入。 | 请 Agent 使用 `shipwright-flow` |
| [OpenCode](https://github.com/HoeTee/shipwright/releases/download/v1.1.2-local.11/shipwright-1.1.2-local.11-opencode.zip) | 将包内 `skills/` 的绝对路径加到配置的 `skills` 数组。执行 `opencode debug skill` 检查发现结果。 | 请 Agent 使用 `shipwright-flow` |

示例请求：“用 Shipwright Flow 复现订单导出错误，在本地修复，并通过浏览器验证 CSV。报告本地结果后停止。”

### 从源码构建

使用 Python 3.11 或更新版本和 Git。生成 HTML 报告需要 Node.js 20 或更新版本。

```powershell
python -B packaging/build.py --commit (git rev-parse HEAD) --output ./shipwright-packages
```

在 Bash 中用 `$(git rev-parse HEAD)` 传入提交。输出目录须为新目录。

## 实测证据

### 此版本

`1.1.2-local.11` 新增了[本地落地检查](../references/local-landing.md)，核对目标检出目录、落地文件，以及每个交付提交是否都在目标历史中。交付用例覆盖遗漏并行提交、落地文件过期和合入完整结果三种情况。

GitHub CI 构建并核验 Codex、Claude Code、Cursor 和 OpenCode 的发行包。Release 中的 [构建记录](https://github.com/HoeTee/shipwright/releases/download/v1.1.2-local.11/release.json) 列出源码提交和各包的哈希。

### 早期宿主验收

此前 `1.1.2-local.9` 的宿主验收使用了提交 `9a25ddba642c01d6544dfbd6463cbc6eb0ab6298`。Windows Codex CLI、桌面后端和 VS Code 后端均发现了 52 个技能和 0 个 Shipwright hooks，并完成同一项只读订单排查。Claude Code 在隔离配置中完成安装和技能发现。Cursor 完成包文件与清单检查，隔离桌面启动到登录界面。OpenCode 用隔离测试的二进制完成技能发现。

### 历史 Click 对照评测

旧版 Shipwright 和无技能的同一 Agent 各在 16 个 Click 缺陷上运行两次。

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence.png" width="880" alt="无 skill 基线的份额。Python 行数：无 skill 为 100%，有 skill 为 56.6%，少 43.4%。95% 区间是少 27.0% 到 57.4%。">
</p>

按报告的汇总口径，技能组改动的非测试 Python 行数少 43.4%。两组隐藏测试均通过 30/32 次。95% 区间是少 27.0% 到 57.4%。

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-count.png" width="880" alt="16 题里有 14 题的 Python 行数更少。通过率相同。">
</p>

16 题里有 14 题更少。通过率相同。

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-tests.png" width="880" alt="diff 改到测试行的运行。无 skill 是 32 次里的 27 次，即 84%。有 skill 是 32 次里的 32 次，即 100%。">
</p>

diff 改到测试行：有 skill 是 32 次里的 32 次，无 skill 是 32 次里的 27 次。

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-q03.png" width="880" alt="一次 sentinel 运行。Python 行数不含测试：无 skill 17，Shipwright 4。两边都改了 src/click/_utils.py 和 sentinel 测试。两边都通过。记录里没有 diff。">
</p>

一次 sentinel 运行：有 skill 是 4 行 Python，无 skill 是 17 行。两边都通过。这是一个例子。

方法和限制见[报告](https://github.com/HoeTee/shipwright/blob/36370a542a0fedc287739e00bf81f3ba7b91d182/eval/results/2026-11-round2/report.md)。

## 常见问题

- **怎么检查解压包？** 在插件根目录运行 `python scripts/check_distribution.py --root .`。Codex 的插件根目录位于市场包的 `plugins/` 下。
- **旧 hooks 怎么处理？** 新版通过显式流程执行交付检查。旧 Codex 配置可以运行 `python scripts/migrate_codex_hooks.py PATH_TO_CONFIG` 预览待清理条目。获得升级授权后，保留备份，停掉宿主，再用 `--apply` 应用。
- **会话中断后怎么恢复？** Flow 会验证任务简报并回到首个未完成步骤。见[验证与恢复流程](../references/verification-lifecycle.md)。
- **可以自动合并吗？** 合并需要授权，并要求当前候选提交有独立验收记录。见[交付流程](../references/delivery.md)。

## 理念

**先写计划，再砍**

动代码之前，先把计划写下来。
下一个人不看这段聊天，也得能照着干。
然后只改把这件事做完所必需的那一点。
diff 越小，bug 越少。就这样。

**先证明它能跑**

证明不了能跑的代码，别写。
在这次改动上跑一条命令，存下来的截图不算数。
审查只找洞，不改代码。
修复去补，AI 审查到 3 次就停。

**合并你来**

代理可以开 pull request。
它没资格自己合并。
没写这段代码的人得看一眼。
然后你点头。

**没跑过就别吹**

没测过的，别写成我们的成绩。
这里的数字来自这个项目自己的实测。
别人家的数字不是我们的。
额外模式，你不点名就别开。

## 对比

每一行写你从那个仓库得到什么，以及你从 Shipwright 得到什么。

| | 你从它得到什么 | 你从 Shipwright 得到什么 |
| --- | --- | --- |
| [Ponytail](https://github.com/DietrichGebert/ponytail) | 代理只写任务需要的代码。推迟的 shortcut 会收进一本账。 | 你得到那个最小改动和那本账。任务还会从计划走到由人合并的 pull request。 |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack)（poteto） | 日常模式按 playbook 做这项任务。它可以检查产品，并证明一条难的性质。它也可以并行跑代理，或通宵做到合并。 | 你仍可以检查产品，并证明一条难的性质。并行和通宵在你要求之前保持关闭。通宵运行不会自己合并。 |
| [improve](https://github.com/shadcn/improve) | 你得到一次审计和一份计划。更便宜的代理可以实现那份计划。这个 skill 不改产品代码，合并仍由你做。 | 同一项任务会继续做出代码改动、完成审查，并打开 pull request。由人合并。 |
| [code-review-lifecycle](https://github.com/HoeTee/code-review-lifecycle-skill) | 它审查一次改动，修复已确认的缺陷，然后停下来交给人决定。AI 审查在 3 轮停止。 | AI 审查仍在 3 轮停止，决定仍由人做。审查之前，这项任务还有计划和构建。 |
| [agent-skills](https://github.com/addyosmani/agent-skills) | 命令把任务从规格开始，一次做一个切片，测试先写，然后进入审查和生产发布前的检查。还有一种可选方式：计划批准一次之后，可以按同样的方式做完每个切片，并逐项提交，失败或遇到有风险的步骤就暂停。 | 一条路径把这项任务从计划带到改动、审查，以及打开的 pull request。由人决定是否合并。 |

Ponytail 公布的是它自己的测量。那些数字不是 Shipwright 的结果。
评测题目是 [Click](https://github.com/pallets/click) 里 16 个真实缺陷修复。图片用的是 [garden-skills](https://github.com/ConardLi/garden-skills) 的设计方法。

## 反馈与贡献

在 [Issues](https://github.com/HoeTee/shipwright/issues) 报告问题。
在 [pull requests](https://github.com/HoeTee/shipwright/pulls) 提交改动。
参见 [Pstack 来源](../skills/shipwright-flow/playbooks/attribution.md)和[渲染器许可说明](../scripts/vendor/answer-me-with-html/README.md)。

## 许可证

MIT © HoeTee/shipwright
