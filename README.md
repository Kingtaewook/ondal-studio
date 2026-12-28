# 온달 AI 스튜디오

피클 · 클로드 · 뮤즈가 함께 돌리는 작업실을 한 화면에서 보는 독립 PWA입니다.
아이보리 · 딥 틸 라이트 톤, Pretendard 글꼴, 폰/태블릿/PC 모두에 맞춘 화면.

- 라이브: https://kingtaewook.github.io/ondal-studio/
- 저장소: https://github.com/Kingtaewook/ondal-studio

## 화면 구성

- **상단 프로젝트 탭** — 전체 · K-Market · 온달ai · 온달 허브 · agent-room · 파티게임 (작업 건수 배지)
- **좌측 작업 보드** — 대기/요청 · 진행/최근 · 완료 그룹 (모바일은 보드/작업실 전환)
- **가운데 작업실** — 작업 설명, 원문 링크, 저장소 상태, 접이식 `작업 완료 · N단계` 로그 카드
- **우측 레일** — AI 워커 칩 5명(피클 · 클로드 · GPT/뮤즈 · 자동 루틴 · 대기 AI)과 오늘의 자동 루틴 상태
- **하단 작업 지시창** — 적은 지시를 기기(localStorage) 작업 큐에 쌓고 `피클용 복사` · `클로드·GPT용 복사` · `agent-room 이슈로 열기`
- **맨 아래 한도/상태 바** — Claude 주간 · ChatGPT 주간(수동 입력), GitHub Actions · 자동 수집 · 오늘 온달ai 게시(실제 확인값)

## 데이터는 어디서 오나

| 항목 | 출처 | 비고 |
| --- | --- | --- |
| 저장소 최근 커밋 · Actions 결과 | GitHub 공개 API / `data/status.json` | GitHub API가 막히면 저장 스냅샷 표시 |
| 오늘 온달ai 게시 횟수 · 아카이브 수 | 빌드 시점 실제 작업 기록 | 스냅샷에 포함 |
| Claude / ChatGPT 주간 사용량 | 직접 입력 | 웹에서 자동 조회 불가 → 수동 입력, 기기에만 저장 |
| 작업 큐 · 수동 한도 | 브라우저 localStorage | 서버로 보내지 않음 |

`data/status.json` 은 `.github/workflows/refresh-status.yml` 이 30분마다 공개 저장소 정보만 다시 읽어 갱신합니다.
비공개 저장소와 개인 정보는 공개 안전한 요약만 들어 있습니다.

## 홈 화면에 앱처럼 설치 (3단계)

**Android · Chrome**
1. 오른쪽 위 ⋮ 메뉴를 누릅니다
2. ‘홈 화면에 추가’ 또는 ‘앱 설치’를 고릅니다
3. 이름을 확인하고 ‘추가’를 누릅니다

**iPhone · Safari**
1. 아래쪽 공유 버튼을 누릅니다
2. ‘홈 화면에 추가’를 고릅니다
3. 오른쪽 위 ‘추가’를 누릅니다

**태블릿 · PC (Chrome / Edge)**
1. 주소창 오른쪽 설치 아이콘을 누릅니다
2. ‘설치’를 누릅니다
3. 새 창에서 앱처럼 열립니다

## 구조

```
index.html · styles.css · app.js
manifest.webmanifest · sw.js (오프라인 캐시 ondal-studio-v1)
data/status.json
assets/ (icon-192 · icon-512 · icon-maskable-512 · apple-touch-icon)
.github/workflows/refresh-status.yml · .github/scripts/refresh_status.py
```
