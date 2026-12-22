/*! © 2026 grooveplay. All rights reserved. 무단 복제·배포·개작 금지. 문의 contact@grooveplay.net */
/* rz-core.js — rezber 연결 프로토콜 v2 클라이언트 공통 모듈(보내기 s.rezber.com · hwptomd 사본 — 원본은 rezber/send/public/rz-core.js)
   v1(ds-core.js, 배차일정)과 같은 암호 부품, 다른 점: 모든 HKDF info·AAD·서명 문자열에 "rz2|<app>|<group>"을 넣어
   앱·그룹 사이에 암호문·서명을 옮겨 붙이지 못하게 한다(docs/PROTOCOL-v2-DRAFT.md 5·6장)
   기기 키: ECDSA P-256(서명) + ECDH P-256(봉투). 개인키 non-extractable, IndexedDB */
(function (g) {
  "use strict";
  const C = g.crypto.subtle, TE = new TextEncoder(), TD = new TextDecoder();
  const RZ = { VERSION: 2 };
  const b64u = (buf) => { const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
  const unb64u = (s) => { s = String(s).replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; const r = atob(s), b = new Uint8Array(r.length); for (let i = 0; i < r.length; i++) b[i] = r.charCodeAt(i); return b; };
  const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, "0")).join("");
  const rand = (n) => g.crypto.getRandomValues(new Uint8Array(n));
  RZ.b64u = b64u; RZ.unb64u = unb64u; RZ.hex = hex; RZ.rand = rand;
  RZ.sha256hex = async (d) => hex(await C.digest("SHA-256", typeof d === "string" ? TE.encode(d) : d));

  // ---- IndexedDB: kv(작은 값·CryptoKey) + blobs(보낼 목록·받은 항목 본문) ----
  // 저장소 이름: 보내기는 "rezber-send"(고정점 아님이지만 바꾸면 이은 기기를 잃음). 다른 앱은 첫 사용 전에 RZ.dbName 을 바꾼다
  //   — 같은 출처에 여러 앱이 있으면(예: grooveplay.net/hwptomd/) 앱마다 다른 이름으로 열쇠를 섞지 않게
  RZ.dbName = "rezber-send";
  let _db = null;
  function db() {
    if (_db) return _db;
    _db = new Promise((res, rej) => {
      const r = g.indexedDB.open(RZ.dbName, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore("kv"); r.result.createObjectStore("items"); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    return _db;
  }
  async function tx(store, mode, fn) {
    const d = await db();
    return new Promise((res, rej) => { const t = d.transaction(store, mode), s = t.objectStore(store); const q = fn(s); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); });
  }
  const mk = (store) => ({ get: (k) => tx(store, "readonly", (s) => s.get(k)), set: (k, v) => tx(store, "readwrite", (s) => s.put(v, k)), del: (k) => tx(store, "readwrite", (s) => s.delete(k)), all: () => tx(store, "readonly", (s) => s.getAll()), keys: () => tx(store, "readonly", (s) => s.getAllKeys()) });
  RZ.kv = mk("kv"); RZ.items = mk("items");
  RZ.persist = async () => { try { return !!(g.navigator.storage && (await g.navigator.storage.persist())); } catch (e) { return false; } };

  // ---- 기기 ----
  RZ.deviceIdOf = async (signPub) => (await RZ.sha256hex(unb64u(signPub))).slice(0, 32);
  RZ.ensureDevice = async () => {
    let d = await RZ.kv.get("device"); if (d && d.sign && d.dh) return d;
    const sign = await C.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
    const dh = await C.generateKey({ name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    const signPub = b64u(await C.exportKey("raw", sign.publicKey)), dhPub = b64u(await C.exportKey("raw", dh.publicKey));
    d = { id: await RZ.deviceIdOf(signPub), sign, dh, signPub, dhPub, createdAt: Date.now() };
    await RZ.kv.set("device", d); return d;
  };
  RZ.newKey = (extractable = true) => C.generateKey({ name: "AES-GCM", length: 256 }, extractable, ["encrypt", "decrypt"]);
  const importK = (raw, ex) => C.importKey("raw", raw, { name: "AES-GCM" }, !!ex, ["encrypt", "decrypt"]);
  async function hkdf(ikm, salt, info, alg, use) {
    const base = await C.importKey("raw", ikm, "HKDF", false, ["deriveKey"]);
    return C.deriveKey({ name: "HKDF", hash: "SHA-256", salt, info: TE.encode(info) }, base, alg, false, use);
  }
  const AES = { name: "AES-GCM", length: 256 };

  // ---- 봉투: 그룹키를 기기 교환키로 ----
  RZ.wrapFor = async (K, dhPub, devId, app, group) => {
    const info = "rz2|env|" + app + "|" + group + "|" + devId;
    const peer = await C.importKey("raw", unb64u(dhPub), { name: "ECDH", namedCurve: "P-256" }, false, []);
    const eph = await C.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const epk = new Uint8Array(await C.exportKey("raw", eph.publicKey));
    const bits = new Uint8Array(await C.deriveBits({ name: "ECDH", public: peer }, eph.privateKey, 256));
    const wk = await hkdf(bits, epk, info, AES, ["encrypt"]);
    const iv = rand(12), ct = await C.encrypt({ name: "AES-GCM", iv, additionalData: TE.encode(info) }, wk, await C.exportKey("raw", K));
    return { epk: b64u(epk), iv: b64u(iv), ct: b64u(ct) };
  };
  RZ.unwrap = async (env, dev, app, group, extractable) => {
    const info = "rz2|env|" + app + "|" + group + "|" + dev.id;
    const peer = await C.importKey("raw", unb64u(env.epk), { name: "ECDH", namedCurve: "P-256" }, false, []);
    const bits = new Uint8Array(await C.deriveBits({ name: "ECDH", public: peer }, dev.dh.privateKey, 256));
    const wk = await hkdf(bits, unb64u(env.epk), info, AES, ["decrypt"]);
    return importK(await C.decrypt({ name: "AES-GCM", iv: unb64u(env.iv), additionalData: TE.encode(info) }, wk, unb64u(env.ct)), extractable);
  };

  // ---- QR 잇기: 1회용 비밀 S(# 뒤 — 서버로 가지 않음) ----
  RZ.pairBox = async (K, S, app, group) => {
    const k = await hkdf(S, new Uint8Array(0), "rz2|pair|" + app + "|" + group, AES, ["encrypt"]);
    const iv = rand(12); return { iv: b64u(iv), ct: b64u(await C.encrypt({ name: "AES-GCM", iv }, k, await C.exportKey("raw", K))) };
  };
  RZ.pairOpen = async (box, S, app, group, extractable) => {
    const k = await hkdf(S, new Uint8Array(0), "rz2|pair|" + app + "|" + group, AES, ["decrypt"]);
    return importK(await C.decrypt({ name: "AES-GCM", iv: unb64u(box.iv) }, k, unb64u(box.ct)), extractable);
  };
  RZ.pairMac = async (S, signPub, dhPub, app, group) => {
    const k = await hkdf(S, new Uint8Array(0), "rz2|pairmac|" + app + "|" + group, { name: "HMAC", hash: "SHA-256", length: 256 }, ["sign"]);
    return b64u(await C.sign("HMAC", k, TE.encode(signPub + "." + dhPub)));
  };
  RZ.pairUrl = (base, group, T, S) => String(base).replace(/\/+$/, "") + "/#p=" + group + "." + b64u(T) + "." + b64u(S);
  RZ.parsePair = (text) => { const m = String(text || "").match(/#p=([0-9a-f]{32})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/); return m ? { group: m[1], T: unb64u(m[2]), S: unb64u(m[3]) } : null; };

  // ---- 보증·신뢰 사슬 ----
  const endorseMsg = (app, group, t) => TE.encode("rz2|endorse|" + app + "|" + group + "|" + t.id + "|" + t.signPub + "|" + t.dhPub);
  RZ.endorse = async (dev, app, group, t) => b64u(await C.sign({ name: "ECDSA", hash: "SHA-256" }, dev.sign.privateKey, endorseMsg(app, group, t)));
  RZ.endorseOk = async (byPub, app, group, t, sig) => { try { const k = await C.importKey("raw", unb64u(byPub), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]); return await C.verify({ name: "ECDSA", hash: "SHA-256" }, k, unb64u(sig), endorseMsg(app, group, t)); } catch (e) { return false; } };

  // ---- 내용 ----
  RZ.seal = async (K, obj, aad) => { const iv = rand(12); return { iv: b64u(iv), ct: b64u(await C.encrypt({ name: "AES-GCM", iv, additionalData: TE.encode(aad) }, K, TE.encode(JSON.stringify(obj)))) }; };
  RZ.open = async (K, box, aad) => JSON.parse(TD.decode(await C.decrypt({ name: "AES-GCM", iv: unb64u(box.iv), additionalData: TE.encode(aad) }, K, unb64u(box.ct))));
  RZ.nameAad = (app, group, id) => "rz2|name|" + app + "|" + group + "|" + id;
  RZ.metaAad = (app, group, item, kv) => "rz2|" + app + "|" + group + "|meta|" + item + "|" + kv;
  RZ.chunkAad = (app, group, item, n, last) => "rz2|" + app + "|" + group + "|item|" + item + "|" + n + "|" + (last ? 1 : 0);
  RZ.CHUNK = 256 * 1024;
  // 항목: 무작위 Ki 로 조각마다 암호화. Ki 는 meta 안에(K 로 봉함)
  RZ.newItemKey = () => C.generateKey(AES, true, ["encrypt", "decrypt"]);
  RZ.exportKey = async (k) => b64u(await C.exportKey("raw", k));
  RZ.importItemKey = (s) => importK(unb64u(s), false);
  RZ.sealChunk = async (Ki, bytes, aad) => { const iv = rand(12); return { iv: b64u(iv), ct: b64u(await C.encrypt({ name: "AES-GCM", iv, additionalData: TE.encode(aad) }, Ki, bytes)) }; };
  RZ.openChunk = async (Ki, iv, ct, aad) => new Uint8Array(await C.decrypt({ name: "AES-GCM", iv: unb64u(iv), additionalData: TE.encode(aad) }, Ki, unb64u(ct)));

  // ---- 서명된 요청 ----
  RZ.TIMEOUT_MS = 15000;
  const signMsg = async (dev, method, path, raw) => {
    const ts = String(Date.now()), nonce = hex(rand(16));
    const msg = TE.encode(["RZ2", method, path, ts, nonce, await RZ.sha256hex(raw)].join("\n"));
    return { ts, nonce, sig: b64u(await C.sign({ name: "ECDSA", hash: "SHA-256" }, dev.sign.privateKey, msg)) };
  };
  // 열쇠 교체(rotate)는 남는 기기마다 봉투를 싣는다 — 본문 64KB(기기 63대쯤)를 넘지 않게 ROTATE_PART 대씩 나눠 보낸다.
  //   중계는 마지막 묶음에서 한꺼번에 적용하고, 중간에 실패하면 열쇠는 그대로다(그 실패 응답을 돌려준다 — sync 뒤 다시). 적으면 전처럼 요청 하나
  //   ROTATE_ONE 대까지는 꼭 요청 하나로 보낸다 — 나눠 받기를 모르는 옛 중계는 묶음 하나를 교체 전체로 알아 나머지 기기를 끊는다(옛 중계는 61대까지라 그 안에서는 나누지 않는다)
  RZ.ROTATE_PART = 50; RZ.ROTATE_ONE = 64;
  RZ.request = async (relay, app, group, dev, method, sub, body) => {
    if (method === "POST" && sub === "rotate" && body && body.envs && !body.part) {
      const ids = Object.keys(body.envs), of = Math.ceil(ids.length / RZ.ROTATE_PART);
      if (ids.length > RZ.ROTATE_ONE && of > 1) {
        const id = hex(rand(16)); let r = null;
        for (let n = 0; n < of; n++) {
          const envs = {}, names = {};
          for (const k of ids.slice(n * RZ.ROTATE_PART, (n + 1) * RZ.ROTATE_PART)) { envs[k] = body.envs[k]; if (body.names && body.names[k]) names[k] = body.names[k]; }
          r = await send1(relay, app, group, dev, method, sub, Object.assign({}, body, { envs, names, part: { id, n, of } }));
          if (!r.ok) return r;
        }
        return r;
      }
    }
    return send1(relay, app, group, dev, method, sub, body);
  };
  const send1 = async (relay, app, group, dev, method, sub, body) => {
    const path = "/rz/v2/" + app + "/" + group + "/" + sub, raw = body == null ? "" : JSON.stringify(body);
    const s = await signMsg(dev, method, path, raw);
    const headers = Object.assign({ "rz-dev": dev.id, "rz-ts": s.ts, "rz-nonce": s.nonce, "rz-sig": s.sig }, raw ? { "content-type": "application/json" } : {});
    const ac = typeof AbortController === "function" ? new AbortController() : null; let to = 0;
    const timeout = new Promise((_, rej) => { to = setTimeout(() => { if (ac) ac.abort(); rej(new Error("timeout")); }, RZ.TIMEOUT_MS); });
    let r; try { r = await Promise.race([fetch(String(relay).replace(/\/+$/, "") + path, { method, headers, body: raw || undefined, cache: "no-store", signal: ac ? ac.signal : undefined }), timeout]); } finally { clearTimeout(to); }
    let data = null; try { data = await r.json(); } catch (e) {}
    return { ok: r.ok, status: r.status, data: data || {} };
  };
  RZ.wsUrl = async (relay, app, group, dev) => {
    const path = "/rz/v2/" + app + "/" + group + "/ws", s = await signMsg(dev, "GET", path, "");
    return String(relay).replace(/\/+$/, "").replace(/^http/, "ws") + path + "?" + new URLSearchParams({ dev: dev.id, ts: s.ts, nonce: s.nonce, sig: s.sig }).toString();
  };
  g.RZ = RZ;
})(typeof globalThis !== "undefined" ? globalThis : self);
