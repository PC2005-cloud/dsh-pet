/**
 * 图片附件 ID 的来源判断：DSH 附件沿用 `sha256:`，独立模式本地图片使用 `local:sha256:`。
 */
export const LOCAL_IMAGE_ID_PREFIX = 'local:';
export const DSH_IMAGE_ID_PREFIX = 'sha256:';

const LOCAL_IMAGE_ID = /^local:sha256:[a-f0-9]{64}$/;
const DSH_IMAGE_ID = /^sha256:[a-f0-9]{64}$/;

/**
 * 生成本地图片 ID。
 * @param digest - 图片字节的 SHA-256 十六进制摘要。
 * @returns 带本地前缀的附件 ID。
 */
export function localImageId(digest: string): string {
  return LOCAL_IMAGE_ID_PREFIX + DSH_IMAGE_ID_PREFIX + digest;
}

/**
 * 判断是否为独立模式本地图片 ID。
 * @param id - 附件 ID。
 * @returns 是本地图片 ID 时为 true。
 */
export function isLocalImageId(id: string): boolean {
  return LOCAL_IMAGE_ID.test(id);
}

/**
 * 判断是否为 DSH 附件 ID。
 * @param id - 附件 ID。
 * @returns 是 DSH 图片 ID 时为 true。
 */
export function isDshImageId(id: string): boolean {
  return DSH_IMAGE_ID.test(id);
}

/**
 * 从本地图片 ID 取出 SHA-256 摘要。
 * @param id - 附件 ID。
 * @returns 64 位十六进制摘要；不是本地图片 ID 时为 undefined。
 */
export function localImageDigest(id: string): string | undefined {
  if (!isLocalImageId(id)) return undefined;
  return id.slice(LOCAL_IMAGE_ID_PREFIX.length + DSH_IMAGE_ID_PREFIX.length);
}
