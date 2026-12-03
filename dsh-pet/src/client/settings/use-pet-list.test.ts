/**
 * 种类归纳（petKinds）与宠物列表状态的契约测试。
 *
 * 三条契约：
 *   1. 按首次出现顺序去重，并统计每种有多少只实例（标签上的括注）；
 *   2. 没有 `assetRoot` 的实例算 main —— 老数据 / 容器拍平缺字段时不能凭空造出一个种类；
 *   3. 删除实例后仍留在当前种类：选中项跨到别的种类会让种类条与下方表单错位。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { mainPetsOf, petKinds, usePetList } from './use-pet-list.ts';
import { petBridge } from './bridge.ts';
import type { Pet } from '../../shared/types.ts';

/** 一只最小实例；`assetRoot` 省略时模拟「没打标的实例」。 */
const pet = (id: string, assetRoot?: string): Pet => ({
  id,
  name: id,
  size: 300,
  balanceEnabled: false,
  whisperEnabled: false,
  workStatusEnabled: false,
  fixedEnabled: false,
  display: 'web',
  position: { corner: 'top-right', marginX: 0, marginY: 0 },
  ...(assetRoot === undefined ? {} : { assetRoot }),
});

describe('petKinds —— 实例列表 → 种类条', () => {
  test('按首次出现顺序去重，并统计每种的实例数', () => {
    assert.deepEqual(petKinds([pet('m1', 'main'), pet('d1', 'daily'), pet('d2', 'daily'), pet('f1', 'festival')]), [
      { entry: 'main', kind: 'main', count: 1 },
      { entry: 'daily', kind: 'pack', count: 2 },
      { entry: 'festival', kind: 'pack', count: 1 },
    ]);
  });

  test('没有 assetRoot 的实例归到 main', () => {
    assert.deepEqual(petKinds([pet('x1')]), [{ entry: 'main', kind: 'main', count: 1 }]);
  });

  test('空列表：没有种类', () => {
    assert.deepEqual(petKinds([]), []);
  });
});

describe('mainPetsOf —— PUT /config 的提交内容', () => {
  test('只留 main 层实例：pack 实例不得进用户主配置', () => {
    const pets = [pet('m1', 'main'), pet('d1', 'daily'), pet('f1', 'festival'), pet('x1')];
    assert.deepEqual(
      mainPetsOf(pets).map((item) => item.id),
      ['m1', 'x1'],
      '没有 assetRoot 的老实例算 main，pack 实例必须排除',
    );
  });
});

/**
 * 在给定列表上跑一段用例：换入 `petBridge.current` 供 `usePetList` 取初值，结束后还原。
 *
 * 极简 hook 运行时：状态按调用槽位保存，每次 `render()` 重跑一遍 hook 取最新视图；
 * 只实现用到的三个 hook，不对齐 React 的批处理与依赖比较。
 * @param initial - 本次用例的初始列表，相当于容器拍平的成品。
 * @param body - 用 `render()` 取最新视图后执行断言。
 */
function harness(initial: readonly Pet[], body: (render: () => ReturnType<typeof usePetList>) => void): void {
  const saved = petBridge.current;
  petBridge.current = initial.map((item) => ({ ...item, position: { ...item.position } }));
  const states: unknown[] = [];
  const refs: { current: unknown }[] = [];
  let cursor = 0;
  const rt = {
    useState<T>(init: T): [T, (next: T | ((prev: T) => T)) => void] {
      const slot = cursor++;
      if (!(slot in states)) states[slot] = init;
      return [
        states[slot] as T,
        (next) => {
          states[slot] = typeof next === 'function' ? (next as (prev: T) => T)(states[slot] as T) : next;
        },
      ];
    },
    useRef<T>(init: T): { current: T } {
      const slot = cursor++;
      if (!(slot in refs)) refs[slot] = { current: init };
      return refs[slot] as { current: T };
    },
    useCallback<T>(fn: T): T {
      return fn;
    },
  };
  try {
    body(() => {
      cursor = 0;
      return usePetList(rt as never, () => {});
    });
  } finally {
    petBridge.current = saved;
  }
}

describe('usePetList —— 删除后的选中项', () => {
  test('删除角色包实例：选中同种类剩余实例，不跨到内置条目', () => {
    harness([pet('m1', 'main'), pet('d1', 'daily'), pet('d2', 'daily')], (render) => {
      let list = render();
      list.selectKind('daily');
      list = render();
      assert.equal(list.selId, 'd1', '切到角色包后应选中它的第一只');

      list.remove();
      list = render();
      assert.equal(list.kind, 'daily', '删除不应切走种类标签');
      assert.equal(list.selId, 'd2', '应选中同一角色包里剩下的那只');
      assert.equal(list.pets.find((item) => item.id === list.selId)?.assetRoot, 'daily', '选中项仍属于角色包');
    });
  });
});
