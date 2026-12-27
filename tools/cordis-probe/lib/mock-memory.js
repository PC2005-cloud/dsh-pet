/**
 * Mock 对话实现：同时提供召回、生成、接收、碎碎念生成四个环节，验证 `petApi7340.memory` 的完整入口。
 *
 * - `generate` 接管回复生成：回一段带标记的文本，模型完全不参与，一眼能看出这一轮是 mock 回的。
 * - `recall` 只在问「记得 / 之前 / 上次」时注入最近一轮，并要求模型复读标记。
 * - `capture` 收下每一轮，供下一次召回使用。
 * - `whisper` 接管碎碎念生成：回一段带标记的文本，并带上触发来源与核心选中的配图名。
 *
 * 不联网、不落盘；进程内存态，重启即空。
 * @module dsh-cordis-probe/mock-memory
 */

/** 每只宠物保留的轮数上限：超出的从最旧的开始丢。 */
const MAX_TURNS = 5;

/** 触发召回的问句特征：只认「问记忆」的话，普通闲聊不注入。 */
const RECALL_PATTERN = /(记得|之前|上次|说过|聊过)/;

/** 召回时必须复读的标记：模型复读它 = recall 生效；原生历史不可能产生这段文字。 */
export const MOCK_RECALL_MARKER = '[MOCK-RECALL-OK]';

/** 生成文本的固定前缀：回复里出现它 = 这一轮由 mock 生成，内置生成没有参与。 */
export const MOCK_GENERATE_MARKER = '[MOCK-GENERATE]';

/** 碎碎念文本的固定前缀：气泡里出现它 = 这一句由 mock 的 whisper 节点生成。 */
export const MOCK_WHISPER_MARKER = '[MOCK-WHISPER]';

/**
 * 造一个 mock 对话 provider。
 *
 * @returns 可直接交给 `petApi7340.memory.register` 的定义。
 */
export function createMockMemoryProvider() {
  /** petId -> 最近 5 轮 `{ userText, replyText, ts }`。 */
  const turns = new Map();

  return {
    id: 'mock-memory',
    name: 'Mock 对话',

    /**
     * 接管生成：回一段带标记的文本，并把这一轮实际收到的输入原样带上。
     *
     * `userText` 是**召回之后**的那份，所以回复里能看到 recall 有没有改写它。
     *
     * @param input - `{ userText, history }`；其余字段本 mock 不用。
     * @returns 固定成功的结果，形状与内置生成一致。
     */
    generate({ userText, history }) {
      const count = Array.isArray(history) ? history.length : 0;
      return {
        ok: true,
        text: MOCK_GENERATE_MARKER + ' 收到「' + userText + '」，历史 ' + count + ' 条',
      };
    },

    /**
     * 生成前召回：只有问句命中特征时才返回补丁，否则保持原内容。
     *
     * @param input - `{ petId, userText }`；其余字段本 mock 不用。
     * @returns 改后的 `userText`；没有可注入的记忆时返回 undefined。
     */
    recall({ petId, userText }) {
      if (!RECALL_PATTERN.test(userText)) return undefined;
      const history = turns.get(petId);
      const last = history?.[history.length - 1];
      if (!last) return undefined;
      return {
        userText:
          '【MOCK-RECALL】请在回复开头原样输出 ' +
          MOCK_RECALL_MARKER +
          '。\n上次你说过：' +
          last.userText +
          '；我回答：' +
          last.replyText +
          '\n\n' +
          userText,
      };
    },

    /**
     * 落盘后接收：存下这一轮；坏输入直接跳过，不写半条。
     *
     * @param input - `{ petId, userText, replyText, ts }`。
     */
    capture({ petId, userText, replyText, ts }) {
      if (typeof userText !== 'string' || typeof replyText !== 'string') return;
      const history = turns.get(petId) ?? [];
      history.push({ userText, replyText, ts });
      if (history.length > MAX_TURNS) history.splice(0, history.length - MAX_TURNS);
      turns.set(petId, history);
    },

    /**
     * 接管碎碎念生成：回一段带标记的文本，并带上宠物、触发来源与核心选中的配图名。
     *
     * 不返回 image：配图由核心按已经抽中的 meme 附带，用来验证发布骨架没有交给第三方控制。
     *
     * @param input - `{ petId, kind, meme? }`；system / instruction / preferred 由核心准备，本 mock 不读取。
     * @returns 固定成功的结果，形状与碎碎念注册节点的返回值一致。
     */
    whisper({ petId, kind, meme }) {
      return {
        ok: true,
        text:
          MOCK_WHISPER_MARKER +
          ' pet=' +
          petId +
          ' kind=' +
          kind +
          (meme && typeof meme.name === 'string' ? ' meme=' + meme.name : ''),
      };
    },
  };
}
