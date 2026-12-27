/**
 * 「指定位置」选点层的契约测试：用最小 DOM 替身验证左键发请求、右键只取消、
 * 坐标换算与错误提示；不依赖真实浏览器或第三方 DOM 库。
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  mountPositionPicker,
  pickPositionPoint,
  sendPickPosition,
  type PickPositionFetcher,
} from './position-picker.ts';

interface Listener {
  (event: unknown): void;
}

interface FakeElement {
  className: string;
  textContent: string;
  style: Record<string, string>;
  attrs: Record<string, string>;
  children: FakeElement[];
  listeners: Map<string, Listener[]>;
  removed: boolean;
  appendChild(child: FakeElement): FakeElement;
  setAttribute(name: string, value: string): void;
  addEventListener(type: string, listener: Listener): void;
  removeEventListener(type: string, listener: Listener): void;
  remove(): void;
  fire(type: string, event: unknown): void;
}

function fakeElement(tag: string): FakeElement {
  const el: FakeElement = {
    className: '',
    textContent: '',
    style: {},
    attrs: {},
    children: [],
    listeners: new Map(),
    removed: false,
    appendChild(child) {
      el.children.push(child);
      return child;
    },
    setAttribute(name, value) {
      el.attrs[name] = value;
    },
    addEventListener(type, listener) {
      const list = el.listeners.get(type) ?? [];
      list.push(listener);
      el.listeners.set(type, list);
    },
    removeEventListener(type, listener) {
      const list = (el.listeners.get(type) ?? []).filter((item) => item !== listener);
      el.listeners.set(type, list);
    },
    remove() {
      el.removed = true;
    },
    fire(type, event) {
      for (const listener of [...(el.listeners.get(type) ?? [])]) listener(event);
    },
  };
  el.attrs.tag = tag;
  return el;
}

function response(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

function makeEnv() {
  const appended: FakeElement[] = [];
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const doc = {
    createElement: (tag: string) => fakeElement(tag),
    body: {
      appendChild(el: FakeElement) {
        appended.push(el);
        return el;
      },
    },
  } as unknown as Document;
  const win = {
    innerWidth: 1000,
    innerHeight: 500,
    setTimeout(fn: () => void, ms: number) {
      timers.push({ fn, ms });
      return timers.length;
    },
  } as unknown as Window;
  return { appended, timers, doc, win };
}

/** 装一次点击事件的最小字段。 */
function click(button: number, clientX: number, clientY: number) {
  const flags = { prevented: false, stopped: false };
  return {
    button,
    clientX,
    clientY,
    preventDefault() {
      flags.prevented = true;
    },
    stopPropagation() {
      flags.stopped = true;
    },
    flags,
  };
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('pickPositionPoint —— 视口像素 → 宠物中心归一化坐标', () => {
  test('按视口宽高换算并夹到 0~1', () => {
    assert.deepEqual(pickPositionPoint(250, 125, 1000, 500), { x: 0.25, y: 0.25 });
    assert.deepEqual(pickPositionPoint(-10, 900, 1000, 500), { x: 0, y: 1 });
  });
});

describe('sendPickPosition —— 调用已优化的 /position', () => {
  test('POST line + random，pet 与 surface=web 编码进查询串', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetcher: PickPositionFetcher = async (url, init) => {
      calls.push({ url, init });
      return response(200, { ok: true });
    };
    assert.deepEqual(await sendPickPosition('宠物 A', { x: 0.25, y: 0.75 }, fetcher), { ok: true });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, '/dsh-pet-7340/position?pet=' + encodeURIComponent('宠物 A') + '&surface=web');
    assert.equal(calls[0]?.init?.method, 'POST');
    assert.equal(
      calls[0]?.init?.headers && JSON.stringify(calls[0].init.headers),
      JSON.stringify({ 'content-type': 'application/json' }),
    );
    assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), { x: 0.25, y: 0.75, mode: 'line', anim: 'random' });
  });

  test('宿主业务失败返回 message；网络错误也变成失败结果', async () => {
    const denied = await sendPickPosition('main', { x: 0.5, y: 0.5 }, async () =>
      response(200, { ok: false, reason: 'lock-required', message: '这只桌宠正被占用' }),
    );
    assert.deepEqual(denied, { ok: false, message: '这只桌宠正被占用' });
    const broken = await sendPickPosition('main', { x: 0.5, y: 0.5 }, async () => Promise.reject(new Error('断网')));
    assert.deepEqual(broken, { ok: false, message: '断网' });
  });
});

describe('mountPositionPicker —— 选点层交互', () => {
  test('只用光标样式，不创建额外可见组件；右键取消不发请求', () => {
    const env = makeEnv();
    const closes: number[] = [];
    let posted = 0;
    const picker = mountPositionPicker({
      petId: 'main',
      doc: env.doc,
      win: env.win,
      onClose: () => closes.push(1),
      fetcher: async () => {
        posted += 1;
        return response(200, { ok: true });
      },
    });
    const root = env.appended[0]!;
    assert.equal(root.className, 'dsh-pet-pick');
    assert.equal(root.children.length, 0, '选点层本身不创建任何可见组件');
    assert.equal(root.listeners.has('pointermove'), false, '没有鼠标跟随元素就不必监听 pointermove');

    const right = click(2, 500, 300);
    root.fire('contextmenu', right);
    assert.equal(right.flags.prevented, true);
    assert.equal(right.flags.stopped, true);
    assert.equal(root.removed, true);
    assert.equal(closes.length, 1);
    assert.equal(posted, 0);
    picker.close();
    assert.equal(closes.length, 1, '重复 close 不重复通知');
    assert.equal(picker.el, root);
  });

  test('左键按点击处换算目标、关闭选点层并发送一次请求', async () => {
    const env = makeEnv();
    const posted: Array<{ url: string; init?: RequestInit }> = [];
    const closes: number[] = [];
    mountPositionPicker({
      petId: 'main',
      doc: env.doc,
      win: env.win,
      onClose: () => closes.push(1),
      fetcher: async (url, init) => {
        posted.push({ url, init });
        return response(200, { ok: true });
      },
    });
    const root = env.appended[0]!;
    const left = click(0, 250, 125);
    root.fire('click', left);
    assert.equal(left.flags.prevented, true);
    assert.equal(left.flags.stopped, true);
    assert.equal(root.removed, true);
    assert.equal(closes.length, 1);
    await flush();
    assert.equal(posted.length, 1);
    assert.deepEqual(JSON.parse(String(posted[0]?.init?.body)), {
      x: 0.25,
      y: 0.25,
      mode: 'line',
      anim: 'random',
    });
  });

  test('请求失败显示短暂错误提示并回调 onError', async () => {
    const env = makeEnv();
    const errors: string[] = [];
    mountPositionPicker({
      petId: 'main',
      doc: env.doc,
      win: env.win,
      onError: (message) => errors.push(message),
      fetcher: async () => response(200, { ok: false, reason: 'bad-request', message: '没有可用的移动动画' }),
    });
    env.appended[0]!.fire('click', click(0, 500, 250));
    await flush();
    assert.deepEqual(errors, ['没有可用的移动动画']);
    const toast = env.appended.find((el) => el.className === 'dsh-pet-pick-toast');
    assert.ok(toast);
    assert.equal(toast.textContent, '指定位置失败：没有可用的移动动画');
    assert.equal(env.timers[0]?.ms, 3200);
    env.timers[0]?.fn();
    assert.equal(toast.removed, true);
  });
});
