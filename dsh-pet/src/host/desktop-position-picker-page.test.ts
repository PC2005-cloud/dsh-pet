/**
 * 桌面「指定位置」选点页的交互契约：左键回传归一化坐标，右键只取消，一次结束后的后续操作全部忽略。
 * 页面脚本在 vm 中执行，不启动浏览器。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const pageCode = readFileSync(
  fileURLToPath(new URL('../../runtime/electron-helper/position-picker-page.js', import.meta.url)),
  'utf8',
);

type FakeEvent = {
  button: number;
  clientX: number;
  clientY: number;
  defaultPrevented: boolean;
  propagationStopped: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
};

/** 造一个事件替身，缺省是左键。 */
function makeEvent(partial: Partial<Pick<FakeEvent, 'button' | 'clientX' | 'clientY'>> = {}): FakeEvent {
  const event: FakeEvent = {
    button: 0,
    clientX: 0,
    clientY: 0,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault: () => {
      event.defaultPrevented = true;
    },
    stopPropagation: () => {
      event.propagationStopped = true;
    },
    ...partial,
  };
  return event;
}

/** 在 vm 中装载选点页，返回按钮事件触发器和页面调用记录。 */
function setup(width = 1000, height = 500) {
  const reports: unknown[] = [];
  let cancels = 0;
  const listeners = new Map<string, Array<(event: FakeEvent) => void>>();
  const window = {
    innerWidth: width,
    innerHeight: height,
    addEventListener(type: string, listener: (event: FakeEvent) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    petBridge: {
      reportPickPosition: (point: { x: number; y: number }) => reports.push({ x: Number(point.x), y: Number(point.y) }),
      cancelPickPosition: () => {
        cancels += 1;
      },
    },
  };
  vm.runInNewContext(pageCode, { window });
  const fire = (type: string, event: FakeEvent): void => {
    for (const listener of listeners.get(type) ?? []) listener(event);
  };
  return { reports, cancels: () => cancels, fire };
}

test('左键按视口比例回传坐标，重复点击不再发送', () => {
  const page = setup();
  const click = makeEvent({ clientX: 250, clientY: 375 });

  page.fire('click', click);

  assert.deepEqual(page.reports, [{ x: 0.25, y: 0.75 }]);
  assert.equal(click.defaultPrevented, true);
  assert.equal(click.propagationStopped, true);

  page.fire('click', makeEvent({ clientX: 900, clientY: 100 }));
  page.fire('contextmenu', makeEvent({ button: 2 }));
  assert.deepEqual(page.reports, [{ x: 0.25, y: 0.75 }], '一次选点只允许一个结果');
  assert.equal(page.cancels(), 0);
});

test('越界坐标夹到 0~1，四角可点到', () => {
  for (const [clientX, clientY, expected] of [
    [-50, -20, { x: 0, y: 0 }],
    [1500, 900, { x: 1, y: 1 }],
    [0, 500, { x: 0, y: 1 }],
    [1000, 0, { x: 1, y: 0 }],
  ] as Array<[number, number, { x: number; y: number }]>) {
    const page = setup();
    page.fire('click', makeEvent({ clientX, clientY }));
    assert.deepEqual(page.reports, [expected]);
  }
});

test('右键只取消，不再触发新的左键结果；阻止默认菜单与冒泡', () => {
  const page = setup();
  const right = makeEvent({ button: 2, clientX: 100, clientY: 100 });

  page.fire('contextmenu', right);

  assert.equal(page.cancels(), 1);
  assert.deepEqual(page.reports, []);
  assert.equal(right.defaultPrevented, true);
  assert.equal(right.propagationStopped, true);

  page.fire('click', makeEvent({ clientX: 200, clientY: 200 }));
  page.fire('contextmenu', makeEvent({ button: 2 }));
  assert.deepEqual(page.reports, [], '取消后页面已结束，不得再发送坐标');
  assert.equal(page.cancels(), 1, '取消后重复右键不得再发一次');
});

test('非左键 click 被忽略，之后左键仍能完成', () => {
  const page = setup();
  page.fire('click', makeEvent({ button: 2, clientX: 100, clientY: 100 }));
  assert.deepEqual(page.reports, []);
  page.fire('click', makeEvent({ clientX: 500, clientY: 250 }));
  assert.deepEqual(page.reports, [{ x: 0.5, y: 0.5 }]);
});

test('尺寸缺失时退化为中心点，不发送 NaN', () => {
  const page = setup(0, 0);
  page.fire('click', makeEvent({ clientX: 10, clientY: 20 }));
  assert.deepEqual(page.reports, [{ x: 0.5, y: 0.5 }]);
});

test('选点页透明且没有绘制任何可见元素', () => {
  const html = readFileSync(
    fileURLToPath(new URL('../../runtime/electron-helper/position-picker.html', import.meta.url)),
    'utf8',
  );
  assert.match(html, /cursor:\s*crosshair/);
  assert.match(html, /background:\s*transparent/);
  assert.doesNotMatch(html, /<(div|span|canvas|svg|img|p|h[1-6]|button)\b/i, '只允许十字准星，不得出现蒙层或提示元素');
});
