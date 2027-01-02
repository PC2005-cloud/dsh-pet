/**
 * 独立模式本地图片存储：按 SHA-256 内容寻址保存图片，供聊天历史显示与模型输入复用。
 *
 * 只管理插件 `userRoot/images` 下的图片对象；不负责清理，也不接受 DSH 附件 ID。
 * 图片格式、尺寸与哈希在写入时校验；读取时再验哈希，避免损坏对象被当成有效图片。
 * @module dsh-pet/src/host/local-image-store
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { IMAGE_HEAD_BYTES, imageTypeOf } from './http.ts';
import type { PetImageMediaType, PetImageRef } from './image-attachment.ts';
import { localImageDigest, localImageId } from '../shared/image-ids.ts';

/** 本地单张图片的字节上限；与 DSH 附件服务默认预算一致。 */
const MAX_LOCAL_IMAGE_BYTES = 5 * 1024 * 1024;

/** 写入本地图片存储的一张图片。 */
export interface LocalImageInput {
  readonly data: Uint8Array;
  readonly mediaType: PetImageMediaType;
}

/** 读取本地图片存储得到的内容。 */
export interface LocalImageRead {
  readonly mediaType: PetImageMediaType;
  readonly data: Buffer;
}

/**
 * 本地图片目录。
 * @param userRoot - 插件用户数据根；已跟随本地数据目录开关。
 * @returns `<userRoot>/images`。
 */
export function localImageDir(userRoot: string): string {
  return join(userRoot, 'images');
}

/**
 * 本地图片对象路径；只接受带合法摘要的本地图片 ID。
 * @param userRoot - 插件用户数据根。
 * @param id - 本地图片 ID。
 * @returns 对象绝对路径；ID 非法时为 undefined。
 */
export function localImageFilePath(userRoot: string, id: string): string | undefined {
  const digest = localImageDigest(id);
  if (digest === undefined) return undefined;
  return join(localImageDir(userRoot), digest.slice(0, 2), digest);
}

/**
 * 从图片头解析宽高；只解析本存储接受的四种格式。
 * @param data - 图片字节。
 * @param mediaType - 已确认的媒体类型。
 * @returns 宽高；格式或数据损坏时返回 undefined。
 */
function imageDimensions(data: Buffer, mediaType: PetImageMediaType): { width: number; height: number } | undefined {
  if (mediaType === 'image/png') {
    if (data.length < 24) return undefined;
    return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  }
  if (mediaType === 'image/gif') {
    if (data.length < 10) return undefined;
    return { width: data.readUInt16LE(6), height: data.readUInt16LE(8) };
  }
  if (mediaType === 'image/webp') {
    if (data.length < 25) return undefined;
    const tag = data.toString('latin1', 12, 16);
    if (tag === 'VP8X' && data.length >= 30) {
      return {
        width: 1 + (data[24]! | (data[25]! << 8) | (data[26]! << 16)),
        height: 1 + (data[27]! | (data[28]! << 8) | (data[29]! << 16)),
      };
    }
    if (tag === 'VP8 ' && data.length >= 30) {
      if (data[23] !== 0x9d || data[24] !== 0x01 || data[25] !== 0x2a) return undefined;
      return { width: data.readUInt16LE(26) & 0x3fff, height: data.readUInt16LE(28) & 0x3fff };
    }
    if (tag === 'VP8L') {
      if (data[20] !== 0x2f) return undefined;
      const bits = data.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    return undefined;
  }
  if (mediaType === 'image/jpeg') {
    let offset = 2;
    while (offset + 3 < data.length) {
      if (data[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = data[offset + 1]!;
      if (marker === 0xff) {
        offset += 1;
        continue;
      }
      offset += 2;
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 1 >= data.length) return undefined;
      const length = data.readUInt16BE(offset);
      if (length < 2 || offset + length > data.length) return undefined;
      const isFrame =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isFrame) {
        if (length < 7) return undefined;
        return { width: data.readUInt16BE(offset + 5), height: data.readUInt16BE(offset + 3) };
      }
      offset += length;
    }
    return undefined;
  }
  return undefined;
}

/**
 * 保存一批图片到本地存储；相同字节只写一份。
 * @param userRoot - 插件用户数据根。
 * @param inputs - 已解码的图片字节与声明类型。
 * @returns 与入参同序的图片引用。
 * @throws 图片过大、类型与内容不符、尺寸无法识别或写入失败时。
 */
export async function saveLocalImages(userRoot: string, inputs: readonly LocalImageInput[]): Promise<PetImageRef[]> {
  const refs: PetImageRef[] = [];
  for (const input of inputs) {
    if (input.data.length > MAX_LOCAL_IMAGE_BYTES) throw new Error('图片过大（上限 5 MiB）');
    const data = Buffer.from(input.data);
    const headerSize = Math.min(IMAGE_HEAD_BYTES, data.length);
    const actual = imageTypeOf(data.subarray(0, headerSize), headerSize);
    if (actual !== input.mediaType) throw new Error('图片内容与声明的类型不一致');
    const size = imageDimensions(data, input.mediaType);
    if (size === undefined || size.width <= 0 || size.height <= 0) throw new Error('无法识别图片尺寸');
    const digest = createHash('sha256').update(data).digest('hex');
    const id = localImageId(digest);
    const file = localImageFilePath(userRoot, id);
    if (file === undefined) throw new Error('无法生成本地图片路径');
    await mkdir(dirname(file), { recursive: true });
    if (!existsSync(file)) {
      const temp = join(dirname(file), '.' + digest + '.' + process.pid + '.' + randomUUID() + '.tmp');
      try {
        await writeFile(temp, data);
        await rename(temp, file);
      } catch (error) {
        await unlink(temp).catch(() => {});
        throw error;
      }
    }
    refs.push({
      attachmentId: id,
      mediaType: input.mediaType,
      bytes: data.length,
      width: size.width,
      height: size.height,
    });
  }
  return refs;
}

/**
 * 按本地图片 ID 读取对象；哈希不符或类型不明时按不存在处理。
 * @param userRoot - 插件用户数据根。
 * @param id - 本地图片 ID。
 * @returns 图片字节与真实媒体类型；不可用时返回 undefined。
 */
export function readLocalImage(userRoot: string, id: string): LocalImageRead | undefined {
  const digest = localImageDigest(id);
  const file = localImageFilePath(userRoot, id);
  if (digest === undefined || file === undefined || !existsSync(file)) return undefined;
  try {
    const data = readFileSync(file);
    if (createHash('sha256').update(data).digest('hex') !== digest) return undefined;
    const headerSize = Math.min(IMAGE_HEAD_BYTES, data.length);
    const actual = imageTypeOf(data.subarray(0, headerSize), headerSize);
    if (actual !== 'image/png' && actual !== 'image/jpeg' && actual !== 'image/webp' && actual !== 'image/gif') {
      return undefined;
    }
    return { mediaType: actual, data };
  } catch {
    return undefined;
  }
}
