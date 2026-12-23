// PC 공유 E2E — 실제 index.html 을 세 출처로 띄워 원본(8831)·받는1(8832)·받는2(8833)로 쓴다. 로컬 중계 8792, 헤드리스 크롬 9361
const CDP = 9361, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ok   " + m); } else { fail++; console.log("  FAIL " + m); } };
const waitFor = async (fn, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await fn(); if (v) return v; } catch {} await sleep(300); } return null; };
async function tab(port) {
  const url = `http://127.0.0.1:${port}/index.html`;
  const t = await (await fetch(`http://127.0.0.1:${CDP}/json/new?about:blank`, { method: "PUT" })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl); let id = 0; const pend = {};
  ws.onmessage = (e) => { const d = JSON.parse(e.data); if (d.id && pend[d.id]) { pend[d.id](d); delete pend[d.id]; } };
  await new Promise((r) => (ws.onopen = r));
  const send = (m, p = {}) => new Promise((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  await send("Page.enable"); await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  // 독 표시·로컬 중계는 페이지가 뜨기 전에 넣는다. 확인 창은 자동으로 '예'
  await send("Page.addScriptToEvaluateOnNewDocument", { source: "try{localStorage.setItem('directory.relay','http://127.0.0.1:8792');localStorage.setItem('directory.dock','1');}catch(e){} window.confirm=()=>true; window.alerts=[]; window.alert=(m)=>{window.alerts.push(String(m));};" });
  const ev = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result.result.value; };
  const open = async () => { await send("Page.navigate", { url }); await waitFor(() => ev("typeof SH==='object' && !!SH.mod")); };
  await open();
  const click = (sel) => ev(`(()=>{const b=document.querySelector(${JSON.stringify(sel)}); if(!b) return false; b.click(); return true;})()`);
  const set = (idv, v) => ev(`(()=>{const e=document.getElementById(${JSON.stringify(idv)}); if(!e) return false; e.value=${JSON.stringify(v)}; return true;})()`);
  return { ev, click, set, open };
}
const idle = (T) => waitFor(() => T.ev("!SH.busy"));

const H = await tab(8831), A = await tab(8832), B = await tab(8833);

console.log("1. 화면");
ok(await H.ev("getComputedStyle(shareBtn).display!=='none'"), "독 + 넓은 화면에서 [PC 공유] 단추 보임");
await A.ev("ORG[0].dept='받는1 원래 부서'; save(); PUB=[{title:'받는1 번호',items:[{name:'가상실',tel:'1111'}]}]; savePub(); render(); 1");
await H.ev("PUB=cleanPub([{title:'가상 행정전화',items:[{name:'가상 기자실',tel:'8390~5'},{name:'x',tel:'1',evil:1}], evil:1}]); savePub(); 1");
// 기구표 설정: 원본은 제목·용지·메모(+받으면 안 되는 값), 받는1은 제 것
await H.ev(`localStorage.setItem('orgchart:v3', JSON.stringify({meta:{title:'가상 기구표',paper:'A3',font:1.2,evil:'x',titleColor:'javascript:1'},footer:[{title:'안내',text:'가상 메모'}],rootId:'r',nodes:{r:{id:'r',children:[]}}})); 1`);
await A.ev(`localStorage.setItem('orgchart:v3', JSON.stringify({meta:{title:'받는1 원래 제목'},footer:[],rootId:'r',nodes:{r:{id:'r',children:[]}}})); 1`);
await H.click("#shareBtn");
ok(await waitFor(() => H.ev("!!document.getElementById('shHostName')")), "처음 화면(원본으로 · 받기)");

console.log("2. 원본 PC 시작 · 받는 PC 수");
await H.set("shHostName", "총무 PC"); await H.set("shHostMax", "1");
await H.click('[data-act="start"]');
ok(await waitFor(() => H.ev("SH.view && SH.view.active && SH.view.ver===1 && SH.view.max===1")), "공유 시작(1판, 받는 PC 1대)");
ok(await waitFor(() => H.ev("SH.view.connected")), "중계에 연결됨");
await idle(H);
await H.click('[data-act="invite"]');
const code = await waitFor(() => H.ev("SH.view.code && SH.view.code.text"));
ok(/^DIRSHARE#p=[0-9a-f]{32}\./.test(code || ""), "잇기 코드 형식");

console.log("3. 받는 PC 잇기");
await A.click("#shareBtn"); await waitFor(() => A.ev("!!document.getElementById('shClaim')"));
await A.set("shAgentName", "의사 서무 PC"); await A.set("shClaim", "코드입니다: " + code);
await A.click('[data-act="claim"]');
ok(await waitFor(() => A.ev("SH.view && SH.view.state==='pending'")), "받는1 승인 대기");
ok(await waitFor(() => A.ev("SH.agent.sync().then(()=>SH.view.hostName==='총무 PC')")), "받는1 화면에 원본 PC 이름");
const aCode = await A.ev("SH.view.code");
const pc = await waitFor(() => H.ev("SH.host.refresh().then(()=>SH.view.pcs.find(p=>p.macOk && p.name==='의사 서무 PC'))"));
ok(pc && pc.code === aCode, "원본 화면에 이름·확인코드 일치 " + aCode);
ok(await A.ev("ORG[0].dept==='받는1 원래 부서' && !sharedInfo()"), "승인 전에는 받는1 조직도 그대로");
await idle(H);
await H.click(`[data-act="approve"][data-id="${pc.id}"]`);
ok(await waitFor(() => A.ev("SH.view.state==='linked' && !!sharedInfo()")), "받는1 이어짐 + 조직도 받음");
ok((await A.ev("JSON.stringify(backupOrg())")) === (await H.ev("JSON.stringify(backupOrg())")), "받은 조직도가 원본과 같음");
ok(await A.ev("COMPANY") === await H.ev("COMPANY"), "기관명도 같음");
const ap = JSON.parse(await A.ev("localStorage.getItem('orgchart:v3')"));
ok(ap.meta.title === "가상 기구표" && ap.meta.paper === "A3" && ap.meta.font === 1.2 && ap.footer[0].text === "가상 메모", "기구표 설정(제목·용지·글씨·메모)도 받음");
ok(!("evil" in ap.meta) && !("titleColor" in ap.meta), "모르는 항목·잘못된 색은 받지 않음");
const apub = JSON.parse(await A.ev("JSON.stringify(PUB)"));
ok(apub.length === 1 && apub[0].title === "가상 행정전화" && apub[0].items[0].tel === "8390~5" && !("evil" in apub[0]) && !("evil" in apub[0].items[1]), "공용 번호 묶음도 받음(모르는 항목은 버림)");
const bk = JSON.parse(await H.ev("JSON.stringify({p:printSettings()})"));
ok(bk.p && bk.p.meta.title === "가상 기구표" && bk.p.footer.length === 1, "원본 PC 백업에 실릴 기구표 설정");
ok(await A.ev("document.getElementById('sharedTag').textContent.includes('총무 PC에서 받음')"), "받은 표시(원본 PC 이름)");
ok(await H.ev("SH.view.code===null"), "잇기 코드 1회용(거둠)");

console.log("4. 읽기 전용");
await A.ev("editToggle.click(); 1");
ok(await A.ev("!editMode && alerts.some(m=>m.includes('고칠 수 없습니다'))"), "받는 PC는 편집 불가");
await A.ev("document.getElementById('importBtn').click(); 1");
ok(await A.ev("alerts.some(m=>m.includes('복원할 수 없습니다'))"), "받는 PC는 복원 불가");

await A.ev("document.getElementById('exportBtn').click(); 1");
ok(await A.ev("alerts.some(m=>m.includes('내보낼 수 없습니다'))"), "받는 PC는 백업 불가");
const src = await H.ev("JSON.stringify(backupSource())");
ok(/"pc":"총무 PC","code":"\d{3} \d{3}","ver":1/.test(src), "원본 PC 백업에 출처(PC 이름·확인코드·판) " + src);
ok((await H.ev("sourceText({source:backupSource(), exportedAt:'2026-01-02T03:04:05Z'})")).startsWith("내보낸 곳: 총무 PC (확인코드 "), "복원 안내에 출처 표시");
ok(await B.ev("backupSource()===null && sourceText({})===''"), "공유를 안 쓰는 PC의 백업에는 출처 없음");

console.log("5. 원본에서 고치면 자동 반영");
await H.ev("ORG[0].dept='고친 부서 이름'; ORG[0].members[0].seomu=true; save(); render(); 1");
ok(await waitFor(() => A.ev("ORG[0].dept==='고친 부서 이름' && ORG[0].members[0].seomu===true && sharedInfo().ver===2")), "받는1에 2판 반영(부서명·서무)");
ok(await waitFor(() => H.ev("SH.view.pcs[0].ver===2")), "원본 화면에 '최신'");
await H.ev("COMPANY='가상의회 사무처'; saveName(); applyName(); 1");
ok(await waitFor(() => A.ev("COMPANY==='가상의회 사무처'")), "기관명 변경도 반영");

console.log("6. 받는 PC 수 제한");
await idle(H);
ok((await H.ev("SH.host.invite().then(()=>'ok',e=>e.message)")).includes("찼습니다"), "1대가 차면 잇기 코드 안 만듦");
await H.set("shMax", "2"); await H.click('[data-act="max"]');
ok(await waitFor(() => H.ev("SH.view.max===2")), "받는 PC 수 2대로 늘림");
ok(await H.ev("SH.host.setMax(0).then(m=>m===1)"), "이은 PC보다 작게는 못 줄임(1대 유지)");
await H.ev("SH.host.setMax(2)");
const code2 = await H.ev("SH.host.invite()");
await B.click("#shareBtn"); await waitFor(() => B.ev("!!document.getElementById('shClaim')"));
await B.set("shAgentName", "받는2"); await B.set("shClaim", code2); await B.click('[data-act="claim"]');
const pc2 = await waitFor(() => H.ev("SH.host.refresh().then(()=>SH.view.pcs.find(p=>p.macOk && p.name==='받는2'))"));
await H.ev(`SH.host.approve(${JSON.stringify(pc2.id)})`);
ok(await waitFor(() => B.ev("!!sharedInfo() && ORG[0].dept==='고친 부서 이름'")), "받는2도 최신 판 받음");

console.log("7. 꺼졌다 켜진 PC는 다시 연결될 때 받음");
await A.ev("SH.agent.stopped=true; SH.agent.ws.close(); 1");
await sleep(500);
await H.ev("ORG[0].dept='받는1이 꺼진 사이'; save(); 1");
ok(await waitFor(() => B.ev("ORG[0].dept==='받는1이 꺼진 사이'")), "켜져 있던 받는2는 바로 받음");
ok(await A.ev("ORG[0].dept==='고친 부서 이름'"), "꺼져 있던 받는1은 옛 판 그대로");
await A.open();
ok(await waitFor(() => A.ev("ORG[0].dept==='받는1이 꺼진 사이'")), "받는1을 다시 열면 새 판 받음");
ok(await A.ev("!!document.getElementById('sharedTag')"), "새로고침 뒤에도 받은 표시 유지");

console.log("8. 끊기 · 끝내기");
await H.ev(`SH.host.remove(${JSON.stringify(pc.id)})`);
ok(await waitFor(() => A.ev("!sharedInfo() && ORG[0].dept==='받는1 원래 부서'")), "끊긴 받는1: 받은 것 지우고 잇기 전 조직도로");
ok(await A.ev("PUB.length===1 && PUB[0].title==='받는1 번호'"), "끊긴 받는1: 공용 번호도 잇기 전 것으로");
ok(await A.ev("!document.getElementById('sharedTag')"), "받은 표시 사라짐");
ok(await A.ev("JSON.parse(localStorage.getItem('orgchart:v3')).meta.title==='받는1 원래 제목'"), "기구표 설정도 잇기 전 것으로");
await H.ev("ORG[0].dept='끊은 뒤 고침'; save(); 1");
ok(await waitFor(() => B.ev("ORG[0].dept==='끊은 뒤 고침'")), "남은 받는2는 열쇠 교체 뒤에도 받음");
ok(await A.ev("ORG[0].dept==='받는1 원래 부서'"), "끊긴 받는1에는 안 감");
await H.ev("SH.host.end()");
ok(await waitFor(() => B.ev("!sharedInfo()")), "공유를 끝내면 받는2도 받은 것 지움");
ok(await H.ev("ORG[0].dept==='끊은 뒤 고침'"), "원본 PC의 조직도는 그대로");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
