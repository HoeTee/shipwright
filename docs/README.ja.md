<h1 align="center"><img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-logo.png" width="64" height="64" alt="Shipwright" valign="middle"> Shipwright</h1>

<p align="center">
  <em>pstack を土台に、マルチホスト動的ルーティング・ゼロフック配布・人間承認マージへ拡張した開発プラグイン。</em>
</p>

<p align="center">
  <a href="https://github.com/HoeTee/shipwright/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/HoeTee/shipwright/ci.yml?style=flat-square&label=CI" alt="CI"></a>
  <a href="https://github.com/HoeTee/shipwright/releases/tag/v1.2.0"><img src="https://img.shields.io/badge/release-v1.2.0-111111?style=flat-square" alt="Release v1.2.0"></a>
  <a href="../references/platforms.md"><img src="https://img.shields.io/badge/packages-Codex%20%C2%B7%20Claude%20Code%20%C2%B7%20Cursor%20%C2%B7%20OpenCode-111111?style=flat-square" alt="Codex、Claude Code、Cursor、OpenCode 向けパッケージ"></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-111111?style=flat-square" alt="MIT ライセンス"></a>
</p>

<p align="center">
  <sub><a href="../README.md">English</a> &middot; <a href="README.zh-CN.md">中文</a> &middot; <a href="README.ko.md">한국어</a></sub>
</p>

<p align="center">
  <strong>Shipwright v1.2.0</strong> · 55 公開スキル · 23 プレイブック · Built on pstack<br>
  <a href="https://github.com/HoeTee/shipwright/releases/tag/v1.2.0">v1.2.0 パッケージをダウンロード（Codex / Claude Code / Cursor / OpenCode）</a>
</p>

<p align="center">
  <img src="media/shipwright-pstack-layer.png" width="880" alt="Shipwright v1.2.0 は pstack 0.15.51（22 プレイブック、原則、Statechart、Eval、reframe、no-prose）を土台に、動的モデルルーティング、ホストドリフト検知、Orca 2x2 並列ワークツリー、安全ゲートを拡張し、4 ホスト向けゼロフックパッケージと人間による明示的マージを提供する。">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-workflow.gif" alt="タスク、計画、実装、問題がなくなるまでレビューと修正を反復し、PR を出して人間がマージする流れ。">
</p>

## コアスキル

Shipwright は `pstack` をワークフローの土台とし、複数ホスト対応・動的モデルルーティング・並列ワークツリー制御・明示的なリリースゲートを拡張します。

| やりたいこと | スキル | 基本原則 |
| --- | --- | --- |
| タスクを始める | [shipwright-flow](../skills/shipwright-flow/SKILL.md) | 23 本のプレイブックから選び、対象範囲と停止条件を記録する。 |
| ホストとモデルルーティングを設定する | [shipwright-setup](../skills/shipwright-setup/SKILL.md) | 計画・実装・レビューごとに利用可能なホストモデルと推論コストを割り当て、候補がなければ人間に確認する。 |
| ホスト CLI やカタログのズレを検知する | [shipwright-sync-hosts](../skills/shipwright-sync-hosts/SKILL.md) | OpenCode・Codex・Claude Code の実 CLI を検査し、ドリフトしたファイルだけを修正する。 |
| 曖昧な要件を言い換える | [shipwright-reframe](../skills/shipwright-reframe/SKILL.md) | 計画や実装の前に、口語的な要望を正確な専門用語へ整理する。 |
| 計画を書く | [shipwright-plan](../skills/shipwright-plan/SKILL.md) | チャット履歴を知らない別エージェントでも実行できる計画を書く。 |
| 変更を実装する | [shipwright-build](../skills/shipwright-build/SKILL.md) | モックだけでなく実際のプロダクト実行面から証拠を持ち帰る。 |
| 欠陥を検査して直す | [shipwright-review](../skills/shipwright-review/SKILL.md) / [shipwright-fix](../skills/shipwright-fix/SKILL.md) | Review は読み取り専用。Fix は AI レビュー上限 3 ラウンドを管理する。 |
| モデル検証と盲検評価を行う | [shipwright-statechart](../skills/shipwright-statechart/SKILL.md) / [shipwright-eval](../skills/shipwright-eval/SKILL.md) | TLC/Mermaid で状態遷移を検証し、盲検評価とアブレーションでスキル変更を測る。 |
| 再発防止と指示文の簡素化 | [shipwright-prevent](../skills/shipwright-prevent/SKILL.md) / [shipwright-no-prose](../skills/shipwright-no-prose/SKILL.md) | 規約を型・lint・テストへ落とし込み有効化を証明する。残った指示文は削減実験で削る。 |
| PR・最終確認・マージ | [shipwright-ship](../skills/shipwright-ship/SKILL.md) / [shipwright-signoff](../skills/shipwright-signoff/SKILL.md) / [shipwright-land](../skills/shipwright-land/SKILL.md) | CI を追跡し人間向けレビュー資料を作成する。明示的な承認なしにマージしない。 |

[skills ディレクトリ](../skills/) には 55 個の公開スキルがあります。Flow は 23 本のプレイブック（`pstack` 0.15.51 由来の 22 本 + [ui-design](../skills/shipwright-flow/playbooks/ui-design.md)）を切り替えます。

## 構造

各スキルは共通の 2 つの front matter 項目を持ち、必要な見出しだけを残します。

```
┌────────────────────────────────────────────────────────────────────┐
│ skills/shipwright-*/SKILL.md                                       │
│                                                                    │
│ ┌─ frontmatter ──────────────────────────────────────────────────┐ │
│ │ name: shipwright-<skill>                                       │ │
│ │ description: when to use it, and when not                      │ │
│ └────────────────────────────────────────────────────────────────┘ │
│ # title                                                            │
│ When to use       -> 起動条件と対象外                              │
│ Steps / Procedure -> 実行手順と検証ゲート                          │
│ Handoff           -> 次の工程を担うスキル                          │
│ Stop              -> 実行しない境界の明示                          │
│                                                                    │
│ references/*.md   -> 領域別の規約とテンプレート                    │
│ scripts/          -> 検証・ルーティング・実行スクリプト            │
└────────────────────────────────────────────────────────────────────┘
```

ソースツリー構成：

```
shipwright/
  skills/                 55 公開スキル、23 Flow プレイブック、OpenCode カタログ
  references/             共通タスク・モデルルーティング・ドリフト・納品手順
  adapters/               ホストディスパッチと Orca 2x2 分割ペイン連携
  scripts/                検証・ローカル着地チェック・worktree 掃除・HTML 描画
  packaging/build.py      Git コミットから 4 ホスト向けゼロフック ZIP を生成
```

## クイックスタート

最短手順：[v1.2.0 Release](https://github.com/HoeTee/shipwright/releases/tag/v1.2.0) から対象ホストの ZIP をダウンロードし、永続ディレクトリへ展開します。共有参照とスクリプトを解決できるよう、ディレクトリ構成は崩さず保持してください。改ざん確認には [SHA-256 チェックサム](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/SHA256SUMS.txt) と [release.json](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/release.json) を使用します。

### Codex

1. [shipwright-1.2.0-codex.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-codex.zip) をダウンロードして展開します。
2. ローカルマーケットプレイスを登録してプラグインを追加します。
   ```powershell
   codex plugin marketplace add "<Codex package directory>"
   codex plugin add shipwright@shipwright-local
   ```
   すでに `shipwright-local` が登録されている場合は、新しい展開先パスへ更新します。
3. 新しいセッションで `$shipwright:shipwright-flow` を呼び出します。

### Claude Code

1. [shipwright-1.2.0-claude-code.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-claude-code.zip) をダウンロードして展開します。
2. 1 セッションだけ試す場合は `claude --plugin-dir "<Claude Code package directory>"` を実行します。
3. 永続インストールする場合：
   ```bash
   claude plugin marketplace add "<Claude Code package directory>"
   claude plugin install shipwright@shipwright-local
   ```
4. `/shipwright:shipwright-flow` でタスクを開始します。

### Cursor

1. [shipwright-1.2.0-cursor.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-cursor.zip) をダウンロードして展開します。
2. `~/.cursor/plugins/local/shipwright`（Windows は `%USERPROFILE%\.cursor\plugins\local\shipwright`）へコピーします。
3. Cursor を再読み込みし、**Customize → Plugins** で確認してから `shipwright-flow` を指示します（アカウント／組織ポリシーでローカル読み込み許可が必要）。

### OpenCode

1. [shipwright-1.2.0-opencode.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-opencode.zip) をダウンロードして展開します。
2. 展開した `skills/` の絶対パス（Windows JSON ではスラッシュ `/`）を OpenCode 設定の `skills` 配列に追加します。
3. `opencode debug skill` で検出を確認し、エージェントに `shipwright-flow` の利用を指示します。

### ソースからビルドする

Python 3.11 以上と Git が必要です。HTML レポートと statechart テストには Node.js 20 以上が必要です。

```powershell
python -B packaging/build.py --commit (git rev-parse HEAD) --output ./shipwright-packages
```

Bash では `--commit` に `$(git rev-parse HEAD)` を渡し、新しい出力先ディレクトリを指定します。導入後は `shipwright-setup` でホストごとのモデルルーティングを設定してください（[models.md](../references/setup/models.md)）。

## 検証結果

### 最新リリース（`v1.2.0`）

GitHub CI が Node.js 20 と Node.js 24 で 4 ホスト向けゼロフックパッケージ（Codex・Claude Code・Cursor・OpenCode）を自動ビルドし、55 公開スキル・OpenCode カタログ・旧フック 0 件を検証します。

`v1.2.0` でリポジトリのテストスイートにより確認された主な機能：

- **動的モデルルーティングとホスト健全性チェック**：[resolve_models.py](../skills/shipwright-setup/resolve_models.py) が計画・実装・レビュー席を分離し、推論コストのマッピング、宣言的 `orca-seats:`（[orca-seats.md](../references/arena/orca-seats.md)）、候補不在時の ask-human フォールバックゲートを制御（[test_resolve_models.py](../skills/shipwright-setup/test_resolve_models.py) と [test_resolver.py](../tests/setup-models/test_resolver.py) 計 33 テスト通過）。
- **ホストドリフト検知と Orca 並列運用**：[probe_hosts.py](../skills/shipwright-sync-hosts/scripts/probe_hosts.py) で OpenCode・Codex・Claude Code の CLI 変更を検知。[split_panes.py](../adapters/orca/split_panes.py) で Orca ワーカータブを番号付き 2×2 上限に制御。[check_local_landing.py](../scripts/check_local_landing.py) と [cleanup_merged_worktrees.py](../scripts/cleanup_merged_worktrees.py) でコミット紐付け着地検証と Windows/WSL ワークツリー後始末を保証。
- **Statechart・評価・デリバリー強化**：[spec.ts](../skills/shipwright-prove-create/scripts/statechart/frontends/spec.ts)・[dot.ts](../skills/shipwright-prove-create/scripts/statechart/frontends/dot.ts)・[messages.ts](../skills/shipwright-prove-create/scripts/statechart/frontends/messages.ts) が SANY XML の CDATA コメントと TLC 1.8.0 引数付きアクション名に対応（`spec.test.ts`・`messages.test.ts`・`pipeline.test.ts` 19/19 通過）。[shipwright-deploy](../skills/shipwright-deploy/SKILL.md) のバージョン再利用チェック、[shipwright-prevent](../skills/shipwright-prevent/SKILL.md) の opt-in 有効化証明、[eval.md](../skills/shipwright-flow/playbooks/eval.md) と [numbers.md](../skills/shipwright-eval/references/numbers.md) の 4 つの計測トラップ対策を収録。

### 過去のホスト受け入れ試験

`1.1.2-local.9`（コミット `9a25ddba642c01d6544dfbd6463cbc6eb0ab6298`）では、Windows Codex（CLI・デスクトップ・VS Code）、Claude Code、Cursor、OpenCode の各環境でスキル検出とゼロフック動作を確認しました。

### 過去の Click 対照ベンチマーク

初期スナップショットの Shipwright あり／なしを、同一エージェントで Click の実バグ修正 16 題（各条件 2 試行）で比較しました。

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence.png" width="880" alt="スキルなし基準に対する比率。Python 行数：スキルなし 100%、スキルあり 56.6%（43.4% 減）。95% 信頼区間は 27.0%〜57.4% 減。">
</p>

集計指標で非テスト Python 変更行数は 43.4% 減少（95% 区間：27.0%〜57.4% 減）。隠しテスト通過数は双方 30/32 回で同等でした。

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-count.png" width="880" alt="16 問中 14 問で Python 行数が減少。通過率は同等。">
</p>

16 問中 14 問で変更行数が減少。通過率は同じです。

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-tests.png" width="880" alt="テスト行を変更した実行の割合。スキルなし 27/32（84%）、スキルあり 32/32（100%）。">
</p>

差分にテスト行を含んだ実行は、スキルあり 32/32、スキルなし 27/32 でした。

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-q03.png" width="880" alt="1 試行の例（sentinel）。テスト除外 Python 行数：スキルなし 17、Shipwright 4。双方合格。">
</p>

1 試行の例（sentinel）：スキルあり 4 行、スキルなし 17 行で双方合格。手法と制約は [Click round 2 レポート](https://github.com/HoeTee/shipwright/blob/36370a542a0fedc287739e00bf81f3ba7b91d182/eval/results/2026-11-round2/report.md) を参照してください。

## よくある質問

- **Shipwright と pstack の関係は？** Shipwright は `pstack`（0.15.51 と継続的な上流修正）をワークフローの土台とし、Codex・Claude Code・Cursor・OpenCode 向けのゼロフック配布、動的モデルルーティング、ホストドリフト検知、Orca 2×2 ワークツリー、明示的なマージ／リリースゲートを拡張しています。
- **複数ホストのモデルはどう設定しますか？** `shipwright-setup` を実行してください。利用可能なモデルを検査し、計画・実装・レビューの席と推論コストを割り当てます。適合モデルがない場合は勝手に代替せず人間に確認します。
- **パッケージ検証やホスト CLI の更新確認は？** 展開後のプラグインルート（Codex は `plugins/` 配下）で `python scripts/check_distribution.py --root .` を実行します。ホスト CLI の更新後は `shipwright-sync-hosts` でドリフトを検査してください。
- **古いフックはどうなりますか？** Shipwright はフックを一切登録しません。古い Codex プロファイルに残った項目は `python scripts/migrate_codex_hooks.py PATH_TO_CONFIG` で確認し、バックアップ取得・ホスト停止後に `--apply` で移行できます。
- **PR を自動でマージしますか？** しません。リモートマージとリリースには、対象コミットの独立した検証証拠と人間による明示的な承認が必要です（[delivery.md](../references/delivery.md)）。

## 設計思想

**深いプレイブックを土台に、外へ伸ばす**

毎週ゼロから開発規律を作り直す必要はありません。
実戦で鍛えられたプレイブックを根っこに据え、上流の修正を吸い上げ続けながら、足りない部分——マルチホスト対応、動的ルーティング、Windows/WSL の現場安定性——に力を使います。

**ハーネスを固定せず、仕事に合わせてルーティングする**

計画、実装、レビューを 1 つのモデルや 1 つのエディタに縛り付ける理由はありません。
設定と生きたホスト状態から席と推論コストを決める。使えるモデルがなければ黙って推測せず、止まって人間に聞く。

**実ランで証明する**

このコミット上でコマンド、テスト、またはモデル検証を走らせていなければ、証明したとは言えません。
任意スイッチのチェックは、通常フローで本当に動く証拠が要る。
そして、古いバージョン番号のまま新しい中身を出荷しない。

**ゼロフック、マージは人間が握る**

エディタのライフサイクルに隠れたフックをねじ込みません。
エージェントは計画し、直し、検証し、PR を開くところまで。
最後のマージボタンを押す権利は、ずっと人間のものです。

## 比較

| | 元のプロジェクトで得られるもの | Shipwright が加えるもの |
| --- | --- | --- |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack) by [Lauren Tan (poteto)](https://github.com/poteto)（土台） | Cursor 向けの深い開発プレイブック、原則群、`/reframe`、`/no-prose`、盲検評価、TLA+ `statechart`。 | `pstack` を土台に、4 ホスト向けゼロフック配布（Codex・Claude Code・Cursor・OpenCode）、ask-human ゲート付き動的モデル／effort ルーティング、`shipwright-sync-hosts` ドリフト検知、Orca 2×2 並列ワークツリー、`ui-design` プレイブック、ローカル着地・バージョン重複検査、必須の人間マージ確認を拡張。 |
| [Ponytail](https://github.com/DietrichGebert/ponytail) | 最小差分の規律と技術的負債の shortcut 台帳。 | 最小差分と台帳を、マルチホストの計画・レビュー・人間サインオフの流れに統合。 |
| [improve](https://github.com/shadcn/improve) | コードベース監査と実装計画（本体コードは編集しない）。 | 監査と計画からそのまま隔離実装、レビュー修正ループ、PR 作成まで完走。 |
| [code-review-lifecycle](https://github.com/HoeTee/code-review-lifecycle-skill) | 読み取り専用レビュー、AI 修正 3 ラウンド上限、人間サインオフ。 | 3 ラウンド上限と人間ゲートを保ちつつ、上流の計画・検証・マルチホストディスパッチを統合。 |
| [agent-skills](https://github.com/addyosmani/agent-skills) | 仕様からスライス単位でテスト・レビュー・リリース確認へ進める。 | スライス実行に `pstack` プレイブック、動的ホストルーティング、形式状態機械、ゼロフック配布を統合。 |
| **Shipwright** | — | **`pstack` を土台としたゼロフック・マルチホスト開発プラグイン（55 スキル・23 プレイブック）。要件の再定義と計画から検証済み納品、人間によるマージ判断までを一貫支援。** |

コアプレイブックとワークフロー原則は [Lauren Tan (poteto)](https://github.com/poteto) による MIT ライセンスの [pstack](https://github.com/cursor/plugins/tree/main/pstack) に基づきます（詳細は [attribution.md](../skills/shipwright-flow/playbooks/attribution.md)）。同梱 HTML レンダラーは [answer-me-with-html](../scripts/vendor/answer-me-with-html/README.md) に基づき、任意の `ui-design` プレイブックは導入済みの `impeccable` と連携します。過去の評価設問は [Click](https://github.com/pallets/click) の実修正 16 件から採取し、図版設計は [garden-skills](https://github.com/ConardLi/garden-skills) を参考にしました。他プロジェクトの公表数値は各プロジェクトの測定値です。

## フィードバックと貢献

不具合報告は [Issues](https://github.com/HoeTee/shipwright/issues)、変更提案は [pull requests](https://github.com/HoeTee/shipwright/pulls) へお寄せください。
[Pstack attribution](../skills/shipwright-flow/playbooks/attribution.md) と [レンダラー権利表記](../scripts/vendor/answer-me-with-html/README.md) も参照してください。

## ライセンス

MIT © HoeTee/shipwright
