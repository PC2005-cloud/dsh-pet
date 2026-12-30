/**
 * 动画素材下载卡（src/client/settings/animation-download-card.ts）的契约测试。
 *
 * 卡片走注入的请求替身，网络映射另测；不断言真实下载结果。
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { jsx } from 'react/jsx-runtime';
import { ROUTE_PATH } from '../../shared/constants.ts';
import {
  downloadAnimationAssets,
  makeAnimationDownloadCard,
  type AnimationDownloadRequestResult,
} from './animation-download-card.ts';

interface Node {
  tag: string;
  props: Record<string, unknown>;
}

interface StateCall {
  index: number;
  value: unknown;
}

const h = ((tag: unknown, props: Record<string, unknown>) => ({ tag, props })) as unknown as typeof jsx;

/** 摊平节点树。 */
function nodes(node: unknown): Node[] {
  if (node === null || node === undefined || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(nodes);
  const element = node as Node;
  return [element, ...nodes(element.props?.children)];
}

const byClass = (tree: unknown, cls: string): Node | undefined =>
  nodes(tree).find((node) => String(node.props?.className ?? '').includes(cls));

/** 记录 setter 调用的假 useState；顺序：开合、下载中、反馈。 */
function fakeUseState(initial: unknown[], calls: StateCall[]): never {
  let cursor = 0;
  return ((init: unknown) => {
    const index = cursor++;
    const value = index in initial ? initial[index] : init;
    return [value, (next: unknown) => calls.push({ index, value: next })];
  }) as never;
}

/** 渲染一次卡片；返回树与 setter 调用记录。 */
function renderCard(
  requestDownload: () => Promise<AnimationDownloadRequestResult>,
  options: { initial?: unknown[]; t?: (key: string) => string } = {},
): { tree: unknown; calls: StateCall[] } {
  const calls: StateCall[] = [];
  const t = options.t ?? ((key: string) => key);
  const Card = makeAnimationDownloadCard(
    { h, t, useState: fakeUseState(options.initial ?? [], calls) } as never,
    requestDownload,
  );
  return { tree: Card({}), calls };
}

/** 找到文本匹配的按钮。 */
function buttonWithText(tree: unknown, text: string): Node | undefined {
  return nodes(tree).find((node) => node.tag === 'button' && node.props.children === text);
}

/** 等当前任务队列里的 Promise 都落定后再断言。 */
function flushAsync(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

describe('downloadAnimationAssets —— 宿主接口映射', () => {
  test('POST /anim-download：downloaded 原样带出 written', async () => {
    const calls: Array<{ url: string; method: unknown }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), method: init?.method });
      return Response.json({ ok: true, status: 'downloaded', written: 3 });
    }) as unknown as typeof fetch;

    const result = await downloadAnimationAssets(fetchImpl);

    assert.deepEqual(result, { ok: true, status: 'downloaded', written: 3 });
    assert.deepEqual(calls, [{ url: ROUTE_PATH + '/anim-download', method: 'POST' }]);
  });

  test('already-complete：written 归一为 0', async () => {
    const fetchImpl = (async () =>
      Response.json({ ok: true, status: 'already-complete', written: 0 })) as unknown as typeof fetch;
    assert.deepEqual(await downloadAnimationAssets(fetchImpl), {
      ok: true,
      status: 'already-complete',
      written: 0,
    });
  });

  test('业务失败、非 2xx、非法响应与网络异常一律归一为通用失败', async () => {
    const responses: Array<() => Response | Promise<Response>> = [
      () => Response.json({ ok: false, reason: 'download-failed', message: '动画包下载失败' }),
      () => new Response('', { status: 500 }),
      () => Response.json({ ok: true, status: 'downloaded', written: 'three' }),
      () => {
        throw new Error('offline');
      },
    ];
    for (const respond of responses) {
      const fetchImpl = (async () => respond()) as unknown as typeof fetch;
      assert.deepEqual(await downloadAnimationAssets(fetchImpl), { ok: false });
    }
  });
});

describe('AnimationDownloadCard —— 折叠与内容', () => {
  test('默认收起，标题、问号说明、存储说明和下载按钮都在', () => {
    const { tree } = renderCard(async () => ({ ok: true, status: 'already-complete', written: 0 }));
    const card = byClass(tree, 'dsh-pet-cfg__card');
    assert.ok(String(card?.props.className).includes('is-fold'));
    assert.ok(!String(card?.props.className).includes('is-open'));
    const toggle = byClass(tree, 'dsh-pet-cfg__foldToggle');
    assert.equal(toggle?.props['aria-expanded'], false);
    assert.equal(toggle?.props['aria-controls'], 'pet-cfg-animation-download');
    assert.ok(nodes(tree).some((node) => node.props.children === 'animationDownloadTitle'));
    assert.ok(nodes(tree).some((node) => node.props['data-tip'] === 'animationDownloadHint'));
    assert.ok(nodes(tree).some((node) => node.props.children === 'animationDownloadStorage'));
    assert.ok(buttonWithText(tree, 'animationDownloadButton'));
  });

  test('点标题行切换开合；展开态挂 is-open', () => {
    const { tree: closed, calls: closedCalls } = renderCard(async () => ({
      ok: true,
      status: 'already-complete',
      written: 0,
    }));
    (byClass(closed, 'dsh-pet-cfg__foldToggle')?.props.onClick as () => void)();
    assert.deepEqual(closedCalls, [{ index: 0, value: true }]);

    const { tree: open } = renderCard(async () => ({ ok: true, status: 'already-complete', written: 0 }), {
      initial: [true],
    });
    assert.ok(String(byClass(open, 'dsh-pet-cfg__card')?.props.className).includes('is-open'));
    assert.equal(byClass(open, 'dsh-pet-cfg__foldToggle')?.props['aria-expanded'], true);
  });

  test('下载中：按钮禁用、文案切换为下载中，不显示旧反馈', () => {
    const { tree } = renderCard(async () => ({ ok: true, status: 'already-complete', written: 0 }), {
      initial: [true, true, { kind: '', text: '' }],
    });
    const busy = buttonWithText(tree, 'animationDownloading');
    assert.ok(busy, '下载中应显示对应按钮文案');
    assert.equal(busy?.props.disabled, true);
    assert.equal(byClass(tree, 'dsh-pet-cfg__msg'), undefined);
  });
});

describe('AnimationDownloadCard —— 点击下载', () => {
  test('成功补齐：请求一次，写入数量进入反馈，忙碌解除', async () => {
    let requests = 0;
    const requestDownload = async (): Promise<AnimationDownloadRequestResult> => {
      requests += 1;
      return { ok: true, status: 'downloaded', written: 3 };
    };
    const { tree, calls } = renderCard(requestDownload, {
      initial: [true],
      t: (key) => (key === 'animationDownloadDone' ? 'animationDownloadDone {n}' : key),
    });
    const button = buttonWithText(tree, 'animationDownloadButton');
    assert.ok(button);
    (button?.props.onClick as () => void)();
    await flushAsync();

    assert.equal(requests, 1);
    assert.deepEqual(
      calls.filter((call) => call.index === 1).map((call) => call.value),
      [true, false],
      '下载中开/关应成对出现',
    );
    assert.deepEqual(calls.filter((call) => call.index === 2).slice(-1)[0]?.value, {
      kind: 'ok',
      text: 'animationDownloadDone 3',
    });
  });

  test('已齐全：反馈无需下载文案，不重复触发下载', async () => {
    const { tree, calls } = renderCard(async () => ({ ok: true, status: 'already-complete', written: 0 }), {
      initial: [true],
    });
    (buttonWithText(tree, 'animationDownloadButton')?.props.onClick as () => void)();
    await flushAsync();
    assert.deepEqual(calls.filter((call) => call.index === 2).slice(-1)[0]?.value, {
      kind: 'ok',
      text: 'animationDownloadAlreadyComplete',
    });
  });

  test('失败：反馈错误态并发失败文案，忙碌解除', async () => {
    const { tree, calls } = renderCard(async () => ({ ok: false }), { initial: [true] });
    (buttonWithText(tree, 'animationDownloadButton')?.props.onClick as () => void)();
    await flushAsync();
    assert.deepEqual(calls.filter((call) => call.index === 2).slice(-1)[0]?.value, {
      kind: 'err',
      text: 'animationDownloadFailed',
    });
    assert.deepEqual(
      calls.filter((call) => call.index === 1).map((call) => call.value),
      [true, false],
    );
  });
});
