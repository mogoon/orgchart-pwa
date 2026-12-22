# CLAUDE.md

이 파일은 Claude Code가 이 리포에서 작업할 때 참고하는 안내서다.

## Project Overview

부서별 임직원 연락처를 관리하는 모바일 우선 조직 디렉토리 PWA. 서버 없이 정적 파일만으로 동작하며 모든 데이터는 브라우저 `localStorage`에만 저장된다.

## Tech Stack

- 단일 HTML + 인라인 JS/CSS (`index.html`)
- PWA (서비스워커 `service-worker.js`, 캐시명 `grooveplay-org-v31`)
- 외부: cdn.jsdelivr.net (폰트/라이브러리) — 서비스워커가 이 오리진만 추가로 캐시
- 백업/복원 형식: JSON (외부 라이브러리 불필요)

## Development Commands

```bash
python3 -m http.server 8000    # 로컬 확인 (SW 때문에 localhost/HTTPS 필요)
```

## Project Structure

- `index.html` — 연락처 앱 전체 (HTML+CSS+JS 단일 파일)
- `print.html` — 기구표 인쇄 페이지. 옛 `orgchart`(기구표 메이커)를 합친 것으로 html2canvas/jsPDF와 자체 xlsx/CSV 파서를 인라인 포함
- `manifest.webmanifest` — PWA 매니페스트
- `service-worker.js` — 오프라인 캐싱 (앱 자산 + jsdelivr만 허용)
- `icon-*.png`, `apple-touch-icon.png` — 아이콘
- `CNAME` — GitHub Pages 커스텀 도메인

## Notes for Claude

- 데이터는 **localStorage에만** 저장. 서버 전송/DB 없음. 서버 로직 추가하지 말 것.
- 저장소의 인명/전화번호는 모두 가상 샘플 데이터. 실제 데이터로 만든 `.xlsx` 등은 커밋 금지(`.gitignore` 참조).
- 연락처 앱의 백업 포맷은 XLSX가 아니라 **JSON** — 백신 오탐 회피 목적. 그대로 유지. (`print.html`의 데이터 입력기에는 옛 기구표 메이커의 xlsx 양식 내려받기·불러오기가 남아 있음)
- `service-worker.js` 수정 시 `CACHE` 상수 버전 올려야 갱신됨.
- `orgchart`(기구표 메이커)는 2026-12-22 이 리포의 `print.html`로 병합됨. 옛 주소 `mogoon.github.io/orgchart`는 `dir.grooveplay.net`으로 리다이렉트만 한다. 기구표 수정은 `print.html`에서 할 것.
- `print.html`은 열 때마다 `localStorage`의 연락처 데이터(`grooveplay_org_v2`, `grooveplay_company_v1`)로 기구표 구조를 새로 만든다(`fromDirectory`). 용지·글자 크기·색·메모(meta, footer)만 `orgchart:v3`에서 이어받는다. 책임자는 멤버의 `lead`(boolean, 없으면 직급 접미 `HEAD_RANK`로 추정), 부서 배치는 부서의 `chart`(`''`=자동/`normal`/`exec`/`flat`/`hide`)와 `floor`, 상위 직함 `under`(기관장단의 직함 문자열, 예: `제1사무차장`)를 따른다. 팀 펼침 부서는 팀별 소속 `teamUnder`(`{팀명: 직함}`)가 부서의 `under`보다 우선한다. 소속의 기본값은 부서 순서로 정해진다: 한 사람뿐이거나 책임자만 있는 부서(지휘부)가 직함 칸이 되고 뒤따르는 부서가 그 밑에 든다. `under`/`teamUnder`는 예외만 저장하며 `-`는 맨 위 칸 직속. 같은 규칙이 `index.html`의 `chartPlan()`과 `print.html`의 `fromDirectory()`에 각각 있으니 함께 고칠 것. 이 필드들은 `index.html`의 편집 창에서 입력하고 백업 JSON에도 포함된다.
- 서비스워커는 페이지(HTML)를 네트워크 우선으로, 아이콘 등 나머지는 캐시 우선으로 준다. HTML 수정은 새로고침 한 번에 반영되지만, 오프라인용 캐시를 갈아 주려면 `CACHE` 버전도 함께 올릴 것.
- 즐겨찾기(`grooveplay_fav_v1`)와 최근 조회(`grooveplay_recent_v1`, 최대 12명)는 `이름|전화숫자` 열쇠 배열로 이 브라우저에만 저장한다. 백업 JSON에는 넣지 않는다. 넓은 화면은 좌측 맨 위 "즐겨찾기 · 최근"(첫 화면), 좁은 화면은 부서 목록 위에 보인다.
- 멤버의 `seomu`(true일 때만 저장)는 서무 표시. 연락처 카드에 "서무" 딱지가 붙고, 기구표에서는 그 사람 칸의 내용 배경(`tint2:"y"`)이 연한 노란색이 된다. 백업 JSON에 포함.
- 맨 위 "부서 N"은 지휘부 칸(`isChiefDept`)을 빼고 센다. 부서의 `nocount`(boolean, 기본과 다를 때만 저장)로 예외를 둔다. 백업 JSON에 포함.
- `print.html`의 상하 배치는 맨 위 칸 아래에 단 묶음 노드(`row:true`, 칸 없음)를 끼운다. 깊이를 세는 코드(`depthOf`, `deDepth`, `deFlat`)는 이 노드를 건너뛴다.
