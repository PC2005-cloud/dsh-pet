/**
 * screen-watch.json 的截图归档设置解析：缺字段回默认、目录保留、坏 JSON 按不归档。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { SCREEN_WATCH_DEFAULT_DIR, screenWatchSaveOf } from './screen-watch-config.ts';

describe('screenWatchSaveOf', () => {
  test('缺字段回默认（enabled=true、默认目录）', () => {
    assert.deepEqual(screenWatchSaveOf(undefined), { enabled: true, dir: SCREEN_WATCH_DEFAULT_DIR });
    assert.deepEqual(screenWatchSaveOf(''), { enabled: true, dir: SCREEN_WATCH_DEFAULT_DIR });
  });

  test('自定义目录与 enabled=false 保留；无关字段忽略', () => {
    assert.deepEqual(screenWatchSaveOf(JSON.stringify({ save: { enabled: false, dir: ' D:\\shots ', extra: 3 } })), {
      enabled: false,
      dir: 'D:\\shots',
    });
    assert.equal(screenWatchSaveOf('{"save":{"enabled":"false"}}').enabled, true);
  });

  test('JSON 写坏按不归档处理', () => {
    assert.equal(screenWatchSaveOf('{broken').enabled, false);
  });
});
