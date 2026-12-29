/**
 * 进程内桌面重建：新全局窗口置顶开关必须与宠物列表一起写入内嵌 Helper 读取的环境变量，
 * 再调用重建钩子；否则保存设置后旧窗口仍按旧开关创建。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createDesktopSync } from './plugin/desktop/sync.ts';

describe('createDesktopSync —— 进程内重建的环境变量', () => {
  test('全局关闭置顶时在重建前同步写入 0 与最新宠物列表', async () => {
    const originalEnv = { ...process.env };
    const hookHost = globalThis as { __dshPetRebuildUi?: () => Promise<void> };
    const originalHook = hookHost.__dshPetRebuildUi;
    const observed: { pets?: string; alwaysOnTop?: string; showInTaskbar?: string } = {};
    process.env.DSH_PET_IN_PROCESS = '1';
    delete process.env.DSH_PET_PETS;
    delete process.env.DSH_PET_ALWAYS_ON_TOP;
    delete process.env.DSH_PET_SHOW_IN_TASKBAR;
    hookHost.__dshPetRebuildUi = async () => {
      observed.pets = process.env.DSH_PET_PETS;
      observed.alwaysOnTop = process.env.DSH_PET_ALWAYS_ON_TOP;
      observed.showInTaskbar = process.env.DSH_PET_SHOW_IN_TASKBAR;
    };
    try {
      const sync = createDesktopSync({
        log: { warn: () => {} } as never,
        logDesktopDecision: () => {},
        desktopPetList: () => [{ id: 'main', size: 462 }],
        getAlwaysOnTop: () => false,
        getShowInTaskbar: () => true,
        startHelper: () => {},
        stopHelperAndWait: async () => {},
      });
      await sync.requestRestart();
      assert.equal(observed.alwaysOnTop, '0', '重建前必须把关闭置顶传给内嵌 Helper');
      assert.equal(observed.showInTaskbar, '1', '重建前必须把显示任务栏传给内嵌 Helper');
      assert.deepEqual(observed.pets && JSON.parse(observed.pets), [{ id: 'main', size: 462 }]);
    } finally {
      process.env = originalEnv;
      if (originalHook === undefined) delete hookHost.__dshPetRebuildUi;
      else hookHost.__dshPetRebuildUi = originalHook;
    }
  });
});
