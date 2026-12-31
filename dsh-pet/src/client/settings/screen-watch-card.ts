/**
 * 「窥屏模式」卡：独立读写 screen-watch.json 的自动窥屏开关（GET/POST /screen-watch），
 * 不走页面底部「保存」那一整包配置——切换即保存，桌面 helper 下个周期重读文件生效。
 * 手动右键「看屏幕」不受这个开关影响（但睡着时同样不看）。
 * @module dsh-pet/src/client/settings/screen-watch-card
 */
import type { FunctionComponent } from 'react';
import { ROUTE_PATH } from '../../shared/constants.ts';
import type { SettingsRuntime } from './runtime.ts';
import { makeUiKit } from './ui.ts';

/** 切换后的短反馈。 */
interface SaveFeedback {
  readonly kind: 'ok' | 'err';
  readonly text: string;
}

/**
 * 读取自动窥屏开关。
 *
 * @param fetchImpl - 注入的 fetch；测试用，缺省用全局 fetch。
 * @returns 宿主当前保存的开关值。
 */
export async function fetchScreenWatchEnabled(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const response = await fetchImpl(ROUTE_PATH + '/screen-watch');
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const body = (await response.json()) as { ok?: unknown; enabled?: unknown };
  if (body.ok !== true || typeof body.enabled !== 'boolean') throw new Error('bad response');
  return body.enabled;
}

/**
 * 写入自动窥屏开关。
 *
 * @param enabled - 目标值。
 * @param fetchImpl - 注入的 fetch；测试用，缺省用全局 fetch。
 * @returns 宿主确认后的开关值。
 */
export async function saveScreenWatchEnabled(enabled: boolean, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const response = await fetchImpl(ROUTE_PATH + '/screen-watch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const body = (await response.json()) as { ok?: unknown; enabled?: unknown };
  if (body.ok !== true || typeof body.enabled !== 'boolean') throw new Error('bad response');
  return body.enabled;
}

/**
 * 造「窥屏模式」卡。
 *
 * @param rt - 注入的 react 能力与翻译函数。
 * @returns 卡片组件。
 */
export function makeScreenWatchCard(rt: SettingsRuntime): FunctionComponent {
  const { h, t, useEffect, useState } = rt;
  const { cardHead, toggleCell } = makeUiKit({ h, t });

  return function ScreenWatchCard() {
    const [enabled, setEnabled] = useState<boolean | null>(null);
    const [busy, setBusy] = useState(false);
    const [feedback, setFeedback] = useState<SaveFeedback | null>(null);

    useEffect(() => {
      let alive = true;
      void (async () => {
        try {
          const value = await fetchScreenWatchEnabled();
          if (alive) setEnabled(value);
        } catch {
          if (alive) setFeedback({ kind: 'err', text: t('screenWatchLoadFailed') });
        }
      })();
      return () => {
        alive = false;
      };
    }, []);

    const toggle = (next: boolean): void => {
      if (busy || enabled === null) return;
      setBusy(true);
      setFeedback(null);
      void (async () => {
        try {
          const value = await saveScreenWatchEnabled(next);
          setEnabled(value);
          setFeedback({ kind: 'ok', text: t('screenWatchSaved') });
        } catch {
          setFeedback({ kind: 'err', text: t('screenWatchSaveFailed') });
        } finally {
          setBusy(false);
        }
      })();
    };

    return h('div', {
      className: 'dsh-pet-cfg__card',
      children: [
        cardHead(t('screenWatchTitle'), t('screenWatchHint')),
        h('div', {
          className: 'dsh-pet-cfg__globalItems',
          children: [
            h('div', {
              key: 'screen-watch',
              className: 'dsh-pet-cfg__globalItem',
              children: toggleCell('screenWatchToggle', enabled === true, busy || enabled === null, toggle),
            }),
          ],
        }),
        h('p', { className: 'dsh-pet-cfg__note', children: t('screenWatchNote') }),
        feedback
          ? h('span', {
              key: 'feedback',
              className: 'dsh-pet-cfg__msg' + (feedback.kind === 'err' ? ' is-err' : ''),
              role: 'status',
              children: feedback.text,
            })
          : null,
      ],
    });
  };
}
