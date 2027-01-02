/**
 * 对话面板的根元素：宠物标签条 + 工具栏 + 列表 + 图片预览 + 错误行 + 输入区。
 *
 * 只做装配，节点细节在 ./view-node；不取数、不持状态。
 * 图片预览优先用宿主的 ImageLightbox，独立模式没有平台原语时退化为本地灯箱。
 * @module dsh-pet/src/client/chat/view
 */
import { HISTORY_ROUNDS, memoryBoundaryIndex, MEMORY_LINE_ATTR } from './api.ts';
import type { ChatPanelRuntime } from './runtime.ts';
import type { ChatPanelState } from './types.ts';
import { composerNode, confirmNode, orphansNode, personaNode, toolsNode } from './view-node.ts';
import { roundNode } from './view-message.ts';

/** 宠物标签条：点击切换对话。 */
function tabsNode(h: ChatPanelRuntime['h'], state: ChatPanelState): unknown {
  return h('div', {
    className: 'pet-chat-tabs',
    children: state.pets.map((pet) =>
      h('button', {
        key: pet.id,
        type: 'button',
        className: 'pet-chat-tab',
        'aria-pressed': String(pet.id === state.petId),
        onClick: () => state.pickPet(pet.id),
        children: pet.name || pet.id,
      }),
    ),
  });
}

/**
 * 顶部「加载更早」：与 DSH 自己的历史加载同一个位置与形态。
 *
 * 内存里没有更早的轮时，同一个位置换成一行说明——不然按钮消失后用户不知道是「到底了」还是「坏了」。
 */
function olderNode(h: ChatPanelRuntime['h'], t: ChatPanelRuntime['t'], state: ChatPanelState): unknown {
  if (state.rounds.length === 0) return null; // 空态由列表里的提示负责
  if (state.hasOlder) {
    return h('div', {
      className: 'pet-chat-older',
      children: [
        h('button', {
          type: 'button',
          className: 'pet-chat-older-btn',
          onClick: () => state.showOlder(),
          children: t('older'),
        }),
      ],
    });
  }
  // 取满 200 轮时再加一句上限说明：再多接口也给不出来了
  const capped = state.rounds.length >= HISTORY_ROUNDS;
  return h('div', {
    className: 'pet-chat-older',
    children: [
      h('span', {
        className: 'pet-chat-older-note',
        children: capped ? t('olderEndCapped', { n: HISTORY_ROUNDS }) : t('olderEnd'),
      }),
    ],
  });
}

/** 记忆边界：线以下才是桌宠每次真正带进上下文的最近 N 轮。 */
function memoryLineNode(h: ChatPanelRuntime['h'], t: ChatPanelRuntime['t'], rounds: number): unknown {
  return h('div', {
    key: 'memory-line',
    className: 'pet-chat-memory',
    // 工具栏的「记忆线」按钮按这个标记滚过来：线在不在窗口里、第几个，都由渲染决定
    [MEMORY_LINE_ATTR]: 'true',
    children: [h('span', { className: 'pet-chat-memory-note', children: t('memoryLine', { n: rounds }) })],
  });
}

/** 消息列表：加载更早 + 记忆边界 + 空态提示或按轮渲染。 */
function listNode(rt: ChatPanelRuntime, state: ChatPanelState): unknown {
  const emptyText = state.loading ? rt.t('loading') : state.petId === '' ? rt.t('emptyNoPet') : rt.t('emptyNoChat');
  const body =
    state.rounds.length === 0
      ? [rt.h('div', { key: 'empty', className: 'pet-chat-hint', children: emptyText })]
      : state.rounds.map((round) => roundNode(rt, state, round));
  const cut = memoryBoundaryIndex(state.rounds.length, state.memoryRounds);
  if (cut !== null && state.memoryRounds !== undefined) {
    body.splice(cut, 0, memoryLineNode(rt.h, rt.t, state.memoryRounds));
  }
  return rt.h('div', {
    className: 'pet-chat-list',
    ref: state.listRef,
    children: [olderNode(rt.h, rt.t, state), ...body],
  });
}

/**
 * 图片放大：宿主提供 `ImageLightbox` 时直接用平台组件；独立模式缺失平台原语时退化为本地灯箱。
 *
 * @returns 没有预览时是 null。
 */
function previewNode(rt: ChatPanelRuntime, state: ChatPanelState): unknown {
  if (state.previewUrl === undefined) return null;
  if (rt.ui === undefined) return fallbackLightboxNode(rt, state, state.previewUrl);
  const { ImageLightbox } = rt.ui;
  return rt.h(ImageLightbox, {
    src: state.previewUrl,
    alt: rt.t('imageAlt'),
    labels: { dialog: rt.t('lightboxDialog'), close: rt.t('close') },
    onClose: () => state.closeImage(),
  });
}

/** 独立模式没有平台灯箱时的本地预览层；遮罩、图片与关闭按钮各自处理点击，避免误关。 */
function fallbackLightboxNode(rt: ChatPanelRuntime, state: ChatPanelState, src: string): unknown {
  const { h, t } = rt;
  return h('div', {
    className: 'pet-chat-lightbox',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': t('lightboxDialog'),
    onClick: () => state.closeImage(),
    onKeyDown: (event: { key: string; stopPropagation: () => void }) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      state.closeImage();
    },
    children: [
      h('img', {
        className: 'pet-chat-lightbox-img',
        src,
        alt: t('imageAlt'),
        onClick: (event: { stopPropagation: () => void }) => event.stopPropagation(),
      }),
      h('button', {
        type: 'button',
        className: 'pet-chat-lightbox-close',
        'aria-label': t('close'),
        autoFocus: true,
        onClick: (event: { stopPropagation: () => void }) => {
          event.stopPropagation();
          state.closeImage();
        },
        children: t('close'),
      }),
    ],
  });
}

/**
 * 造面板根元素。
 *
 * @param rt - 注入的 react 能力。
 * @param state - 当前状态与动作。
 * @returns 面板根元素。
 */
export function buildPanel(rt: ChatPanelRuntime, state: ChatPanelState): unknown {
  const { h } = rt;
  return h('div', {
    className: 'pet-chat',
    // Esc 收起卷帘：焦点在按钮上还是在输入框里都收得到（事件冒泡到根节点）
    onKeyDown: (event: { key: string }) => {
      if (event.key !== 'Escape') return;
      if (rt.ui === undefined && state.previewUrl !== undefined) {
        state.closeImage();
        return;
      }
      if (state.personaOpen) state.closePersona();
    },
    children: [
      tabsNode(h, state),
      orphansNode(h, rt.t, state),
      toolsNode(h, rt.t, state),
      personaNode(h, state),
      listNode(rt, state),
      confirmNode(rt, state),
      previewNode(rt, state),
      state.error === '' ? null : h('div', { className: 'pet-chat-error', role: 'alert', children: state.error }),
      composerNode(h, rt.t, state),
    ],
  });
}
