# Shipwright

[English](../README.md)

Shipwright 用 `shipwright-flow` 推进一项开发任务。它选择主流程，记录当前步骤和验收条件，并在更换 Agent 或恢复会话时沿用同一份任务简报。需要合并时，由人授权，并核对已验证的提交。

**源码快照 `1.1.2-local.9`** · 52 个公开技能 · 22 条工作流 · 4 套可构建的宿主包

## 工作流

| 任务 | 技能 | 交付结果 |
| --- | --- | --- |
| 开始或恢复任务 | `shipwright-flow` | 主流程、任务简报、首个未完成步骤 |
| 调查或规划 | `shipwright-how`、`shipwright-diagnose`、`shipwright-plan` | 调用链说明、可复现问题，或可以交接的计划 |
| 实现和验证 | `shipwright-build`、`shipwright-test` | 变更和受影响界面或检查的实测证据 |
| 审查和修复 | `shipwright-review`、`shipwright-fix` | 对应候选提交的发现和返修结果 |
| 开 PR 或跟进 | `shipwright-ship` | PR 及按请求跟进的审查与 CI 状态 |
| 准备人审或合并 | `shipwright-signoff`、`shipwright-land` | 人审材料，或在获得授权后合并已独立验收的提交 |

[任务简报](../references/flow-handoff.md)保存范围、验收条件和证据。[派工规则](../adapters/dispatch.md)按当前宿主选择原生 worker 或符合条件的 Orca 协调器。[交付流程](../references/delivery.md)在外部操作前核对具体提交，并说明如何用同一份证据生成聊天摘要和独立 HTML。

## 快速开始

在包含本页的 Git 工作副本里，用 Python 3.11 或更新版本构建四套包。生成 HTML 报告需要 Node.js 20 或更新版本。

```powershell
python -B packaging/build.py --commit (git rev-parse HEAD) --output ./shipwright-packages
```

输出目录须为新目录。保留完整的解压目录，技能会读取包内共享文件。

| 宿主 | 加载方式 | 任务入口 |
| --- | --- | --- |
| Codex | 用 `codex plugin marketplace add "<Codex 包目录>"` 注册本地市场，再执行 `codex plugin add shipwright@shipwright-local`。已有同名市场时，将登记路径指向新版包。 | 在新会话用 `$shipwright:shipwright-flow` |
| Claude Code | 用 `claude --plugin-dir "<Claude Code 包目录>"` 为本次会话加载插件。需持久安装时，用 `claude plugin marketplace add "<Claude Code 包目录>"` 注册本地市场，再执行 `claude plugin install shipwright@shipwright-local`。 | `/shipwright:shipwright-flow` |
| Cursor | 将 Cursor 包复制到 `~/.cursor/plugins/local/shipwright`，Windows 对应 `%USERPROFILE%\.cursor\plugins\local\shipwright`。重新加载后打开 **Customize → Plugins** 查看。账户策略须允许本地导入。 | 请 Agent 使用 `shipwright-flow` |
| OpenCode | 将包内 `skills/` 的绝对路径加到配置的 `skills` 数组。执行 `opencode debug skill` 检查发现结果。 | 请 Agent 使用 `shipwright-flow` |

示例请求：“用 Shipwright Flow 复现订单导出错误，在本地修复，并通过浏览器验证 CSV。报告本地结果后停止。”

## 验收证据

本轮验收的包来自 `9a25ddba642c01d6544dfbd6463cbc6eb0ab6298`。Windows Codex CLI、桌面后端和 VS Code 后端均发现了 52 个技能和 0 个 Shipwright hooks，并完成同一项只读订单排查。Claude Code 在隔离配置中完成安装和技能发现。Cursor 完成包文件与清单检查，隔离桌面启动到登录界面。OpenCode 用隔离测试的二进制完成技能发现。

[历史 Click 对照报告](https://github.com/HoeTee/shipwright/blob/36370a542a0fedc287739e00bf81f3ba7b91d182/eval/results/2026-11-round2/report.md)测试的是旧版 Shipwright 和同一 Agent 无技能的表现。两组隐藏测试都通过了 30/32 次运行。按报告的汇总口径，技能组改动的非测试 Python 行数少 43.4%。这一结果适用于报告中的版本和样本。

## 常见问题

- **怎么检查解压包？** 在插件根目录运行 `python scripts/check_distribution.py --root .`。Codex 的插件根目录位于市场包的 `plugins/` 下。
- **旧 hooks 怎么处理？** 新版通过显式流程执行交付检查。旧 Codex 配置可以运行 `python scripts/migrate_codex_hooks.py PATH_TO_CONFIG` 预览待清理条目。获得升级授权后，保留备份，停掉宿主，再用 `--apply` 应用。
- **会话中断后怎么恢复？** Flow 会验证任务简报并回到首个未完成步骤。见[验证与恢复流程](../references/verification-lifecycle.md)。
- **可以自动合并吗？** 合并需要授权，并要求当前候选提交有独立验收记录。见[交付流程](../references/delivery.md)。

## 来源

22 条手册改编自 [Pstack 0.15.51](../skills/shipwright-flow/playbooks/attribution.md)。[HTML 渲染器许可说明](../scripts/vendor/answer-me-with-html/README.md)。

[MIT](../LICENSE) © HoeTee/shipwright
