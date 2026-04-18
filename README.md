# KLIC — Claude Code 리더보드

KLIC 조직 내 Claude Code 사용량을 수집·집계해 보여주는 내부 플랫폼입니다.

<p align="center">
  <img src="docs/dashboard.png" alt="KLIC Leaderboard Dashboard" width="720" />
</p>

## 기능

- **리더보드** — 토큰 사용량 기준 개인/팀 랭킹
- **실시간 대시보드** — OTel 기반 즉시 반영 (API 요청, 에러, 모델별 비용, 언어별 코드 에디트 수락률)
- **일별 트렌드** — 작업 유형, 도구 사용량, 모델 비중
- **레벨 시스템** — 누적 토큰에 따른 13단계 레벨
- **조직 연동** — Google Workspace에서 부서/팀 자동 동기화

## 데이터 수집 방식

두 가지 독립적인 수집 경로가 병렬 동작합니다. OTel이 더 최신 데이터를 가진 날짜는 OTel이 우선 표시됩니다.

---

### 방식 1 — JSONL 스캐너 (CLI 데몬)

Claude Code가 로컬에 기록하는 대화 기록(`.jsonl`)을 1시간마다 스캔해 토큰·비용·세션·커밋·PR·라인 수를 집계하고 서버로 제출합니다.

**특징**
- 커밋 수, PR 수, 라인 변경 같은 **git 활동 지표** 포함
- 여러 PC에서 각각 실행 가능 — PC별 source UUID로 구분, 서버에서 합산
- 제출 시 같은 source의 이전 데이터를 전체 교체 (부분 업데이트 없음)

**설치**

```bash
# macOS / Linux
curl -fsSL https://use.klic.co.kr/install.sh | bash

# Windows (PowerShell)
irm https://use.klic.co.kr/install.ps1 | iex
```

설치 스크립트가 자동으로 ①바이너리 설치 ②서비스 등록(launchd/systemd/cron) ③로그인 ④OTel 환경변수 설정까지 처리합니다.

**수동 명령어**

```bash
klic-leaderboard login    # API 키 등록
klic-leaderboard daemon   # 포그라운드 데몬 실행
klic-leaderboard stop     # 데몬 중지
```

---

### 방식 2 — OpenTelemetry (실시간)

Claude Code OTel SDK가 이벤트·메트릭을 서버로 직접 스트리밍합니다. 1시간 간격 없이 **사용 즉시** 대시보드에 반영됩니다.

**특징**
- 모델별 실시간 비용, 언어별 코드 에디트 수락률
- API 에러 내역 (최근 20건), 평균 응답시간, fast mode 비율
- git 활동(커밋·PR·라인)은 포함되지 않음 → JSONL 데이터와 날짜별 하이브리드 합산

**설정**

CLI 설치 스크립트가 로그인 완료 후 `~/.claude/klic-otel.env`를 자동 생성합니다.  
수동 설정이 필요한 경우:

```bash
# ~/.claude/klic-otel.env
export CLAUDE_CODE_ENABLE_TELEMETRY=1
export OTEL_METRICS_EXPORTER=otlp
export OTEL_LOGS_EXPORTER=otlp
export OTEL_EXPORTER_OTLP_PROTOCOL=http/json
export OTEL_EXPORTER_OTLP_ENDPOINT=https://use.klic.co.kr/api/otel
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer <your-api-key>"
export OTEL_RESOURCE_ATTRIBUTES="service.instance.id=$(hostname)"
```

셸 RC에 추가 후 새 터미널에서 Claude Code 재시작:

```bash
echo '[ -f "$HOME/.claude/klic-otel.env" ] && source "$HOME/.claude/klic-otel.env"' >> ~/.zshrc
```

---

### 두 방식 비교

| | JSONL 스캐너 | OTel 실시간 |
|---|---|---|
| 반영 지연 | 최대 1시간 | 즉시 |
| 커밋 / PR / 라인 수 | ✅ | ❌ |
| 모델별 비용 | ✅ (집계) | ✅ (실시간) |
| 언어별 에디트 수락률 | ❌ | ✅ |
| API 에러 내역 | ❌ | ✅ |
| 응답 시간 / fast mode | ❌ | ✅ |
| 다중 PC | ✅ | ✅ |

---

## 아키텍처

```
apps/web          Next.js 16 (App Router, React 19, Tailwind v4)
packages/db       Drizzle ORM + PostgreSQL
packages/shared   공통 타입, 레벨 시스템, 작업 분류기
packages/cli      Claude Code JSONL 스캐너 + 제출 CLI
```

## 서버 배포

```bash
# 로컬 개발
bun install
bun run dev   # http://localhost:3000

# 프로덕션
docker compose up --build -d web
docker compose logs web -f
```

**필수 환경변수 (`.env`)**

```bash
AUTH_SECRET=...
AUTH_URL=https://your.domain
AUTH_GOOGLE_ID=...
AUTH_GOOGLE_SECRET=...
AUTH_GOOGLE_DOMAIN=company.com
GOOGLE_SERVICE_ACCOUNT_KEY=...   # Google Directory 조직도 동기화용
GOOGLE_ADMIN_EMAIL=admin@company.com
DATABASE_URL=postgresql://...
OTEL_ORG_TOKEN=...               # 조직 공유 OTel 인증 토큰
OTEL_ALLOWED_EMAIL_DOMAINS=company.com
```
