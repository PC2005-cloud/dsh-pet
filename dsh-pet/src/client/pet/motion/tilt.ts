/**
 * 飞行倾斜驱动：把速度换算成身体角度，写到前台视频的 transform 上。
 * 不负责位置（归 flight）与 Q 弹（归 squash）——三处写 transform 的代码共用 shared 的 petTransform，
 * 谁写都带上当前角度，否则后写的一方会把倾斜抹掉。
 * 飞行段严格按速度向量取角，不设速度阈值；停飞（落定或被打断）后缓动回「站直角」——头朝重力反方向。
 * 不变量：同一时刻最多一条回正帧；角度只经本驱动读写。
 * @module dsh-pet/src/client/pet/motion/tilt
 */
import { easeTiltDeg, flightTiltDeg, petTransform } from '../../../shared/physics.ts';

/** 倾斜驱动：一个宠物一个实例。 */
export interface TiltDriver {
  /**
   * 飞行每帧更新姿态。
   *
   * @param vx - 水平速度（px/s）。
   * @param vy - 竖直速度（px/s）。
   * @param resting - 是否已静止（贴在面上、不再移动）；真时改为朝站直角收。
   */
  follow(vx: number, vy: number, resting?: boolean): void;
  /** 落定：开始平滑回正，归零后停帧；已在回正中或已停在站直角时无副作用。 */
  rest(): void;
  /** 当前角度（°），供挤压与换源拼 transform。 */
  deg(): number;
  /** 重写一次当前角度：换源后视频元素与朝向都变了。 */
  refresh(): void;
}

/**
 * 造倾斜驱动。
 *
 * @param o - 取值函数：`el` 给前台视频；`facing` 给朝向；`suspended` 为真时不写样式（挤压正在逐帧写同一属性）；
 *   `upright` 给「站直」的角度（缺省 0，体感下由重力方向决定）；`enabled` 为假时姿态恒为直立。
 * @returns 可反复调用的驱动。
 */
export function createTiltDriver(o: {
  el: () => HTMLVideoElement | null;
  facing: () => 'left' | 'right';
  suspended?: () => boolean;
  upright?: () => number;
  enabled?: () => boolean;
}): TiltDriver {
  /** 当前身体角度（°）。 */
  let deg = 0;
  /** 进行中的回正帧；`null` = 没在跑。 */
  let frame: number | null = null;
  /** 世代号：起飞、复位与重新回正都 +1，迟到的帧据此自弃。 */
  let token = 0;
  /** 上一帧时间（ms），只给回正的 dt 用。 */
  let lastMs = 0;

  /** 站直的角度：每个回正帧现读，重力方向在回正途中变了也跟着走。 */
  const uprightDeg = (): number => o.upright?.() ?? 0;

  const write = (): void => {
    if (o.suspended?.() === true) return;
    const el = o.el();
    if (el === null) return;
    el.style.transform = petTransform({ facing: o.facing(), tiltDeg: deg });
  };

  const stopFrame = (): void => {
    token += 1;
    if (frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
  };

  const follow = (vx: number, vy: number, resting = false): void => {
    // 开关关掉：姿态固定直立，不再有倾斜也不再有回正（配置改了立刻生效）。
    if (o.enabled?.() === false) {
      stopFrame();
      deg = 0;
      write();
      return;
    }
    // 已静止：速度只是噪声，朝重力反方向收——体感模式贴地不动时靠这条站直。
    if (resting) {
      rest();
      return;
    }
    // 严格跟速度向量：不设速度阈值，慢也照方向摆；回正只在停飞（rest）时发生。
    stopFrame();
    deg = flightTiltDeg(vx, vy);
    write();
  };

  const rest = (): void => {
    // 已经在回正、或已经停在站直角上，就别再起一条。
    if (frame !== null || deg === uprightDeg()) return;
    token += 1;
    const own = token;
    lastMs = performance.now();
    const step = (): void => {
      if (token !== own) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0, (now - lastMs) / 1000));
      lastMs = now;
      const target = uprightDeg();
      deg = easeTiltDeg(deg, target, dt);
      write();
      if (deg === target) {
        frame = null;
        return;
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  return { deg: () => deg, follow, refresh: write, rest };
}
