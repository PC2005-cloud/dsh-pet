/**
 * 窗口落位与上报：把「本体屏幕位置」换算成窗口矩形，把窗口管理器钳掉的那截转成本体偏移，再报给主进程。
 *
 * 四边都钳：贴顶时窗口停在 y=0，本体在窗口内下移，窗口上方那截余量正好留给气泡。
 * PetSprite 由 sprite.js 定义，本文件只往原型上挂方法，必须在其后加载。
 * @module dsh-pet/runtime/electron-helper/sprite-window-fit
 */
'use strict';

Object.assign(PetSprite.prototype, {
  /**
   * 越界允许量：命中区至少留 MIN_REACHABLE_PX 在屏幕内，其余部分可以挂到屏幕外。
   * 与网页端 clampReachableBox 同一条规则：宠物能挂出去，但右键永远点得到。
   * 上/下按「命中区的另一条边」留：挂在上方时留的是底边，挂在下方时留的是顶边。
   *
   * @param _side - 本帧生效的左右余量（保留形参：越界量按本体算，与余量无关，收窄余量不改它）。
   */
  reachInset(_side) {
    const hit = this.hitRect;
    const keep = S.MIN_REACHABLE_PX;
    return {
      left: hit.x + hit.w - keep,
      right: this.size - hit.x - keep,
      top: hit.y + hit.h - keep,
      bottom: this.winH - hit.y - keep,
    };
  },

  /**
   * 本帧窗口要用的左右余量：让窗口不跨「异缩放接缝」。
   *
   * macOS / Windows 的窗口只能有一个 backing scale。窗口一旦横跨两块 scaleFactor 不同的屏，
   * Chromium 必须给整窗选一个，并在一条带内逐次翻转（2× ↔ 1×），每次翻转都把窗口整体重投影
   * 一次 —— 表现为整窗瞬移、宠物闪出屏幕（issue #403）。实测抖动带宽度 ≈ 0.3 × 窗口宽，
   * 所以「把窗口变窄」只能缓解，真正治本的是**让窗口整块落在同一块屏里**。
   *
   * 做法：面向异缩放接缝的那一侧余量收成 0，让窗口贴着本体收缩。配合 fitWindow 里的
   * 「钳进本体中心所在屏」，窗口就不会骑缝；本体靠 offsetX/offsetY 在窗口内偏移补偿，
   * 因此仍能贴到屏幕边缘、一个像素都不裁。
   *
   * 余量只影响气泡/弹窗的可画空间，收掉不影响本体。
   *
   * @returns 左右余量（px）。
   */
  effectiveSideMargins() {
    const l0 = this.margin.l;
    const r0 = this.margin.r;
    const seams = CONFIG.scaleSeams;
    if (!Array.isArray(seams) || seams.length === 0) return { l: l0, r: r0 };
    const bodyLeft = this.pos.x;
    const bodyRight = this.pos.x + this.size;
    let l = l0;
    let r = r0;
    for (const sx of seams) {
      if (bodyRight <= sx) {
        // 本体整体在缝左侧：右侧余量若会伸过缝，收掉
        if (bodyRight + r > sx) r = 0;
      } else if (bodyLeft >= sx) {
        // 本体整体在缝右侧：左侧余量若会伸过缝，收掉
        if (bodyLeft - l < sx) l = 0;
      } else {
        // 本体自身跨缝：收掉面向缝的那一侧，让窗口尽量窄（带宽 ≈ 0.3×窗口宽），
        // 另一侧保留，因为钳制/贴边还要靠它
        if (bodyLeft < sx) r = 0;
        else l = 0;
      }
    }
    return { l, r };
  },

  /**
   * 算窗口落位并就地应用本体偏移；所有位移经 sendBounds 逐帧走到这里。
   *
   * @returns 窗口内容区（屏幕坐标系，CSS 像素）x/y/width/height 与本体在窗口内的偏移 offsetX/offsetY。
   */
  fitWindow() {
    const side = this.effectiveSideMargins();
    const width = this.size + side.l + side.r;
    const height = this.winH + this.margin.t + this.margin.b;
    // 工作区取本体中心所在那块屏：窗口跨屏时按本体所在屏钳，与「窗口被关在单屏工作区内」一致。
    // 已决定钳到接缝所在屏（pin）时不再叠加工作区钳制——两套钳制各按自己的矩形收口，
    // 叠加会把本体推到窗口外（实测 roleL 会变成负值，宠物被裁）。
    const pin = this.seamPinArea();
    const area =
      !pin && CONFIG.isWindowClampedToWorkArea
        ? S.resolveRect(WORK_AREAS, this.pos.x + this.halfW, this.pos.y + this.halfH)
        : undefined;
    // 异缩放接缝：窗口必须整块落在本体中心所在屏里，否则 Chromium 会在带内翻转 backing scale
    // （整窗瞬移，issue #403）。钳制用完整面板而不是工作区——宠物本来就能进 macOS 菜单栏条带。
    const fit = S.fitWindowInArea({
      bodyX: this.pos.x,
      bodyY: this.pos.y,
      width,
      height,
      bodyWidth: this.size,
      // 纵向是「精灵总高」（含脚底透明垫），不是视频高：偏移上限按精灵算才对得上窗口尺寸
      bodyHeight: this.winH,
      insetX: side.l,
      insetY: this.margin.t,
      reach: this.reachInset(side),
      area,
      // 只在窗口真的会骑缝时才钳（pin），平时保持原行为，避免影响单屏/同缩放多屏的既有手感
      pin,
    });
    // 兜底：钳制若会把「角色可见区」推出窗口，就退回原余量且不钳。
    // 角色完整性优先于「窗口不骑缝」——裁掉半个宠物比抖一下更糟。
    if (pin && this.roleClippedBy(fit, width)) {
      const plain = S.fitWindowInArea({
        bodyX: this.pos.x,
        bodyY: this.pos.y,
        width: this.size + this.margin.l + this.margin.r,
        height,
        bodyWidth: this.size,
        bodyHeight: this.winH,
        insetX: this.margin.l,
        insetY: this.margin.t,
        reach: this.reachInset(),
        area,
      });
      this.applyWinOffset(plain.offsetX, plain.offsetY);
      return {
        x: plain.x,
        y: plain.y,
        width: this.size + this.margin.l + this.margin.r,
        height,
        offsetX: plain.offsetX,
        offsetY: plain.offsetY,
      };
    }
    this.applyWinOffset(fit.offsetX, fit.offsetY);
    return { x: fit.x, y: fit.y, width, height, offsetX: fit.offsetX, offsetY: fit.offsetY };
  },

  /**
   * 这次落位会不会把角色可见区推出窗口（= 宠物被裁）。
   *
   * 本体盒含左右各约 0.31×size 的透明留白，角色只占中间 0.375×size。按本体盒判断会把
   * 「只是透明边被裁」误判成「宠物被裁」，所以按命中区（角色可见区）判。
   *
   * @param fit - fitWindowInArea 的返回值。
   * @param width - 该次落位用的窗口宽。
   * @returns 角色左/右缘超出窗口时为 true。
   */
  roleClippedBy(fit, width) {
    const roleL = fit.offsetX + this.hitRect.x;
    const roleR = fit.offsetX + this.hitRect.x + this.hitRect.w;
    return roleL < -0.5 || roleR > width + 0.5;
  },

  /**
   * 窗口若会横跨异缩放接缝，就返回本体中心所在屏的完整面板，让 fitWindow 把窗口整块钳进去。
   *
   * 为什么必须钳而不是只收余量：实测抖动带宽度 ≈ 0.3 × 窗口宽，窗口再窄只要跨缝就还在带里。
   * 钳制后窗口整体落在一块屏内，本体靠 offsetX 在窗口内偏移，仍能贴到屏幕边缘且不被裁。
   *
   * @returns 钳制区域（完整面板）；窗口不跨缝、或没有接缝时返回 undefined（= 不钳，原行为）。
   */
  seamPinArea() {
    const seams = CONFIG.scaleSeams;
    if (!Array.isArray(seams) || seams.length === 0) return undefined;
    const side = this.effectiveSideMargins();
    const width = this.size + side.l + side.r;
    const wantX = this.pos.x - side.l;
    const straddles = seams.some((sx) => wantX < sx && wantX + width > sx);
    if (!straddles) return undefined;
    // 本体中心在哪块屏，窗口就整块待在那块屏的完整面板里（含菜单栏条带，与 AREAS 不同）
    const center = this.pos.x + this.halfW;
    const cy = this.pos.y + this.halfH;
    const panel = S.rectAtPoint(PANELS, center, cy) || S.resolveRect(PANELS, center, cy);
    if (!panel) return undefined;
    // 预检：钳进这块面板后角色可见区会不会被窗口裁掉。会裁就不钳（角色完整优先于不骑缝），
    // 否则会出现「抖动没了、但宠物缺了半边」。判定按命中区而非本体盒——本体盒两侧是透明留白。
    const x = Math.min(Math.max(wantX, panel.x), Math.max(panel.x, panel.x + panel.width - width));
    const offsetX = this.pos.x - x;
    if (this.roleClippedBy({ offsetX }, width)) return undefined;
    return panel;
  },

  /** 本体在窗口内的偏移落到 DOM；逐帧调用，值没变就不写样式。 */
  applyWinOffset(x, y) {
    if (this.winOffset.x === x && this.winOffset.y === y) return;
    this.winOffset.x = x;
    this.winOffset.y = y;
    this.el.style.left = x + 'px';
    this.el.style.top = y + 'px';
    window.__dshPetDebug.winOffset = { x, y };
  },

  /**
   * 把窗口落位连同宠物状态报给主进程：命中区判定与跨窗碰撞站场都读这一份。
   *
   * @param fit - fitWindow 的返回值。
   */
  reportWindow(fit) {
    if (!window.petBridge) return;
    // 完整状态一次捎带：size/bottomPad 让静止宠物从首帧起就登记进碰撞站场；
    // vx/vy 带当前速度（飞行中实时值、静止/拖拽 = 0），避免落地后残留旧速度干扰碰撞动量。
    const fly = this.throwState;
    window.petBridge.setBounds(
      toScreen(fit.x + VIEW.x),
      toScreen(fit.y + VIEW.y),
      toScreen(fit.width),
      toScreen(fit.height),
      toScreen(this.pos.x), // 包围盒左上角（碰撞站场用：窗口坐标 ≠ 包围盒坐标）
      toScreen(this.pos.y),
      toScreen(this.size),
      toScreen(this.bottomPad),
      fly ? toScreen(fly.vx) : 0,
      fly ? toScreen(fly.vy) : 0,
      // 窗口原点到本体原点的距离（DIP）：主进程据此算命中区，它不再恒等于余量——窗口被钳后
      // 偏移变大，只能按上报值算，不能按「窗口宽/4」反推（见 spriteHitRect）。
      toScreen(fit.offsetX),
      toScreen(fit.offsetY),
    );
  },
});
