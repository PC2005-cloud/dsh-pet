/**
 * 一条消息与一轮对话的节点：头像、气泡（文字 + 图片）、轮（问 + 答 + 时间）。
 *
 * 纯映射，不做取数与状态；时间的位置是唯一的约定：贴着这一轮最后一条消息。
 * @module dsh-pet/src/client/chat/view-message
 */
import { attachmentUrl, avatarUrl, glanceShotUrl, memeUrl, type ChatEvent, type ChatMessageView } from './api.ts';
import type { Key } from './locales/index.ts';
import type { ChatPanelRuntime } from './runtime.ts';
import { formatStamp } from './stamp.ts';
import { tipAttrs } from './tooltip.ts';
import type { ChatPanelState } from './types.ts';

/** 语音播报按钮：贴在时间右边，四种状态一眼可分——可播 / 生成中转圈 / 播放中高亮 / 失败可重试。 */
function speakNode(
  h: ChatPanelRuntime['h'],
  t: ChatPanelRuntime['t'],
  text: string,
  ts: number,
  state: ChatPanelState,
): unknown {
  const phase = state.speaking?.ts === ts ? state.speaking.phase : 'idle';
  const label =
    phase === 'loading'
      ? t('speakGenerate')
      : phase === 'playing'
        ? t('speakPlaying')
        : phase === 'failed'
          ? t('speakFailed')
          : t('speakPlay');
  return h('button', {
    type: 'button',
    className: 'pet-chat-speak is-' + phase,
    'aria-label': label,
    ...tipAttrs(label),
    onClick: (event: { stopPropagation: () => void }) => {
      // 多选模式下整轮可点：这里必须拦一下，否则点喇叭会顺手切换选中
      event.stopPropagation();
      // 失败也允许再点一次：合成偶发失败时不必刷新面板
      if (phase === 'idle' || phase === 'failed') state.speakRound(ts, text);
    },
    // 生成中由 CSS 的 ::before 画转圈，按钮本身不放字符；失败换成静音喇叭
    children: phase === 'loading' ? null : phase === 'failed' ? '🔇' : '🔊',
  });
}

/**
 * 动作播放按钮：这一轮回答演出过动作时，贴在喇叭右边，悬浮显示动作名，点一下重演。
 *
 * 悬浮气泡只显示动作名本身（不加「播放动作：」这类前缀）；读屏需要的语义放在 aria-label 上。
 */
function actionNode(
  h: ChatPanelRuntime['h'],
  t: ChatPanelRuntime['t'],
  action: string,
  state: ChatPanelState,
): unknown {
  return h('button', {
    type: 'button',
    className: 'pet-chat-action',
    'aria-label': t('speakAction', { name: action }),
    ...tipAttrs(action),
    onClick: (event: { stopPropagation: () => void }) => {
      // 多选模式下整轮可点：这里必须拦一下，否则点动作键会顺手切换选中
      event.stopPropagation();
      state.playAction(action);
    },
    children: h('svg', {
      className: 'pet-chat-action-icon',
      viewBox: '0 0 16 16',
      'aria-hidden': 'true',
      children: h('path', { d: 'M4.5 2.5v11l9-5.5z', fill: 'currentColor' }),
    }),
  });
}

/**
 * 头像：宠物用自己在设置页上传的头像（没上传过时宿主回退插件 logo），我是一只 Q 版小脸
 * （圆脸 + 呆毛 + 腮红 + 星星）。
 *
 * 我这一侧画成内联 SVG 而不是图片：能直接用主题 token（深浅色自动跟随），也不用多一个资源请求。
 * 造型对齐桌宠的二次元调性，不与宠物头像抢风格。
 */
export function avatarNode(h: ChatPanelRuntime['h'], isMe: boolean, assetRoot: string, version: number): unknown {
  if (!isMe) {
    return h('img', { className: 'pet-chat-avatar', src: avatarUrl(assetRoot, version), alt: '', loading: 'lazy' });
  }
  return h('svg', {
    className: 'pet-chat-avatar',
    viewBox: '0 0 32 32',
    'aria-hidden': 'true',
    children: [
      h('circle', { cx: 16, cy: 16, r: 16, fill: 'var(--dsw-specific-bubble)' }),
      h('circle', { cx: 16, cy: 17.5, r: 9.5, fill: 'var(--dsw-alias-bg-layer-1)' }),
      // 刘海：盖住脸的上沿，留出呆毛
      h('path', {
        d: 'M6.8 15.5a9.2 9.2 0 0 1 18.4 0q-4.6-4.2-9.2-4.2t-9.2 4.2z',
        fill: 'var(--dsw-alias-label-tertiary)',
        opacity: 0.75,
      }),
      h('path', {
        d: 'M16 9.2q1.1-2.6 3.4-1.7',
        fill: 'none',
        stroke: 'var(--dsw-alias-label-tertiary)',
        strokeWidth: 1.3,
        strokeLinecap: 'round',
        opacity: 0.75,
      }),
      // 眼睛 + 高光
      h('ellipse', { cx: 12.4, cy: 17.6, rx: 1.5, ry: 2, fill: 'var(--dsw-alias-label-primary)' }),
      h('ellipse', { cx: 19.6, cy: 17.6, rx: 1.5, ry: 2, fill: 'var(--dsw-alias-label-primary)' }),
      h('circle', { cx: 12.9, cy: 16.8, r: 0.5, fill: 'var(--dsw-alias-bg-layer-1)' }),
      h('circle', { cx: 20.1, cy: 16.8, r: 0.5, fill: 'var(--dsw-alias-bg-layer-1)' }),
      // 腮红
      h('ellipse', {
        cx: 9.6,
        cy: 21,
        rx: 1.7,
        ry: 1.1,
        fill: 'var(--dsw-alias-state-error-secondary)',
        opacity: 0.45,
      }),
      h('ellipse', {
        cx: 22.4,
        cy: 21,
        rx: 1.7,
        ry: 1.1,
        fill: 'var(--dsw-alias-state-error-secondary)',
        opacity: 0.45,
      }),
      // 嘴
      h('path', {
        d: 'M14.6 21.6q1.4 1.5 2.8 0',
        fill: 'none',
        stroke: 'var(--dsw-alias-label-secondary)',
        strokeWidth: 1,
        strokeLinecap: 'round',
      }),
      // 星星：点一下「我在」的感觉
      h('path', {
        d: 'M25.5 5.5v4M23.5 7.5h4',
        fill: 'none',
        stroke: 'var(--dsw-alias-state-business-primary)',
        strokeWidth: 1.3,
        strokeLinecap: 'round',
        opacity: 0.9,
      }),
    ],
  });
}

/** 一条消息的渲染输入；参数超过 4 个就收进对象，调用点不必靠位置记忆。 */
export interface MessageNodeInput {
  /** 消息正文与其附件引用。 */
  readonly message: ChatMessageView;
  /** true = 用户自己那一侧（内联小脸头像）。 */
  readonly isMe: boolean;
  /** 宠物所属素材根：头像与表情包都按它取图。 */
  readonly assetRoot: string;
  /** 头像地址的破缓存版本号。 */
  readonly avatarVersion: number;
  /** 显式指定的图片地址（看屏幕截图这类不走附件/表情包的图）；给了就优先生效。 */
  readonly imageUrl?: string;
  /** 点开大图；由轮节点传入，本模块不碰面板状态。 */
  readonly onOpenImage: (url: string) => void;
}

/**
 * 一条消息：头像 + 气泡；图片排在文字之后，点一下放大。
 */
export function messageNode(h: ChatPanelRuntime['h'], t: ChatPanelRuntime['t'], input: MessageNodeInput): unknown {
  const { message, isMe, assetRoot, avatarVersion, onOpenImage } = input;
  const image =
    input.imageUrl !== undefined
      ? input.imageUrl
      : message.image !== undefined
      ? attachmentUrl(message.image)
      : message.meme !== undefined
        ? memeUrl(message.meme, assetRoot)
        : undefined;
  return h('div', {
    className: 'pet-chat-msg ' + (isMe ? 'is-me' : 'is-pet'),
    children: [
      avatarNode(h, isMe, assetRoot, avatarVersion),
      h('div', {
        className: 'pet-chat-bubble',
        children: [
          h('div', { className: 'pet-chat-text', children: message.text }),
          image === undefined
            ? null
            : h('button', {
                type: 'button',
                className: 'pet-chat-img-btn',
                'aria-label': t('imageOpen'),
                ...tipAttrs(t('imageOpen')),
                onClick: () => onOpenImage(image),
                children: h('img', { className: 'pet-chat-img', src: image, alt: t('imageAlt'), loading: 'lazy' }),
              }),
        ],
      }),
    ],
  });
}

/** 一轮：问 + 答 + 时间；勾选框只在多选模式下出现。 */
export function roundNode(
  rt: ChatPanelRuntime,
  state: ChatPanelState,
  round: ChatPanelState['rounds'][number],
): unknown {
  const { h, t } = rt;
  const selected = state.selected.includes(round.ts);
  // 多选模式下整轮是一张可点的卡片：选中给浅底，未选中透明（与豆包一致）
  const className = 'pet-chat-round' + (state.selecting ? ' is-selecting' : '') + (selected ? ' is-selected' : '');
  return h('div', {
    key: String(round.ts),
    className,
    // 多选模式下整行可点；点勾选框、图片按钮或链接时交给它们自己处理，避免切换两次
    onClick: state.selecting
      ? (event: { target: unknown }) => {
          const target = event.target;
          if (!(target instanceof Element)) return;
          if (target.closest('.pet-chat-pick, button, a, [role="button"]') !== null) return;
          state.toggleRound(round.ts);
        }
      : undefined,
    children: [
      state.selecting
        ? h('label', {
            className: 'pet-chat-pick',
            title: t('selectRoundTitle'),
            children: [
              h('input', {
                type: 'checkbox',
                checked: selected,
                onChange: () => state.toggleRound(round.ts),
                'aria-label': t('selectRound'),
              }),
            ],
          })
        : null,
      h('div', {
        className: 'pet-chat-round-body',
        children: [
          round.user === undefined
            ? null
            : messageNode(h, t, {
                message: round.user,
                isMe: true,
                assetRoot: state.assetRoot,
                avatarVersion: state.avatarVersion,
                onOpenImage: state.showImage,
              }),
          round.assistant === undefined
            ? null
            : messageNode(h, t, {
                message: round.assistant,
                isMe: false,
                assetRoot: state.assetRoot,
                avatarVersion: state.avatarVersion,
                onOpenImage: state.showImage,
              }),
          // 时间跟着这一轮的最后一条消息走：有回答就贴在回答下方，否则贴在我的问题下方
          round.ts > 0
            ? h('div', {
                className: 'pet-chat-time ' + (round.assistant === undefined ? 'is-me' : 'is-pet'),
                children: [
                  formatStamp(round.ts, Date.now(), t),
                  // 只有回答那句能点播：用户自己的话没有语音
                  round.assistant === undefined ? null : speakNode(h, t, round.assistant.text, round.ts, state),
                  // 动作键贴在喇叭右边：这一轮没演动作时整块不出现
                  round.assistant?.action === undefined ? null : actionNode(h, t, round.assistant.action, state),
                ],
              })
            : null,
        ],
      }),
    ],
  });
}

/** 冒泡消息种类 → 文案键；未知种类原样显示 kind（不吞掉新版本宿主发来的种类）。 */
const EVENT_KIND_KEYS: Readonly<Record<string, Key>> = {
  whisper: 'historyKindWhisper',
  'whisper-manual': 'historyKindWhisper',
  'glance-auto': 'historyKindGlanceAuto',
  'glance-manual': 'historyKindGlanceManual',
  broadcast: 'historyKindBroadcast',
  todo: 'historyKindTodo',
};

/**
 * 一条「冒泡」消息（碎碎念 / 看屏幕 / 投喂 / 待办提醒）。
 *
 * 复用聊天回复的头像 + 气泡节点，气泡下面一行是种类标签与时间；不参与多选、也不带点播。
 * @param rt - 注入的 react 能力。
 * @param state - 当前状态（只读素材根、头像版本与图片预览动作）。
 * @param event - 来自 `messages.jsonl` 的冒泡消息。
 * @returns 列表里的一个节点。
 */
export function eventNode(rt: ChatPanelRuntime, state: ChatPanelState, event: ChatEvent): unknown {
  const { h, t } = rt;
  const kindKey = EVENT_KIND_KEYS[event.kind];
  const kindLabel = kindKey === undefined ? event.kind : t(kindKey);
  // 看屏幕记录（自动/手动）可单条删除：宿主会同时删掉对应归档截图；其它冒泡消息没有截图，不提供此入口。
  const glance = event.kind === 'glance-auto' || event.kind === 'glance-manual';
  return h('div', {
    key: 'event:' + String(event.ts) + ':' + event.kind,
    className: 'pet-chat-event',
    'data-kind': event.kind,
    children: [
      messageNode(h, t, {
        message: {
          role: 'assistant',
          text: event.text,
          ts: event.ts,
          ...(event.image === undefined ? {} : { meme: event.image }),
        },
        isMe: false,
        assetRoot: state.assetRoot,
        avatarVersion: state.avatarVersion,
        onOpenImage: state.showImage,
        ...(event.shot === undefined ? {} : { imageUrl: glanceShotUrl(event.shot) }),
      }),
      h('div', {
        className: 'pet-chat-time is-pet pet-chat-event-meta',
        children: [
          h('span', { className: 'pet-chat-event-kind', children: kindLabel }),
          formatStamp(event.ts, Date.now(), t),
          glance && typeof state.askDeleteEvent === 'function'
            ? h('button', {
                type: 'button',
                className: 'pet-chat-event-del',
                title: t('eventDeleteTitle'),
                'aria-label': t('eventDeleteTitle'),
                onClick: () => state.askDeleteEvent(event),
                children: t('eventDelete'),
              })
            : null,
        ],
      }),
    ],
  });
}
