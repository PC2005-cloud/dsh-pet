/**
 * dsh-cordis-probe 的宿主半侧：把 `petApi7340` 宿侧四个分组的 mock 实现全部装上，装上即注册。
 *
 * - `balance` —— 五个 mock 服务商（三种内置形态 + 两种自定义多页），验证余额气泡展示层；
 * - `voice`   —— 一个 mock 合成（固定提示音），验证 `voice.register`；
 * - `speech`  —— 一个 mock 识别（回带字节数的假文字），验证 `speech.register`；
 * - `memory`  —— 一个 mock 对话（召回 + 生成 + 接收 + 碎碎念生成四个环节全给），验证 `memory.register`。
 *
 * 另有两项 DSH 既有要求：余额服务商要先经 `registerConfigurableProviders` 进模型目录、
 * 再经 `registerAdapter` 挂路由，才能在设置页被选中 —— 那不是 dsh-pet 的接口。
 *
 * 没有开关：装上就注册，想停用就禁用插件。**注册 ≠ 生效** —— 语音、识别、对话都要在设置页
 * 把对应下拉选中（或配置里写 id）才真正接管，余额服务商则要选中并触发生成。
 *
 * @module dsh-cordis-probe
 */
import { MOCK_BALANCE_PROVIDERS } from './mock-balance.js';
import { createMockAdapter } from './mock-adapter.js';
import { createMockMemoryProvider } from './mock-memory.js';
import { createMockSpeechProvider } from './mock-speech.js';
import { createMockVoiceProvider } from './mock-voice.js';

/** Cordis 插件名（诊断与日志里显示）。 */
export const name = 'cordis-probe';

/**
 * 依赖声明：Cordis 会等这些服务就绪后再执行 `apply`。
 * 缺少 `inject` 时 `apply` 会在服务提供之前跑，`ctx.get` 全部拿不到（已实测）。
 */
export const inject = ['llm', 'petApi7340'];

/** 模型选择器与设置页里显示的名字。 */
const DISPLAY_NAMES = {
  'mock-windows': 'Mock 三窗口额度',
  'mock-money': 'Mock 账户余额',
  'mock-points': 'Mock 积分',
  'mock-custom-kinds': 'Mock 自定义（4 页复刻三种形态）',
  'mock-custom-fancy': 'Mock 自定义（3 页复杂布局）',
};

/** 设置页里这几个 mock 服务商所属的命名空间（没有配置项，只用于渲染卡片）。 */
const SETTINGS_NS = 'llm-cordis-probe';

/**
 * 装上全部 mock 实现。
 *
 * @param ctx - 宿主 Cordis 上下文；`llm` 与 `petApi7340` 由 inject 保证在场。
 */
export function apply(ctx) {
  const ids = MOCK_BALANCE_PROVIDERS.map((p) => p.id);

  // 1) 设置页的模型目录
  try {
    ctx.effect(() =>
      ctx.llm.registerConfigurableProviders(
        MOCK_BALANCE_PROVIDERS.map((p) => ({
          provider: p.id,
          displayName: DISPLAY_NAMES[p.id] ?? p.id,
          settingsNs: SETTINGS_NS,
          settingsPath: [],
        })),
      ),
    );
  } catch (e) {
    warn('模型目录', e);
  }

  // 2) 模型路由：让这些 id 能在选择器里选中，并广告一个模型
  try {
    ctx.effect(() => ctx.llm.registerAdapter(ids, createMockAdapter(DISPLAY_NAMES)));
  } catch (e) {
    warn('模型路由', e);
  }

  const api = ctx.get('petApi7340', false);
  if (!api) return;

  // 3) 余额：五个服务商
  for (const def of MOCK_BALANCE_PROVIDERS) {
    if (!api.balance) break;
    try {
      ctx.effect(() => api.balance.register(def));
    } catch (e) {
      warn('余额服务商 ' + def.id, e);
    }
  }

  // 4) 语音合成：固定提示音
  if (api.voice) {
    try {
      ctx.effect(() => api.voice.register(createMockVoiceProvider()));
    } catch (e) {
      warn('语音合成', e);
    }
  }

  // 5) 语音识别：回带字节数的假文字
  if (api.speech) {
    try {
      ctx.effect(() => api.speech.register(createMockSpeechProvider()));
    } catch (e) {
      warn('语音识别', e);
    }
  }

  // 6) 对话：召回 + 生成 + 接收 + 碎碎念生成四个环节都实现
  if (api.memory) {
    try {
      ctx.effect(() => api.memory.register(createMockMemoryProvider()));
    } catch (e) {
      warn('对话实现', e);
    }
  }
}

/** 注册失败不该让整个探针起不来：记一行日志即可。 */
function warn(what, e) {
  console.warn('[cordis-probe] 注册失败 ' + what + '：' + (e instanceof Error ? e.message : String(e)));
}
