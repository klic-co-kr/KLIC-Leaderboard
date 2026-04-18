# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Build all
bun run build

# Dev (web app on :3000)
bun run dev

# Test all
bun run test

# Lint + fix
bun run lint:fix

# Single test (run from the package directory)
cd packages/cli && bun vitest run src/lib/scanner.test.ts
cd apps/web && bun vitest run path/to/test.test.ts

# Database migrations
cd packages/db && bun run db:generate    # create migration
cd packages/db && bun run db:migrate      # run migrations
cd packages/db && bun run db:studio       # GUI viewer

# CLI build (produces dist/index.js)
cd packages/cli && bun run build

# Docker
docker compose up --build -d web
docker compose logs web -f
```

## Architecture

Turborepo monorepo with Bun workspaces. 4 packages:

- **`apps/web`** — Next.js 16 App Router (React 19, Tailwind v4)
- **`packages/db`** — Drizzle ORM schema + postgres.js client
- **`packages/shared`** — Shared types (`LeaderboardEntry`, `DailyBreakdown`), constants, level system, task classifier
- **`packages/cli`** — Node.js CLI for scanning Claude Code usage and submitting to the server

### Web App Route Structure

Routes live under `app/[lang]/(main)/` and `app/[lang]/(auth)/`. Next.js 16 uses `proxy.ts` (not `middleware.ts`) — the `proxy` export from `auth.ts` provides auth checks via NextAuth's `authorized` callback.

Locale routing: `next-intl` with `createIntlProxy` in `proxy.ts` redirects paths without `/ko/` or `/en/` prefix to `/ko/...`.

Public paths (no auth required): login, `/profile/[username]`, `/team/[teamName]`, `/cli/*`, static assets.

### Auth (`auth.ts`)

NextAuth v5 with DrizzleAdapter. When `DATABASE_URL` is absent, auth runs without a DB adapter (sessions won't persist across restarts). Google OAuth restricts to `AUTH_GOOGLE_DOMAIN`. On Google login, `department`/`team` are auto-synced from Google Directory via service account (`GOOGLE_SERVICE_ACCOUNT_KEY`) — this runs on every login, so org unit changes propagate on next sign-in. GitHub login links accounts by matching email.

Google Workspace `orgUnitPath` is parsed into `team` as `부 > 팀` format (e.g., `개발사업1부 > 개발2팀`). `department` = 1st path segment. `그외모음` and bare `/` are treated as null.

### Database (`packages/db`)

Schema files in `packages/db/src/schema/`. Key tables:
- `users` — role, level, rate-limit fields (`fiveHourUsedPct`, `sevenDayUsedPct`)
- `submissions` — aggregated token/cost per machine (`source`), with `dailyBreakdown` JSONB
- `userSessions` — per-session data, upserted on `(userId, sessionId)`; includes `toolCounts` and `taskCategories` JSONB
- `apiKeys` — only SHA-256 hashes stored; raw keys are never persisted after issuance
- `otelMetricPoints` / `otelEvents` — OpenTelemetry ingestion tables with `generatedAlwaysAsIdentity` IDs

### Submission & Aggregation

Each CLI client identifies itself via a `source` UUID (stored in `~/.klic/leaderboard/config.json`). On every submit, **all previous submissions from the same source are deleted and replaced** — no partial updates. The leaderboard sums all submissions across all sources per user, so multi-PC users aggregate naturally without deduplication.

Submit API enforces a 1-hour throttle per user via `lastSubmissionAt`. Returns 429 if within window.

### OTel Real-Time Pipeline

**두 번째 데이터 수집 경로.** CLI JSONL 제출과 독립적으로 동작하며, Claude Code가 직접 OTel SDK로 이벤트·메트릭을 실시간 전송한다.

#### 데이터 흐름

```
Claude Code (OTel SDK)
  → POST /api/otel/v1/logs    (이벤트: api_request, api_error, user_prompt, tool_decision)
  → POST /api/otel/v1/metrics (메트릭: token.usage, cost.usage, code_edit_tool.decision 등)
  → otel_events / otel_metric_points 테이블 저장
  → lib/otel-realtime.ts  → 24시간 KST 시간대 집계
  → lib/hybrid-daily.ts   → OTel이 더 최신이면 JSONL dailyBreakdown 대체
```

#### 인증 (이중 모드, `app/api/otel/_lib.ts`)

1. **User-mode** — Bearer = 사용자 `klic_` API 키 (SHA-256 조회)
2. **Org-mode** — Bearer = `OTEL_ORG_TOKEN` env var; 이벤트 내 `user.email` 속성을 `OTEL_ALLOWED_EMAIL_DOMAINS`로 검증 후 `OTEL_EMAIL_ALIASES`로 매핑해 userId 해석

#### 허용 이벤트 / 메트릭

```
ACCEPTED_EVENTS:  user_prompt, tool_result, api_request, api_error, tool_decision
ACCEPTED_METRICS: claude_code.session.count, claude_code.lines_of_code.count,
                  claude_code.pull_request.count, claude_code.commit.count,
                  claude_code.cost.usage, claude_code.token.usage,
                  claude_code.code_edit_tool.decision, claude_code.active_time.total
```

화이트리스트 외 항목은 로그 후 무시 (OTel spec의 `partialSuccess` 응답).

#### 클라이언트 설정 (`install.sh` 자동 생성)

```bash
# ~/.claude/klic-otel.env  (chmod 600)
export CLAUDE_CODE_ENABLE_TELEMETRY=1
export OTEL_METRICS_EXPORTER=otlp
export OTEL_LOGS_EXPORTER=otlp
export OTEL_EXPORTER_OTLP_PROTOCOL=http/json
export OTEL_EXPORTER_OTLP_ENDPOINT=https://use.klic.co.kr/api/otel
export OTEL_EXPORTER_OTLP_HEADERS="Authorization=Bearer <api_key>"
export OTEL_RESOURCE_ATTRIBUTES="service.instance.id=<hostname>"
```

`.zshrc`/`.bashrc`에 자동 source 라인 삽입. Claude Code 재시작 필요.

#### 실시간 대시보드 (`lib/otel-realtime.ts`)

`loadRealtimeStats(userId)`: 24시간 집계 (KST UTC+9 하드코딩). 반환값:
- 시간별 버킷 (요청/에러)
- 모델별 비용·호출 수
- 언어별 코드 에디트 수락률 (`code_edit_tool.decision` 메트릭)
- API 호출수, 에러율, 평균 응답시간, fast mode 비율, 활성 세션 수

`loadRecentApiErrors(userId)`: 최근 20건 API 에러 (모델, 상태코드, 메시지, duration).

#### 팀 레벨 집계

팀 페이지(`/team/[teamName]`)는 팀원 전체의 OTel + JSONL 데이터를 렌더 타임에 합산. 별도 팀 집계 테이블 없음 — 팀원 userId 목록으로 개별 조회 후 합계.

하이브리드 일별 집계(`lib/hybrid-daily.ts`): 날짜별로 OTel 토큰이 JSONL보다 많으면 OTel 우선, 커밋·PR·라인 수는 JSONL 유지 (OTel은 git 활동 미포함).

### CLI (`packages/cli`)

Built with esbuild → `dist/index.js`. The scanner (`lib/scanner.ts`) discovers Claude Code projects from multiple paths (checks `CLAUDE_CONFIG_DIR`, Windows `%APPDATA%`, XDG `~/.config/claude`, and legacy `~/.claude` in priority order, merging all that exist). Files with the same `sessionId` across directories are deduped by mtime. Directories named `claude-mem` or `observer-session` are skipped.

Turns are classified into 13 categories (coding, debugging, feature, refactoring, testing, exploration, planning, delegation, git, build/deploy, conversation, brainstorming, general) by `packages/shared/src/classifier.ts` and stored as counts in `userSessions.taskCategories`.

Pricing is fetched from LiteLLM's public JSON with a 24-hour local cache. Model name matching cascades: exact → strip date suffix → strip version suffix → longest prefix → family keyword.

The daemon runs on a **1-hour** interval. CLI is distributed as a static binary at `public/cli/klic-leaderboard`.

### Admin APIs

- `POST /api/admin/sync-directory` — bulk-syncs `department`/`team` for all users from Google Workspace (no individual logins required)
- Other admin routes under `/api/admin/` for account linking, throttle reset, and cost reports

### Code Style

- Biome: double quotes, semicolons, 2-space indent
- Formatters/linters: `biome check .`
- i18n: Korean (`ko`) is primary locale. All user-facing strings go in `messages/ko.json` and `messages/en.json`
- Server components by default; mark `"use client"` only when needed

### Docker

Production image: multi-stage build, `output: "standalone"`. The runner stage manually installs `googleapis`, `drizzle-kit`, `drizzle-orm`, and `postgres` via `bun add` because Next.js standalone tracing doesn't follow dynamic imports. Startup runs `drizzle-kit migrate` before launching `server.js`. Migrations and configs are copied from the builder stage to `/app/packages/db/drizzle/`.

### Key Environment Variables

| Variable | Purpose |
|---|---|
| `AUTH_URL` | Canonical public URL (used for OAuth redirect + metadata) |
| `AUTH_SECRET` | NextAuth signing secret |
| `AUTH_GOOGLE_ID/SECRET` | Google OAuth app credentials |
| `AUTH_GOOGLE_DOMAIN` | Restrict Google login to this domain |
| `AUTH_GITHUB_ID/SECRET` | GitHub OAuth (links by email) |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | JSON key for Google Directory API |
| `GOOGLE_ADMIN_EMAIL` | Admin email for Directory API impersonation |
| `DATABASE_URL` | Postgres connection string; omit to run without DB |
| `OTEL_ORG_TOKEN` | Shared org bearer token for OTel ingestion |
| `OTEL_ALLOWED_EMAIL_DOMAINS` | Comma-separated domains valid in org-mode OTel |
| `OTEL_EMAIL_ALIASES` | `src@domain=dst@domain` pairs, comma-separated |
