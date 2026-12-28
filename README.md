# ai-rules-sync

An Agent Skill for comparing and syncing persistent instructions across AI coding tools.
Read-only discovery, scanning and dry runs come first; writing requires explicit user approval.
Uses Node.js 18+ built-in modules, local backups, and hash-checked restoration.

PC의 AI 코딩 도구에 있는 상시 지침을 찾아 비교하고, 누락 규칙을 추천한 뒤 사용자 승인을 받아 공통 절만 반영하는 공개용 Agent Skill입니다. 스크립트는 로컬 파일을 점검·수정하며, 의미 비교와 통합안 작성은 에이전트가 수행합니다.

## 지원 도구

`~`는 운영체제의 사용자 홈입니다. scan·apply는 파일 또는 해당 설정 폴더가 있으면 설치된 대상으로 판단합니다. search는 PATH의 명령 파일 존재도 별도로 확인하며 실행하지 않습니다.

| 도구 | 기본 지침 파일 | 참고 |
|---|---|---|
| Claude Code | `~/.claude/CLAUDE.md` | 사용자 지침 |
| Codex | `~/.codex/AGENTS.md` | `CODEX_HOME`이 있으면 그 안의 `AGENTS.md` |
| Gemini CLI | `~/.gemini/GEMINI.md` | 사용자 지침 |
| OpenCode | `~/.config/opencode/AGENTS.md` | 사용자 지침 |
| GitHub Copilot | `~/.copilot/copilot-instructions.md` | 파일 기반 점검 대상 |
| Grok | `~/.grok/AGENTS.md` | **이 경로는 공식 문서로 확인하지 못함** |
| Aside | `~/.aside/u/0/AGENTS.md` | 사용자 0의 지침 |
| Hermes | Windows: `%LOCALAPPDATA%/hermes/SOUL.md`, 그 외: `~/.hermes/SOUL.md` | `HERMES_HOME`이 있으면 그 안의 `SOUL.md`; Windows 환경 변수가 없으면 `~/AppData/Local` 사용 |

프로젝트는 `--project <dir>`로 지정합니다. 그 폴더의 기존 `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.github/copilot-instructions.md`만 추가되며 이름은 `project:CLAUDE.md`처럼 표시됩니다. 추가 파일은 `--add name=path`로 지정할 수 있습니다.

## 설치

Node.js 18 이상을 준비하고 저장소의 **`skills/ai-rules-sync` 폴더 전체**를 다음 위치에 복사합니다.

- Claude Code: `~/.claude/skills/ai-rules-sync/`
- Codex: `~/.codex/skills/ai-rules-sync/`

기존 동명 스킬이 있으면 먼저 백업하고 교체 여부를 확인하세요. 설치 후 “AI 지침을 비교하고 빠진 안전 규칙을 추천해 줘” 또는 “sync AI rules”라고 요청합니다. 자동 검색되지 않는 환경에서는 [SKILL.md](skills/ai-rules-sync/SKILL.md)를 직접 지정하세요.

아래 예시는 저장소 루트에서 실행합니다. 설치 후에는 스크립트의 실제 설치 경로를 사용하세요. 기본 규칙 파일은 현재 작업 디렉터리와 무관하게 스크립트 옆 `../references/common.md`에서 읽습니다.

## 사용 흐름

1. search로 지침 후보를 찾아 사용자에게 보여 주고 고르게 합니다. 검색 결과는 자동 반영되지 않습니다.
2. scan으로 대상·통계를 확인합니다. 고른 후보의 `--add`를 scan·apply 예행·반영에 동일하게 붙입니다.
3. 원문 읽기가 모델 제공자에게 전송될 수 있음을 안내한 뒤, 에이전트가 해당 파일을 직접 읽고 충돌·중복·누락을 보고합니다.
4. [기본 공통 규칙](skills/ai-rules-sync/references/common.md)과 [추천 규칙](skills/ai-rules-sync/references/recommendations.md)을 참고해 사용자 작업 폴더에 통합안 `common.md`를 작성하고 사용자 확인을 받습니다.
5. 같은 대상과 통합안으로 apply 예행을 실행합니다.
6. 변경 범위·백업·복원 방법을 보여 주고 승인을 받은 후 `--write`로 반영합니다.
7. 파일을 다시 읽어 통합안과 비교하고 성공·실패·미확인 사항을 보고합니다.

```sh
node skills/ai-rules-sync/scripts/sync.mjs search
node skills/ai-rules-sync/scripts/sync.mjs search --json
node skills/ai-rules-sync/scripts/sync.mjs scan
node skills/ai-rules-sync/scripts/sync.mjs scan --json --project ./my-project
node skills/ai-rules-sync/scripts/sync.mjs scan --add "custom=./local-instructions.md"

# 예행: 쓰지 않음
node skills/ai-rules-sync/scripts/sync.mjs apply --only=claude,codex --rules ./common.md

# 사용자 승인 후에만 반영
node skills/ai-rules-sync/scripts/sync.mjs apply --write --only=claude,codex --rules ./common.md

# 설치된 설정 폴더에 없는 지침 파일을 만들려면 생성 승인도 필요
node skills/ai-rules-sync/scripts/sync.mjs apply --create --only=claude --rules ./common.md
node skills/ai-rules-sync/scripts/sync.mjs apply --write --create --only=claude --rules ./common.md
```

`--only`를 생략하면 설치된 모든 대상에 적용합니다. 설정 폴더도 없는 도구는 생성하지 않습니다. `--add`로 명시한 대상은 설치된 것으로 간주하며, 없는 파일 생성에는 역시 `--write --create`가 모두 필요합니다. `--project`·`--add`를 쓴 경우 예행과 반영에 동일하게 지정하세요. 알 수 없는 옵션·대상 이름은 오류입니다.

search는 홈 바로 아래의 숨김 폴더와 지침 파일, `~/.config`, Windows의 `%LOCALAPPDATA%`·`%APPDATA%`, macOS의 `~/Library/Application Support`를 검색합니다. 시작점 아래 폴더 4단계까지, 방문 항목·PATH 확인 합계 200,000개까지이며 상한을 넘으면 `truncated: true`와 잘림 안내를 출력합니다. 접근 오류는 건너뜁니다. 시작점 자체의 링크는 따라가지만 내부 폴더 심볼릭 링크·정션에는 들어가지 않습니다.

파일명은 대소문자 구분 없이 `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `SOUL.md`, `GROK.md`, `QWEN.md`, `copilot-instructions.md`, `global_rules.md`, `.cursorrules`, `.windsurfrules`를 찾습니다. `node_modules`, `.git`, `skills`, `plugins`, `extensions`, `cache`, `.cache`, `temp`, `tmp`, `sessions`, `projects`, `logs`, `backup`, `backups`, `.ai-rules-sync`, `hermes-agent`, `marketplaces`, `site-packages`, `versions`, `runtime`, `.chatgpt-projects` 폴더는 제외합니다.

search는 파일 내용을 읽지 않습니다. JSON은 `automatic`(자동 대상인 기존 파일), `candidates`(경로·고유 이름·붙여 쓸 `add`), `commandsWithoutInstructions`(PATH 명령은 있으나 알려진 지침이 없는 도구)로 나뉩니다. 후보 이름은 `--add` 규칙에 맞고 공백 경로는 따옴표로 감쌉니다. 민감정보 의심 경로는 가리며, 셸 확장 문자·따옴표가 있는 경로는 `add: null`로 두어 직접 인자로 지정하게 합니다.

PATH는 `claude`, `codex`, `gemini`, `opencode`, `copilot`, `grok`, `hermes`, `aside`, `cursor`, `windsurf`, `qwen`, `aider`, `ollama`, `lms`의 파일 존재만 확인합니다. 후보의 폴더명·파일명으로 도구를 추정하므로 실제 설치·사용 여부를 보장하지 않습니다. Ollama·LM Studio는 md 지침 파일이 아닐 수 있음을 안내합니다.

scan은 경로·크기·줄 수·제목 수와 민감정보를 가린 제목 목록, 기본 공통 절 대비 `new/update/same`, 누락 주제 id, 32KiB 초과 경고, 여러 실제 파일에 동일하게 있는 80자 이상 긴 줄 수를 출력합니다. 비밀값 의심 항목은 API 키·private key·이메일·전화번호·`password=값`의 **줄 번호와 종류만** 출력합니다. 원문 줄이나 매치한 값은 출력하지 않습니다. 긴 줄 비교는 앞뒤 공백을 제외하며 같은 실제 파일의 링크는 중복 집계하지 않습니다.

scan의 `same`은 배포된 `references/common.md`와 비교한 결과입니다. `--rules`로 다른 통합안을 적용했다면 `same`이 아닐 수 있으므로 에이전트가 실제 파일과 사용한 원본을 직접 비교해야 합니다.

## 안전 장치

- `--rules`를 생략하면 기본 `references/common.md`가 쓰이며, 이미 넣은 통합안 절도 기본안으로 바뀝니다.
- apply 기본값은 예행이며 파일·백업을 만들지 않습니다. 승인 절차는 스킬이 담당하고, CLI의 `--write` 자체가 승인을 확인하지는 않습니다.
- `<!-- ai-common:start -->`와 `<!-- ai-common:end -->` 사이만 교체합니다. 공통 절이 없으면 끝에 추가합니다. 밖의 기존 내용은 유지합니다.
- 표시가 깨지거나 중복·역순·인라인이면 그 파일은 실패합니다. 실패한 파일을 건너뛰며 나머지 정상 파일은 처리하므로 일부 성공이 가능하고 오류가 있으면 종료 코드는 1입니다.
- 읽기 오류·끊어진 링크·UTF-8 해석 실패를 파일 없음으로 취급하지 않습니다. CRLF/LF와 UTF-8 BOM을 보존합니다.
- 심볼릭 링크는 실제 파일을 수정하고 같은 실제 경로를 한 번만 처리합니다. 파일별 임시 파일과 rename으로 교체하고 원본 권한 비트를 유지합니다.
- 쓰기 전 `~/.ai-rules-sync/backup/<stamp>/`에 원본 사본과 manifest를 남깁니다. manifest는 원래·실제 경로, 생성 여부, 권한, 적용 후 해시를 기록합니다. 쓰기 직전 원본·링크가 바뀌면 건너뜁니다.
- 백업에는 원문과 실제 경로가 들어갈 수 있습니다. 공개 저장소나 모델에 올리지 말고 로컬에서 보호하세요.
- 공통 절 밖의 옛 규칙 수정은 민감정보를 가린 diff를 제시하고 별도 승인·백업 후 수행합니다. 기존의 더 엄격한 안전 규칙을 완화하지 않습니다.
- 스크립트는 네트워크·SSH·외부 API를 사용하지 않습니다.

## 되돌리기

```sh
# 백업 목록
node skills/ai-rules-sync/scripts/sync.mjs restore
# 복원 예행
node skills/ai-rules-sync/scripts/sync.mjs restore <stamp>
# 예행 결과 확인·사용자 승인 후 복원
node skills/ai-rules-sync/scripts/sync.mjs restore <stamp> --write
```

기존 파일은 원본 바이트와 권한으로 복원하고, 새로 만든 파일은 삭제합니다. **적용 후 내용이 달라졌거나 경로가 링크로 바뀐 파일은 건너뜁니다.** 생성된 상위 폴더와 백업 자체는 지우지 않습니다. stamp에는 경로 구분자나 `..`를 허용하지 않습니다. 백업 원본 해시가 다르거나 백업 항목이 링크이면 복원하지 않습니다. 준비 완료 뒤 중단된 항목도 현재 해시가 적용 후 해시와 정확히 같은 경우에만 복원할 수 있습니다.

## 한계

- 단어 검색 기반 점검이므로 문맥·부정문·실제 준수 여부를 이해하지 못하며 누락과 민감정보 검출에 오탐·미탐이 있습니다. 개인정보를 완벽히 제거하는 도구가 아닙니다.
- 앱 내부 설정·클라우드·Modelfile에 둔 지침은 찾지 못합니다. 검색 범위·깊이·제외 폴더·방문 상한 때문에 빠질 수 있습니다. 파일 경로가 앱 버전·사용자 설정에 따라 다르면 `--add`로 지정하세요.
- **파일 내용은 에이전트가 읽으면 모델 제공자에게 전송될 수 있습니다.** 로컬 scan만으로 끝내거나 민감정보를 제거한 사본을 사용할 수 있습니다.
- 32KiB는 보조 경고 기준이며 각 앱의 실제 제한과 같다고 보장하지 않습니다. 실행 중인 앱의 재로딩·재시작은 직접 확인해야 합니다.
- 파일별 원자적 교체이며 모든 파일을 묶은 트랜잭션은 아닙니다. 동시 실행을 피하세요. 해시 확인 후 쓰기 사이의 경쟁 조건을 완전히 막지는 못합니다.
- 권한 비트는 유지하지만 소유자·ACL·확장 속성·하드링크 관계를 완전히 보존하지는 않습니다. 민감한 특수 권한 파일에는 사용하지 마세요. 플랫폼별 rename 동작 차이로 실패할 수 있으며 우회해 원본을 먼저 삭제하지 않습니다.
- UTF-8만 지원합니다. 공통 절 밖의 모순·중복은 자동으로 지우거나 고치지 않습니다. 규칙 본문에 공통 절 표시를 넣을 수 없습니다.

## 테스트

```sh
node --test
node skills/ai-rules-sync/scripts/sync.mjs selftest
```

테스트는 저장소 안에 독립 임시 홈을 만들고 끝나면 정리합니다. `AI_RULES_HOME`이 있으면 사용자 홈 대신 사용하며 `LOCALAPPDATA`·`APPDATA`·`CODEX_HOME`·`HERMES_HOME`을 무시합니다. Windows에서는 임시 홈의 `AppData/Local`·`AppData/Roaming`만 봅니다. 시험의 PATH도 임시 홈으로 지정하므로 실제 명령을 찾거나 실행하지 않습니다. 테스트 중 프로세스를 강제 종료했다면 `.ai-rules-sync-test-*` 폴더가 남을 수 있습니다. 파일 심볼릭 링크를 만들 권한이 없는 환경에서는 해당 테스트가 건너뛰어집니다.

## 라이선스

[MIT](LICENSE).
