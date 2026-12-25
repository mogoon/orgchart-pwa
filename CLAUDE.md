# CLAUDE.md

이 파일은 Claude Code가 이 리포에서 작업할 때 참고하는 안내서다.

## Project Overview

부서별 임직원 연락처를 관리하는 모바일 우선 조직 디렉토리 PWA. 서버 없이 정적 파일만으로 동작하며 데이터는 브라우저 `localStorage`에 저장된다. 예외는 PC 공유 하나 — 사용자가 켰을 때만 조직도를 암호화해 rezber 중계로 다른 PC에 보낸다(중계는 저장하지 않고 내용을 읽지 못한다).

## Tech Stack

- 단일 HTML + 인라인 JS/CSS (`index.html`)
- PWA (서비스워커 `service-worker.js`, 캐시명 `grooveplay-org-v55`)
- 외부: cdn.jsdelivr.net (폰트/라이브러리) — 서비스워커가 이 오리진만 추가로 캐시
- 백업/복원 형식: JSON (외부 라이브러리 불필요)

## Development Commands

```bash
python3 -m http.server 8000    # 로컬 확인 (SW 때문에 localhost/HTTPS 필요)
```

## Project Structure

- `index.html` — 연락처 앱 전체 (HTML+CSS+JS 단일 파일)
- `print.html` — 기구표 인쇄 페이지. 옛 `orgchart`(기구표 메이커)를 합친 것으로 html2canvas/jsPDF를 인라인 포함
- `manifest.webmanifest` — PWA 매니페스트
- `share.js` — PC 공유(rezber 중계). `vendor/rz/rz-core.js`는 `../rezber/sdk/rz-core.js` 원본 사본이니 고치지 말 것
- `tools/share-test/` — PC 공유 E2E(`sh tools/share-test/run.sh`, 로컬 중계 + 헤드리스 크롬, `../rezber` 필요)
- `service-worker.js` — 오프라인 캐싱 (앱 자산 + jsdelivr만 허용)
- `icon-*.png`, `apple-touch-icon.png` — 아이콘
- `CNAME` — GitHub Pages 커스텀 도메인

## Notes for Claude

- 데이터는 **localStorage에** 저장. 자체 서버·DB 없음. 서버 로직 추가하지 말 것. 단 PC 공유는 rezber 중계(`relay.rezber.com`, 앱 ID `grooveplay.directory`)로 **암호문만** 보낸다(2026-12-22 사용자 결정 "중계는 허용"). 평문을 밖으로 보내는 기능은 여전히 금지.
- 저장소의 인명/전화번호는 모두 가상 샘플 데이터. 실제 데이터로 만든 `.xlsx` 등은 커밋 금지(`.gitignore` 참조).
- 연락처 앱의 백업 포맷은 XLSX가 아니라 **JSON** — 백신 오탐 회피 목적. 그대로 유지. 옛 기구표 메이커의 데이터 입력기(xlsx/CSV 양식 포함)와 "새 조직도"는 2026-12-23 없앴다 — 기구표는 열 때마다 연락처로 새로 그리므로 쓸 데가 없었음.
- `service-worker.js` 수정 시 `CACHE` 상수 버전 올려야 갱신됨.
- `orgchart`(기구표 메이커)는 2026-12-22 이 리포의 `print.html`로 병합됨. 옛 주소 `mogoon.github.io/orgchart`는 `dir.grooveplay.net`으로 리다이렉트만 한다. 기구표 수정은 `print.html`에서 할 것.
- `print.html`은 열 때마다 `localStorage`의 연락처 데이터(`grooveplay_org_v2`, `grooveplay_company_v1`)로 기구표 구조를 새로 만든다(`fromDirectory`). 용지·글자 크기·색·메모(meta, footer)만 `orgchart:v3`에서 이어받는다. 책임자는 멤버의 `lead`(boolean, 없으면 직급 접미 `HEAD_RANK`로 추정), 부서 배치는 부서의 `chart`(`''`=자동/`normal`/`exec`/`flat`/`hide`)와 `floor`, 상위 직함 `under`(기관장단의 직함 문자열, 예: `제1사무차장`)를 따른다. 팀 펼침 부서는 팀별 소속 `teamUnder`(`{팀명: 직함}`)가 부서의 `under`보다 우선한다. 소속의 기본값은 부서 순서로 정해진다: 한 사람뿐이거나 책임자만 있는 부서(지휘부)가 직함 칸이 되고 뒤따르는 부서가 그 밑에 든다. `under`/`teamUnder`는 예외만 저장하며 `-`는 맨 위 칸 직속. 같은 규칙이 `index.html`의 `chartPlan()`과 `print.html`의 `fromDirectory()`에 각각 있으니 함께 고칠 것. 이 필드들은 `index.html`의 편집 창에서 입력하고 백업 JSON에도 포함된다.
- 서비스워커는 페이지(HTML)를 네트워크 우선으로, 아이콘 등 나머지는 캐시 우선으로 준다. HTML 수정은 새로고침 한 번에 반영되지만, 오프라인용 캐시를 갈아 주려면 `CACHE` 버전도 함께 올릴 것.
- 즐겨찾기(`grooveplay_fav_v1`)와 최근 조회(`grooveplay_recent_v1`, 최대 12명)는 `이름|전화숫자` 열쇠 배열로 이 브라우저에만 저장한다. 백업 JSON에는 넣지 않는다. 기구표(`print.html`)는 "즐겨찾기 표시" 단추를 켰을 때만 그 사람 칸에 ★를 얹는다(세 모양 모두, `fromDirectory`의 `mark` → 노드 `fav` → `body.showfav`). 켜짐 여부는 `grooveplay_printfav_v1`로 이 PC에만 두고 백업·공유에 싣지 않으며 기본은 꺼짐 — 남에게 돌리는 기구표에 개인 표시가 찍히지 않게. 즐겨찾기가 없으면 단추도 안 보인다. 넓은 화면은 좌측 맨 위 "즐겨찾기 · 최근"(첫 화면), 좁은 화면은 부서 목록 위에 보인다.
- 멤버의 `seomu`는 서무 표시: `true` = 팀서무, `"gwa"` = 과서무(국서무도 같은 것으로 본다 — 2026-12-23 사용자 확인, 옛 `"guk"`은 과서무로 읽음). 없으면 저장하지 않는다. 연락처 카드에 딱지가 붙고, 기구표에서는 그 사람 칸의 내용 배경이 팀서무 노랑(`tint2:"y"`)·과서무 분홍(`"p"`)이 되며 머리말 왼쪽에 범례가 생긴다. 기구표 화면의 "서무 표시 켬/끔" 단추(`meta.seomuShow`가 `off`면 `body.noseomu`)로 색과 범례를 감출 수 있다. 백업 JSON에 포함.
- 맨 위 "부서 N"은 지휘부 칸(`isChiefDept`)을 빼고 센다. 부서의 `nocount`(boolean, 기본과 다를 때만 저장)로 예외를 둔다. 백업 JSON에 포함.
- 기구표 설정(`orgchart:v3`의 `meta`·`footer` — 용지·글씨·제목·날짜·주소·메모·배치)은 연락처 백업 JSON의 `print`와 PC 공유 묶음의 `print`에 실린다(`index.html`의 `printSettings`/`cleanPrint`/`applyPrint`). 밖에서 온 값은 `cleanPrint`가 아는 항목만 정해진 꼴로 받으니 `meta`에 항목을 더하면 여기에도 더할 것. `print.html`의 저장하기·불러오기·JSON 내보내기는 없앴다(연락처 백업과 헷갈리고, 불러와도 다음에 열면 덮어써졌음). 원본 PC가 기구표 화면에서 설정을 바꾸면 연락처 화면이 다시 열릴 때 한 번 더 보낸다(`sharePrintCheck`). 받는 PC는 끊기면 잇기 전 설정(`grooveplay_prejoin_print_v1`)으로 되돌린다.
- `print.html`의 모양은 세 가지(`meta.view`: `tree` 선 그림 = 기본 / `box` 상자형 / `list` 명단형, 툴바 "모양" 단추 — 다시 열지 않고 바로 바꾼다. 다만 선 그림의 단 나눔을 아직 재지 않았을 때(`treeReady`가 거짓)만 다시 연다). 상자형·명단형은 같은 `state.nodes`를 `altModel()`로 읽어 선 없이 그리고(이름 있는 칸·빈 칸·단 묶음 = 묶음, 나머지 = 사람), 축소 대신 `fitAlt()`가 용지에 들어가는 가장 큰 글씨를 찾는다(상자형은 영역 폭도 다시 나눔, 명단형은 단 수 2~10을 재 봄). 이 두 모양은 보기·인쇄 전용이라 듣지 않는 단추(둘째 줄에서 "글씨 색"·"전화번호 색"(`.alt-ok`)만 빼고 전부·도움말·상하 배치·직속 선)는 `body.altview`로 숨기고 안내 줄(`.altnote`)을 보인다 — 선 그림 전용 단추를 더하면 여기서도 숨길 것. 머리말(제목·날짜·범례)은 어느 모양이든 종이에서 같은 크기다(선 그림은 줄어든 만큼 `--hk`로 키움). `fitAlt()`는 같은 그림·용지면 다시 재지 않는다(`chartEl.dataset.fit`). 색은 세 모양이 함께 쓴다: 줄별 글씨 색 `meta.rowColor[깊이]`(상자형·명단형은 이름을 누르면 그 깊이 전체가 골라짐 — `data-d`, `altSelect`; 묶음의 책임자는 그 묶음 깊이, 밑 사람은 모두 +1), 전화번호 색 `meta.phColor`·굵게 `meta.phBold`(`body.phbold`, 메모의 번호 포함), 제목·날짜·메모 색. 크기는 자동 맞춤이라 두지 않는다.
- `print.html`의 "직속 선 있음/없음" 단추(`meta.directLine`)는 맨 위 칸 직속 묶음(빈 칸 `ghost`, 예: 상임위)으로 가는 선만 지운다(`noline` → `nl`/`pnl`/`nlrow`/`endtrunk`/`notrunk` 클래스). 가로줄은 맨 위 칸에서 내려오는 지점까지만 남기며 그 길이는 `fixNoLine()`이 잰다.
- `print.html`의 칸 폭(`--cardw`)은 글씨 크기를 따라간다(`applyCardW`: 11px × `meta.font` × `meta.cardEm`, 기본 4.5 — 휴대폰 번호 한 줄이 들어가는 최소 폭). "칸 좁게/넓게" 단추가 `meta.cardEm`을 바꾼다. 좌우/상하는 재지 않는다(차장 둘 이상 + 120명 초과면 상하가 기본, 단추로 고른 값이 우선 — 사용자가 2단을 원함). 상하일 때만 단 나눔의 모든 경우를 그려 재 보고 가장 크게 들어가는 것을 고르되(`init`의 `measure`), 직속 묶음(상임위)만 맨 아랫단에 두는 나눔을 우대한다.
- `print.html`의 위쪽 세 줄(맨 위·차장·담당관, 깊이 0~2)은 칸이 이름 길이만큼 옆으로 넓어지고(`.card.wide`, 부서명 줄바꿈 없음) 글씨도 위일수록 크다(`ROW_FONT_DEF` — 사용자가 "선택 가±"로 정한 `meta.rowFont`가 우선).
- `print.html`의 상하 배치는 맨 위 칸 아래에 단 묶음 노드(`row:true`, 칸 없음)를 끼운다. 깊이를 세는 코드(`depthOf`)는 이 노드를 건너뛴다.
- PC 공유(`share.js` + `index.html`의 `shareInit`~): hipass(`../hipass/src/share.js`)와 같은 구조. 원본 PC(수신함 주인)가 고칠 때마다 판(`ver`)을 올려 조직도 묶음(`directory.org/1` = 기관명 + `backupOrg()`)을 이은 PC에 보내고, 받는 PC는 `parseBackup` 검사를 거쳐 통째로 바꾼다(읽기 전용 — 편집·복원 막음, `grooveplay_shared_v1`). 끊기면 받은 것을 지우고 잇기 전 조직도(`grooveplay_prejoin_v1`)로 되돌린다. 받는 PC 수는 원본 PC가 정한다(1~60, 운영 중계 상한 61과 `MAX_PCS`를 함께 고칠 것 — 500대용 중계는 rezber에 만들어 두었으나 운영 배포 보류 중이며, 배포 전에 `MAX_PCS`를 올리면 안 된다). 받는 PC가 많을 때 중계에 한꺼번에 몰리지 않게 한 장치(열쇠 교체 알림의 봉투를 바로 열기, 거절(429) 뒤 흩어서 다시 묻기, 승인 대기 간격 흩기)를 없애지 말 것. 받는 PC는 백업(JSON) 내보내기도 막는다. 기구표 화면(`print.html`)에는 파일을 꺼내거나 넣는 길이 없다(받는 PC에서 칸·용지를 고쳐도 그 PC 화면뿐이고 다음 판이 오면 원본대로 돌아간다). 원본 PC의 백업에는 출처 `source`(`{pc, code, ver}`)가 들어가고 복원 때 보여 준다(참고용 — 증거 아님). 단추는 앱드이소 독(Electron UA) + 넓은 화면에서만 보인다 — 화면에서 가리는 것이지 인증이 아니며, 실제 관문은 원본 PC의 사람 확인(이름 + 확인코드)이다. 이 확인 단계를 없애지 말 것. 즐겨찾기·최근 조회는 공유하지 않는다. 열쇠·기기 정보는 IndexedDB `directory-rz`.
- 공용 번호(`grooveplay_pub_v1`, `[{title, items:[{name, tel}]}]`)는 사람이 아니라 방·기관에 붙은 번호 묶음(행정전화·팩스·파견자 등)이다. 연락처 화면 편집 모드에서 묶음마다 글 상자로 넣고(한 줄 = 이름 + 번호, `parsePubText`), 넓은 화면은 좌측 "공용 번호", 좁은 화면은 부서 목록 아래에 보이며 검색에도 걸린다. 백업 JSON의 `pub`, PC 공유 묶음의 `pub`에 실리고 밖에서 온 값은 `cleanPub`으로 거른다(받는 PC는 끊기면 잇기 전 것으로).
- `print.html`의 메모는 두 가지를 함께 그린다(`memoData`): 공용 번호 묶음(여기서는 못 고침, "공용 번호 넣음/뺌" 단추 = `meta.pubMemo`가 `off`면 뺌)과 이 화면에서 쓰는 글 상자(`state.footer`, "＋ 메모"). 선 그림에서는 `#foot`가 `#fit` 밖에서 용지 위에 떠 있어 기구표 맞춤에 끼지 않고, `placeMemos()`가 칸·머리말과 겹치지 않는 자리를 아래 왼쪽부터 찾아 앉힌다. 끌어 옮긴 자리와 단 수는 `footer[i].pos` / `meta.memoPos["p:"+묶음 이름]`(`{x, y: 용지 안쪽에 대한 비율, c: 단 수}`)에 두며 `cleanPrint`도 이 꼴을 안다. 메모 글씨도 자동이다: `fitMemos()`가 모든 메모가 겹치지 않고 앉는 가장 큰 크기(`--memo-k`, 위 한계 1.3 × `meta.footFont`)를 찾는다 — 무거워서 `placeMemos()`가 80ms 모았다가 한 번 돌린다. 겹치면 빨간 테두리(`.ovl`, 화면에서만). 상자형·명단형에서는 메모가 그림 맨 끝(`.amemo`)에 흘러 들어가 글씨가 함께 맞춰진다. 상자형의 메모 영역(`.oz.memo`)은 제 폭만큼만 차지하고 메모마다 한 단이며(이름이 좁은 칸에서 세로로 꺾이지 않게), 메모를 몇 줄로 나란히 세울지는 `fitAlt`가 1~4를 재 보고 글씨가 가장 커지는 쪽을 고른다(`memoCols`).
- `print.html`의 내선번호는 이름과 같은 크기로 찍는다(2026-12-23 사용자 요청). 선 그림은 전화 칸 첫 줄이 `(내선)`이면 `phHTML`이 `.xl`로 싸고, 상자형은 `.x.xe`, 명단형은 `.or .e`다. 휴대폰 번호는 작은 글씨 그대로.
- 골라서 인쇄(상자형·명단형만): `☑ 사람 고르기`로 사람·부서를 체크하고 `고른 사람만`을 켜면 `altModel()`이 나머지를 빼고(빈 묶음도 빠짐) 글씨가 용지에 맞춰 커진다. 고른 목록은 이 PC에만 남는다(`grooveplay_printpick_v1`, 이름|번호 키 — 백업·공유에 싣지 않음, 공유가 끊기면 지움). 선 그림에는 없다(선이 끊김).
