/**
 * 飞行倾斜：把速度换算成身体角度，写到前台视频的 transform 上。
 *
 * 与浏览器半侧的倾斜驱动同构：角度公式、站直角与回正曲线都取 shared-core，
 * 两端只差传感器——桌面没有陀螺仪，重力恒竖直，站直角恒为 0°。
 * 不负责位置（归抛掷驱动）与压扁（归 startSquash）：三处写 transform 都走 S.petTransform，
 * 谁写都带上当前角度，否则后写的一方会把倾斜抹掉。
 * 不变量：同一时刻最多一条回正帧；挤压逐帧写 transform 期间本模块只记角度、不写样式。
 * @module dsh-pet/runtime/electron-helper/sprite-tilt
 */
'use strict';

Object.assign(PetSprite.prototype, {
  /** 前台视频元素：A/B 槽哪个在播就取哪个。 */
  tiltTarget() {
    return this.front === 0 ? this.videoA : this.videoB;
  },

  /** 站直角（°）：头朝重力反方向。桌面的重力恒竖直，所以恒为 0°。 */
  uprightTiltDeg() {
    const gravity = (this.physics && this.physics.gravity) || 0;
    return S.uprightTiltDeg(0, gravity);
  },

  /** 写一次倾斜：挤压在逐帧写同一属性时让位，等它的帧按 this.tiltDeg 带上去。 */
  applyTilt(deg) {
    this.tiltDeg = deg;
    if (this.squashRef !== null) return;
    const el = this.tiltTarget();
    if (!el) return;
    el.style.transform = S.petTransform({ facing: this.facing, tiltDeg: deg });
  },

  /**
   * 飞行每帧更新姿态。
   *
   * @param {number} vx - 水平速度（px/s）。
   * @param {number} vy - 竖直速度（px/s）。
   * @param {boolean} resting - 物理已判定静止；真时改为回正，否则严格按速度向量取角。
   */
  updateTilt(vx, vy, resting) {
    // 开关关掉：姿态恒为直立，配置改了下次保存重载后生效。
    if (this.physics && this.physics.flightTilt === false) {
      this.stopTilt();
      this.applyTilt(0);
      return;
    }
    // 静止时速度只是噪声（贴在面上压着，速度接近零），按方向取角会乱翻。
    if (resting) {
      this.recoverTilt();
      return;
    }
    this.stopTilt();
    this.applyTilt(S.flightTiltDeg(vx, vy));
  },

  /** 停飞或静止后缓动回站直角；已在回正中或已到位时无副作用。 */
  recoverTilt() {
    if (this.tiltRef !== null) return;
    if (this.tiltDeg === this.uprightTiltDeg()) return;
    const token = ++this.tiltToken;
    this.tiltLast = performance.now();
    const step = () => {
      if (this.tiltToken !== token) return;
      const now = performance.now();
      const dt = Math.min((now - this.tiltLast) / 1000, S.MAX_STEP_DT);
      this.tiltLast = now;
      const target = this.uprightTiltDeg();
      this.applyTilt(S.easeTiltDeg(this.tiltDeg, target, dt));
      if (this.tiltDeg === target) {
        this.tiltRef = null;
        return;
      }
      this.tiltRef = requestAnimationFrame(step);
    };
    this.tiltRef = requestAnimationFrame(step);
  },

  /** 取消回正帧：重新起飞时用，避免旧曲线把角度往回拽。 */
  stopTilt() {
    this.tiltToken++;
    if (this.tiltRef !== null) {
      cancelAnimationFrame(this.tiltRef);
      this.tiltRef = null;
    }
  },
});
