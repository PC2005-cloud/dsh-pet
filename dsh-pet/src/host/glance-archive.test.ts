/**
 * 看屏幕截图归档契约：命名、魔数扩展名、目录开关、重名后缀、不自动清理旧归档。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  archiveExtOf,
  archiveGlanceShot,
  archiveStamp,
  deleteGlanceArchivedFile,
  resolveGlanceArchivedFile,
} from './glance-archive.ts';
import { SCREEN_WATCH_DEFAULT_DIR, screenWatchSaveOf } from './screen-watch-config.ts';

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe('归档命名与扩展名', () => {
  test('archiveStamp 用本地时间补零', () => {
    assert.equal(archiveStamp(new Date(2026, 11, 31, 22, 45, 3)), '2026-12-31_224503');
    assert.equal(archiveStamp(new Date(2027, 0, 5, 9, 7, 9)), '2027-01-05_090709');
  });

  test('archiveExtOf 按魔数识别 JPEG / PNG / WebP / GIF', () => {
    assert.equal(archiveExtOf(JPEG), 'jpg');
    assert.equal(archiveExtOf(PNG), 'png');
    assert.equal(archiveExtOf(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), 'webp');
    assert.equal(archiveExtOf(Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), 'gif');
  });
});

describe('archiveGlanceShot', () => {
  test('save.enabled=false → 不写文件', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-pet-arch-'));
    try {
      await writeFile(join(root, 'screen-watch.json'), JSON.stringify({ save: { enabled: false, dir: join(root, 'out') } }));
      const result = await archiveGlanceShot({ userRoot: root, bytes: JPEG, trigger: 'auto' });
      assert.deepEqual(result, { saved: false });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test('正常路径：写入 <时间>_<trigger>.jpg，重名自动加 -2，旧归档不被自动删除', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-pet-arch-'));
    const out = join(root, 'shots');
    try {
      await writeFile(
        join(root, 'screen-watch.json'),
        JSON.stringify({ save: { enabled: true, dir: out } }),
      );
      const now = new Date(2026, 11, 31, 22, 55, 30);
      const first = await archiveGlanceShot({ userRoot: root, bytes: JPEG, trigger: 'auto', now });
      assert.equal(first.saved, true);
      assert.equal(first.path, join(out, '2026-12-31_225530_auto.jpg'));
      assert.equal(first.name, '2026-12-31_225530_auto.jpg');
      const second = await archiveGlanceShot({ userRoot: root, bytes: JPEG, trigger: 'auto', now });
      assert.equal(second.path, join(out, '2026-12-31_225530_auto-2.jpg'));
      assert.equal(second.name, '2026-12-31_225530_auto-2.jpg');
      assert.deepEqual([...((await readFile(second.path!)) as Uint8Array)], [...JPEG]);

      // 造一个 8 天前的旧归档与一个无关旧文件：再归档一次也不该删掉它们（已移除自动清理）
      const old = join(out, '2026-12-20_100000_manual.jpg');
      const unrelated = join(out, '我的便签.txt');
      await writeFile(old, 'old');
      await writeFile(unrelated, 'keep');
      const oldTime = new Date(now.getTime() - 8 * 24 * 60 * 60 * 1000);
      await utimes(old, oldTime, oldTime);
      await utimes(unrelated, oldTime, oldTime);
      const manual = await archiveGlanceShot({ userRoot: root, bytes: JPEG, trigger: 'manual', now });
      assert.equal(manual.saved, true);
      assert.deepEqual((await readdir(out)).sort(), [
        '2026-12-20_100000_manual.jpg',
        '2026-12-31_225530_auto-2.jpg',
        '2026-12-31_225530_auto.jpg',
        '2026-12-31_225530_manual.jpg',
        '我的便签.txt',
      ]);
      assert.equal(await readFile(old, 'utf8'), 'old');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test('旧配置里的 maxDays 被忽略、不会自动删旧图；配置 JSON 写坏时按不归档处理', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-pet-arch-'));
    const out = join(root, 'shots');
    try {
      await mkdir(out, { recursive: true });
      const old = join(out, '2026-12-01_000000_auto.jpg');
      await writeFile(old, 'old');
      const oldTime = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
      await utimes(old, oldTime, oldTime);
      await writeFile(
        join(root, 'screen-watch.json'),
        JSON.stringify({ save: { enabled: true, dir: out, maxDays: 1 } }),
      );
      const archived = await archiveGlanceShot({ userRoot: root, bytes: JPEG, trigger: 'manual' });
      assert.equal(archived.saved, true);
      assert.deepEqual(await readdir(out), ['2026-12-01_000000_auto.jpg', archived.name].sort());
      assert.equal(await readFile(old, 'utf8'), 'old', '旧归档必须还在');

      await writeFile(join(root, 'screen-watch.json'), '{broken');
      assert.deepEqual(await archiveGlanceShot({ userRoot: root, bytes: JPEG, trigger: 'manual' }), { saved: false });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('resolveGlanceArchivedFile', () => {
  test('按归档文件名找回截图并给出类型；非法名/路径穿越/不存在都拒绝，关掉归档开关后旧图仍可取', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-pet-resolve-'));
    const out = join(root, 'shots');
    try {
      await mkdir(out, { recursive: true });
      const name = '2026-12-31_225530_auto.jpg';
      await writeFile(join(out, name), JPEG);
      await writeFile(join(root, 'screen-watch.json'), JSON.stringify({ save: { enabled: true, dir: out } }));

      const found = await resolveGlanceArchivedFile(root, name);
      assert.equal(found?.file, join(out, name));
      assert.equal(found?.contentType, 'image/jpeg');
      assert.equal((await resolveGlanceArchivedFile(root, '2026-12-31_225530_auto-2.png'))?.contentType, undefined);
      await writeFile(join(out, '2026-12-31_225530_manual.png'), PNG);
      assert.equal((await resolveGlanceArchivedFile(root, '2026-12-31_225530_manual.png'))?.contentType, 'image/png');

      // 不是本功能命名 / 带路径 / 不存在的文件：一律 undefined
      for (const bad of [
        '../screen-watch.json',
        '..\\screen-watch.json',
        'secret.jpg',
        '2026-12-31_225530_auto.exe',
        '2026-12-31_225530_auto.jpg/x',
        '2026-12-30_000000_auto.jpg',
        '',
      ]) {
        assert.equal(await resolveGlanceArchivedFile(root, bad), undefined, bad);
      }

      // 关掉归档开关后旧图仍可回看（目录还按配置读）
      await writeFile(join(root, 'screen-watch.json'), JSON.stringify({ save: { enabled: false, dir: out } }));
      assert.equal((await resolveGlanceArchivedFile(root, name))?.file, join(out, name));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('deleteGlanceArchivedFile', () => {
  test('只删合法归档名对应的那张图；不存在/非法名/路径穿越返回 false，绝不误删别的文件', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-pet-del-'));
    const out = join(root, 'shots');
    try {
      await mkdir(out, { recursive: true });
      const name = '2026-12-31_225530_auto.jpg';
      await writeFile(join(out, name), JPEG);
      await writeFile(join(out, 'secret.jpg'), JPEG);
      await writeFile(join(out, 'keep.txt'), 'keep');
      await writeFile(join(root, 'screen-watch.json'), JSON.stringify({ save: { enabled: true, dir: out } }));

      assert.equal(await deleteGlanceArchivedFile(root, '../screen-watch.json'), false);
      assert.equal(await deleteGlanceArchivedFile(root, 'secret.jpg'), false, '不是本功能命名的文件不能删');
      assert.equal(await deleteGlanceArchivedFile(root, ''), false);
      assert.deepEqual((await readdir(out)).sort(), ['2026-12-31_225530_auto.jpg', 'keep.txt', 'secret.jpg']);

      assert.equal(await deleteGlanceArchivedFile(root, name), true);
      assert.deepEqual((await readdir(out)).sort(), ['keep.txt', 'secret.jpg']);
      assert.equal(await deleteGlanceArchivedFile(root, name), false, '已经删掉/不存在：false 而不是抛错');
      assert.deepEqual(JSON.parse(await readFile(join(root, 'screen-watch.json'), 'utf8')).save.dir, out);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('screenWatchSaveOf', () => {
  test('缺字段回默认（enabled / dir）；旧配置里的 maxDays 字段忽略', () => {
    assert.deepEqual(screenWatchSaveOf(undefined), { enabled: true, dir: SCREEN_WATCH_DEFAULT_DIR });
    assert.deepEqual(screenWatchSaveOf(JSON.stringify({ save: { enabled: false, dir: ' D:\\shots ', maxDays: 3 } })), {
      enabled: false,
      dir: 'D:\\shots',
    });
    assert.equal(screenWatchSaveOf('{"save":{"enabled":"false"}}').enabled, true);
    assert.equal(screenWatchSaveOf('{broken').enabled, false);
  });
});
