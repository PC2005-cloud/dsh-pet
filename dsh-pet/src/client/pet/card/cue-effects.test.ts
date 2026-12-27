/**
 * 位置指令接线测试：用最小 React hook 替身驱动 createCueEffects，
 * 钉住新的运动装配入口被调用且只消费一次；不启动 DOM 或真实 React。
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type * as ReactNS from 'react';
import type { CardHub } from './hub.ts';
import type { PetCardProps } from './props.ts';
import { createCueEffects, type CueEffectsRuntime } from './cue-effects.ts';
import type { PositionCue } from '../../../shared/state.ts';

/** 造持久 ref 与可手动触发 effect 的 hook 运行时。 */
function makeRuntime(): { render(hub: CardHub, props: PetCardProps): ReactNS.EffectCallback | undefined } {
  const refs: Array<{ current: unknown }> = [];
  let cursor = 0;
  let pendingEffect: ReactNS.EffectCallback | undefined;
  const runtime: CueEffectsRuntime = {
    useEffect(effect) {
      pendingEffect = effect;
    },
    useRef<T>(initial: T): ReactNS.MutableRefObject<T> {
      const index = cursor++;
      if (refs[index] === undefined) refs[index] = { current: initial };
      return refs[index] as ReactNS.MutableRefObject<T>;
    },
  };
  const cueEffectsHook = createCueEffects(runtime);
  return {
    render(hub, props) {
      cursor = 0;
      pendingEffect = undefined;
      cueEffectsHook(hub, props);
      const effect = pendingEffect;
      pendingEffect = undefined;
      return effect;
    },
  };
}

describe('createCueEffects —— 位置指令统一入口', () => {
  test('计数器变化调用 applyPosition 并保留 anim；同 seq 不重复执行', () => {
    const { render } = makeRuntime();
    const calls: PositionCue[] = [];
    const hub = {
      cfg: () => ({ id: 'main', balanceEnabled: false }),
      card: {},
      applyPosition: (cue: PositionCue) => calls.push(cue),
    } as unknown as CardHub;
    const base = {
      balanceManual: false,
      balanceNoticeTick: 0,
      balanceTick: 0,
      envTick: 0,
      animCueTick: 0,
      posCueTick: 0,
      sayTick: 0,
      throwCueTick: 0,
      workStatus: null,
      workStatusTick: 0,
    } as unknown as PetCardProps;
    const idle = render(hub, base);
    idle?.();
    assert.equal(calls.length, 0);

    const cue: PositionCue & { seq: number } = {
      x: 0.5,
      y: 0.35,
      mode: 'line',
      duration: 0,
      anim: '螃蟹走路',
      seq: 1,
    };
    const active = render(hub, { ...base, posCue: cue, posCueTick: 1 });
    assert.ok(active);
    active();
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], cue);
    active();
    assert.equal(calls.length, 1, '同一个 seq 再跑 effect 不得重复下发');
  });
});
