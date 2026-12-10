/**
 * 数据根拼接单测：这里错一位，配置、日志与素材会一起落到错目录，症状分散在各处而难定位。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { petDataDir } from './dsh-home.ts';

describe('petDataDir —— 插件数据根', () => {
  test('在 DSH 主目录下拼固定子目录：/home/.dsh → /home/.dsh/dsh-pet', () => {
    assert.equal(petDataDir('/home/.dsh'), join('/home/.dsh', 'dsh-pet'));
  });

  test('主目录末尾带分隔符时归一化：/home/.dsh/ → /home/.dsh/dsh-pet', () => {
    assert.equal(petDataDir('/home/.dsh/'), join('/home/.dsh', 'dsh-pet'));
  });
});
