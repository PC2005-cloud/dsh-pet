'use strict';
/**
 * 与宿主的唯一通道：bridge 模式把渲染端请求写成协议行走 stdout，再开一个本地端口收宿主应答；
 * 非 bridge（手动 start-desktop / 独立应用）退回 HTTP 直连。
 *
 * 回调地址与待应答表由本模块独占，调用方只问 callbackUrl()、只发 hostRequest()。
 * @module dsh-pet/runtime/electron-helper/main/bridge
 */

const fsPromises = require('node:fs/promises');
const { timingSafeEqual } = require('node:crypto');
const { parseRange } = require('../range.js');

/** 先回 200 再退出：给连接收尾的时间，避免宿主把「进程先死」看成 ECONNRESET。 */
const QUIT_FLUSH_DELAY_MS = 20;

/** 回调端口自检超时：够一次本机回环往返，又不拖慢首帧。 */
const CALLBACK_PROBE_TIMEOUT_MS = 2000;

/** 等回调端口 listen 的上限：宿主建窗可能早于 listen 回调。 */
const CALLBACK_URL_WAIT_MS = 3000;

/** 延时（毫秒）：只用于等回调地址就绪。 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 定长比较：避免按字符提前返回泄露令牌前缀（本机回环也照做）。 */
function tokenMatches(header, expected) {
  if (!expected) return false;
  const got = Buffer.from(String(header ?? ''), 'utf8');
  const want = Buffer.from(expected, 'utf8');
  return got.length === want.length && timingSafeEqual(got, want);
}

/**
 * 造 bridge 通道。
 *
 * @param deps.isBridge - 是否由宿主以 bridge 模式拉起。
 * @param deps.prefix - 协议行前缀（与宿主 helper-process 的 prefix 一致）。
 * @param deps.origin - 非 bridge 模式下的宿主 HTTP 源。
 * @param deps.token - 独立应用的访问凭据（只进请求头）。
 * @param deps.callbackToken - 宿主注入的退出令牌：只有带同值请求头的 /quit 才受理。
 * @param deps.onQuit - 收到合法 /quit 后调它（main.js 传 app.quit，走 before-quit 销毁托盘）。
 */
function createBridge({ isBridge, prefix, origin, token, callbackToken, onQuit }) {
  let bridgeSeq = 0;
  /** id -> {resolve, reject}：一个请求对应宿主的一次回调应答 */
  const bridgePending = new Map();
  let bridgeCallbackUrl = '';
  /** 通道判定：undefined=未判定，true=桥接，false=主进程直连宿主（回程端口不可用时的退路） */
  let bridgeChannel;
  /** 回调地址就绪信号：首帧请求可能早于 listen 回调，桥接必须先等到地址 */
  let markCallbackReady;
  const callbackReady = new Promise((resolve) => {
    markCallbackReady = resolve;
  });

  /** 渲染端请求 → 宿主（请求行带回调 URL）；返回宿主应答（{status, contentType?, body?, file?}），超时抛错 */
  function bridgeRequest(method, url, body) {
    return new Promise((resolve, reject) => {
      const id = ++bridgeSeq;
      bridgePending.set(id, { resolve, reject });
      process.stdout.write(prefix + JSON.stringify({ id, method, url, body, cb: bridgeCallbackUrl }) + '\n');
      // 宿主若长期不应答（进程退出/宿主动作挂起）不无限挂起：45s 兜底（LLM 生成最长 30-60s）
      setTimeout(() => {
        const p = bridgePending.get(id);
        if (!p) return;
        bridgePending.delete(id);
        // 超时多半是回程端口不可达（宿主回包全丢，见 useBridgeChannel）：本会话改走主进程直连，
        // 后续请求不再每条白等 45s。
        bridgeChannel = false;
        console.error('[dsh-pet-desktop-helper] bridge request timeout; switching to direct host HTTP');
        p.reject(new Error('bridge request timeout'));
      }, 45000).unref?.();
    });
  }

  /** 把宿主回调应答（{id, status, ...}）派发给对应请求 */
  function bridgeResolve(resp) {
    const p = resp && bridgePending.get(resp.id);
    if (!p) return;
    bridgePending.delete(resp.id);
    p.resolve(resp);
  }

  /** 本地回调服务器：宿主把应答 POST 到这里（127.0.0.1 随机端口，绕开 stdin/DSH 闸门） */
  function startBridgeCallback() {
    const http = require('node:http');
    const server = http.createServer((req, res) => {
      // 宿主请退：走 app.quit() 而不是被 TerminateProcess 硬杀，before-quit 才有机会销毁托盘图标
      // （否则 Windows 通知区会留下「鼠标划过才消失」的幽灵图标，重启几次就多几个）。
      // 令牌不匹配一律 403：本机任何进程都能连 127.0.0.1，不能让它们随手关掉桌宠。
      if (req.method === 'POST' && req.url === '/quit') {
        if (!tokenMatches(req.headers['x-dsh-pet-helper-token'], callbackToken)) {
          res.writeHead(403, { 'content-type': 'text/plain' });
          res.end('dsh-pet: forbidden');
          return;
        }
        // 先回 200 再退：宿主在等这个状态码，进程先死会让它看到 ECONNRESET
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('ok');
        // 受理了才打：这一行是「请退到了没有」的唯一证据；403 不打，避免误调刷屏
        console.error('[dsh-pet-desktop-helper] quit requested, exiting');
        if (typeof onQuit === 'function') setTimeout(() => onQuit(), QUIT_FLUSH_DELAY_MS);
        return;
      }
      if (req.method !== 'POST' || req.url !== '/respond') {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('dsh-pet: not found');
        return;
      }
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        try {
          bridgeResolve(JSON.parse(raw));
          res.writeHead(200, { 'content-type': 'text/plain' });
          res.end('ok');
        } catch {
          res.writeHead(400, { 'content-type': 'text/plain' });
          res.end('dsh-pet: bad payload');
        }
      });
      req.on('error', () => {
        res.writeHead(400, { 'content-type': 'text/plain' });
        res.end('dsh-pet: bad payload');
      });
    });
    server.on('error', (e) => {
      console.error('[dsh-pet-desktop-helper] bridge callback server error:', String(e && e.message ? e.message : e));
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      bridgeCallbackUrl = 'http://127.0.0.1:' + (addr && typeof addr === 'object' ? addr.port : 0) + '/respond';
      markCallbackReady();
      console.error('[dsh-pet-desktop-helper] bridge callback: ' + bridgeCallbackUrl);
    });
    return server;
  }

  /** 回调端口是否真的可回连：POST 一个不存在的 id，能拿到 200 就说明回程通。失败重试一次再判死。 */
  async function probeCallback() {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetch(bridgeCallbackUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: 0 }),
          signal: AbortSignal.timeout(CALLBACK_PROBE_TIMEOUT_MS),
        });
        if (res.ok) return true;
      } catch {
        /* 回程不通：交给下一轮重试 / 最终判定 */
      }
    }
    return false;
  }

  /**
   * 判定本次会话走哪条通道（判定一次后固定）。
   *
   * 组成 bridge 的两个方向是独立的：请求经 stdout 一定能到宿主，但宿主的应答必须 POST 回
   * helper 自开的 127.0.0.1 随机端口。部分 Windows 环境下该端口「LISTENING 但连接超时」
   * （安全软件拦截 / 端口被保留），宿主侧又吞掉回调错误，helper 只能等满 45s 再失败：配置
   * 请求永远拿不到，渲染端报 `config http 502`，托盘也初始化不了。此时改由主进程直连宿主
   * 同源路由，绕开回程端口。
   */
  async function useBridgeChannel() {
    if (!isBridge) return false;
    if (bridgeChannel !== undefined) return bridgeChannel;
    await Promise.race([callbackReady, sleep(CALLBACK_URL_WAIT_MS)]);
    bridgeChannel = bridgeCallbackUrl ? await probeCallback() : false;
    if (!bridgeChannel) {
      console.error(
        '[dsh-pet-desktop-helper] bridge callback unreachable (' +
          (bridgeCallbackUrl || 'listen 未完成') +
          '); falling back to direct host HTTP',
      );
    }
    return bridgeChannel;
  }

  /** 主进程直连宿主同源路由：不经渲染端，不受 CORS 与回程端口影响 */
  async function directHostRequest(method, url, body, range) {
    const resp = await fetch(origin + url, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(range ? { range } : {}),
        ...(token ? { 'X-DSH-Pet-Token': token } : {}),
      },
      body,
    });
    const headers = { 'access-control-allow-origin': '*' }; // 渲染端页面是 file:// 源，scheme 跨源需 CORS
    for (const name of ['content-type', 'content-range', 'accept-ranges', 'cache-control']) {
      const value = resp.headers.get(name);
      if (value) headers[name] = value;
    }
    return new Response(resp.body, { status: resp.status, headers });
  }

  /** 处理一个渲染端请求：桥接（宿主应答 + 素材读盘）或主进程直连 */
  async function handleBridgeRequest(request) {
    const url = new URL(request.url); // dsh-pet-bridge://dsh-pet/dsh-pet-7340/...
    const method = request.method || 'GET';
    const range = request.headers.get('range');
    let body;
    // PATCH 也带体（待办的部分更新）：漏读会让宿主收到空体，把一次正常修改当成坏 JSON。
    if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
      body = await request.text();
    }
    if (!(await useBridgeChannel())) {
      const direct = await directHostRequest(method, url.pathname + url.search, body, range);
      // 直连被宿主访问闸门拒绝（DSH Desktop ≥2.0.3 会拦插件自拉进程的裸 HTTP）：说明回程端口
      // 其实可用，是自检误判，退回桥接通道，别把可用环境判死。
      if (direct.status !== 401 && direct.status !== 403) return direct;
      void direct.body?.cancel();
      bridgeChannel = true;
      console.error(
        '[dsh-pet-desktop-helper] direct host request rejected (' + direct.status + '); retrying via bridge',
      );
    }
    const resp = await bridgeRequest(method, url.pathname + url.search, body);
    const headers = { 'access-control-allow-origin': '*' }; // 渲染端页面是 file:// 源，scheme 跨源需 CORS
    if (resp.contentType) headers['content-type'] = resp.contentType;
    if (resp.file) {
      // 素材：直接读盘返回（宿主已解析好绝对路径）。视频会中途按 `Range: bytes=N-` 补数据，
      // 回整份会让播放器把整份当后半段拼，解到错位处提前 ended（动作被截断）。
      try {
        const data = await fsPromises.readFile(resp.file);
        const decision = parseRange(range, data.length);
        if (decision === 'unsatisfiable') {
          return new Response(null, {
            status: 416,
            headers: { ...headers, 'content-range': `bytes */${data.length}`, 'accept-ranges': 'bytes' },
          });
        }
        if (decision !== null) {
          const slice = data.subarray(decision.start, decision.end + 1);
          return new Response(new Uint8Array(slice), {
            status: 206,
            headers: {
              ...headers,
              'content-length': String(slice.length),
              'content-range': `bytes ${decision.start}-${decision.end}/${data.length}`,
              'accept-ranges': 'bytes',
            },
          });
        }
        return new Response(new Uint8Array(data), {
          status: resp.status || 200,
          headers: { ...headers, 'content-length': String(data.length), 'accept-ranges': 'bytes' },
        });
      } catch (e) {
        console.error('[dsh-pet-desktop-helper] bridge file read failed:', resp.file, e);
        return new Response('dsh-pet: asset read failed', { status: 500, headers });
      }
    }
    return new Response(resp.body ?? '', { status: resp.status || 200, headers });
  }

  /** 与宿主 handlePetRoute 通信：桥接通道可用走管道，否则主进程直连 */
  async function hostRequest(method, url, body) {
    if (!(await useBridgeChannel())) {
      const resp = await fetch(origin + url, {
        method,
        headers: {
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...(token ? { 'X-DSH-Pet-Token': token } : {}),
        },
        body,
      });
      if (resp.status !== 401 && resp.status !== 403) {
        return { status: resp.status, body: await resp.text() };
      }
      // 同 handleBridgeRequest：直连被访问闸门拒绝 → 自检误判，退回桥接
      void resp.body?.cancel();
      bridgeChannel = true;
      console.error('[dsh-pet-desktop-helper] direct host request rejected (' + resp.status + '); retrying via bridge');
    }
    return bridgeRequest(method, url, body);
  }

  return {
    hostRequest,
    handle: handleBridgeRequest,
    startCallback: startBridgeCallback,
    callbackUrl: () => bridgeCallbackUrl,
  };
}

module.exports = { createBridge };
