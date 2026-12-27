/**
 * 桌面渲染端「指定位置」接线测试：菜单动作启动选点、结果复用 /position、取消不发请求，
 * 以及选点期间随机链不调用 tryMove。脚本在 vm 中执行，只加载对应原型方法，不启动 Electron。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const readHelper = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

type RecordedPost = { url: string; body: unknown };

/** 装载 sprite/menu.js，造一个带最小上下文的桌宠实例。 */
function setupMenu() {
  const calls: string[] = [];
  const posted: RecordedPost[] = [];
  class PetSprite {}
  const context = {
    PetSprite,
    BASE: 'http://127.0.0.1:3080/dsh-pet-7340',
    window: { petBridge: { startPickPosition: () => calls.push('startPick') } },
    S: {
      postAction: (url: string, body?: unknown) => {
        posted.push({ url, body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)) });
        return Promise.resolve(true);
      },
    },
    console,
  };
  vm.runInNewContext(readHelper('../../runtime/electron-helper/sprite/menu.js'), context);
  type Sprite = {
    sleeping: boolean;
    frozen: boolean;
    positionPickPending: boolean;
    pet: { id: string; fixedEnabled: boolean };
    closeMenu: () => void;
    stopMove: () => void;
  };
  const sprite = Object.assign(Object.create(PetSprite.prototype) as Sprite, {
    sleeping: false,
    frozen: false,
    positionPickPending: false,
    pet: { id: 'main', fixedEnabled: false },
    closeMenu: () => calls.push('closeMenu'),
    stopMove: () => calls.push('stopMove'),
  });
  const proto = PetSprite.prototype as unknown as Record<string, (this: unknown, ...args: unknown[]) => unknown>;
  return { proto, sprite, calls, posted };
}

test('菜单点「指定位置」关闭菜单、停走位并向主进程发起选点，等待期间不重复发起', () => {
  const { proto, sprite, calls } = setupMenu();
  proto.onMenuAction.call(sprite, { action: 'pick-position' });
  assert.deepEqual(calls, ['closeMenu', 'stopMove', 'startPick']);
  assert.equal(sprite.positionPickPending, true);

  proto.onMenuAction.call(sprite, { action: 'pick-position' });
  assert.equal(calls.filter((entry) => entry === 'startPick').length, 1, '等待选点期间再次点击不得叠开第二个选点窗');
});

test('选点成功后按桌面 surface 调 /position，参数固定为 line + random；取消不发请求', async () => {
  const { proto, sprite, posted } = setupMenu();
  proto.onMenuAction.call(sprite, { action: 'pick-position' });
  proto.finishPickPosition.call(sprite, { x: 0.25, y: 0.75 });
  assert.equal(sprite.positionPickPending, false);
  await Promise.resolve();
  assert.deepEqual(posted, [
    {
      url: 'http://127.0.0.1:3080/dsh-pet-7340/position?pet=main&surface=desktop',
      body: { x: 0.25, y: 0.75, mode: 'line', anim: 'random' },
    },
  ]);

  posted.length = 0;
  proto.onMenuAction.call(sprite, { action: 'pick-position' });
  proto.finishPickPosition.call(sprite, null);
  await Promise.resolve();
  assert.equal(sprite.positionPickPending, false, '取消时也必须清掉选点态');
  assert.deepEqual(posted, [], '取消不得触发移动请求');

  proto.finishPickPosition.call(sprite, { x: 0.5, y: 0.5 });
  await Promise.resolve();
  assert.deepEqual(posted, [], '未处于选点态时迟到的结果不得触发移动');
});

test('选点等待期间随机链掷到 move 也不试走位，结束后恢复', () => {
  const calls: string[] = [];
  class PetSprite {}
  vm.runInNewContext(readHelper('../../runtime/electron-helper/sprite/playback.js'), {
    PetSprite,
    S: {
      rollKind: () => 'move',
      pickCategoryAction: () => ({ id: 'idle', name: '原地动作' }),
    },
    console,
  });
  type Sprite = {
    frozen: boolean;
    sleeping: boolean;
    stopMove: () => void;
    animations: { idle: string[]; turn: string[]; categories: never[] };
    weights: { idle: number; turn: number; move: number };
    pet: { fixedEnabled: boolean };
    anim: string;
    facing: string;
    positionPickPending: boolean;
    tryMove: () => string;
    playOnce: (name: string) => void;
  };
  const sprite = Object.assign(Object.create(PetSprite.prototype) as Sprite, {
    frozen: false,
    sleeping: false,
    stopMove: () => calls.push('stopMove'),
    animations: { idle: ['待机'], turn: ['转向'], categories: [] },
    weights: { idle: 0, turn: 0, move: 100 },
    pet: { fixedEnabled: false },
    anim: '待机',
    facing: 'left',
    positionPickPending: true,
    tryMove: () => {
      calls.push('tryMove');
      return '走路';
    },
    playOnce: (name: string) => calls.push('play:' + name),
  });

  const proto = PetSprite.prototype as unknown as { playIdle: (this: unknown) => void };
  proto.playIdle.call(sprite);
  assert.deepEqual(calls, ['stopMove', 'play:原地动作']);

  calls.length = 0;
  sprite.positionPickPending = false;
  proto.playIdle.call(sprite);
  assert.deepEqual(calls, ['stopMove', 'tryMove', 'play:走路']);
});

test('桌面悬停按 G 启动指定位置选点，指针不在宠物上时不触发', () => {
  const calls: string[] = [];
  class PetSprite {}
  vm.runInNewContext(readHelper('../../runtime/electron-helper/sprite/input.js'), {
    PetSprite,
    S: {
      displayOfHotkey: () => undefined,
      isChatHotkey: () => false,
      isCaptureHotkey: () => false,
      isTodoHotkey: () => false,
      isNoteHotkey: () => false,
      isPickPositionHotkey: (e: { key: string }) => e.key.toLowerCase() === 'g',
      isSleepHotkey: () => false,
    },
    console,
  });
  type Sprite = {
    hearHold: { onKeyDown: () => boolean };
    hoverBody: boolean;
    beginPickPosition: () => void;
  };
  const sprite = Object.assign(Object.create(PetSprite.prototype) as Sprite, {
    hearHold: { onKeyDown: () => false },
    hoverBody: true,
    beginPickPosition: () => calls.push('pick'),
  });
  const proto = PetSprite.prototype as unknown as { onHotkey: (this: unknown, e: unknown) => void };
  let prevented = false;
  proto.onHotkey.call(sprite, {
    key: 'g',
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.deepEqual(calls, ['pick']);

  calls.length = 0;
  prevented = false;
  sprite.hoverBody = false;
  proto.onHotkey.call(sprite, {
    key: 'g',
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.equal(prevented, false);
  assert.deepEqual(calls, []);
});
