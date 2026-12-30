/**
 * 动画素材下载卡：独立动作，不属于可保存配置；默认收起，点击按钮由宿主补齐缺失动画。
 *
 * 不处理播放、进度轮询或写盘；请求结果只映射为本地化的成功/失败短句。
 * @module dsh-pet/src/client/settings/animation-download-card
 */
import type { FunctionComponent } from 'react';
import { ROUTE_PATH } from '../../shared/constants.ts';
import type { SettingsRuntime } from './runtime.ts';
import { makeUiKit } from './ui.ts';

/** 折叠卡正文 id。 */
const BODY_ID = 'pet-cfg-animation-download';

/** 下载请求的结果；失败不向上层透出宿主细节。 */
export type AnimationDownloadRequestResult =
  | { readonly ok: true; readonly status: 'already-complete' | 'downloaded'; readonly written: number }
  | { readonly ok: false };

/**
 * 请求宿主检查并补齐缺失动画。
 *
 * @param fetchImpl - 注入的 fetch；测试用，缺省用全局 fetch。
 * @returns 已齐全/已补齐，或通用失败。
 */
export async function downloadAnimationAssets(
  fetchImpl: typeof fetch = fetch,
): Promise<AnimationDownloadRequestResult> {
  try {
    const response = await fetchImpl(ROUTE_PATH + '/anim-download', { method: 'POST' });
    if (!response.ok) return { ok: false };
    const body = (await response.json()) as { ok?: unknown; status?: unknown; written?: unknown };
    if (body.ok !== true) return { ok: false };
    if (body.status === 'already-complete') return { ok: true, status: 'already-complete', written: 0 };
    if (
      body.status === 'downloaded' &&
      typeof body.written === 'number' &&
      Number.isInteger(body.written) &&
      body.written >= 0
    ) {
      return { ok: true, status: 'downloaded', written: body.written };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

/** 卡片内的短反馈。 */
interface CardFeedback {
  readonly kind: 'ok' | 'err' | '';
  readonly text: string;
}

/**
 * 造动画素材下载卡。
 *
 * @param rt - 注入的 react 能力与翻译函数。
 * @param requestDownload - 下载请求实现；测试可替换，缺省调用宿主接口。
 * @returns 卡片组件。
 */
export function makeAnimationDownloadCard(
  rt: SettingsRuntime,
  requestDownload: () => Promise<AnimationDownloadRequestResult> = downloadAnimationAssets,
): FunctionComponent {
  const { h, t, useState } = rt;
  const { foldCard } = makeUiKit({ h, t });

  return function AnimationDownloadCard() {
    const [open, setOpen] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const [feedback, setFeedback] = useState<CardFeedback>({ kind: '', text: '' });

    const download = (): void => {
      setDownloading(true);
      setFeedback({ kind: '', text: '' });
      void (async () => {
        try {
          const result = await requestDownload();
          if (!result.ok) {
            setFeedback({ kind: 'err', text: t('animationDownloadFailed') });
            return;
          }
          if (result.status === 'already-complete') {
            setFeedback({ kind: 'ok', text: t('animationDownloadAlreadyComplete') });
            return;
          }
          setFeedback({ kind: 'ok', text: t('animationDownloadDone').replace('{n}', String(result.written)) });
        } catch {
          setFeedback({ kind: 'err', text: t('animationDownloadFailed') });
        } finally {
          setDownloading(false);
        }
      })();
    };

    return foldCard({
      id: BODY_ID,
      title: t('animationDownloadTitle'),
      hint: t('animationDownloadHint'),
      body: [
        h('p', { key: 'storage', className: 'dsh-pet-cfg__note', children: t('animationDownloadStorage') }),
        h('div', {
          key: 'action',
          className: 'dsh-pet-cfg__row',
          children: [
            h('button', {
              key: 'download',
              type: 'button',
              className: 'dsh-pet-cfg__btn is-sm',
              disabled: downloading,
              onClick: download,
              children: t(downloading ? 'animationDownloading' : 'animationDownloadButton'),
            }),
          ],
        }),
        feedback.text
          ? h('span', {
              key: 'feedback',
              className: 'dsh-pet-cfg__msg' + (feedback.kind === 'err' ? ' is-err' : ''),
              role: 'status',
              children: feedback.text,
            })
          : null,
      ],
      open,
      onToggle: () => setOpen(!open),
    });
  };
}
