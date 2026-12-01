/**
 * 客户端可见性登记：谁在看这只宠物，决定后台要不要开口（碎碎念 / 梦话）。
 *
 * 浏览器与桌面 Helper 各自在页面可见时上报心跳，隐藏/最小化时立刻上报不可见；
 * 宿主只保留最近一段时间的登记，因此客户端崩溃、断网或没来得及发「不可见」也会自然过期。
 *
 * 只做内存态登记与查询：不落盘、不依赖 DOM、不发请求。调用方负责把结果用于「是否生成」；
 * 手动触发的碎碎念/对话不走这里——用户点了就是要，不因为看不见而拒绝。
 *
 * @module dsh-pet/src/host/presence
 */

/** 上报来源：浏览器 overlay（web）与桌面透明窗（desktop）。 */
export type PresenceSurface = 'web' | 'desktop';

/** 心跳有效期（ms）：30s 心跳 + 90s 宽限，容忍浏览器后台节流与一次丢包。 */
export const PRESENCE_TTL_MS = 90_000;

/** 一次客户端登记。 */
interface PresenceEntry {
  readonly surface: PresenceSurface;
  readonly visible: boolean;
  readonly at: number;
}

/** 可见性快照（日志/排障用）。 */
export interface PresenceSnapshot {
  readonly web: boolean;
  readonly desktop: boolean;
  readonly clients: number;
}

/** 进程内的可见性登记表。 */
export class PresenceStore {
  /** clientId → 最近一次上报；clientId 由客户端每次加载随机生成，多个标签页互不覆盖。
   *  用构造器赋值而不是类字段初始化：类字段会引入 @oxc-project/runtime helper，发表包不允许。 */
  declare private readonly entries: Map<string, PresenceEntry>;

  constructor() {
    this.entries = new Map();
  }

  /**
   * 记录一次上报。
   *
   * @param clientId - 客户端随机 id（同一页面生命周期内稳定）。
   * @param surface - 上报来源。
   * @param visible - 当前是否可见。
   * @param now - 当前时刻（测试注入）。
   */
  report(clientId: string, surface: PresenceSurface, visible: boolean, now: number = Date.now()): void {
    this.entries.set(clientId, { surface, visible, at: now });
    // 超过 10 分钟没再上报的客户端已经不可能「正在看」，顺手清掉，避免常驻表无限增长。
    if (this.entries.size > 32) {
      for (const [id, entry] of this.entries) {
        if (now - entry.at > PRESENCE_TTL_MS * 6) this.entries.delete(id);
      }
    }
  }

  /** 某个来源此刻是否有至少一个可见客户端。 */
  visibleOn(surface: PresenceSurface, now: number = Date.now()): boolean {
    for (const entry of this.entries.values()) {
      if (entry.surface === surface && entry.visible && now - entry.at <= PRESENCE_TTL_MS) return true;
    }
    return false;
  }

  /**
   * 按宠物配置的 display 判断此刻是否有可见副本。
   *
   * `both` 只要求任一端可见：桌面宠物窗还亮着时，浏览器最小化不该把它一起静音。
   *
   * @param display - 宠物 display 配置（web / desktop / both / none）。
   * @param now - 当前时刻（测试注入）。
   * @returns 有可见副本时为 true。
   */
  visibleForDisplay(display: string, now: number = Date.now()): boolean {
    if (display === 'web') return this.visibleOn('web', now);
    if (display === 'desktop') return this.visibleOn('desktop', now);
    if (display === 'both') return this.visibleOn('web', now) || this.visibleOn('desktop', now);
    return false;
  }

  /** 当前快照：给日志与 /presence 应答用，不暴露 clientId。 */
  snapshot(now: number = Date.now()): PresenceSnapshot {
    let live = 0;
    for (const entry of this.entries.values()) {
      if (now - entry.at <= PRESENCE_TTL_MS) live += 1;
    }
    return {
      web: this.visibleOn('web', now),
      desktop: this.visibleOn('desktop', now),
      clients: live,
    };
  }
}
