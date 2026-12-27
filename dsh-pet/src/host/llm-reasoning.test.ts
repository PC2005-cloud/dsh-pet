/**
 * 思考档位自动选择测试：验证关闭优先、最低档回落与查询失败时的保守省略。
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { selectReasoningEffort } from './llm-reasoning.ts';

/** 造只提供 resolveModelInfo 的 ctx。 */
function ctxWithInfo(info: unknown) {
  return { llm: { resolveModelInfo: async () => info } };
}

describe('selectReasoningEffort', () => {
  test('声明了 off → 优先选 off，不按数组位置判断', async () => {
    const effort = await selectReasoningEffort(
      ctxWithInfo({
        reasoning: {
          efforts: [{ id: 'low' }, { id: 'high' }, { id: 'off' }, { id: 'max' }],
        },
      }),
      'provider',
      'model',
    );
    assert.equal(effort, 'off');
  });

  test('没有 off → 取 DSH 声明顺序的最低档', async () => {
    const effort = await selectReasoningEffort(
      ctxWithInfo({
        reasoning: {
          efforts: [{ id: 'low' }, { id: 'high' }, { id: 'max' }],
        },
      }),
      'provider',
      'model',
    );
    assert.equal(effort, 'low');
  });

  test('没有 reasoning 元数据 → 返回 undefined', async () => {
    assert.equal(await selectReasoningEffort(ctxWithInfo({}), 'provider', 'model'), undefined);
  });

  test('档位列表为空 → 返回 undefined', async () => {
    assert.equal(
      await selectReasoningEffort(ctxWithInfo({ reasoning: { efforts: [] } }), 'provider', 'model'),
      undefined,
    );
  });

  test('能力查询失败 → 保守返回 undefined，不向上抛错', async () => {
    const ctx = {
      llm: {
        resolveModelInfo: async () => {
          throw new Error('模型能力不可用');
        },
      },
    };
    assert.equal(await selectReasoningEffort(ctx, 'provider', 'model'), undefined);
  });

  test('LLM 服务缺少 resolveModelInfo → 返回 undefined', async () => {
    assert.equal(await selectReasoningEffort({ llm: {} }, 'provider', 'model'), undefined);
    assert.equal(await selectReasoningEffort({}, 'provider', 'model'), undefined);
  });

  test('按实际 provider/model 查询能力', async () => {
    const calls: string[] = [];
    const ctx = {
      llm: {
        resolveModelInfo: async (provider: string, model: string) => {
          calls.push(provider + '/' + model);
          return { reasoning: { efforts: [{ id: 'minimal' }] } };
        },
      },
    };
    const effort = await selectReasoningEffort(ctx, 'provider', 'model');
    assert.equal(effort, 'minimal');
    assert.deepEqual(calls, ['provider/model']);
  });
});
