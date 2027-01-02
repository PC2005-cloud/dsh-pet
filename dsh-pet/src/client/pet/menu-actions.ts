/**
 * 右键菜单的动作派发：把菜单叶子（内置动作、第三方项、显示位置、点播动画）翻译成一次副作用。
 * 只做「点了之后发生什么」，不建菜单、不管浮层定位与开关时序——那些归右键入口。
 * 依赖以取值函数注入，避免捕获渲染期的状态快照。
 * @module dsh-pet/src/client/pet/menu-actions
 */
import { isNoMirrorAnimation, isSleepAllowedAction } from '../../shared/menu.ts';
import type { MenuLeaf } from '../../shared/menu.ts';
import { ROUTE_PATH } from '../../shared/constants.ts';
import { type EncodedImage } from '../../shared/chat/encode.ts';
import { captureDisplayFrame } from '../../shared/chat/capture.ts';
import type { Animations } from '../../shared/types.ts';
import { postAction } from '../../shared/state.ts';
import { requestWhisper } from '../../shared/whisper-send.ts';
import { setMenuClick } from '../menu-service.ts';

/** 菜单派发的依赖。 */
export interface MenuActionDeps {
  /** 宠物 id：上报、点播与显示位置切换都要带。 */
  petId: string;
  /** 该宠物的动画池（移动池、分类镜像规则都读它）。 */
  animations: () => Animations;
  /** 当前朝向是否为右（文字类动画强制朝左前先看它）。 */
  isFacingRight: () => boolean;
  /** 把朝向改成左，并同步给换源用的事实值。 */
  faceLeft: () => void;
  /** 试发起一次走位；`true` = 占用中，`false` = 无法移动，字符串 = 动作名。 */
  tryMove: (preferredName?: string) => boolean | string;
  /** 停掉走位与位置跟随。 */
  stopMove: () => void;
  /** 停掉抛掷飞行。 */
  stopThrow: () => void;
  /** 提交一次自播切换（once 语义）。 */
  playOnce: (anim: string, playbackId: string | null) => void;
  /** 清掉会话位置，回到配置角落。 */
  resetPosition: () => void;
  /** 打开对话弹窗。 */
  openChat: () => void;
  /** 打开待办面板。 */
  openTodo: () => void;
  /** 打开笔记面板。 */
  openNote: () => void;
  /** Web 端进入「指定位置」选点态；缺省 = 本载体没有这个入口。 */
  beginPickPosition?: () => void;
  /** 上报点播回执。 */
  report: (playbackId: string, status: 'failed', reason: string) => void;
  /** 显示位置切换后，把宿主回的成品聚合交给容器重渲染。 */
  applyMerged: (merged: Record<string, Record<string, unknown>>) => void;
  /** 动作失败时打一行告警（文案自带原因）。 */
  warn: (message: string) => void;
  /** 是否在睡：睡着时任何「打扰类」动作只弹拒绝台词、不执行。缺省视为醒着。 */
  sleeping?: () => boolean;
  /** 是否被占用锁冻结：锁的语义是把控制权交给第三方，此时睡觉闸门让路。缺省视为未持锁。 */
  locked?: () => boolean;
  /** 弹一句气泡（拒绝台词用，不换动画）。缺省 = 不弹。 */
  say?: (text: string) => void;
  /** 睡觉拒绝台词池（条目级配置）。缺省 = 静默拒绝，不弹文字。 */
  sleepRefuseTexts?: () => string[];
  /** 这只宠物当前是否开启碎碎念屏幕截图；缺省 = 关闭。指定具体配图时共享发送函数不截图。 */
  whisperScreenshotEnabled?: () => boolean;
  /** 截图实现；缺省用浏览器现有截图函数，测试可注入。 */
  captureScreenshot?: () => Promise<EncodedImage>;
}

/** 睡着时仍然放行的菜单动作由 shared/menu 的 isSleepAllowedAction 判定（两端共用一份）。 */

/** 菜单动作派发器。 */
export interface MenuActions {
  /**
   * 执行一个菜单叶子。
   *
   * @param leaf - 菜单叶子：内置动作或一个待点播的动画。
   * @param playbackId - 本次点播编号；自播动画不传。
   * @param keepFacing - 跳过「文字类强制朝左」的镜像修正，显式朝向优先。
   * @param hostInstruction - 这条是宿主写进 `pets.<id>.anim` 的显式指令（不是用户点菜单）：
   *  渲染端不判睡觉，放不放行由宿主闸门按「锁优先」决定。
   */
  run: (leaf: MenuLeaf, playbackId?: string, keepFacing?: boolean, hostInstruction?: boolean) => void;
}

/** 显示位置：写配置后宿主回成品聚合，交给容器重渲染。 */
async function switchDisplay(deps: MenuActionDeps, display: string): Promise<void> {
  try {
    const response = await fetch(ROUTE_PATH + '/pet-display', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: deps.petId, display }),
    });
    if (!response.ok) throw new Error('pet-display HTTP ' + response.status);
    const body = (await response.json()) as Record<string, unknown>;
    // 业务失败是 HTTP 200 + {ok:false, reason}：只看状态码会把失败体当成成品聚合。
    if (body.ok === false) throw new Error('pet-display 被拒：' + String(body.reason ?? ''));
    // 响应体就是改动后的成品聚合，必须交给容器；否则会再拉一次 GET /config，可能拿到旧值。
    deps.applyMerged(body as Record<string, Record<string, unknown>>);
  } catch (error) {
    deps.warn('[dsh-pet] 显示位置切换失败 ' + (error instanceof Error ? error.message : String(error)));
  }
}

/**
 * 造菜单派发器。
 *
 * @param deps - 宠物标识、动画池与各种副作用回调。
 * @returns 单一入口 {@link MenuActions.run}。
 */
export function createMenuActions(deps: MenuActionDeps): MenuActions {
  const { petId } = deps;

  /** 动作端点：POST 一次，失败只留一行 warn——结果由 /state 送回，这里没有返回值可用。 */
  const fireAction = (route: string, label: string): void => {
    postAction(route)
      .then((ok: boolean) => {
        if (!ok) deps.warn('[dsh-pet] ' + label + '失败 pet=' + petId);
      })
      .catch((error: unknown) => deps.warn('[dsh-pet] ' + label + '异常 pet=' + petId + ' ' + String(error)));
  };

  const run = (leaf: MenuLeaf, playbackId?: string, keepFacing = false, hostInstruction = false): void => {
    // 睡觉：打扰类动作在点击这一刻就拒绝——弹一句台词，什么都不执行。
    // 放在最前面是有意的：对话弹窗、待办面板、动作点播都是纯前端行为，宿主闸门拦不到它们。
    // hostInstruction：宿主写进 pets.<id>.anim 的显式指令（第三方带锁点播 / 外部驱动）不在此判——
    // 该不该放行由宿主闸门按「锁优先」决定；渲染端再拦一次会输给叶子到达的时序差。
    if (
      !hostInstruction &&
      deps.sleeping?.() === true &&
      deps.locked?.() !== true &&
      !isSleepAllowedAction(leaf.action)
    ) {
      const pool = deps.sleepRefuseTexts?.() ?? [];
      const text = pool[Math.floor(Math.random() * pool.length)];
      if (text !== undefined) deps.say?.(text);
      return;
    }
    if (leaf.action === 'third-party') {
      // 第三方菜单项只上报 owner、label 与当前宠物 id，具体动作由注册方查询。
      const owner = leaf.owner ?? '';
      if (owner !== '') {
        // 同页消费者（petApi7340.menuEvents）当场就能取到；HTTP 照旧上报，桌面端与老扩展仍读宿主那份。
        setMenuClick(owner, leaf.label, petId);
        postAction(ROUTE_PATH + '/menu/click', { owner, label: leaf.label, pet: petId }).catch((error: unknown) =>
          deps.warn('[dsh-pet] 第三方菜单点击上报失败 ' + String(error)),
        );
      }
      return;
    }
    if (leaf.action === 'sleep' || leaf.action === 'wake') {
      // 睡觉/起来都由宿主定状态：渲染端只发意图，三段动画名与闸门都在宿主那一侧
      const route = leaf.action === 'sleep' ? '/sleep' : '/wake';
      console.info('[dsh-pet] 菜单' + (leaf.action === 'sleep' ? '睡觉' : '起来') + ' pet=' + petId);
      fireAction(ROUTE_PATH + route + '?pet=' + encodeURIComponent(petId), leaf.action === 'sleep' ? '睡觉' : '起来');
      return;
    }
    if (leaf.action === 'show-balance') {
      // 动作端点让宿主刷新并写入 /state，页面什么都不用做。
      // 带 pet：这次只让被点的那只弹气泡；surface=any = 点菜单的一端不一定是渲染端。
      console.info('[dsh-pet] 菜单查看余额 pet=' + petId);
      fireAction(ROUTE_PATH + '/balance?pet=' + encodeURIComponent(petId) + '&surface=any', '余额刷新动作');
      return;
    }
    if (leaf.action === 'show-balance-provider') {
      // 「查询列表」点的那一家：只覆盖本次刷新用的服务商，不写配置；宿主未注册该 id 时余额叶子回 unsupported。
      const provider = leaf.provider;
      if (!provider) return;
      console.info('[dsh-pet] 菜单查询余额服务 pet=' + petId + ' provider=' + provider);
      fireAction(
        ROUTE_PATH +
          '/balance?pet=' +
          encodeURIComponent(petId) +
          '&surface=any&provider=' +
          encodeURIComponent(provider),
        '余额刷新动作',
      );
      return;
    }
    if (leaf.action === 'show-environment') {
      // 与余额同一套：宿主强制刷新并写 sections.env，气泡由 /state 驱动。
      // surface=any：点菜单的这一端不一定就是渲染端，宿主只按 petId 记给气泡。
      console.info('[dsh-pet] 菜单查询天气 pet=' + petId);
      fireAction(ROUTE_PATH + '/environment?pet=' + encodeURIComponent(petId) + '&surface=any&fresh=1', '天气查询动作');
      return;
    }
    if (leaf.action === 'whisper' || leaf.action === 'peek-screen') {
      // 手动碎碎念：文本随长轮询送达，不受 whisperEnabled 限制；surface 必填，本页面就是网页端。
      console.info('[dsh-pet] 菜单触发碎碎念 pet=' + petId + (leaf.image ? ' image=' + leaf.image : ''));
      // 「配图」菜单点的是具体某张 → 带名称让宿主用这张（不在池内宿主会回 unknown-image）；
      // 其余入口不带；普通碎碎念按截图开关，偷看屏幕强制截图。名称可能含空格与中文，必须编码。
      // 固定配图路线与截图失败的回退由共享发送函数统一处理。
      void requestWhisper({
        petId,
        surface: 'web',
        ...(leaf.image === undefined ? {} : { image: leaf.image }),
        screenshotEnabled: leaf.action === 'peek-screen' || deps.whisperScreenshotEnabled?.() === true,
        capture: deps.captureScreenshot ?? captureDisplayFrame,
        warn: deps.warn,
      });
      return;
    }
    if (leaf.action === 'chat') {
      deps.openChat();
      return;
    }
    if (leaf.action === 'todo') {
      deps.openTodo();
      return;
    }
    if (leaf.action === 'note') {
      deps.openNote();
      return;
    }
    if (leaf.action === 'pick-position') {
      deps.beginPickPosition?.();
      return;
    }
    if (leaf.action === 'set-display') {
      const display = leaf.display;
      if (!display) return;
      console.info('[dsh-pet] 菜单切换显示位置 pet=' + petId + ' display=' + display);
      void switchDisplay(deps, display);
      return;
    }
    if (leaf.action === 'home') {
      // 回到初始位置：停漫游与抛掷，清掉会话位置，回配置角落。
      deps.stopThrow();
      deps.stopMove();
      deps.resetPosition();
      return;
    }
    if (!leaf.anim) return;
    const cuePlaybackId = playbackId ?? null;
    // 文字类朝右站姿是镜像的，点播前强制朝左；keepFacing 时跳过，显式朝向优先。
    if (!keepFacing && isNoMirrorAnimation(deps.animations().categories, leaf.anim) && deps.isFacingRight()) {
      deps.faceLeft();
    }
    // 点播移动动画：走真实位移，仅「选哪个动画」由菜单决定；边界内挪不动时退化为纯播放。
    const movies = deps.animations().moves.actions;
    if (movies.some((action) => action.name === leaf.anim)) {
      if (deps.tryMove(leaf.anim) === false) {
        deps.stopMove();
        deps.playOnce(leaf.anim, cuePlaybackId);
      } else if (cuePlaybackId !== null) {
        // 移动系统接管，不换视频源，本段点播不会真的播起来，如实回 failed。
        deps.report(cuePlaybackId, 'failed', 'busy');
      }
      return;
    }
    deps.stopMove();
    deps.playOnce(leaf.anim, cuePlaybackId);
  };

  return { run };
}
