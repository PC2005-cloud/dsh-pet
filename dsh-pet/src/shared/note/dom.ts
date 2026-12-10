/**
 * 笔记面板的 DOM 叶子：只做 createElement 与 class 赋值。
 *
 * 面板骨架（./parts）与 Markdown 渲染（./markdown）都要造元素，两边各写一份必然漂移。
 * 不设文本以外的属性：type、aria、dataset 都由调用方按语义补。
 * @module dsh-pet/src/shared/note/dom
 */

/**
 * 造一个带 class 的元素。
 *
 * @param tag - 标签名。
 * @param className - 初始 class；空串表示不加。
 * @param text - 初始文本；缺省留空。
 * @returns 尚未挂进文档的元素。
 */
export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
