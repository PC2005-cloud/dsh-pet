/**
 * 飞行倾斜纯函数（src/shared/physics/tilt.ts）：严格头朝速度向量、transform 拼装顺序、回正缓动。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { easeTiltDeg, flightTiltDeg, petTransform, uprightTiltDeg } from '../physics.ts';

describe('flightTiltDeg —— 头朝速度向量', () => {
  test('零速 → 直立（方向不存在）', () => {
    assert.equal(flightTiltDeg(0, 0), 0);
  });

  test('再慢的速度也按方向取角，不设速度阈值', () => {
    assert.equal(flightTiltDeg(0.1, 0), 90);
    assert.equal(flightTiltDeg(-0.1, 0), -90);
  });

  test('向右平飞 → 头朝右，+90°', () => {
    assert.equal(flightTiltDeg(1000, 0), 90);
  });

  test('向左平飞 → 头朝左，-90°', () => {
    assert.equal(flightTiltDeg(-1000, 0), -90);
  });

  test('向右上方 45° 飞 → +45°', () => {
    assert.equal(flightTiltDeg(1000, -1000), 45);
  });

  test('竖直下落 → 倒立 180°', () => {
    assert.equal(flightTiltDeg(0, 1000), 180);
  });

  test('竖直上飞 → 直立 0°', () => {
    assert.equal(flightTiltDeg(0, -1000), 0);
  });

  test('角度只由方向决定：快慢不同但方向相同 → 角度相同', () => {
    assert.equal(flightTiltDeg(200, -200), flightTiltDeg(4000, -4000));
  });

  test('输出始终落在 (-180, 180]', () => {
    for (const vx of [-3000, -1, 0, 1, 3000]) {
      for (const vy of [-3000, -1, 0, 1, 3000]) {
        const deg = flightTiltDeg(vx, vy);
        assert.ok(deg > -180 && deg <= 180, `(${vx},${vy}) 得到 ${deg}`);
      }
    }
  });
});

describe('uprightTiltDeg —— 站直角跟重力走', () => {
  test('屏幕竖直（重力向下）→ 0°', () => {
    assert.equal(uprightTiltDeg(0, 1400), 0);
  });

  test('重力偏向右侧 → 头朝左，-90°', () => {
    assert.equal(uprightTiltDeg(1400, 0), -90);
  });

  test('重力偏向左侧 → 头朝右，+90°', () => {
    assert.equal(uprightTiltDeg(-1400, 0), 90);
  });

  test('重力朝上（倒过来拿）→ 180°', () => {
    assert.equal(uprightTiltDeg(0, -1400), 180);
  });

  test('零重力 → 按屏幕竖直取 0°', () => {
    assert.equal(uprightTiltDeg(0, 0), 0);
  });
});

describe('petTransform —— 倾斜 / 朝向 / Q 弹拼装', () => {
  test('零倾斜朝左 → 空串（与只写镜像时的旧输出一致）', () => {
    assert.equal(petTransform({ facing: 'left' }), '');
  });

  test('零倾斜朝右 → 只有镜像', () => {
    assert.equal(petTransform({ facing: 'right' }), 'scaleX(-1)');
  });

  test('倾斜写在最前：CSS 从右往左应用，它才是屏幕空间的旋转', () => {
    assert.equal(
      petTransform({ facing: 'right', tiltDeg: 30, scaleY: 0.7 }),
      'rotate(30deg) scaleX(-1) translateY(15.00%) scaleY(0.7)',
    );
  });

  test('显式 scaleY=1 仍写入（挤压首帧要用）', () => {
    assert.equal(petTransform({ facing: 'left', scaleY: 1 }), 'scaleY(1)');
  });

  test('压扁补下移：绕中心压 s 倍时下移 (1-s)*50%，与绕底边压等价', () => {
    assert.equal(petTransform({ facing: 'left', scaleY: 0.55 }), 'translateY(22.50%) scaleY(0.55)');
  });

  test('负倾斜保留符号', () => {
    assert.equal(petTransform({ facing: 'left', tiltDeg: -45 }), 'rotate(-45deg)');
  });
});

describe('easeTiltDeg —— 落定后回正', () => {
  test('单帧不等于硬切，多帧收敛到目标', () => {
    const mid = easeTiltDeg(90, 0, 1 / 60);
    assert.ok(mid < 90 && mid > 0, `应得中间值，得到 ${mid}`);
    let cur = 90;
    for (let i = 0; i < 120; i += 1) cur = easeTiltDeg(cur, 0, 1 / 60);
    assert.equal(cur, 0, '约 2s 内应钉到 0');
  });

  test('已贴目标 → 原样返回目标', () => {
    assert.equal(easeTiltDeg(0, 0, 1 / 60), 0);
    assert.equal(easeTiltDeg(12, 12, 1 / 60), 12);
  });

  test('dt 为负按 0 处理，不回退', () => {
    assert.equal(easeTiltDeg(90, 0, -1), 90);
  });
});
