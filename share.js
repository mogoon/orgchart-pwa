/*! © 2026 grooveplay. All rights reserved. 무단 복제·배포·개작 금지. */
// 조직도 PC 공유 — rezber 중계 '내려보내기'. hipass(src/share.js)의 계정 공유와 같은 구조에서 '사용 중(lock)'만 뺐다.
//
//  원본 PC(Host)  = 수신함 주인(pc 역할). 이 PC의 조직도를 묶음으로 받는 PC에 보낸다. 고칠 때마다 판(ver)을 올린다.
//  받는 PC(Agent) = 이은 기기(phone 역할). 묶음을 받아 통째로 바꿔 넣는다(읽기 전용). 끊기면 받은 것을 지운다.
//
//  암호: rezber v2(vendor/rz/rz-core.js — rezber/sdk 원본 사본, 고치지 않음).
//   · 묶음: 항목 열쇠 Ki 로 조각 암호화, Ki 는 수신함 열쇠 K 로 봉한 meta 안(중계 start/chunk)
//  중계는 저장하지 않는다 — 두 PC가 함께 켜져 있을 때만 전달되고, 꺼져 있던 PC는 다시 연결될 때 hello{have} 로 새 판을 받는다.
import "./vendor/rz/rz-core.js";

const RZ = globalThis.RZ;
export const APP_ID = "grooveplay.directory";
const KIND = "directory.org/1";
export const MAX_BYTES = 2 * 1024 * 1024;      // 묶음 하나(중계 등록부 itemBytes 와 같게)
export const MAX_PCS = 60;                      // 받는 PC 상한(운영 중계 등록부 devices 61 = 원본 1 + 60). 500대용 중계(기기 501, 열쇠 교체 나눠 받기)가 운영에 배포된 뒤에만 올릴 것
const SEND_AT_ONCE = 4;                         // 한꺼번에 보내는 PC 수(나머지는 줄 서서)
const CODE_RE = /DIRSHARE#p=[0-9a-f]{32}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}/;
RZ.dbName = "directory-rz";

// 운영 중계 고정. 시험용 로컬 중계(http://127.0.0.1:포트)는 로컬에서 띄운 페이지에서만 localStorage 로 바꿀 수 있다
function relayUrl() {
  try {
    if (/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) {
      const o = localStorage.getItem("directory.relay");
      if (o && /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(o)) return o;
    }
  } catch { /* */ }
  return "https://relay.rezber.com";
}
const req = (g, dev, method, sub, body) => RZ.request(relayUrl(), APP_ID, g, dev, method, sub, body);
const newId = () => RZ.hex(RZ.rand(16));
const HEX32 = /^[0-9a-f]{32}$/;
const TE = new TextEncoder(), TD = new TextDecoder();
const gone = (r) => (r.status === 404 && r.data && r.data.error === "no_group") || (r.status === 401 && r.data && r.data.error === "unknown_device");
function errText(r) {
  const e = r && r.data && r.data.error;
  return ({ rate_limited: "잠시 뒤 다시 해 주세요", too_many_devices: "이은 PC가 너무 많습니다", too_many_pairs: "잇기 코드가 너무 많습니다 — 잠시 뒤 다시", paused: "중계가 잠시 멈췄습니다", app_quota: "오늘 사용량을 넘었습니다", blocked_ip: "이 네트워크는 막혀 있습니다", forbidden_origin: "중계에 등록되지 않은 주소입니다", not_found: "중계에 이 앱이 아직 등록되지 않았습니다" })[e] || (e ? "오류: " + e : "HTTP " + (r ? r.status : "?"));
}
const cleanName = (s) => String(s || "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, 30);
const clampPcs = (n) => Math.min(MAX_PCS, Math.max(1, Math.floor(Number(n)) || 1));

/** 확인코드 — 기기 ID(서명 공개키 해시)에서 6자리. 두 PC 화면에 같이 띄워 전화·대면으로 맞춰 본다 */
export function confirmCode(id) {
  if (!HEX32.test(id || "")) return "--- ---";
  const s = String(parseInt(id.slice(0, 8), 16) % 1000000).padStart(6, "0");
  return s.slice(0, 3) + " " + s.slice(3);
}

/** 이 PC의 역할: null(안 씀) · "host"(원본) · "agent"(받는 PC) */
export async function savedRole() {
  try { const r = await RZ.kv.get("role"); return r === "host" || r === "agent" ? r : null; } catch { return null; }
}

// ───────────────────────────── 공통: 소켓 ─────────────────────────────
class Base {
  constructor(onChange) { this.onChange = onChange || (() => {}); this.dev = null; this.group = null; this.K = null; this.kv = 0; this.ws = null; this.wsOk = false; this.error = null; this.stopped = false; }
  emit() { try { this.onChange(this.view()); } catch { /* */ } }
  sendRaw(o) { try { this.ws.send(JSON.stringify(o)); return true; } catch { return false; } }
  async openSocket(onOpen) {
    if (!this.group || this.ws || this.stopped) return;
    let ws;
    try { ws = new WebSocket(await RZ.wsUrl(relayUrl(), APP_ID, this.group, this.dev)); } catch { this.retry(); return; }
    this.ws = ws;
    this.q = Promise.resolve();
    ws.onopen = () => { this.wsOk = true; this.ping = setInterval(() => { try { ws.send("ping"); } catch { /* */ } }, 25000); onOpen && onOpen(); this.emit(); };
    // 메시지는 하나씩 차례로(조각을 푸는 동안 다음 조각이 끼어들지 않게)
    ws.onmessage = (e) => { if (e.data === "pong") return; let m; try { m = JSON.parse(e.data); } catch { return; } this.q = this.q.then(() => this.onMsg(m)).catch(() => {}); };
    ws.onclose = (e) => { clearInterval(this.ping); this.ws = null; this.wsOk = false; this.onSocketClose(e.code); this.emit(); };
  }
  retry() { clearTimeout(this.rt); if (this.stopped) return; this.rt = setTimeout(() => this.reconnect(), 5000); }
}

// ───────────────────────────── 원본 PC ─────────────────────────────
//  저장(IndexedDB 'directory-rz'): role, device, host{group, name, max}, gkey{kv,key}, pair{tHash,S,exp,code}, macOk, ver, delivered
export class ShareHost extends Base {
  /** @param {{getData:()=>({company:string, org:Array}), onChange:(v)=>void}} h */
  constructor(h) {
    super(h.onChange);
    this.h = h; this.name = ""; this.max = 5; this.devices = []; this.names = {}; this.macOk = {}; this.pair = null; this.ver = 0; this.delivered = {};
    this.sending = new Map(); this.pushing = new Set(); this.queue = []; this.active = 0; this.closedByMe = false;
  }
  pcs() { return this.devices.filter((d) => d.role === "phone"); }
  view() {
    const now = Date.now();
    return {
      role: "host", active: !!this.group, connected: this.wsOk, error: this.error, name: this.name, ver: this.ver, max: this.max,
      code: this.pair && this.pair.exp > now ? { text: this.pair.code, exp: this.pair.exp } : null,
      pcs: this.pcs().map((d) => ({
        id: d.id, name: this.names[d.id] || "(이름 없음)", code: confirmCode(d.id), online: !!d.online,
        endorsed: !!d.endorsedBy, macOk: this.macOk[d.id] === true, macBad: this.macOk[d.id] === false,
        ver: this.delivered[d.id] || 0, sending: this.pushing.has(d.id),
      })),
    };
  }

  async load() {
    this.dev = await RZ.ensureDevice();
    const h = await RZ.kv.get("host");
    if (!h) { this.emit(); return false; }
    this.group = h.group; this.name = h.name || "원본 PC"; this.max = clampPcs(h.max);
    const g = await RZ.kv.get("gkey"); if (g) { this.K = g.key; this.kv = g.kv; }
    this.pair = (await RZ.kv.get("pair")) || null;
    this.macOk = (await RZ.kv.get("macOk")) || {};
    this.ver = (await RZ.kv.get("ver")) || 0;
    this.delivered = (await RZ.kv.get("delivered")) || {};
    await this.refresh();
    this.connect();
    return true;
  }

  /** 원본 PC로 시작 — 수신함 만들기. max = 받는 PC 수(공유하는 사람이 정함) */
  async start(name, max) {
    this.dev ||= await RZ.ensureDevice();
    if (this.group) return;
    this.name = cleanName(name) || "원본 PC"; this.max = clampPcs(max);
    const group = newId(), K = await RZ.newKey(true);
    const r = await req(group, this.dev, "POST", "init", {
      signPub: this.dev.signPub, dhPub: this.dev.dhPub,
      env: await RZ.wrapFor(K, this.dev.dhPub, this.dev.id, APP_ID, group),
      name: await RZ.seal(K, { name: this.name }, RZ.nameAad(APP_ID, group, this.dev.id)),
    });
    if (!r.ok) throw new Error(errText(r));
    this.group = group; this.K = K; this.kv = 1; this.ver = 1; this.stopped = false; this.closedByMe = false;
    await RZ.kv.set("role", "host"); await RZ.kv.set("host", { group, name: this.name, max: this.max }); await RZ.kv.set("gkey", { kv: 1, key: K }); await RZ.kv.set("ver", 1);
    await RZ.persist();
    await this.refresh(); this.connect();
  }

  /** 받는 PC 수 바꾸기. 이미 이은 PC보다 작게는 못 줄인다(먼저 끊는다) */
  async setMax(n) {
    const linked = this.pcs().filter((d) => d.endorsedBy).length;
    this.max = Math.max(clampPcs(n), linked || 1);
    const h = (await RZ.kv.get("host")) || {};
    await RZ.kv.set("host", Object.assign(h, { max: this.max }));
    this.emit();
    return this.max;
  }

  async refresh() {
    if (!this.group) return;
    let r;
    try { r = await req(this.group, this.dev, "GET", "sync"); } catch { this.error = "중계에 연결하지 못했습니다"; this.emit(); return; }
    if (gone(r)) { await this.forget(); this.error = "공유 연결이 닫혔습니다 — 다시 시작해 주세요"; this.emit(); return; }
    if (!r.ok) { this.error = errText(r); this.emit(); return; }
    this.error = null;
    if (r.data.kv !== this.kv && r.data.env) { try { this.K = await RZ.unwrap(r.data.env, this.dev, APP_ID, this.group, true); this.kv = r.data.kv; await RZ.kv.set("gkey", { kv: this.kv, key: this.K }); } catch { /* */ } }
    this.devices = r.data.devices || [];
    for (const d of this.devices) {
      if (d.name && !this.names[d.id]) { try { this.names[d.id] = cleanName((await RZ.open(this.K, d.name, RZ.nameAad(APP_ID, this.group, d.id))).name); } catch { /* */ } }
      // 잇기 확인(MAC) — 그 PC가 쓴 잇기 코드의 S 로 계산. 코드가 살아 있을 때만
      if (d.role === "phone" && !d.endorsedBy && this.macOk[d.id] === undefined && this.pair && d.pair === this.pair.tHash && d.mac) {
        this.macOk[d.id] = d.mac === (await RZ.pairMac(RZ.unb64u(this.pair.S), d.signPub, d.dhPub, APP_ID, this.group));
        await RZ.kv.set("macOk", this.macOk);
      }
    }
    this.emit();
  }

  /** 받는 PC 잇기 코드(5분·1회) */
  async invite() {
    if (!this.group) throw new Error("먼저 공유를 시작하세요");
    if (this.pcs().filter((d) => d.endorsedBy).length >= this.max) throw new Error("받는 PC 수(" + this.max + "대)가 찼습니다 — 수를 늘리거나 안 쓰는 PC를 끊으세요");
    const T = RZ.rand(16), S = RZ.rand(32), tHash = await RZ.sha256hex(T);
    const r = await req(this.group, this.dev, "POST", "pair", { tHash, box: await RZ.pairBox(this.K, S, APP_ID, this.group) });
    if (!r.ok) throw new Error(errText(r));
    const code = "DIRSHARE#p=" + this.group + "." + RZ.b64u(T) + "." + RZ.b64u(S);   // RZ.parsePair 형식(#p=…)에 앱 표시만 붙임
    this.pair = { tHash, S: RZ.b64u(S), exp: r.data.exp || Date.now() + 5 * 60e3, code };
    await RZ.kv.set("pair", this.pair);
    this.emit();
    this.watchPair();
    return code;
  }
  // 코드가 살아 있는 동안 들어오는 PC를 보이게(소켓의 {t:"dev"} 도 오지만 확실히)
  watchPair() {
    clearTimeout(this.pt);
    if (!this.pair || this.pair.exp < Date.now() || this.stopped) return;
    this.pt = setTimeout(async () => { await this.refresh(); this.watchPair(); }, 4000);
  }

  /** [잇기] — 확인코드를 맞춰 본 뒤 */
  async approve(id) {
    const d = this.devices.find((x) => x.id === id);
    if (!d || d.endorsedBy) return;
    if (this.macOk[id] !== true) throw new Error("이 잇기 코드로 들어온 PC인지 확인되지 않았습니다");
    if (this.pcs().filter((x) => x.endorsedBy).length >= this.max) throw new Error("받는 PC 수(" + this.max + "대)가 찼습니다");
    const r = await req(this.group, this.dev, "POST", "devices/" + id + "/endorse", { sig: await RZ.endorse(this.dev, APP_ID, this.group, d), env: await RZ.wrapFor(this.K, d.dhPub, d.id, APP_ID, this.group) });
    if (!r.ok) throw new Error(errText(r));
    // 코드는 1회용 — 다 썼으니 거둔다
    if (this.pair) { await req(this.group, this.dev, "POST", "pair", { tHash: this.pair.tHash, close: true }).catch(() => null); this.pair = null; await RZ.kv.del("pair"); }
    await this.refresh();
    this.pushTo(id);
  }

  /** 거절(잇기 전)·끊기(이은 뒤). 끊으면 열쇠를 바꿔 남은 PC에만 */
  async remove(id) {
    const d = this.devices.find((x) => x.id === id);
    const r = await req(this.group, this.dev, "DELETE", "devices/" + id);
    if (!r.ok && r.status !== 404) throw new Error(errText(r));
    delete this.macOk[id]; delete this.delivered[id]; delete this.names[id];
    await RZ.kv.set("macOk", this.macOk); await RZ.kv.set("delivered", this.delivered);
    await this.rotate();
    await this.refresh();
    return !!(d && d.endorsedBy);
  }

  async rotate() {
    const s = await req(this.group, this.dev, "GET", "sync"); if (!s.ok) return;
    const K2 = await RZ.newKey(true), kv = s.data.kv + 1, envs = {}, names = {};
    for (const d of s.data.devices) {
      const trusted = d.id === this.dev.id || (d.endorsedBy === this.dev.id && (await RZ.endorseOk(this.dev.signPub, APP_ID, this.group, d, d.endorseSig)));
      if (!trusted) continue;
      envs[d.id] = await RZ.wrapFor(K2, d.dhPub, d.id, APP_ID, this.group);
      if (d.name) { try { names[d.id] = await RZ.seal(K2, await RZ.open(this.K, d.name, RZ.nameAad(APP_ID, this.group, d.id)), RZ.nameAad(APP_ID, this.group, d.id)); } catch { /* */ } }
    }
    const r = await req(this.group, this.dev, "POST", "rotate", { kv, envs, names });
    if (r.ok) { this.K = K2; this.kv = kv; await RZ.kv.set("gkey", { kv, key: K2 }); }
  }

  /** 조직도가 바뀜 → 판을 올려 이은 PC 모두에(꺼진 PC는 다시 연결될 때) */
  async publish() {
    if (!this.group) return;
    this.ver += 1; await RZ.kv.set("ver", this.ver);
    this.emit();
    for (const p of this.view().pcs) if (p.endorsed) this.pushTo(p.id);
  }

  /** 공유 끝내기 — 수신함을 닫는다(받는 PC는 '닫힘'을 보고 받은 조직도를 지움) */
  async end() {
    if (!this.group) return;
    this.closedByMe = true;
    await req(this.group, this.dev, "DELETE", "devices/" + this.dev.id).catch(() => null);
    await this.forget();
  }
  async forget() {
    this.stopped = true;
    try { this.ws && this.ws.close(); } catch { /* */ }
    clearTimeout(this.pt); clearTimeout(this.rt);
    this.ws = null; this.wsOk = false; this.group = null; this.K = null; this.devices = []; this.pair = null; this.names = {}; this.macOk = {}; this.delivered = {};
    this.sending.clear(); this.pushing.clear(); this.queue = []; this.ver = 0;
    for (const k of ["host", "gkey", "pair", "macOk", "ver", "delivered", "role"]) await RZ.kv.del(k).catch(() => {});
    this.emit();
  }

  // ── 소켓 ──
  connect() { this.stopped = false; return this.openSocket(); }
  reconnect() { if (this.group) this.connect(); }
  onSocketClose(code) {
    for (const s of this.sending.values()) s.fail && s.fail(new Error("끊김"));
    if (code === 4004 || this.closedByMe) { if (!this.closedByMe) this.forget(); return; }
    this.retry();
  }

  async onMsg(m) {
    if (m.t === "dev" || m.t === "kv") { await this.refresh(); return; }
    if (m.t === "hello" && HEX32.test(m.from || "")) {
      const have = Number.isSafeInteger(m.have) ? m.have : 0;
      this.delivered[m.from] = have; RZ.kv.set("delivered", this.delivered);
      if (have !== this.ver) this.pushTo(m.from);
      this.refresh();
      return;
    }
    const s = m.item ? this.sending.get(m.item) : null;
    if (!s || s.to !== (m.from || m.to)) return;
    if (m.t === "accept") s.accept(Number.isSafeInteger(m.next) ? m.next : 0);
    else if (m.t === "received") s.done();
    else if (m.t === "reject") s.fail(new Error(m.why || "거절"));
    else if (m.t === "off") s.fail(new Error("받는 PC가 꺼져 있음"));
    else if (m.t === "err") s.fail(new Error(m.code || "오류"));
  }

  pushTo(id) {
    if (!this.wsOk || this.pushing.has(id) || !this.ver) return;
    const d = this.devices.find((x) => x.id === id);
    if (!d || d.endorsedBy !== this.dev.id) return;            // 이 PC가 보증한 PC에만
    this.pushing.add(id); this.queue.push(id); this.emit();
    this.pump();
  }
  // 이은 PC가 많아도 한꺼번에 SEND_AT_ONCE 대씩만 보낸다(나머지는 차례를 기다림)
  pump() {
    while (this.active < SEND_AT_ONCE && this.queue.length) {
      const id = this.queue.shift(), ver = this.ver;
      this.active++;
      Promise.resolve().then(() => {
        if (!this.wsOk || !ver) throw new Error("연결 안 됨");
        const data = this.h.getData();
        const bytes = TE.encode(JSON.stringify(Object.assign({ k: KIND, ver, at: Date.now(), company: data.company, org: data.org, pub: Array.isArray(data.pub) ? data.pub : [] }, data.print ? { print: data.print } : {})));
        if (bytes.length > MAX_BYTES) { this.error = "조직도가 너무 큽니다(묶음 2MB 초과)"; throw new Error(this.error); }
        return this.sendItem(id, bytes);
      }).then(() => {
        this.delivered[id] = ver; RZ.kv.set("delivered", this.delivered);
        return true;
      }, () => false).then((sent) => {
        this.active--; this.pushing.delete(id); this.emit();
        if (sent && this.ver !== ver) this.pushTo(id);   // 보내는 사이 새 판
        this.pump();
      });
    }
  }

  async sendItem(to, bytes) {
    if (!this.wsOk) throw new Error("연결 안 됨");
    const item = newId(), Ki = await RZ.newItemKey();
    const chunks = Math.max(1, Math.ceil(bytes.length / RZ.CHUNK));
    const meta = await RZ.seal(this.K, { name: "org", type: "application/json", size: bytes.length, chunks, ki: await RZ.exportKey(Ki) }, RZ.metaAad(APP_ID, this.group, item, this.kv));
    return new Promise((resolve, reject) => {
      const st = { item, to };
      const end = (err) => { clearTimeout(st.tm); this.sending.delete(item); err ? reject(err) : resolve(); };
      st.fail = (e) => end(e); st.done = () => end(null);
      st.accept = async (next) => {
        try {
          for (let n = Math.min(Math.max(0, next), chunks); n < chunks; n++) {
            const last = n === chunks - 1;
            const c = await RZ.sealChunk(Ki, bytes.subarray(n * RZ.CHUNK, (n + 1) * RZ.CHUNK), RZ.chunkAad(APP_ID, this.group, item, n, last));
            this.sendRaw({ t: "chunk", to, item, n, last, iv: c.iv, ct: c.ct });
          }
        } catch (e) { end(e); }
      };
      st.tm = setTimeout(() => end(new Error("응답 없음")), 30000);
      this.sending.set(item, st);
      if (!this.sendRaw({ t: "start", to, item, meta, size: bytes.length })) end(new Error("보내지 못함"));
    });
  }
}

// ───────────────────────────── 받는 PC ─────────────────────────────
//  저장: role, device, agent{group, name, endorsed}, gkey{kv,key}, ver
//  상태: none · pending(원본 PC가 [잇기] 누르기 전) · linked · (끊기면 none 으로 돌아가며 받은 조직도 지움)
export class ShareAgent extends Base {
  /** @param {{apply:(body:{company:string, org:Array, ver:number})=>Promise<void>|void, wipe:(why:string)=>Promise<void>|void, onChange:(v)=>void}} h
   *  apply 는 내용을 검사해 어긋나면 던진다(받는 쪽이 형식을 정한다 — rezber DEV-GUIDE 9절) */
  constructor(h) {
    super(h.onChange);
    this.h = h; this.state = "none"; this.name = ""; this.pcOnline = false; this.ver = 0; this.rx = null;
  }
  view() {
    return { role: "agent", state: this.state, name: this.name, hostName: this.hostName || null, code: this.dev ? confirmCode(this.dev.id) : null, pcOnline: this.pcOnline, connected: this.wsOk, ver: this.ver, error: this.error };
  }

  async load() {
    this.dev = await RZ.ensureDevice();
    const a = await RZ.kv.get("agent");
    if (!a) { this.state = "none"; this.emit(); return false; }
    this.group = a.group; this.name = a.name || "";
    const g = await RZ.kv.get("gkey"); if (g) { this.K = g.key; this.kv = g.kv; }
    this.ver = (await RZ.kv.get("ver")) || 0;
    this.state = a.endorsed ? "linked" : "pending";
    this.emit();
    await this.sync();
    if (this.state === "pending") this.waitApproval();
    return true;
  }

  /** 잇기 코드(DIRSHARE#p=…)로 원본 PC와 잇기 */
  async claim(text, name) {
    const m = String(text || "").match(CODE_RE);
    const p = m && RZ.parsePair(m[0].slice(8));
    if (!p) throw new Error("잇기 코드가 올바르지 않습니다");
    this.dev ||= await RZ.ensureDevice();
    if (this.group && this.group !== p.group) await this.leave();
    this.stopped = false;
    const mac = await RZ.pairMac(p.S, this.dev.signPub, this.dev.dhPub, APP_ID, p.group);
    const r = await req(p.group, this.dev, "POST", "pair/claim", { t: RZ.b64u(p.T), signPub: this.dev.signPub, dhPub: this.dev.dhPub, mac });
    if (!r.ok) throw new Error(r.status === 410 ? "잇기 코드가 만료됐거나 이미 쓰였습니다 — 원본 PC에 새 코드를 요청하세요(이미 쓰였다면 원본 PC 담당자에게 꼭 알리세요)" : errText(r));
    const K = await RZ.pairOpen(r.data.box, p.S, APP_ID, p.group, false);
    this.group = p.group; this.K = K; this.kv = r.data.kv; this.name = cleanName(name) || "받는 PC"; this.ver = 0;
    await RZ.kv.set("role", "agent");
    await RZ.kv.set("agent", { group: p.group, name: this.name, endorsed: false });
    await RZ.kv.set("gkey", { kv: this.kv, key: K }); await RZ.kv.set("ver", 0);
    await RZ.persist();
    await req(p.group, this.dev, "POST", "name", { name: await RZ.seal(K, { name: this.name }, RZ.nameAad(APP_ID, p.group, this.dev.id)) }).catch(() => null);
    this.state = "pending"; this.wn = 0; this.emit();
    this.waitApproval();
  }

  waitApproval() {
    clearTimeout(this.wt);
    if (this.state !== "pending" || this.stopped) return;
    // 대기 중인 PC가 많아도 같은 순간에 몰리지 않게 간격을 흩고, 1분이 지나면 느리게 묻는다(중계는 같은 IP를 10초에 600번까지만 받는다)
    this.wn = (this.wn || 0) + 1;
    const base = this.wn > 12 ? 15000 : 5000;
    this.wt = setTimeout(async () => { await this.sync(); this.waitApproval(); }, base + Math.random() * base);
  }

  async sync() {
    if (!this.group) return;
    let r;
    try { r = await req(this.group, this.dev, "GET", "sync"); } catch { this.error = "중계에 연결하지 못했습니다"; this.emit(); this.retry(); return; }
    if (gone(r)) { await this.closed(r.data.error === "no_group" ? "원본 PC가 공유를 끝냈습니다" : "원본 PC에서 이 PC를 끊었습니다"); return; }
    if (!r.ok) {
      this.error = errText(r); this.emit();
      // 너무 많이 몰려 거절(429)되면 옛 열쇠에 머물지 않게 흩어서 다시 묻는다
      if (r.status === 429 && this.state === "linked") { clearTimeout(this.rt); this.rt = setTimeout(() => this.sync(), 3000 + Math.random() * 27000); }
      return;
    }
    this.error = null;
    this.pcOnline = !!r.data.pcOnline;
    // 원본 PC 이름 — 잇기 대기 중에도 보여 줘서 엉뚱한(가짜) 원본 PC에 이어졌는지 알아채게
    const host = (r.data.devices || []).find((d) => d.role === "pc");
    if (host && host.name && this.K && !this.hostName) { try { this.hostName = cleanName((await RZ.open(this.K, host.name, RZ.nameAad(APP_ID, this.group, host.id))).name); } catch { /* */ } }
    if (r.data.env) {
      if (r.data.kv !== this.kv || this.state !== "linked") {
        try { this.K = await RZ.unwrap(r.data.env, this.dev, APP_ID, this.group, false); this.kv = r.data.kv; await RZ.kv.set("gkey", { kv: this.kv, key: this.K }); } catch { this.error = "열쇠를 열지 못했습니다"; this.emit(); return; }
      }
      if (this.state !== "linked") { this.state = "linked"; const a = (await RZ.kv.get("agent")) || {}; await RZ.kv.set("agent", Object.assign(a, { endorsed: true })); }
      this.emit();
      this.connect();
    } else if (this.state === "linked") {
      await this.closed("원본 PC에서 이 PC를 끊었습니다");   // 보증은 있는데 봉투가 없음 = 열쇠 교체에서 빠짐
    } else this.emit();
  }

  connect() { if (this.state !== "linked") return; return this.openSocket(() => { this.pcOnline = true; this.sendRaw({ t: "hello", have: this.ver }); }); }
  reconnect() { if (this.state === "linked") this.sync(); }
  onSocketClose(code) {
    this.rx = null; this.pcOnline = false;
    if (code === 4004) return this.closed("원본 PC가 공유를 끝냈습니다");
    if (code === 4001 || code === 4003) return this.closed("원본 PC에서 이 PC를 끊었습니다");
    if (code === 4002) return;   // 같은 기기의 새 연결
    this.retry();
  }

  /** 끊김·닫힘 → 받은 조직도를 지우고 처음 상태로 */
  async closed(why) {
    this.stopped = true;
    clearTimeout(this.wt); clearTimeout(this.rt);
    try { this.ws && this.ws.close(); } catch { /* */ }
    this.ws = null; this.wsOk = false; this.group = null; this.K = null; this.state = "none"; this.ver = 0; this.hostName = null;
    for (const k of ["agent", "gkey", "ver", "role"]) await RZ.kv.del(k).catch(() => {});
    try { await this.h.wipe(why); } catch { /* */ }
    this.emit();
  }
  /** [원본 PC와 끊기] */
  async leave() {
    if (this.group) await req(this.group, this.dev, "DELETE", "devices/" + this.dev.id).catch(() => null);
    await this.closed("이 PC에서 끊었습니다");
  }

  async onMsg(m) {
    if (m.t === "pc") {   // 원본이 다시 켜졌을 때만 인사(매번 답하면 끝없이 오감)
      const was = this.pcOnline; this.pcOnline = !!m.online; this.emit();
      if (m.online && !was) this.sendRaw({ t: "hello", have: this.ver });
      return;
    }
    if (m.t === "kv") {
      // 열쇠 교체 알림에 이 PC의 새 봉투가 같이 오면 바로 연다(수백 대가 한꺼번에 중계에 묻지 않게). 없거나 못 열면 전처럼 묻는다
      if (m.env && Number.isSafeInteger(m.kv) && m.kv > this.kv) {
        try { const K = await RZ.unwrap(m.env, this.dev, APP_ID, this.group, false); this.K = K; this.kv = m.kv; await RZ.kv.set("gkey", { kv: this.kv, key: K }); return; } catch { /* 아래에서 묻는다 */ }
      }
      await this.sync(); return;
    }
    if (m.t === "start") {
      let meta;
      try { meta = await RZ.open(this.K, m.meta, RZ.metaAad(APP_ID, this.group, m.item, this.kv)); } catch { this.sendRaw({ t: "reject", item: m.item, why: "meta" }); this.sync(); return; }
      const maxChunks = Math.ceil(MAX_BYTES / RZ.CHUNK);
      if (!(meta.chunks >= 1 && meta.chunks <= maxChunks && meta.size === m.size && meta.size <= MAX_BYTES)) { this.sendRaw({ t: "reject", item: m.item, why: "size" }); return; }
      this.rx = { item: m.item, meta, Ki: await RZ.importItemKey(meta.ki), parts: [], next: 0, got: 0 };
      this.sendRaw({ t: "accept", item: m.item, next: 0 });
      return;
    }
    if (m.t === "chunk") {
      const rx = this.rx;
      if (!rx || rx.item !== m.item || m.n !== rx.next) return;
      const last = rx.next === rx.meta.chunks - 1;
      if (!!m.last !== last) { this.rx = null; this.sendRaw({ t: "reject", item: m.item, why: "order" }); return; }
      let part;
      try { part = await RZ.openChunk(rx.Ki, m.iv, m.ct, RZ.chunkAad(APP_ID, this.group, m.item, m.n, last)); } catch { this.rx = null; this.sendRaw({ t: "reject", item: m.item, why: "chunk" }); return; }
      rx.got += part.length;
      if (rx.got > MAX_BYTES) { this.rx = null; this.sendRaw({ t: "reject", item: m.item, why: "size" }); return; }
      rx.parts.push(part); rx.next++;
      if (!last) return;
      this.rx = null;
      const all = new Uint8Array(rx.got); let o = 0; for (const p of rx.parts) { all.set(p, o); o += p.length; }
      let b; try { b = JSON.parse(TD.decode(all)); } catch { this.sendRaw({ t: "reject", item: m.item, why: "json" }); return; }
      if (!b || b.k !== KIND || !Number.isSafeInteger(b.ver) || b.ver < 1 || typeof b.company !== "string" || !Array.isArray(b.org)) { this.sendRaw({ t: "reject", item: m.item, why: "kind" }); return; }
      // 지금보다 오래된 판은 받지 않는다(녹화된 옛 묶음을 다시 흘려 옛 조직도로 되돌리는 것 방지)
      if (b.ver < this.ver) { this.sendRaw({ t: "reject", item: m.item, why: "old" }); return; }
      try { await this.h.apply({ company: b.company, org: b.org, ver: b.ver, pub: Array.isArray(b.pub) ? b.pub : [], print: (b.print && typeof b.print === "object") ? b.print : null }); } catch { this.sendRaw({ t: "reject", item: m.item, why: "apply" }); return; }
      this.ver = b.ver; await RZ.kv.set("ver", b.ver);
      this.sendRaw({ t: "received", item: m.item });
      this.emit();
    }
  }
}
