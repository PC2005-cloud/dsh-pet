/**
 * 一级菜单选显的契约测试：不配原样返回、列出即显示、未知键忽略、重复键只认一次。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { applyMenuConfig, menuKeyOf } from './filter.ts';
import type { MenuBranch, MenuLeaf, MenuNode } from './types.ts';

const leaf = (action: MenuLeaf['action'], label = String(action)): MenuLeaf => ({ label, action });

/** 覆盖叶子、带 id 的分支、没有 id 的分支三种形态。 */
const tree = (): MenuNode[] => [
  leaf('show-balance', '查看余额'),
  leaf('whisper', '碎碎念'),
  leaf('chat', '对话'),
  { id: 'anim', label: '动作', children: [] } satisfies MenuBranch,
  { label: '无 id 分支', children: [] } satisfies MenuBranch,
];

describe('applyMenuConfig —— 一级菜单选显', () => {
  test('不配或空数组：原样返回入参（同一引用），默认行为零变化', () => {
    const nodes = tree();
    assert.equal(applyMenuConfig(nodes, undefined), nodes);
    assert.equal(applyMenuConfig(nodes, []), nodes);
  });

  test('列出即显示，数组顺序即显示顺序', () => {
    const out = applyMenuConfig(tree(), ['chat', 'show-balance']);
    assert.deepEqual(
      out.map((node) => node.label),
      ['对话', '查看余额'],
      '只留列出的两项，且按配置顺序',
    );
  });

  test('未列出的项不显示', () => {
    const out = applyMenuConfig(tree(), ['whisper']);
    assert.equal(out.length, 1, '只应剩一项');
    assert.equal(out[0]?.label, '碎碎念');
  });

  test('未知键静默忽略，不影响其它项', () => {
    const out = applyMenuConfig(tree(), ['不存在的键', 'chat']);
    assert.deepEqual(
      out.map((node) => node.label),
      ['对话'],
      '未知键既不报错也不占位',
    );
  });

  test('重复键只出现一次，停在第一次的位置', () => {
    const out = applyMenuConfig(tree(), ['chat', 'show-balance', 'chat']);
    assert.deepEqual(
      out.map((node) => node.label),
      ['对话', '查看余额'],
      '同一个键第二次出现应被丢弃',
    );
  });

  test('一个键都没命中：给空数组，调用方据此不弹菜单', () => {
    assert.deepEqual(applyMenuConfig(tree(), ['nope']), []);
  });

  test('分支按 id 匹配；没有 id 的分支退回 label', () => {
    const out = applyMenuConfig(tree(), ['anim', '无 id 分支']);
    assert.deepEqual(
      out.map((node) => node.label),
      ['动作', '无 id 分支'],
      '分支 id 与 label 两条路都要能用',
    );
  });

  test('键前后空白被裁掉，纯空白键忽略', () => {
    const out = applyMenuConfig(tree(), [' chat ', '   ']);
    assert.deepEqual(
      out.map((node) => node.label),
      ['对话'],
      '空白不该让一项失效，也不该凭空多一项',
    );
  });
});

describe('menuKeyOf —— 节点键', () => {
  test('叶子取 action', () => {
    assert.equal(menuKeyOf(leaf('chat')), 'chat');
  });

  test('睡眠入口的 wake 归一成 sleep，配置只需记一个键', () => {
    assert.equal(menuKeyOf(leaf('wake')), 'sleep');
    assert.equal(menuKeyOf(leaf('sleep')), 'sleep');
  });

  test('动画叶子没有 action：给 undefined，配置里无法误指', () => {
    assert.equal(menuKeyOf({ label: '待机', anim: '待机' }), undefined);
  });

  test('分支优先取 id，没有 id 才用 label', () => {
    assert.equal(menuKeyOf({ id: 'display', label: '显示位置', children: [] }), 'display');
    assert.equal(menuKeyOf({ label: '临时分支', children: [] }), '临时分支');
  });
});
