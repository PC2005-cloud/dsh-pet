/**
 * 「指定位置」透明选点页：左键把当前屏选点窗的局部比例坐标交给主进程，右键只取消；不绘制任何可见元素。
 * 页面由主进程按每块屏的工作区单独铺满；主进程再按该窗所在屏把局部比例换算成桌面归一化坐标。
 * @module dsh-pet/runtime/electron-helper/position-picker-page
 */
'use strict';

(() => {
  let done = false;

  const finish = (send) => {
    if (done) return;
    done = true;
    send();
  };

  window.addEventListener('click', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    finish(() => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      const clamp01 = (value) => Math.min(1, Math.max(0, value));
      window.petBridge.reportPickPosition({
        x: width > 0 ? clamp01(event.clientX / width) : 0.5,
        y: height > 0 ? clamp01(event.clientY / height) : 0.5,
      });
    });
  });

  window.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    finish(() => window.petBridge.cancelPickPosition());
  });
})();
