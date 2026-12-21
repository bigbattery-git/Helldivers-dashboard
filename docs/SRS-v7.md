# 헬다이버즈2 대시보드 — SRS v7 (수집 주기 분리: 전황 1분)

| 항목 | 내용 |
| --- | --- |
| 문서 버전 | v7.0 (2026-12-22) |
| 상태 | 사용자 결정 반영 (범위 확정 2026-12-22), 구현 완료(브랜치 `feat/fast-polling`), 운영 crontab 변경 대기 |
| 범위 | 호스트 cron을 매분 호출로 바꾸고, 전황·주요 명령만 1분마다, 나머지는 15분 창마다 한 번 수집 |
| 입력 | [SRS v3](SRS-v3.md) D-04·D-06·D-08, [SRS v4](SRS-v4.md) §3 캐시, [SRS v6](SRS-v6.md) A-01~A-04, [ADR 0007](adr/0007-self-hosting.md), [ADR 0008](adr/0008-collection-cadence.md) |

## 1. 문제

VPS로 옮기면서(ADR 0007) Vercel 함수 한도가 사라졌다. 그래서 15분 수집을 고집할 이유가 없다. 전황(행성 해방률·방어전·인원)과 주요 명령 진행률은 몇 초 단위로 바뀌는데, 화면은 최대 15분 늦게 보여준다.

다른 소스는 사정이 다르다. 뉴스·Steam은 자주 바뀌지 않고, X는 읽은 글마다 과금되며, 번역은 Gemini 무료 한도를 쓴다. 그래서 전부 매분 부르면 비용과 한도만 늘어난다.

## 2. 요구사항

| ID | 내용 | 우선순위 |
| --- | --- | --- |
| P-01 | 행 밀도가 15배가 되면 의미가 바뀌는 코드를 다시 확인하고 고친다. 대상은 "직전 행", `slot - 1시간` 정확 일치, 기간 제한 없는 시계열 읽기 등이다 | M |
| P-02 | slot을 둘로 나눈다. `planet_snapshot`·`assignment_snapshot`(+ `campaign`·`planet_effect`·`assignment.last_seen_at`)은 1분 slot(`minuteSlotOf`)을 쓰고, `global_snapshot`·`war_stats_snapshot`·느린 그룹 창은 15분 slot(`slotOf`)을 쓴다. 시계 오차 허용은 두 slot 모두 5초다 | M |
| P-03 | 느린 그룹(newsFeed, warStats, X, xDeleted, steamPlayers, steamNews)은 15분 창마다 첫 실행에서만 **시도**한다. 시도 여부는 `collection_run.slow_slot`으로 판단한다. 다른 실행에서는 결과에 `skipped`와 이유 `slow group already tried this window`를 남긴다 | M |
| P-04 | 실행은 다음 호출(60초) 전에 끝난다. 앞선 실행이 끝나지 않았으면 뒤 실행은 수집하지 않고 `overlap`으로 응답한다 | M |
| P-05 | 빠른 실행은 `war`·`assignment`·`collection` 태그만 만료하고 `/`만 예열한다. 느린 실행은 `news`·`stats`·`collection-slow` 태그도 만료하고 `/news`·`/stats`도 예열한다 | M |
| P-06 | 열린 탭 자동 갱신(SRS v6 A-01)을 다시 정의한다. 홈은 매분 :30에, 하위 페이지는 15분 창 + 2분에 판단한다. 수집이 멈추면 5분에 한 번만 받는다 | M |
| P-07 | 저장량을 관리한다. 48시간 지난 1분 행은 15분 경계 행만 남긴다. 그래프(30일 진영 비율, MO 추이)는 15분 경계 행만 읽는다 | M |
| P-08 | "데이터 지연" 배지(30분)와 `/api/health`가 새 주기에서도 맞게 동작한다 | M |
| P-09 | 커뮤니티 API 폴백(IP당 10초 5회)이 1분 주기에서도 한도 안에 든다 | M |
| P-10 | 번역(translate)은 매 실행 돌 수 있다. 대기 글이 있을 때만 Gemini를 부르고, 없으면 외부 호출 없이 `skipped`(`nothing pending`)로 남긴다. 이번 15분 창에서 번역이 `error`로 끝났거나 일부 글이 영어로 남았으면(`partial`), 그 창의 나머지 실행은 `skipped`(`failed this window`)로 두고 다음 창에서 다시 시도한다. 하루 최악 호출 수를 예전 수준(약 96회)에 가깝게 둔다 (사용자 결정 2026-12-22) | M |

## 3. 설계

### 3.1 실행 순서 (`src/lib/collect/run.ts`)

1. `collection_run` 행을 만든다.
2. 겹침을 확인한다(P-04). 자기보다 id가 작고, 끝나지 않았고, 60초 안에 시작한 실행이 있으면 자기 행을 지우고 `{ overlap: true }`를 돌려준다. 동시에 두 호출이 와도 id가 큰 쪽이 물러나므로 둘 다 돌지 않는다.
3. 느린 그룹 판정을 한다(P-03). 같은 15분 slot을 `slow_slot`에 가진 다른 실행이 없으면 이번이 느린 실행이다. 판정 직후, 외부 호출 전에 자기 행의 `slow_slot`을 채운다. 그래서 도중에 죽은 실행도 "시도함"으로 센다.
4. 빠른 그룹을 돈다. 순서는 warInfo(하루 1회, DB 판단) → Status → Assignment다.
5. 느린 실행이면 이어서 newsFeed → warStats(1시간), X → xDeleted(하루), steamPlayers·steamNews를 돈다. 기존 SRS v3 §5 순서 그대로다.
6. translate는 Arrowhead·X 단계가 끝난 뒤 매 실행 판단한다(P-10, 아래 "번역").
7. `finally`에서 결과를 기록하고 실행을 닫는다.

느린 그룹 판정은 `minute % 15 == 0`이 아니라 DB 기록으로 한다. :00 호출이 빠져도 :01 실행이 그 창의 느린 그룹을 맡는다. 기준이 성공이 아니라 시도라서, X가 실패해도 다음 창(15분 뒤)까지 다시 부르지 않는다.

**직전 결과의 의미.** 빠른 실행의 결과에서 느린 소스는 전부 `skipped`다. 그래서 "직전 실행" 대신 `withSlow(최근 실행, 최근 느린 실행)`을 쓴다(`src/lib/collect/groups.ts`). 느린 소스의 상태는 그 소스를 마지막으로 시도한 실행에서 가져온다. 쓰는 곳은 세 군데다.

- 일시 오류가 두 번 연속일 때 Sentry 보고
- 화면 머리의 실패·폴백 표시(`getLastCollection`)

**번역 (P-10).** 처음에는 translate를 느린 그룹에 넣었다. 그러면 빠른 실행에서 들어온 새 영어 주요 명령이 최대 15분 영어로 남아, 예전(같은 실행에서 번역)보다 나빠진다. 그래서 사용자 결정(2026-12-22)으로 매 실행 판단으로 바꿨다.

1. 키가 없거나 마감까지 시간이 모자라면 예전처럼 `no key`·`no time`으로 건너뛴다.
2. 이번 창(15분 slot 시작 − 5초 오차부터)에 translate가 `error`이거나 `partial: true`인 다른 실행이 있으면 `skipped`(`failed this window`)로 둔다. Gemini를 부르지 않는다.
3. 그 밖에는 `translatePending`을 부른다. 이 함수는 대기 글이 없으면 Gemini를 부르기 전에 `{ count: 0 }`을 돌려준다(코드 확인). 이 경우 결과를 `skipped`(`nothing pending`)로 바꿔 적는다.
4. 응답 일부가 마크업을 깨뜨려 글이 영어로 남으면(`left > 0`) 결과에 `partial: true`를 붙인다. 남은 글을 매분 다시 보내지 않게 하려는 것이다. 다음 창에서 다시 시도한다.
5. `single` 재시도는 기존 동작을 유지한다. 기준은 "Gemini를 실제로 부른 마지막 실행"(translate가 `ok` 또는 `error`)이다. 그 실행이 `error`였으면 다음 시도(다음 창의 첫 시도)에서 한 건만 보낸다.

**하루 호출 수.**
- 실패 쪽: 한 창에서 `error`·`partial`은 최대 한 번이다. 그 뒤 그 창은 멈추므로 실패 호출은 하루 최대 96회다.
- 성공 쪽: 성공 호출은 대기 글을 줄인다(한 번에 최대 20건). 그래서 성공 호출 수는 새로 들어온 영어 글 수에 비례한다. 새 글이 없는 분에는 호출이 0이다.
- 예전 15분 수집도 대기 글이 있을 때만 불렀으므로, 평소 호출 수는 예전과 비슷하다. 최악은 실패 96회 + 새 글 수만큼의 성공이다.

**Sentry 보고.** 빠른 실행(창의 첫 실행이 아닌 실행)은 오류를 결과에만 남기고 Sentry로 보내지 않는다. 보고는 그 창의 느린 실행이 기존 규칙(일시 오류는 직전 실행도 실패했을 때, 나머지는 항상)대로 한다. 그러지 않으면 Arrowhead 점검이나 스키마 변경 때 소스당 하루 1,440건이 된다. 묶으면 예전과 같은 최대 96건이다.

**warInfo 재확인.** 직전 Status 실패로 WarID를 다시 확인하는 일은 느린 실행에서만 한다(P-09). 하루 1회 갱신, 전쟁 행 없음, 행성 0개처럼 DB로 판단하는 조건은 매 실행 그대로 본다.

### 3.2 마감 (P-04)

| 항목 | 값 | 근거 |
| --- | --- | --- |
| `DEADLINE_MS` | 40초 (그대로) | 이후 마감 update(쿼리 타임아웃 10초) + Sentry flush 2초 → 최대 약 52초 |
| 번역 | 시작 시점이 40 − 15 − 5 = 20초를 넘으면 `no time` (그대로) | Gemini 타임아웃 15초 + 쓰기 5초가 마감 안에 든다 |
| Arrowhead 요청 | 8초 (그대로) | 빠른 실행은 최대 2~4회라 여유가 크다 |
| 호스트 wget | `-T 55` (새로 정함) | 실행(≤52초)보다 길고 다음 호출(60초)보다 짧다 |
| 겹침 판정 창 | 60초 | 실행은 52초 안에 닫힌다. 60초 넘게 안 닫힌 행은 죽은 실행이라 막지 않는다 |

Postgres advisory lock은 쓰지 않았다. Prisma가 연결 풀을 써서 세션 잠금과 해제가 다른 연결로 갈 수 있다. 트랜잭션 잠금은 실행 내내(최대 52초) 연결 하나를 붙잡는다. `collection_run` 기준이면 추가 연결 없이 결과도 남는다.

### 3.3 캐시와 페이지 (P-05)

| 함수 | 태그 | 읽는 페이지 |
| --- | --- | --- |
| `getWarOverview` | `war` | `/` |
| `getAssignments` | `assignment` | `/` |
| `getLastCollection("live")` | `collection` | `/` |
| `getLastCollection("slow")` | `collection-slow` | `/news`, `/stats` |
| `getNews` | `news` | `/`, `/news` |
| `getPlayerSeries` | `stats` | `/`, `/stats` |
| `getOwnerPlayers` | `stats` (기존 `war`에서 옮김) | `/stats` |
| `getAssignmentSeries` | `stats` (기존 `assignment`에서 옮김) | `/stats` |
| `getWarStatsPair` | `stats` | `/stats` |

`/news`·`/stats`는 빠른 태그를 읽지 않는다. 그래서 빠른 실행에서는 만료되지 않고, 무거운 30일 쿼리도 15분에 한 번만 다시 돈다. `revalidateTag(tag, { expire: 0 })`은 그대로 쓴다. Next 16 문서에서 외부 호출 라우트의 즉시 만료 방식으로 확인했다(`node_modules/next/dist/docs/01-app/03-api-reference/04-functions/revalidateTag.md`). `LIFE`(revalidate 15분)는 안전망으로 그대로 둔다.

### 3.4 열린 탭 갱신 (P-06, SRS v6 A-01 대체)

`src/lib/hd/refresh.ts`:

| 화면 | 주기 | offset | 판단 시각 |
| --- | --- | --- | --- |
| 홈 (`LIVE`) | 1분 | 30초 | 매분 :30 |
| 뉴스·통계 (`SLOW`) | 15분 | 2분 | 매분 :00, 창 + 2분부터 뒤처짐 |

- **뒤처짐** = 화면의 `startedAt` < `due(now) = floor((now − offset) / period) × period`.
- **판단 시각을 맞춘다.** 예전처럼 탭을 연 시각부터 60초 간격이면 문제가 생긴다. 타이머가 :10에 돌면 :30에 도착하는 데이터를 다음 판단까지 못 보고, 화면이 최대 2분 늦는다. 그래서 `msToNextCheck`로 매분 offset 초에 판단한다.
- **수집이 멈췄을 때.** 화면이 `period + 5분`보다 더 뒤처지면 멈춘 것으로 본다. 이때는 5분에 한 번만 받는다(`STALL_RETRY`). SRS v6의 "멈춰도 1분마다" 결정을 바꾼 것이다.
- 숨긴 탭에서는 받지 않는다(A-02 유지).
- 판단 시각에 0~5초 지터를 더한다. 열린 홈 탭이 모두 같은 초에 요청하지 않게 하려는 것이다.
- 정상일 때 홈 탭은 1분에 한 번 RSC를 받는다. 1분 데이터를 보여주는 데 드는 기본 비용이다.
  - 로컬 `next start` 실측(2026-12-22): 빠른 실행 7초 뒤 첫 RSC 요청(`RSC: 1`)이 `x-nextjs-cache: HIT`였고, 새 수집 시각(17:36:02)을 받았다. 예열이 렌더를 맡아서 방문자 요청은 캐시에서 나간다.
  - SRS v6 때 본 "첫 refresh는 옛것"은 이번 측정에서 나오지 않았다. 다만 측정 요청은 `_rsc` 값이 빈 근사치다.

### 3.5 저장량 (P-07)

| 테이블 | 예전 (15분) | 지금 |
| --- | --- | --- |
| `planet_snapshot` | 273행 × 96 × 30일 ≈ 79만 행 | 최근 48시간 1분 행 ≈ 79만 행 + 30일치 15분 행 ≈ 79만 행 → 약 157만 행 |
| `assignment_snapshot` | MO 수 × 96/일 | 최근 48시간은 MO 수 × 1,440/일, 그 뒤는 15분 행 |
| `collection_run` | 96/일 | 1,440/일 (30일 ≈ 4.3만 행) |

- `scripts/retention.sql`은 48시간 지난 두 스냅샷에서 `extract(epoch from slot)::bigint % 900 <> 0`인 행을 지운다. 분 단위 추출이 아니라 epoch를 써서 세션 타임존과 상관없다.
- 그래프는 15분 경계 행만 읽는다.
  - `getOwnerPlayers`는 `$queryRaw`로 경계 행만 합친다(`sum`이 bigint로 와서 `Number`로 바꾼다).
  - `getAssignmentSeries`는 `isQuarter`로 거른다.
  - `getPlayerSeries`는 원래 15분 데이터다.
- **짧은 구간의 분 단위 추이는 쓰지 않는다(판단).** 24시간 그래프를 분 단위로 그리면 점이 1,440개가 되어 RSC 크기가 15배로 는다. 그래프의 의미(추세)는 15분 점으로 충분하다. 분 데이터는 현재 수치와 시간당 변화율에만 쓴다.
- 경계 행은 :00·:15·:30·:45 실행이 쓴다. 그 호출이 빠지면 그 점만 비고, 예전 15분 수집에서 한 번 빠질 때와 같다.
- 스키마 변경은 `collection_run.slow_slot`(timestamptz, 인덱스) 하나다. 기존 테이블에 컬럼만 더한 것이라 RLS 줄은 필요 없다(테이블은 이미 RLS on).

### 3.6 1분 밀도에서 다시 확인한 곳 (P-01)

| 위치 | 예전 | 바꾼 것 |
| --- | --- | --- |
| `getWarOverview` 시간당 변화율 | `slot − 1시간` 정확 일치 행 | `slot − 1시간` 이하이고 15분 안에 있는 가장 최근 slot을 쓰고, 그 slot의 실제 시각으로 나눈다. 한 분이 빠져도 `perHour`가 null이 되지 않는다. 방어전 시작 비교도 그 slot 기준이다 |
| `currentOrders` | `slotOf(run.startedAt)` | `minuteSlotOf`. 쓰기(`last_seen_at`)와 같은 함수라야 MO가 사라지지 않는다 |
| `campaign`·`planet_effect` | 15분 slot | 1분 slot. "최신 slot의 캠페인" 조회는 같은 slot 값을 쓰므로 그대로다 |
| `getOwnerPlayers` | 기간 안 모든 행 groupBy | 15분 경계 행만 |
| `getAssignmentSeries` | 기간 제한 없이 모든 행 | 15분 경계 행만 |
| warStats 1시간 판정 | `slot − 마지막 slot ≥ 1시간` | 15분 slot 기준(그대로 동작) |
| 실행 결과 `previous` | 직전에 끝난 실행 | `withSlow` (3.1) |
| `slotOf` 오차 1분 | :14 호출을 :15로 | 5초. 1분이면 매분 실행에서 :14 실행이 :15 창과 :15 Steam slot을 가져간다 |
| Sentry 보고 | 직전 실행과 비교 | 빠른 실행은 보고하지 않고, 창의 느린 실행이 보고한다 (3.1) |

`take: N` 형태의 행 개수 기반 계산은 스냅샷 쪽에 없다. 번역 배치 `take: 20`은 뉴스 행이라 관계없다(grep 확인).

### 3.7 지연 배지와 health (P-08)

- **지연 배지.** 기준은 그대로 "마지막 Status 성공 실행 시각(`dataAt`) + 30분"이다.
  - 홈은 매분 렌더되므로 `dataAt`이 최대 1분 늦다.
  - 하위 페이지는 느린 실행 때 렌더되므로 최대 약 15분 늦다. 그래도 30분 문턱 안이다.
  - 브라우저가 매분 현재 시각과 비교하므로 수집이 멈추면 30분 뒤 배지가 뜬다.
- **`/api/health`.** 마지막 실행의 `startedAt`을 그대로 준다. 이제 정상이면 1분 이내다. 겹침으로 물러난 실행은 행을 지우므로 health에 잡히지 않는다.

### 3.8 외부 호출량 (P-09)

| 상황 | 빠른 실행(매분) | 느린 실행(창마다) |
| --- | --- | --- |
| 정상 (Arrowhead) | Status + Assignment = 2회 → 하루 2,880회 | + NewsFeed, WarStats(1시간마다), Steam 2회 |
| Arrowhead 장애, 미러 폴백 | 미러 2회/분 | 미러 최대 6회(WarID, WarInfo, Status, Assignment, NewsFeed, WarStats) |

- **미러 한도.** IP당 10초에 5토큰이 차는 버킷이다(`docs/research/game-api.md` B). 빠른 실행 2회는 한도의 일부다. 느린 실행의 6회 연속은 예전 15분 수집 때와 같은 최악값이다. 6번째에서 429가 나면 기존 처리대로 그 실행의 나머지 미러 호출을 멈춘다(`mirrorDown`). 다음 분에는 버킷이 다시 차 있다.
- **Arrowhead 자체.** 문서상 레이트리밋이 없다. 조사 때 실측에서도 레이트리밋 헤더가 없었고, 커뮤니티 API가 20초마다 9개 언어로 이미 부르고 있다(`docs/research/game-api.md` A). 매분 2회는 이보다 적다. 공식 허용 여부는 공개된 정책이 없어 확인할 수 없다(추정).

## 4. 운영 반영 (ops 저장소)

호스트 crontab의 수집 줄만 바꾼다. 보존 줄은 그대로다.

```
* * * * * docker exec helldivers-dashboard sh -c 'wget -q -T 55 -O /dev/null --header="Authorization: Bearer $CRON_SECRET" --post-data="" http://127.0.0.1:3000/api/collect'
```

- 인증 헤더와 출력 처리는 지금 ops 줄의 형식을 그대로 둔다. 바꾸는 것은 `*/15` → `*`와 `-T 55`다.
- 배포 순서: 이미지 배포(마이그레이션 `slow_slot` 자동 적용) → crontab 변경.
- 이미지를 먼저 올리고 cron이 아직 15분이어도 동작은 같다. 매 호출이 그 창의 첫 실행이라 전부 느린 실행이 된다.

## 5. 검증

- 단위 테스트를 추가·수정했다.
  - slot 함수: `minuteSlotOf`·`isQuarter`·5초 오차
  - `withSlow`
  - 실행: 창의 첫 실행, 빠른 실행, 실패한 X 재시도 금지, 겹침, 느린 실행에서만 warInfo 재확인, warStats·Steam 15분 slot, 느린 소스 Sentry
  - 번역(P-10): 분 실행에서도 호출, 대기 글 없음 → `skipped`, 창 안 실패 뒤 물러남(창 시작 − 5초 기준), 일부 영어로 남음 → `partial`, 다음 창 `single`
  - 갱신 규칙: `due`·판단 시각 정렬·멈춤 백오프
  - 시간당 변화율 기준 행
  - `getLastCollection` 병합
- 로컬 Supabase + `pnpm dev`(2026-12-22)로 확인했다. 실행은 X 토큰·Gemini 키를 비우고 했다.
  - 첫 실행은 느린 실행이었다(`slow_slot` 17:15, Steam·newsFeed·warStats ok).
  - 같은 창의 둘째·셋째 실행은 느린 소스 7개가 모두 `skipped: slow group already tried this window`였다.
  - 행성 스냅샷은 17:25·17:26 slot으로 따로 저장됐다.
  - 동시 호출 두 개 중 뒤 호출은 `overlap`으로 물러났다.
  - `/`·`/news`·`/stats`는 200이었고, `retention.sql`은 오류 없이 실행됐다.
- 로컬 `next start`(운영 빌드)로 캐시 범위를 확인했다(2026-12-22).
  - 느린 실행 7초 뒤: 세 페이지 모두 `HIT`, 수집 시각 17:33:47.
  - 다음 분의 빠른 실행 7초 뒤: `/`만 17:35:02로 바뀌었다. `/news`·`/stats`는 `HIT`에 17:33:47 그대로였다.
  - 그다음 빠른 실행 뒤 첫 RSC 요청도 `HIT`에 새 시각이었다(3.4).
- 브라우저에서 열어 둔 탭이 `router.refresh()`로 매분 바뀌는지는 확인하지 못했다. 이 세션에서 Playwright MCP 연결이 실패해 브라우저를 띄울 수 없었다. 배포 뒤 운영에서 확인한다(CHECKLIST).

## 6. 결정 (2026-12-22)

| 질문 | 결정 |
| --- | --- |
| 매분 수집 범위 | Status(행성·캠페인·효과·이벤트)와 v2/Assignment. 번역은 대기 글이 있을 때 매분, 실패하면 그 창은 멈춤(P-10). 나머지는 15분 창마다 (사용자 확정) |
| 느린 그룹 판정 | `collection_run.slow_slot`으로 "이 창에서 시도했는가"를 판단한다. 성공 기준이 아니다 |
| 겹침 | 뒤 실행이 물러난다. 행을 지우고 `overlap`으로 응답한다 |
| 그래프 해상도 | 모든 그래프는 15분 점. 분 데이터는 현재 수치와 시간당 변화율에만 |
| 분 행 보존 | 48시간. 그 뒤로는 15분 경계 행만 30일까지 |
| 수집이 멈춘 탭 | 5분에 한 번 받는다 |
