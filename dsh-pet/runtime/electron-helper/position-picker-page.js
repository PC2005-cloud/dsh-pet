/**
 * 「指定位置」透明选点页：左键把视口比例坐标交给主进程，右键只取消；不绘制任何可见元素。
 * 页面本身由主进程按桌面工作区外接矩形铺满，归一化坐标与桌面 /position 的基准一致。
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
