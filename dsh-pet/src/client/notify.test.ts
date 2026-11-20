/**
 * 通知引擎的单元测试：会话名注入、「前台要不要提醒」这条判定，以及同一会话的通知替换。
 *
 * 会话名那组：四种取不到的情形都必须退成 undefined，交给 shared 侧回落固定文案；
 * 抛错也要在这里收住，否则一条取名失败会把弹窗本身带下水。
 * 提醒那组钉住 #357 的四组合：聚焦 / 失焦 × 开关开 / 关。系统通知与工作状态播报共用这条判定。
 * 替换那组用假 Notification 走真实入口：同会话只留最新一条，不同会话与无 sessionId 的帧互不干扰。
 */
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { notifyFromFrame, sessionTitleFrom, shouldRemind, type SessionNavigator } from './notify.ts';

/** 只实现命名能力的替身；跳转不参与本测试。 */
const namedBy = (title: string): SessionNavigator => ({ openSession: () => {}, sessionTitle: () => title });

describe('sessionTitleFrom', () => {
  test('服务给出了名字时原样返回', () => {
    assert.equal(sessionTitleFrom(namedBy('修复通知标题'), 's1'), '修复通知标题');
  });

  test('帧没带 sessionId 时返回 undefined，不拿空 id 去查', () => {
    assert.equal(sessionTitleFrom(namedBy('任何名字'), undefined), undefined);
  });

  test('没有注入器（旧版宿主）时返回 undefined', () => {
    assert.equal(sessionTitleFrom(undefined, 's1'), undefined);
  });

  test('服务没有命名能力时返回 undefined', () => {
    assert.equal(sessionTitleFrom({ openSession: () => {} }, 's1'), undefined);
  });

  test('服务抛错时收住，不波及弹窗', () => {
    const navigator: SessionNavigator = {
      openSession: () => {},
      sessionTitle: () => {
        throw new Error('会话列表还没加载');
      },
    };
    assert.equal(sessionTitleFrom(navigator, 's1'), undefined);
  });
});

describe('shouldRemind —— 前台聚焦时要不要提醒', () => {
  test('开关关闭 + 页面活跃 → 不提醒（维持原行为）', () => {
    assert.equal(shouldRemind(false, true), false);
  });

  test('开关关闭 + 页面不活跃 → 提醒', () => {
    assert.equal(shouldRemind(false, false), true);
  });

  test('开关打开 + 页面活跃 → 照常提醒', () => {
    assert.equal(shouldRemind(true, true), true);
  });

  test('开关打开 + 页面不活跃 → 照常提醒', () => {
    assert.equal(shouldRemind(true, false), true);
  });
});

/** 假 Notification：记录实例与 close 调用，验证同会话替换与 tag。 */
class FakeNotification {
  static permission = 'granted';
  static instances: FakeNotification[] = [];

  readonly title: string;
  readonly options: NotificationOptions;
  closed = false;
  onclick: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(title: string, options: NotificationOptions = {}) {
    this.title = title;
    this.options = options;
    FakeNotification.instances.push(this);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.onclose?.();
  }
}

const originalNotification = Reflect.get(globalThis, 'Notification');

/** 装一个假的 Notification，返回本测试的实例列表。 */
function installFake(): FakeNotification[] {
  FakeNotification.instances = [];
  Object.defineProperty(globalThis, 'Notification', {
    value: FakeNotification,
    configurable: true,
    writable: true,
  });
  return FakeNotification.instances;
}

afterEach(() => {
  if (originalNotification === undefined) Reflect.deleteProperty(globalThis, 'Notification');
  else
    Object.defineProperty(globalThis, 'Notification', {
      value: originalNotification,
      configurable: true,
      writable: true,
    });
});

/** 完成帧：文案是什么不影响替换逻辑，给一句能通过清洗的正文即可。 */
const doneFrame = (sessionId?: string) => ({
  type: 'session/event',
  sessionId,
  event: { type: 'turn/end', data: { reason: { kind: 'completed' }, text: '改完了。' } },
});

describe('notifyFromFrame —— 同一会话只保留最新一条', () => {
  test('同会话第二条关闭第一条，两条 tag 相同', () => {
    const list = installFake();
    notifyFromFrame(doneFrame('session-a'));
    notifyFromFrame(doneFrame('session-a'));

    assert.equal(list.length, 2);
    assert.equal(list[0].closed, true);
    assert.equal(list[1].closed, false);
    assert.equal(typeof list[0].options.tag, 'string');
    assert.equal(list[1].options.tag, list[0].options.tag);
  });

  test('不同会话互不关闭', () => {
    const list = installFake();
    notifyFromFrame(doneFrame('session-a'));
    notifyFromFrame(doneFrame('session-b'));

    assert.equal(list[0].closed, false);
    assert.equal(list[1].closed, false);
    assert.notEqual(list[0].options.tag, list[1].options.tag);
  });

  test('同会话换事件类型也替换（完成 → 审批）', () => {
    const list = installFake();
    notifyFromFrame(doneFrame('session-a'));
    notifyFromFrame({
      type: 'approval/requested',
      sessionId: 'session-a',
      toolName: 'bash',
      reason: '要写 /tmp',
    });

    assert.equal(list[0].closed, true);
    assert.equal(list[1].closed, false);
    assert.equal(list[1].options.tag, list[0].options.tag);
  });

  test('没有 sessionId 的帧不设 tag，也不关闭已有通知', () => {
    const list = installFake();
    notifyFromFrame(doneFrame('session-a'));
    notifyFromFrame({ type: 'host/agent-error', message: '进程崩了' });

    assert.equal(list[0].closed, false);
    assert.equal(list[1].options.tag, undefined);
  });

  test('空 sessionId 按没有处理', () => {
    const list = installFake();
    notifyFromFrame(doneFrame('session-a'));
    notifyFromFrame(doneFrame(''));

    assert.equal(list[0].closed, false);
    assert.equal(list[1].options.tag, undefined);
  });

  test('旧横幅的 close 迟到时不删除新横幅的记录', () => {
    const list = installFake();
    notifyFromFrame(doneFrame('session-a'));

    // 真实浏览器的 close 事件是异步的：先摘掉旧条的处理函数，等新条入 Map 后再手动触发。
    const lateClose = list[0].onclose;
    list[0].onclose = null;
    notifyFromFrame(doneFrame('session-a'));
    lateClose?.();

    // 迟到事件若删掉了第二条的记录，第三条就不会关闭它。
    notifyFromFrame(doneFrame('session-a'));

    assert.equal(list.length, 3);
    assert.equal(list[1].closed, true);
    assert.equal(list[2].closed, false);
  });
});
