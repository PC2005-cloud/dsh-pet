/**
 * 页面打开时一次性拉取的宿主数据：落盘位置清单（`/config/meta`）、候选模型清单（`/models`）与点击音效文件名。
 * 三个请求互不依赖、失败都不阻塞表单：缺 meta 只影响两张路径卡，缺清单只影响对应下拉框。
 * 顺带把「组件已卸载」的判断留在 hook 里，避免请求回来往死掉的组件上写状态。
 * @module dsh-pet/src/client/settings/use-remote-data
 */
import { type ConfigMeta, loadClickSoundFiles, loadMeta, loadModelCatalog } from './config/index.ts';
import type { ModelCatalogGroup } from './picker/index.ts';
import type { SettingsRuntime } from './runtime.ts';

/** 一次性拉取的结果。 */
export interface RemoteData {
  /** 路径与存储清单；`null` = 还没拿到或读取失败。 */
  paths: ConfigMeta | null;
  /** 候选模型清单；`null` = 还没拉到或拉取失败。 */
  catalog: ModelCatalogGroup[] | null;
  /** 候选清单拉取失败（下拉框要显示一行提示）。 */
  catalogFailed: boolean;
  /** 点击音效文件名；`null` = 还没拉到或读取失败（下拉框保留当前值）。 */
  soundFiles: string[] | null;
}

/**
 * 拉取元信息与候选清单。
 *
 * @param rt - 只用到 `useState` 与 `useEffect`。
 * @returns 三个只读结果。
 */
export function useRemoteData(rt: Pick<SettingsRuntime, 'useState' | 'useEffect'>): RemoteData {
  const { useState, useEffect } = rt;
  const [paths, setPaths] = useState<ConfigMeta | null>(null);
  const [catalog, setCatalog] = useState<ModelCatalogGroup[] | null>(null);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const [soundFiles, setSoundFiles] = useState<string[] | null>(null);

  useEffect(() => {
    let alive = true;
    void loadMeta().then((meta) => {
      if (alive) setPaths(meta);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void loadModelCatalog().then((groups) => {
      if (!alive) return;
      if (groups === null) setCatalogFailed(true);
      else setCatalog(groups);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void loadClickSoundFiles().then((files) => {
      if (alive) setSoundFiles(files);
    });
    return () => {
      alive = false;
    };
  }, []);

  return { paths, catalog, catalogFailed, soundFiles };
}
