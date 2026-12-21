<h1 align="center"><img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-logo.png" width="64" height="64" alt="Shipwright" valign="middle"> Shipwright</h1>

<p align="center">
  <em>pstack을 토대로 멀티 호스트 동적 라우팅, 제로 훅 배포, 사람 승인 머지로 확장한 엔지니어링 플러그인.</em>
</p>

<p align="center">
  <a href="https://github.com/HoeTee/shipwright/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/HoeTee/shipwright/ci.yml?style=flat-square&label=CI" alt="CI"></a>
  <a href="https://github.com/HoeTee/shipwright/releases/tag/v1.2.0"><img src="https://img.shields.io/badge/release-v1.2.0-111111?style=flat-square" alt="Release v1.2.0"></a>
  <a href="../references/platforms.md"><img src="https://img.shields.io/badge/packages-Codex%20%C2%B7%20Claude%20Code%20%C2%B7%20Cursor%20%C2%B7%20OpenCode-111111?style=flat-square" alt="Codex, Claude Code, Cursor, OpenCode 패키지"></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-MIT-111111?style=flat-square" alt="MIT 라이선스"></a>
</p>

<p align="center">
  <sub><a href="../README.md">English</a> &middot; <a href="README.zh-CN.md">中文</a> &middot; <a href="README.ja.md">日本語</a></sub>
</p>

<p align="center">
  <strong>Shipwright v1.2.0</strong> · 공개 스킬 55개 · 플레이북 23개 · Built on pstack<br>
  <a href="https://github.com/HoeTee/shipwright/releases/tag/v1.2.0">v1.2.0 패키지 다운로드 (Codex / Claude Code / Cursor / OpenCode)</a>
</p>

<p align="center">
  <img src="media/shipwright-pstack-layer.png" width="880" alt="Shipwright v1.2.0은 pstack 0.15.51(22개 플레이북, 원칙, Statechart, Eval, reframe, no-prose)을 토대로 동적 모델 라우팅, 호스트 드리프트 점검, Orca 2x2 병렬 워크트리, 안전 게이트를 확장하여 4개 호스트용 제로 훅 패키지와 명시적 사람 머지를 제공한다.">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-workflow.gif" alt="작업, 계획, 구현 후 문제가 없을 때까지 리뷰와 수정을 반복하고 PR을 열어 사람이 머지하는 흐름.">
</p>

## 핵심 스킬

Shipwright는 `pstack`을 워크플로 기반으로 삼고 멀티 호스트 지원, 동적 모델 라우팅, 병렬 워크트리 오케스트레이션, 명시적 전달 게이트를 확장합니다.

| 하려는 작업 | 스킬 | 핵심 원칙 |
| --- | --- | --- |
| 작업 시작 | [shipwright-flow](../skills/shipwright-flow/SKILL.md) | 23개 플레이북 중 하나를 선택하고 범위와 중단 기준을 기록한다. |
| 호스트 및 모델 라우팅 설정 | [shipwright-setup](../skills/shipwright-setup/SKILL.md) | 계획·구현·리뷰별로 사용 가능한 호스트 모델과 추론 예산을 배정하며, 후보가 없으면 사람에게 확인한다. |
| 호스트 CLI/카탈로그 드리프트 점검 | [shipwright-sync-hosts](../skills/shipwright-sync-hosts/SKILL.md) | 설치된 OpenCode·Codex·Claude Code CLI를 점검하고 변경된 파일만 패치한다. |
| 모호한 요구사항 재정의 | [shipwright-reframe](../skills/shipwright-reframe/SKILL.md) | 계획과 코드 수정 전에 비공식 설명을 정확한 도메인 용어로 정리한다. |
| 계획 작성 | [shipwright-plan](../skills/shipwright-plan/SKILL.md) | 대화 기록이 없는 새 에이전트도 실행할 수 있는 계획을 작성한다. |
| 변경 구현 | [shipwright-build](../skills/shipwright-build/SKILL.md) | 목(mock)만이 아니라 실제 제품 실행 결과로 증명한다. |
| 결함 검토 및 수정 | [shipwright-review](../skills/shipwright-review/SKILL.md) / [shipwright-fix](../skills/shipwright-fix/SKILL.md) | Review는 읽기 전용으로 보고하고, Fix는 AI 리뷰 3회 상한을 지킨다. |
| 형식 모델 검증 및 블라인드 평가 | [shipwright-statechart](../skills/shipwright-statechart/SKILL.md) / [shipwright-eval](../skills/shipwright-eval/SKILL.md) | TLC/Mermaid로 상태 전이를 검증하고, 블라인드 평가와 절제 실험으로 스킬 변경을 측정한다. |
| 재발 방지 및 지침 경량화 | [shipwright-prevent](../skills/shipwright-prevent/SKILL.md) / [shipwright-no-prose](../skills/shipwright-no-prose/SKILL.md) | 규칙을 타입·린트·테스트에 심고 활성화 증거를 확보하며, 남은 산문은 절제 실험으로 덜어낸다. |
| PR·최종 검토·머지 | [shipwright-ship](../skills/shipwright-ship/SKILL.md) / [shipwright-signoff](../skills/shipwright-signoff/SKILL.md) / [shipwright-land](../skills/shipwright-land/SKILL.md) | CI를 추적하고 사람이 읽을 검토 패킷을 전달한다. 명시적 승인 없이는 절대 머지하지 않는다. |

[skills 디렉터리](../skills/)에는 공개 스킬 55개가 있으며, Flow는 23개 플레이북(`pstack` 0.15.51 기반 22개 + [ui-design](../skills/shipwright-flow/playbooks/ui-design.md))을 라우팅합니다.

## 구조

모든 스킬 파일은 동일한 두 개의 front matter 필드를 사용하며 필요한 섹션만 유지합니다.

```
┌────────────────────────────────────────────────────────────────────┐
│ skills/shipwright-*/SKILL.md                                       │
│                                                                    │
│ ┌─ frontmatter ──────────────────────────────────────────────────┐ │
│ │ name: shipwright-<skill>                                       │ │
│ │ description: when to use it, and when not                      │ │
│ └────────────────────────────────────────────────────────────────┘ │
│ # title                                                            │
│ When to use       -> 진입 조건과 제외 범위                         │
│ Steps / Procedure -> 단계별 작업과 검증 게이트                     │
│ Handoff           -> 다음 단계 스킬                                │
│ Stop              -> 하지 않는 일의 명시적 경계                    │
│                                                                    │
│ references/*.md   -> 도메인 규칙과 템플릿                          │
│ scripts/          -> 검증기, 모델 리졸버, 실행 도구                │
└────────────────────────────────────────────────────────────────────┘
```

소스 디렉터리 구조:

```
shipwright/
  skills/                 공개 스킬 55개, Flow 플레이북 23개, OpenCode 카탈로그
  references/             공통 작업, 모델 라우팅, 드리프트, 전달 규칙
  adapters/               호스트 디스패치 및 Orca 2x2 분할 창 어댑터
  scripts/                검증, 로컬 착지 점검, worktree 정리, HTML 렌더러
  packaging/build.py      Git 커밋에서 4개 호스트용 제로 훅 ZIP 패키지 빌드
```

## 빠른 시작

가장 빠른 방법: [v1.2.0 Release](https://github.com/HoeTee/shipwright/releases/tag/v1.2.0)에서 사용하는 호스트의 ZIP을 받아 영구 디렉터리에 압축을 풉니다. 스킬이 공유 참조와 스크립트를 찾을 수 있도록 폴더 구조를 그대로 유지하세요. 무결성은 [SHA-256 체크섬](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/SHA256SUMS.txt)과 [release.json](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/release.json)으로 확인합니다.

### Codex

1. [shipwright-1.2.0-codex.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-codex.zip)을 다운로드해 압축을 풉니다.
2. 로컬 마켓플레이스를 등록하고 플러그인을 설치합니다.
   ```powershell
   codex plugin marketplace add "<Codex package directory>"
   codex plugin add shipwright@shipwright-local
   ```
   이미 `shipwright-local`이 등록되어 있다면 새 패키지 경로로 갱신합니다.
3. 새 세션에서 `$shipwright:shipwright-flow`를 실행합니다.

### Claude Code

1. [shipwright-1.2.0-claude-code.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-claude-code.zip)을 다운로드해 압축을 풉니다.
2. 단일 세션 테스트: `claude --plugin-dir "<Claude Code package directory>"`.
3. 영구 설치:
   ```bash
   claude plugin marketplace add "<Claude Code package directory>"
   claude plugin install shipwright@shipwright-local
   ```
4. `/shipwright:shipwright-flow`로 작업을 시작합니다.

### Cursor

1. [shipwright-1.2.0-cursor.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-cursor.zip)을 다운로드해 압축을 풉니다.
2. `~/.cursor/plugins/local/shipwright`(Windows: `%USERPROFILE%\.cursor\plugins\local\shipwright`)로 복사합니다.
3. Cursor를 다시 불러와 **Customize → Plugins**에서 확인한 뒤 에이전트에게 `shipwright-flow` 사용을 요청합니다(계정 또는 조직 정책에서 로컬 가져오기 허용 필요).

### OpenCode

1. [shipwright-1.2.0-opencode.zip](https://github.com/HoeTee/shipwright/releases/download/v1.2.0/shipwright-1.2.0-opencode.zip)을 다운로드해 압축을 풉니다.
2. 압축 해제한 `skills/` 절대 경로(Windows JSON은 슬래시 `/` 사용)를 OpenCode 설정의 `skills` 배열에 추가합니다.
3. `opencode debug skill`로 탐색을 확인한 뒤 에이전트에게 `shipwright-flow` 사용을 요청합니다.

### 소스에서 빌드

Python 3.11+ 및 Git이 필요하며, HTML 보고서와 statechart 테스트에는 Node.js 20+가 필요합니다.

```powershell
python -B packaging/build.py --commit (git rev-parse HEAD) --output ./shipwright-packages
```

Bash에서는 `--commit`에 `$(git rev-parse HEAD)`를 전달하고 새 출력 디렉터리를 지정하세요. 설치 후 `shipwright-setup`으로 호스트별 모델 라우팅을 설정할 수 있습니다([models.md](../references/setup/models.md)).

## 검증 증거

### 현재 릴리스 (`v1.2.0`)

GitHub CI가 Node.js 20과 Node.js 24에서 4개 호스트용 제로 훅 패키지(Codex, Claude Code, Cursor, OpenCode)를 빌드·검증하며 공개 스킬 55개, OpenCode 카탈로그, 레거시 훅 0건을 확인합니다.

`v1.2.0` 테스트 스위트로 검증된 핵심 역량:

- **동적 모델 라우팅 및 호스트 상태 점검**: [resolve_models.py](../skills/shipwright-setup/resolve_models.py)가 계획·구현·리뷰 좌석을 분리하고 호스트별 reasoning effort 매핑, 선언형 `orca-seats:`([orca-seats.md](../references/arena/orca-seats.md)), 적합 모델 부재 시 ask-human 폴백 게이트를 강제합니다([test_resolve_models.py](../skills/shipwright-setup/test_resolve_models.py) 및 [test_resolver.py](../tests/setup-models/test_resolver.py) 총 33개 테스트 통과).
- **호스트 드리프트 점검 및 Orca 병렬 실행**: [probe_hosts.py](../skills/shipwright-sync-hosts/scripts/probe_hosts.py)가 OpenCode·Codex·Claude Code CLI 드리프트를 탐지하고, [split_panes.py](../adapters/orca/split_panes.py)가 Orca 워커 탭을 번호가 붙은 2×2로 제한하며, [check_local_landing.py](../scripts/check_local_landing.py)와 [cleanup_merged_worktrees.py](../scripts/cleanup_merged_worktrees.py)가 커밋 단위 착지 검증과 Windows/WSL 워크트리 정리를 보장합니다.
- **Statechart·평가·배포 강화**: [spec.ts](../skills/shipwright-prove-create/scripts/statechart/frontends/spec.ts), [dot.ts](../skills/shipwright-prove-create/scripts/statechart/frontends/dot.ts), [messages.ts](../skills/shipwright-prove-create/scripts/statechart/frontends/messages.ts)가 SANY XML CDATA 주석과 TLC 1.8.0 매개변수화 액션 이름을 처리하며(`spec.test.ts`, `messages.test.ts`, `pipeline.test.ts` 19/19 통과), [shipwright-deploy](../skills/shipwright-deploy/SKILL.md)의 버전 재사용 방지, [shipwright-prevent](../skills/shipwright-prevent/SKILL.md)의 opt-in 활성화 증거 요구, [eval.md](../skills/shipwright-flow/playbooks/eval.md) 및 [numbers.md](../skills/shipwright-eval/references/numbers.md)의 4가지 측정 함정 점검을 포함합니다.

### 이전 호스트 인수 검증

이전 `1.1.2-local.9`(커밋 `9a25ddba642c01d6544dfbd6463cbc6eb0ab6298`) 인수 검증에서 Windows Codex(CLI·데스크톱·VS Code), Claude Code, Cursor, OpenCode 환경의 스킬 탐색과 제로 훅 동작을 확인했습니다.

### 과거 Click 대조 벤치마크

초기 Shipwright 스냅샷과 스킬 없는 동일 에이전트를 Click 실제 버그 수정 16개(조건당 2회)로 비교했습니다.

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence.png" width="880" alt="스킬 없음 기준 대비 비율. Python 줄 수: 스킬 없음 100%, 스킬 사용 56.6%(43.4% 감소). 95% 구간 27.0%~57.4% 감소.">
</p>

집계 지표 기준 비테스트 Python 변경 줄 수가 43.4% 줄었으며(95% 구간: 27.0%~57.4% 감소), 숨김 테스트 통과율은 양측 모두 30/32회로 동일했습니다.

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-count.png" width="880" alt="16개 문제 중 14개에서 Python 줄 수 감소. 통과율 동일.">
</p>

16개 중 14개 문제에서 변경 줄 수가 적었고 통과율은 같았습니다.

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-tests.png" width="880" alt="테스트 줄을 수정한 실행 비율. 스킬 없음 27/32(84%), 스킬 사용 32/32(100%).">
</p>

diff에 테스트 줄이 포함된 실행은 스킬 사용 32/32, 스킬 없음 27/32였습니다.

<p align="center">
  <img src="https://raw.githubusercontent.com/HoeTee/shipwright/36370a542a0fedc287739e00bf81f3ba7b91d182/docs/media/shipwright-evidence-q03.png" width="880" alt="단일 예시(sentinel). 테스트 제외 Python 줄 수: 스킬 없음 17, Shipwright 4. 양측 통과.">
</p>

단일 예시(sentinel 실행): 스킬 사용 4줄, 스킬 없음 17줄로 양측 모두 통과. 방법과 한계는 [Click round 2 보고서](https://github.com/HoeTee/shipwright/blob/36370a542a0fedc287739e00bf81f3ba7b91d182/eval/results/2026-11-round2/report.md)를 참고하세요.

## 자주 묻는 질문

- **Shipwright와 pstack은 어떤 관계인가요?** Shipwright는 `pstack`(0.15.51 및 지속적인 업스트림 수정)을 워크플로 토대로 삼고, Codex·Claude Code·Cursor·OpenCode용 제로 훅 패키징, 동적 모델 라우팅, 호스트 드리프트 점검, Orca 2×2 병렬 워크트리, 명시적 머지/릴리스 게이트를 확장합니다.
- **멀티 호스트 모델 라우팅은 어떻게 설정하나요?** `shipwright-setup`을 실행하세요. 사용 가능한 모델을 탐지해 계획·구현·리뷰 역할과 추론 예산을 배정하며, 적합한 모델이 없으면 몰래 대체하지 않고 사람에게 확인합니다.
- **패키지 검증이나 호스트 CLI 드리프트 확인은 어떻게 하나요?** 압축 해제한 플러그인 루트(Codex는 `plugins/` 하위)에서 `python scripts/check_distribution.py --root .`를 실행합니다. 호스트 CLI 업그레이드 후에는 `shipwright-sync-hosts`로 드리프트를 점검하세요.
- **기존 훅은 어떻게 처리되나요?** Shipwright는 훅을 등록하지 않습니다. 이전 Codex 프로필의 레거시 훅은 `python scripts/migrate_codex_hooks.py PATH_TO_CONFIG`로 미리 확인한 뒤 백업과 호스트 종료 후 `--apply`로 정리할 수 있습니다.
- **PR을 자동으로 머지하나요?** 아니요. 원격 머지와 릴리스에는 해당 커밋에 대한 독립 검증 증거와 사람의 명시적 승인이 반드시 필요합니다([delivery.md](../references/delivery.md)).

## 철학

**탄탄한 플레이북 위에 서서 바깥으로 확장한다**

매주 바닥부터 개발 규율을 다시 발명할 필요는 없습니다.
검증된 깊은 플레이북을 토대로 삼고 업스트림 수정을 계속 흡수하면서, 정작 비어 있는 곳—멀티 호스트 이식성, 동적 라우팅, Windows/WSL 실전 안정성—에 힘을 씁니다.

**하네스를 고정하지 말고 작업에 맞춰 라우팅한다**

계획, 구현, 리뷰를 하나의 모델이나 하나의 에디터에 묶어둘 이유가 없습니다.
설정과 실시간 호스트 상태가 역할별 모델과 추론 예산을 고르게 두고, 맞는 모델이 없으면 몰래 추측하지 말고 멈춰서 사람에게 묻습니다.

**실제 실행으로 증명한다**

바로 이 커밋에서 돌린 명령, 테스트, 모델 검증이 없으면 증명한 게 아닙니다.
선택형(opt-in) 검사라면 평소 워크플로에서 실제로 실행된다는 증거가 있어야 합니다.
그리고 예전 버전 번호로 새 바이트를 다시 내보내지 않습니다.

**제로 훅, 머지 권한은 사람에게**

에디터 생명주기에 숨은 훅을 끼워 넣지 않습니다.
에이전트는 계획하고, 고치고, 검증하고, PR을 여는 것까지 맡습니다.
마지막 머지 버튼은 언제나 사람이 누릅니다.

## 비교

| | 기존 프로젝트에서 얻는 것 | Shipwright가 더하는 것 |
| --- | --- | --- |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack) by [Lauren Tan (poteto)](https://github.com/poteto) (기반) | Cursor용 깊은 엔지니어링 플레이북, 원칙 체계, `/reframe`, `/no-prose`, 블라인드 평가, TLA+ `statechart`. | `pstack`을 직접 기반으로 삼아 4개 호스트 제로 훅 패키징(Codex, Claude Code, Cursor, OpenCode), ask-human 게이트가 포함된 동적 모델/effort 라우팅, `shipwright-sync-hosts` 드리프트 점검, Orca 2×2 병렬 워크트리, `ui-design` 플레이북, 로컬 착지·버전 중복 방지 검사, 필수 사람 머지 승인을 확장. |
| [Ponytail](https://github.com/DietrichGebert/ponytail) | 최소 diff 규율과 기술 부채 shortcut 원장. | 최소 diff와 원장을 멀티 호스트 플레이북, 리뷰, 사람 최종 승인 흐름 안에 통합. |
| [improve](https://github.com/shadcn/improve) | 제품 코드를 수정하지 않는 코드베이스 감사와 구현 계획. | 감사와 계획에서 멈추지 않고 격리 빌드, 리뷰/수정 루프, PR 생성까지 이어감. |
| [code-review-lifecycle](https://github.com/HoeTee/code-review-lifecycle-skill) | 읽기 전용 리뷰, 3회 AI 수정 상한, 사람 최종 검토. | 3회 상한과 사람 게이트를 유지하면서 앞단의 계획, 검증, 멀티 호스트 디스패치를 통합. |
| [agent-skills](https://github.com/addyosmani/agent-skills) | 명세 기반 슬라이스 구현, 테스트 우선, 출시 점검. | 슬라이스 실행에 `pstack` 플레이북, 동적 호스트 라우팅, 형식 상태 차트, 제로 훅 패키징을 결합. |
| **Shipwright** | — | **`pstack` 기반 제로 훅 멀티 호스트 엔지니어링 플러그인(스킬 55개, 플레이북 23개). 요구 재정의와 계획부터 검증된 전달, 사람의 머지 결정까지 한 흐름으로 연결.** |

핵심 플레이북과 워크플로 원칙은 [Lauren Tan (poteto)](https://github.com/poteto)의 MIT 오픈소스 [pstack](https://github.com/cursor/plugins/tree/main/pstack)에 기반합니다(자세한 라이선스는 [attribution.md](../skills/shipwright-flow/playbooks/attribution.md) 참고). 내장 HTML 보고서 렌더러는 [answer-me-with-html](../scripts/vendor/answer-me-with-html/README.md)을 기반으로 하며, 선택형 `ui-design` 플레이북은 설치된 `impeccable`과 연동됩니다. 과거 평가 문항은 [Click](https://github.com/pallets/click) 실제 수정 16건에서 가져왔고, 이미지 구성은 [garden-skills](https://github.com/ConardLi/garden-skills) 방식을 참고했습니다. 타 프로젝트의 공개 수치는 각 프로젝트의 측정 결과이며 Shipwright 결과가 아닙니다.

## 피드백 및 기여

버그 제보는 [Issues](https://github.com/HoeTee/shipwright/issues), 변경 제안은 [pull requests](https://github.com/HoeTee/shipwright/pulls)로 보내주세요.
[Pstack 출처 안내](../skills/shipwright-flow/playbooks/attribution.md)와 [렌더러 라이선스 안내](../scripts/vendor/answer-me-with-html/README.md)도 함께 참고하세요.

## 라이선스

MIT © HoeTee/shipwright
