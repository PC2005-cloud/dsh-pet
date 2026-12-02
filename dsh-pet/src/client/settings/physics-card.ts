/**
 * 物理卡（全局）：重力、弹性、地面摩擦、抛掷力度，以及顶部反弹 / 宠物互撞 / 拖拽弹簧跟手 / 撞击动画 / 飞行倾斜几个开关。
 * 标题行右侧带「恢复默认」：取内置默认值回填本卡字段并立即保存，不动「移动端效果」卡里的震动与体感开关。
 * 其余控件只改本地状态，随「保存」整包写入；浏览器保存后即时生效，桌面端由保存触发的 Helper 重启重读——
 * physics 在 sprite 构造时只读一次，所以平时这里不写盘。
 * 碰撞震动与两个体感开关依赖手机硬件，放在「移动端效果」卡里。
 * @module dsh-pet/src/client/settings/physics-card
 */
import type { FunctionComponent } from 'react';
import type { PhysicsParams } from '../../shared/types.ts';
import type { SettingsRuntime } from './runtime.ts';
import { makeUiKit, numberInputProps } from './ui.ts';

/** 物理卡的输入。 */
export interface PhysicsCardProps {
  /** 保存中或配置未就绪时禁用全部控件。 */
  busy: boolean;
  /** 当前物理参数。 */
  physics: PhysicsParams;
  /** 内置默认物理参数；读不到默认值时不给「恢复默认」按钮。 */
  defaults: PhysicsParams | null;
  /** 恢复默认：只带本卡字段；外壳先弹确认，确认后才填表并保存。 */
  onReset: (patch: Partial<PhysicsParams>) => void;
  /** 改物理参数的若干字段。 */
  onChange: (patch: Partial<PhysicsParams>) => void;
}

/**
 * 本卡管辖的 physics 字段：恢复默认只回写这些。
 * 同一段里还有碰撞震动 / 倾斜控制重力 / 摇一摇抛出，它们显示在「移动端效果」卡，不归这里管。
 *
 * @param from - 内置默认物理参数。
 * @returns 只含本卡字段的补丁；三个开关缺键按开，避免把 `undefined` 盖到现有值上。
 */
function cardDefaults(from: PhysicsParams): Partial<PhysicsParams> {
  return {
    gravity: from.gravity,
    restitution: from.restitution,
    groundFriction: from.groundFriction,
    throwPower: from.throwPower,
    ceilingBounce: from.ceilingBounce,
    petCollision: from.petCollision,
    dragSpring: from.dragSpring ?? true,
    impactAnimEnabled: from.impactAnimEnabled ?? true,
    flightTilt: from.flightTilt ?? true,
  };
}

/**
 * 造物理卡。
 *
 * @param rt - 注入的 react 能力与翻译函数。
 * @returns 卡片组件。
 */
export function makePhysicsCard(rt: SettingsRuntime): FunctionComponent<PhysicsCardProps> {
  const { h, t } = rt;
  const { cardHead, field, resetButton, toggleCell } = makeUiKit({ h, t });

  return function PhysicsCard(props: PhysicsCardProps) {
    const { busy, physics } = props;
    const defaults = props.defaults;

    /** 物理参数的一格：标签与问号在上、数字输入在下。 */
    const physField = (key: 'gravity' | 'restitution' | 'groundFriction' | 'throwPower', step: string, min: string) =>
      field(
        t('physics.' + key),
        h(
          'input',
          numberInputProps(physics[key], (v) => props.onChange({ [key]: v }), { step, min, disabled: busy }),
        ),
        t('physics.' + key + 'Hint'),
      );

    return h('div', {
      className: 'dsh-pet-cfg__card',
      children: [
        cardHead(
          t('physicsTitle'),
          t('physicsHint'),
          resetButton(
            () => {
              if (defaults !== null) props.onReset(cardDefaults(defaults));
            },
            busy || defaults === null,
          ),
        ),
        h('div', {
          className: 'dsh-pet-cfg__grid4',
          children: [
            physField('gravity', '50', '0'),
            physField('restitution', '0.01', '0'),
            physField('groundFriction', '0.1', '0'),
            physField('throwPower', '0.05', '0.05'),
          ],
        }),
        h('div', {
          className: 'dsh-pet-cfg__grid3',
          children: [
            toggleCell('physicsCeilingBounce', physics.ceilingBounce, busy, (v) =>
              props.onChange({ ceilingBounce: v }),
            ),
            toggleCell('physicsPetCollision', physics.petCollision, busy, (v) => props.onChange({ petCollision: v })),
            // 缺键按弹簧跟手：与 PhysicsParams 的缺省口径一致。
            toggleCell('physicsDragSpring', physics.dragSpring !== false, busy, (v) =>
              props.onChange({ dragSpring: v }),
            ),
            // 缺键按开：与 PhysicsParams 的缺省口径一致。
            toggleCell('physicsImpactAnim', physics.impactAnimEnabled !== false, busy, (v) =>
              props.onChange({ impactAnimEnabled: v }),
            ),
            // 缺键按开，与 PhysicsParams 的缺省口径一致。
            toggleCell('physicsFlightTilt', physics.flightTilt !== false, busy, (v) =>
              props.onChange({ flightTilt: v }),
            ),
          ],
        }),
      ],
    });
  };
}
