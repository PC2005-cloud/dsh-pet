/**
 * 本地图片存储的契约：内容寻址保存、四种格式的尺寸解析、哈希校验与非法 ID 拒绝。
 *
 * 用真实文件与临时目录，不碰 DSH 附件服务。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { localImageDir, localImageFilePath, readLocalImage, saveLocalImages } from './local-image-store.ts';
import { localImageDigest, localImageId } from '../shared/image-ids.ts';

function png(width: number, height: number): Buffer {
  const data = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(data, 0);
  data.writeUInt32BE(13, 8);
  data.write('IHDR', 12, 'latin1');
  data.writeUInt32BE(width, 16);
  data.writeUInt32BE(height, 20);
  return data;
}

function gif(width: number, height: number): Buffer {
  const data = Buffer.alloc(16);
  data.write('GIF89a', 0, 'latin1');
  data.writeUInt16LE(width, 6);
  data.writeUInt16LE(height, 8);
  return data;
}

function jpeg(width: number, height: number): Buffer {
  const data = Buffer.alloc(29);
  data[0] = 0xff;
  data[1] = 0xd8;
  data[2] = 0xff;
  data[3] = 0xe0;
  data.writeUInt16BE(16, 4);
  data[20] = 0xff;
  data[21] = 0xc0;
  data.writeUInt16BE(7, 22);
  data[24] = 8;
  data.writeUInt16BE(height, 25);
  data.writeUInt16BE(width, 27);
  return data;
}

function webpHeader(width: number, height: number, tag: 'VP8X' | 'VP8 ' | 'VP8L'): Buffer {
  const length = tag === 'VP8L' ? 25 : 30;
  const data = Buffer.alloc(length);
  data.write('RIFF', 0, 'latin1');
  data.writeUInt32LE(length - 8, 4);
  data.write('WEBP', 8, 'latin1');
  data.write(tag, 12, 'latin1');
  if (tag === 'VP8X') {
    data.writeUInt32LE(10, 16);
    data[24] = (width - 1) & 0xff;
    data[25] = ((width - 1) >> 8) & 0xff;
    data[26] = ((width - 1) >> 16) & 0xff;
    data[27] = (height - 1) & 0xff;
    data[28] = ((height - 1) >> 8) & 0xff;
    data[29] = ((height - 1) >> 16) & 0xff;
  } else if (tag === 'VP8 ') {
    data[23] = 0x9d;
    data[24] = 0x01;
    data[25] = 0x2a;
    data.writeUInt16LE(width, 26);
    data.writeUInt16LE(height, 28);
  } else {
    data[20] = 0x2f;
    const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
    data.writeUInt32LE(bits, 21);
  }
  return data;
}

async function withRoot(run: (root: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pet-local-image-'));
  try {
    await run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('本地图片存储', () => {
  test('保存并读取 PNG：内容寻址、元数据与真实类型', async () => {
    await withRoot(async (root) => {
      const data = png(8, 6);
      const [ref] = await saveLocalImages(root, [{ data, mediaType: 'image/png' }]);
      assert.ok(ref);
      assert.match(ref.attachmentId, /^local:sha256:[a-f0-9]{64}$/);
      const digest = localImageDigest(ref.attachmentId);
      assert.ok(digest);
      assert.equal(ref.attachmentId, localImageId(digest));
      assert.equal(ref.mediaType, 'image/png');
      assert.equal(ref.bytes, data.length);
      assert.equal(ref.width, 8);
      assert.equal(ref.height, 6);
      const file = localImageFilePath(root, ref.attachmentId);
      assert.equal(file, join(localImageDir(root), digest.slice(0, 2), digest));
      assert.equal(existsSync(file!), true);
      const read = readLocalImage(root, ref.attachmentId);
      assert.ok(read);
      assert.equal(read.mediaType, 'image/png');
      assert.deepEqual(read.data, data);
    });
  });

  for (const [label, make, mediaType, width, height] of [
    ['GIF', (w: number, h: number) => gif(w, h), 'image/gif', 12, 7],
    ['JPEG', (w: number, h: number) => jpeg(w, h), 'image/jpeg', 14, 9],
    ['WebP VP8X', (w: number, h: number) => webpHeader(w, h, 'VP8X'), 'image/webp', 11, 5],
    ['WebP VP8', (w: number, h: number) => webpHeader(w, h, 'VP8 '), 'image/webp', 13, 4],
    ['WebP VP8L', (w: number, h: number) => webpHeader(w, h, 'VP8L'), 'image/webp', 10, 8],
  ] as const) {
    test(`${label} 保存后宽高与真实媒体类型正确`, async () => {
      await withRoot(async (root) => {
        const data = make(width, height);
        const [ref] = await saveLocalImages(root, [{ data, mediaType }]);
        assert.ok(ref);
        assert.equal(ref.mediaType, mediaType);
        assert.equal(ref.width, width);
        assert.equal(ref.height, height);
        const read = readLocalImage(root, ref.attachmentId);
        assert.ok(read);
        assert.equal(read.mediaType, mediaType);
        assert.deepEqual(read.data, data);
      });
    });
  }

  test('相同内容重复保存返回同一个引用', async () => {
    await withRoot(async (root) => {
      const input = [{ data: png(3, 2), mediaType: 'image/png' as const }];
      const first = await saveLocalImages(root, input);
      const second = await saveLocalImages(root, input);
      assert.deepEqual(second, first);
    });
  });

  test('媒体类型与内容不符、尺寸不可识别或超出上限时拒绝保存', async () => {
    await withRoot(async (root) => {
      await assert.rejects(
        saveLocalImages(root, [{ data: png(1, 1), mediaType: 'image/jpeg' }]),
        /图片内容与声明的类型不一致/,
      );
      await assert.rejects(saveLocalImages(root, [{ data: png(0, 0), mediaType: 'image/png' }]), /无法识别图片尺寸/);
      const huge = Buffer.alloc(5 * 1024 * 1024 + 1);
      png(1, 1).copy(huge, 0);
      await assert.rejects(saveLocalImages(root, [{ data: huge, mediaType: 'image/png' }]), /图片过大/);
    });
  });

  test('对象被替换后哈希不符，读取按不存在处理', async () => {
    await withRoot(async (root) => {
      const [ref] = await saveLocalImages(root, [{ data: png(2, 2), mediaType: 'image/png' }]);
      assert.ok(ref);
      const file = localImageFilePath(root, ref.attachmentId);
      assert.ok(file);
      writeFileSync(file, gif(3, 3));
      assert.equal(readLocalImage(root, ref.attachmentId), undefined);
    });
  });

  test('非法 ID 或缺失对象不解析本地路径', async () => {
    await withRoot(async (root) => {
      assert.equal(localImageFilePath(root, 'sha256:' + 'a'.repeat(64)), undefined);
      assert.equal(localImageFilePath(root, 'local:sha256:' + 'A'.repeat(64)), undefined);
      assert.equal(localImageFilePath(root, 'local:sha256:' + 'a'.repeat(63)), undefined);
      assert.equal(readLocalImage(root, 'local:sha256:' + 'a'.repeat(64)), undefined);
    });
  });
});
