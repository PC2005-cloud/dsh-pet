'use strict';
/**
 * 自动「看屏幕」：定时截宠物所在那块屏 → 缩到长边约 1280 的 JPEG → 交给宿主 /glance?trigger=auto。
 *
 * 默认节奏 10–20 分钟随机一次；00:00–07:00 安静；锁屏 / 用户离开（空闲超过 maxIdleSeconds）不看；
 * 屏幕和上一次看时一样不看；桌宠睡着时宿主会拒（sleeping），这里当跳过处理、不叫醒。
 * 所有开关都在 ~/.dsh/dsh-pet/screen-watch.json，每个周期重新读，改完不用重启。
 * 只依赖 Electron 主进程能力（desktopCapturer / nativeImage / powerMonitor / screen）与宿主的 bridge.hostRequest。
 * @module dsh-pet/runtime/electron-helper/main/screen-watch
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { dshHomeDir } = require('./user-data.js');

/** 用户配置路径（与主配置同目录）。 */
const CONFIG_PATH = path.join(dshHomeDir(), 'dsh-pet', 'screen-watch.json');

/** 默认配置：与发给主人的默认参数一致（15±5 分钟、00:00–07:00 安静、睡着跳过、屏幕没变跳过）。 */
const DEFAULTS = {
  auto: {
    enabled: true,
    minIntervalMinutes: 10,
    maxIntervalMinutes: 20,
    quietStart: '00:00',
    quietEnd: '07:00',
    maxIdleSeconds: 300,
    skipWhenUnchanged: true,
  },
  capture: { maxWidth: 1280, jpegQuality: 65 },
};

/** 配置文件坏掉时的保守回落：不窥屏（宁可少看，也不要因为手误 JSON 而偷偷看）。 */
const SAFE_DISABLED = {
  auto: { ...DEFAULTS.auto, enabled: false },
  capture: DEFAULTS.capture,
};

/** 日志走 stderr：宿主把 helper 的 stderr 有意义的行收进 logs.txt（console.log 只是 debug 级）。 */
function log(level, message) {
  const line = '[dsh-pet screen-watch] ' + message;
  if (level === 'warn') console.error(line);
  else console.error(line);
}

/** 解析 "HH:MM" → 当天分钟数；不合法返回 null。 */
function parseHM(value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

/** 有限数字 + 范围夹取；不合法回退。 */
function num(value, fallback, min, max) {
  const n = typeof value === 'number' ? value : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** 读取并规整配置；文件不存在用默认，坏 JSON 记一次并回退默认（不让一次手误把功能打死）。 */
let lastBadConfig = '';
function readConfig() {
  let raw;
  try {
    raw = fs.readFileSync(CONFIG_PATH, 'utf8');
  } catch (error) {
    if (error && error.code !== 'ENOENT') log('warn', '读取配置失败，使用默认：' + String(error.message || error));
    return DEFAULTS;
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    const message = String(error && error.message ? error.message : error);
    if (message !== lastBadConfig) {
      lastBadConfig = message;
      log('warn', 'screen-watch.json 不是合法 JSON，本次按关闭处理：' + message);
    }
    return SAFE_DISABLED;
  }
  lastBadConfig = '';
  const auto = data && typeof data.auto === 'object' && data.auto !== null ? data.auto : {};
  const capture = data && typeof data.capture === 'object' && data.capture !== null ? data.capture : {};
  const minIntervalMinutes = num(auto.minIntervalMinutes, DEFAULTS.auto.minIntervalMinutes, 1, 24 * 60);
  const maxIntervalMinutes = Math.max(
    minIntervalMinutes,
    num(auto.maxIntervalMinutes, DEFAULTS.auto.maxIntervalMinutes, 1, 24 * 60),
  );
  return {
    auto: {
      enabled: auto.enabled !== false,
      minIntervalMinutes,
      maxIntervalMinutes,
      quietStart: parseHM(auto.quietStart) === null ? DEFAULTS.auto.quietStart : auto.quietStart.trim(),
      quietEnd: parseHM(auto.quietEnd) === null ? DEFAULTS.auto.quietEnd : auto.quietEnd.trim(),
      maxIdleSeconds: num(auto.maxIdleSeconds, DEFAULTS.auto.maxIdleSeconds, 0, 24 * 3600),
      skipWhenUnchanged: auto.skipWhenUnchanged !== false,
    },
    capture: {
      maxWidth: Math.round(num(capture.maxWidth, DEFAULTS.capture.maxWidth, 480, 2560)),
      jpegQuality: Math.round(num(capture.jpegQuality, DEFAULTS.capture.jpegQuality, 35, 90)),
    },
  };
}

/** 现在是否落在安静时段（支持跨零点，如 23:00–07:00；起止相同 = 不启用安静时段）。 */
function inQuietHours(now, quietStart, quietEnd) {
  const start = parseHM(quietStart);
  const end = parseHM(quietEnd);
  if (start === null || end === null || start === end) return false;
  const minutes = now.getHours() * 60 + now.getMinutes();
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

/** 把一帧缩略图压成 JPEG base64（长边不超过 maxWidth；体积超 4MB 时逐档降质量）。 */
function encodeShot(thumb, captureConf) {
  const size = thumb.getSize();
  const longest = Math.max(size.width, size.height);
  const scale = longest > captureConf.maxWidth ? captureConf.maxWidth / longest : 1;
  const img =
    scale < 1
      ? thumb.resize({
          width: Math.max(1, Math.round(size.width * scale)),
          height: Math.max(1, Math.round(size.height * scale)),
          quality: 'good',
        })
      : thumb;
  let quality = captureConf.jpegQuality;
  let buf = img.toJPEG(quality);
  while (buf.length > 4 * 1024 * 1024 && quality > 35) {
    quality -= 10;
    buf = img.toJPEG(quality);
  }
  const out = img.getSize();
  return {
    data: buf.toString('base64'),
    bytes: buf.length,
    width: out.width,
    height: out.height,
    hash: crypto.createHash('sha1').update(buf).digest('hex'),
  };
}

/**
 * 启动自动看屏幕定时器。
 *
 * @param deps.hostRequest - bridge 的 hostRequest(method, url, body)（bridge 模式走 stdout 协议；非 bridge 走 HTTP）。
 * @param deps.petRoute - 宠物路由前缀（/dsh-pet-7340）。
 * @param deps.petWindows - createWindows() 的返回：state.windows 是 petId → BrowserWindow 的 Map。
 * @returns {{ stop: () => void }}
 */
function startScreenWatch({ hostRequest, petRoute, petWindows }) {
  const { desktopCapturer, powerMonitor, screen } = require('electron');
  let timer = null;
  let stopped = false;
  let lastHash = '';
  let lastSkipKey = '';

  /** 同一原因连续跳过只记一行，避免日志每 10–20 分钟刷一条一模一样的。 */
  function skip(reason, conf) {
    if (reason === lastSkipKey) return;
    lastSkipKey = reason;
    log('info', '本次跳过：' + reason + '；下次约 ' + Math.round((conf.auto.minIntervalMinutes + conf.auto.maxIntervalMinutes) / 2) + ' 分钟后');
  }

  function nextDelay(conf) {
    if (!conf.auto.enabled) return 60 * 1000; // 关着：每分钟看一眼配置，改回 true 后最多 1 分钟生效
    const lo = conf.auto.minIntervalMinutes * 60 * 1000;
    const hi = conf.auto.maxIntervalMinutes * 60 * 1000;
    return lo + Math.floor(Math.random() * (hi - lo + 1));
  }

  function schedule(conf) {
    if (stopped) return;
    timer = setTimeout(() => {
      void tick();
    }, nextDelay(conf));
    // 不让定时器单独拖住事件循环：Electron 靠 app 生命周期存活，测试里的假 Electron 进程则可正常退出。
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  async function tick() {
    const conf = readConfig();
    try {
      if (!conf.auto.enabled) {
        schedule(conf);
        return;
      }
      const entries = [...petWindows.state.windows.entries()].filter(([, win]) => win && !win.isDestroyed());
      if (entries.length === 0) {
        skip('没有桌面宠物窗口', conf);
        schedule(conf);
        return;
      }
      const [petId, win] = entries[0];
      if (inQuietHours(new Date(), conf.auto.quietStart, conf.auto.quietEnd)) {
        skip('安静时段（' + conf.auto.quietStart + '–' + conf.auto.quietEnd + '）', conf);
        schedule(conf);
        return;
      }
      if (conf.auto.maxIdleSeconds > 0) {
        const threshold = conf.auto.maxIdleSeconds;
        const state = powerMonitor.getSystemIdleState(threshold);
        const idleSeconds = typeof powerMonitor.getSystemIdleTime === 'function' ? powerMonitor.getSystemIdleTime() : 0;
        if (state === 'locked') {
          skip('屏幕已锁定', conf);
          schedule(conf);
          return;
        }
        if (state === 'idle' || idleSeconds > threshold) {
          skip('主人离开超过 ' + threshold + ' 秒', conf);
          schedule(conf);
          return;
        }
      }

      // 睡觉不看屏幕：先问宿主 /state 的 pets.<id>.sleep 叶子，睡着就整轮跳过，连截屏都不做。
      // 查不到状态同样跳过（宁可这次不看）；宿主 /glance 侧还会再校验一次，防「刚查完就睡」的竞态。
      let state = null;
      try {
        const stateResp = await hostRequest('GET', petRoute + '/state');
        state = stateResp && stateResp.status >= 200 && stateResp.status < 300 ? JSON.parse(stateResp.body || 'null') : null;
      } catch {
        state = null;
      }
      const sleepLeaf = state && state.pets && state.pets[petId] ? state.pets[petId].sleep : null;
      if (state === null) {
        skip('查不到桌宠状态', conf);
        schedule(conf);
        return;
      }
      if (sleepLeaf && sleepLeaf.data && sleepLeaf.data.sleeping === true) {
        skip('桌宠正在睡觉', conf);
        schedule(conf);
        return;
      }

      const display = screen.getDisplayMatching(win.getBounds());
      const scale = display.scaleFactor || 1;
      const thumbSize = {
        width: Math.max(1, Math.min(4096, Math.round(display.size.width * scale))),
        height: Math.max(1, Math.min(4096, Math.round(display.size.height * scale))),
      };
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: thumbSize });
      const source =
        sources.find((item) => String(item.display_id) === String(display.id)) ?? sources[0];
      if (!source || source.thumbnail.isEmpty()) {
        skip('没截到画面', conf);
        schedule(conf);
        return;
      }
      const shot = encodeShot(source.thumbnail, conf.capture);
      if (conf.auto.skipWhenUnchanged && shot.hash === lastHash) {
        skip('画面和上次一样', conf);
        schedule(conf);
        return;
      }

      const url =
        petRoute +
        '/glance?pet=' +
        encodeURIComponent(petId) +
        '&surface=desktop&trigger=auto';
      const response = await hostRequest(
        'POST',
        url,
        JSON.stringify({ attachment: { mediaType: 'image/jpeg', data: shot.data } }),
      );
      let body = null;
      try {
        body = JSON.parse(response && response.body ? response.body : 'null');
      } catch {
        body = null;
      }
      const httpOk = response && response.status >= 200 && response.status < 300;
      if (httpOk && body && body.ok !== false) {
        lastHash = shot.hash;
        lastSkipKey = '';
        const kb = Math.round(shot.bytes / 1024);
        if (body.skipped === true) {
          log('info', `宠物 ${petId} 看了一眼（${shot.width}×${shot.height}，${kb}KB）→ SKIP，保持安静`);
        } else {
          log('info', `宠物 ${petId} 看了一眼（${shot.width}×${shot.height}，${kb}KB）→ 说了 ${String(body.text || '').length} 字`);
        }
      } else if (httpOk && body && body.reason === 'sleeping') {
        skip('桌宠正在睡觉', conf);
      } else {
        const reason = body ? String(body.message || body.reason || '未知错误') : 'HTTP ' + (response && response.status);
        lastSkipKey = '';
        log('warn', `宠物 ${petId} 看屏幕失败：${reason}`);
      }
    } catch (error) {
      lastSkipKey = '';
      log('warn', '看屏幕异常：' + String(error && error.message ? error.message : error));
    }
    schedule(readConfig());
  }

  schedule(readConfig());
  log('info', '自动看屏幕已启用（配置：' + CONFIG_PATH + '）');
  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

module.exports = { startScreenWatch, CONFIG_PATH, DEFAULTS, readConfig, inQuietHours, parseHM };
