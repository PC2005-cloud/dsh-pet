/**
 * 页面可见性闸门：承载 DSH 页面的窗口（浏览器标签或 DSH 桌面端）此刻是否有人看着。
 *
 * 唯一写入方是 `POST /dsh-pet-7340/page-visible`，读取方是宿主周期拍；判定只作用于
 * `display=web` 宠物的自动碎碎念与梦话。不落盘、不进 `/state` 快照——它是宿主内部的调度闸门，
 * 页面不需要读回。必须始终成立：没有页面持续上报就算没人看（默认 false），
 * 所以 DSH 启动后的第一拍不会先白烧一次模型。
 * @module dsh-pet/src/host/page-visibility
 */

/** 可见性的有效期（ms）：页面约每 20s 心跳一次，取 3 倍容错；超过即视为没人看。 */
export const PAGE_VISIBLE_TTL_MS = 60_000;

/** 一次读取的结论。 */
export interface PageVisibilityReading {
  /** 此刻是否算「有人看着」：上报可见且仍在有效期内。 */
  readonly visible: boolean;
  /** 不可见的原因是否是过期（曾上报可见、之后没有更新）；`false` 表示是页面主动上报的不可见。 */
  readonly expired: boolean;
}

/**
 * 进程内的可见性状态；只存最后一次上报与它的时刻。
 *
 * 过期是惰性判定（读取时才比时间），不挂定时器：没人上报时本来就没有事件可挂。
 */
export class PageVisibilityStore {
  /** 最后一次上报的值；默认不可见。 */
  declare private visible: boolean;
  /** 最后一次上报的时刻（ms）。 */
  declare private updatedAtMs: number;

  // 字段初始化器会被 es2020 目标降级成 _defineProperty(...)，把 @oxc-project/runtime 拖成裸 import
  // （宿主产物不许出现它），所以按本仓库 store 的惯例：声明留类型，值在构造函数里给。
  constructor() {
    this.visible = false;
    this.updatedAtMs = 0;
  }

  /**
   * 记录一次上报。
   *
   * @param visible - 页面此刻是否被看见。
   * @param nowMs - 上报时刻；测试注入固定时钟。
   */
  set(visible: boolean, nowMs: number = Date.now()): void {
    this.visible = visible;
    this.updatedAtMs = nowMs;
  }

  /**
   * 读当前结论。
   *
   * @param nowMs - 判定时刻；测试注入固定时钟。
   * @returns 是否可见，以及不可见是否由过期造成。
   */
  read(nowMs: number = Date.now()): PageVisibilityReading {
    const expired = this.visible && nowMs - this.updatedAtMs >= PAGE_VISIBLE_TTL_MS;
    return { visible: this.visible && !expired, expired };
  }
}
