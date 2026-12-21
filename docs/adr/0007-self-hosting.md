# 0007. 개인 VPS Docker 배포로 이전

| 항목 | 내용 |
| --- | --- |
| 상태 | 채택 (수집 주기 15분은 [ADR 0008](0008-collection-cadence.md)이 매분 호출로 대체) |
| 날짜 | 2026-12-05 |
| 관련 요구사항 | E-02, E-03, D-06, D-11, Q-05 / [ADR 0003](0003-database-and-orm.md)의 Supabase, [ADR 0004](0004-scheduler.md)의 pg_cron을 대체 |

## 배경

Vercel Hobby + Supabase(시드니) + Supabase Cron 구성으로 운영했으나 다음 문제가 있었다.

- Vercel Hobby의 Active CPU 한도: 15분 수집·태그 만료 뒤 페이지 재렌더·미리 데우기가 함수 CPU 시간을 계속 쓴다. 한도에 걸리면 사이트가 멈추고, 수집 주기를 줄이는(1분 수집 검토) 여지도 없다.
- 시드니 지연: DB와 함수를 시드니(`syd1`)에 맞췄지만 주 사용자(한국)와 거리가 멀고, 리전을 옮기려면 Supabase 프로젝트를 다시 만들어야 한다.
- 스케줄 제약: pg_cron + pg_net은 Supabase에 묶여 있고, 시크릿을 Vault에 넣는 등 등록 절차(`pnpm db:cron`)가 복잡하다. 주기·작업을 자유롭게 바꾸기 어렵다.

이미 다른 사이드프로젝트를 돌리는 개인 VPS(Docker, Nginx Proxy Manager, ghcr.io 이미지 배포 절차 `bake`)가 있다.

## 고려한 대안

| 대안 | 장점 | 단점 |
| --- | --- | --- |
| Vercel·Supabase 유지 | 운영 부담 없음, 지금 동작 | Active CPU 한도, 시드니 지연, cron 제약 그대로 |
| Vercel Pro | 한도 여유 | 월 비용, 지연·cron 문제는 남음 |
| 개인 VPS Docker (앱 + Postgres 컨테이너 + 호스트 cron) | 추가 비용 없음, CPU 한도 없음, cron 자유, 다른 앱과 같은 배포 절차 | 서버 운영·백업을 직접 책임짐, 단일 인스턴스 |

## 결정

개인 VPS에서 Docker로 운영한다.

- 앱: GitHub Actions(`.github/workflows/image.yml`)가 main 머지 때 이미지를 ghcr.io에 올리고, 서버는 `docker compose pull && up -d`(`bake` 스킬). Next.js `output: "standalone"`, 컨테이너 시작 시 `prisma migrate deploy` 후 `node server.js`.
- DB: 서버의 `postgres:17-alpine` 컨테이너(호스트 `helldivers-db`). 앱은 `DATABASE_URL`·`DIRECT_URL`로 접속한다. ORM은 Prisma 7 그대로(0003의 Prisma 결정은 유지).
- 스케줄: 서버 호스트 cron이 15분마다 `docker exec helldivers-dashboard sh -c 'wget ... http://127.0.0.1:3000/api/collect'`(Bearer `CRON_SECRET`)로 수집하고, 매일 `docker exec -i helldivers-db psql ... < scripts/retention.sql`로 30일 지난 행을 지운다. pg_cron·`scripts/cron-sql.mjs`·`pnpm db:cron`은 없앤다. 컨테이너 안에서는 `localhost`가 `::1`로 먼저 풀려 `0.0.0.0`에만 뜬 서버에 닿지 않으므로 `127.0.0.1`을 쓴다(2026-12-05 로컬 Docker에서 확인).
- 빌드는 항상 DB 없이 빈 화면을 굽는다(`VERCEL` 분기 제거). 배포 직후 화면은 다음 수집까지 비어 있을 수 있다.
- Sentry는 `SENTRY_DSN`과 `SENTRY_ENVIRONMENT`가 모두 있을 때만 켜고, environment는 `SENTRY_ENVIRONMENT`(서버 compose가 `production`). 로컬은 `SENTRY_ENVIRONMENT`를 비워 보고하지 않는다(ADR 0005 보완).
- 운영 설정(compose, 환경변수 키, crontab)은 ops 저장소 `infra/apps/helldivers-dashboard/`가 원본이다.

## 결과

- Active CPU·함수 시간 한도가 사라져 `maxDuration` 설정을 지웠다. 수집 시간 상한(40초 마감, 요청당 8초)은 코드에 그대로 둔다.
- 로컬 개발 DB는 계속 로컬 Supabase(`pnpm db:start`)를 쓰고, 로컬 수집은 `curl`로 수동 실행한다.
- 감수하는 것: 서버 장애가 곧 서비스 장애다. DB 백업은 서버 쪽에서 따로 챙긴다(ops 저장소). 새 테이블의 RLS 활성화는 Supabase Data API가 없어 의미가 줄지만 기존 마이그레이션과 맞추려고 유지한다.
- 배포 직후 빈 화면: 첫 수집(최대 15분)까지 비어 있다. 배포 뒤 수동 수집 1회로 줄일 수 있다.
- 후속 작업: Supabase 데이터를 서버 Postgres로 옮기기, 서버 compose·crontab 등록(ops), Vercel 프로젝트 정지, Q-05(Vercel 사용량) 항목 폐기.

## 근거 자료

- [ADR 0003](0003-database-and-orm.md), [ADR 0004](0004-scheduler.md), [ADR 0005](0005-error-reporting.md)
- `node_modules/next/dist/docs/01-app/03-api-reference/05-config/01-next-config-js/output.md` (standalone 출력, `HOSTNAME`·`PORT`)
