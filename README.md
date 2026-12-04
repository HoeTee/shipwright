# Shipwright 1.1.2-local.8 · Codex manual

本地待发布候选包，尚未上传或提交审核。

包含52个skill及其共享references、脚本和资源。请保留整个目录，不要只复制skills。

入口：`$shipwright:shipwright-flow`。

Shipwright runs verification and delivery checks through the selected playbook. See the [delivery procedure](references/delivery.md). For a legacy Codex profile, preview retired Shipwright hook rows with `python scripts/migrate_codex_hooks.py PATH_TO_CONFIG`. During an authorized upgrade, preserve the old package and use `--apply` on the explicit profile while its host is stopped.

需要Python 3运行检查脚本，Node.js 20或更高版本生成HTML。图标为本次打包提供的临时矢量图标。

源码来自 https://github.com/HoeTee/shipwright ，本包使用当前本地工作区快照。
许可证见LICENSE。发布包、平台加载与实际模型执行是不同验证层；具体结果见随附验证报告。
