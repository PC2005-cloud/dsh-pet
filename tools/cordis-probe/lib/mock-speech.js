/**
 * Mock 识别实现：不看音频内容，固定回一句带字节数的文字，验证 `petApi7340.speech.register`。
 *
 * 不联网、不加载模型：插件装上即注册，设置页选中「Mock 识别」后发一段语音，
 * 回来的字节数与发出去的对得上，就说明音频真的穿过 base64 与 HTTP 到达了宿主。
 * 契约见 CORDIS.md 的 speech.register：请求不带语言参数，语言由实现自己判断。
 * @module dsh-cordis-probe/mock-speech
 */

/**
 * 造一个 provider：不论音频内容，一律回同一段假转写。
 *
 * @returns 可直接交给 `speech.register` 的定义。
 */
export function createMockSpeechProvider() {
  return {
    id: 'mock-asr',
    name: 'Mock 识别',
    async transcribe({ audio }) {
      return 'mock 识别：收到 ' + audio.byteLength + ' 字节';
    },
  };
}
