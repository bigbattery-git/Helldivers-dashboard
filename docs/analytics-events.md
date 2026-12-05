# 이용 통계 이벤트 목록

PostHog 프로젝트 784011(US), app_id `Helldivers-dashboard`. 모든 이벤트에 `app_id`가 자동으로 붙는다.
기본 이벤트(`$pageview`, `$pageleave`, `$autocapture`)는 따로 적지 않는다.

| 이벤트 | 언제 보내나 | 속성 | 추가일 | 상태 |
|---|---|---|---|---|
| `planet_tooltip_opened` | 지도에서 행성 툴팁을 새 행성으로 열 때(마우스 올림·포커스·클릭, `GalaxyMap.tsx`) | `kind`: `liberation` \| `defense`, `planet`: 행성 이름 | 2026-12-05 | 사용 중 |
| `stats_range_changed` | 통계 그래프 기간을 다른 값으로 바꿀 때(`RangeChart.tsx`) | `range`: `24h` \| `7d` \| `30d`, `chart`: 그래프 이름 | 2026-12-05 | 사용 중 |
| `news_filter_changed` | 소식 종류 필터를 다른 값으로 바꿀 때(`NewsFeed.tsx`) | `kind`: `all` \| `dispatch` \| `patch` \| `announcement` \| `x` | 2026-12-05 | 사용 중 |
