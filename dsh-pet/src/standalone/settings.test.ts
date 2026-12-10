import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { validateSettings, publicSettings } from './settings.ts';
import { settingsPage, settingsScript, settingsStyle } from './settings-page.ts';
import { makeActions } from '../client/settings/actions.ts';
import { zh } from '../client/settings/locales/zh.ts';

/** 记录到的一条请求。 */
type RecordedRequest = {
  url: string;
  options: { method: string; body?: string; headers: Record<string, string> };
};

/** getElementById 的替身：只实现页面脚本用到的那几个属性。 */
type FakeElement = {
  value: string;
  checked: boolean;
  disabled: boolean;
  hidden: boolean;
  textContent: string;
  scrollTop: number;
  tabIndex: number;
  focused: boolean;
  dataset: Record<string, string>;
  attrs: Map<string, string>;
  children: unknown[];
  listeners: Record<string, (event?: unknown) => Promise<void> | void>;
  addEventListener: (name: string, fn: (event?: unknown) => Promise<void> | void) => void;
  append: (...kids: unknown[]) => void;
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
  removeAttribute: (name: string) => void;
  focus: () => void;
  reportValidity: () => boolean;
  getBoundingClientRect: () => {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  };
};

/** createElement 的替身：能追加、能设属性、能点、能被读值。 */
type FakeNode = {
  nodeType: number;
  isConnected: boolean;
  hidden: boolean;
  value: string;
  checked: boolean;
  disabled: boolean;
  textContent: string;
  className: string;
  style: Record<string, string>;
  dataset: Record<string, string>;
  children: FakeNode[];
  listeners: Record<string, () => void>;
  classList: { toggle(): void };
  append(...kids: unknown[]): void;
  setAttribute(): void;
  addEventListener(name: string, fn: () => void): void;
  removeEventListener(): void;
  remove(): void;
  focus(): void;
  scrollIntoView(): void;
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number; width: number; height: number };
  readonly firstElementChild: FakeNode | null;
};

/** 一次页面启动后的句柄：各 test 自己起一份，互不共享状态。 */
interface Page {
  /** 按 id 取到启动时被脚本访问过的元素。 */
  element(id: string): FakeElement;
  /** 脚本发出的全部请求，按发出顺序。 */
  requests: RecordedRequest[];
  /** createElement 造出来的节点都会挂到 body 上（菜单、弹窗）。 */
  body: FakeNode;
  /** 浏览器标签页标题：脚本按当前板块写进 `document.title`。 */
  title(): string;
  /** 地址片段是否已被清掉，清成什么。 */
  stripped(): string;
  /** 打到 AI 设置端点的请求。 */
  aiRequests(): RecordedRequest[];
  /** 最后一次 AI 设置请求的请求体。 */
  lastAiBody(): Record<string, unknown>;
  /** 最近一次确认框的两个按钮；没弹过就是空数组。 */
  lastDialogActions(): FakeNode[];
}

/**
 * 起一份页面：假 DOM + 真脚本。
 *
 * 每个 test 都新建，避免用例之间互相污染——脚本在启动时会发请求、改元素状态。
 */
async function setupPage(fixtures: { config?: unknown } = {}): Promise<Page> {
  const elements = new Map<string, FakeElement>();
  const element = (id: string): FakeElement => {
    if (!elements.has(id))
      elements.set(id, {
        value: '',
        checked: false,
        disabled: false,
        hidden: false,
        textContent: '',
        scrollTop: 0,
        tabIndex: -1,
        focused: false,
        dataset: {},
        attrs: new Map(),
        children: [],
        listeners: {},
        addEventListener(name, fn) {
          this.listeners[name] = fn;
        },
        append(...kids) {
          this.children.push(...kids);
        },
        setAttribute(name, value) {
          this.attrs.set(name, value);
        },
        getAttribute(name) {
          return this.attrs.get(name) ?? null;
        },
        removeAttribute(name) {
          this.attrs.delete(name);
        },
        focus() {
          this.focused = true;
        },
        reportValidity: () => true,
        getBoundingClientRect: () => ({ left: 0, top: 0, right: 200, bottom: 36, width: 200, height: 36 }),
      });
    return elements.get(id)!;
  };
  const node = (): FakeNode => {
    const el: Record<string, unknown> = {
      nodeType: 1,
      isConnected: true,
      hidden: false,
      value: '',
      checked: false,
      disabled: false,
      textContent: '',
      className: '',
      style: {} as Record<string, string>,
      dataset: {} as Record<string, string>,
      children: [] as unknown[],
      listeners: {} as Record<string, () => void>,
      classList: { toggle() {} },
      append(...kids: unknown[]) {
        (el.children as unknown[]).push(...kids);
      },
      setAttribute() {},
      addEventListener(name: string, fn: () => void) {
        (el.listeners as Record<string, () => void>)[name] = fn;
      },
      removeEventListener() {},
      remove() {
        el.isConnected = false;
      },
      focus() {},
      scrollIntoView() {},
      querySelectorAll: () => [],
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 200, bottom: 36, width: 200, height: 36 }),
      get firstElementChild() {
        return (el.children as Array<{ nodeType?: number }>).find((kid) => kid && kid.nodeType === 1) ?? null;
      },
    };
    return el as unknown as FakeNode;
  };

  const body = node();
  const requests: RecordedRequest[] = [];
  let stripped = '';
  // 七个页签的真实 DOM 由 chrome.ts 输出，脚本只按 data-tab / id 与页签文字操作：这里补上同形替身，
  // 让 selectTab 与方向键导航能在假 DOM 上跑起来。
  for (const [id, title] of [
    ['chat', '对话'],
    ['pet', '宠物'],
    ['look', '外观与场景'],
    ['motion', '动作与手感'],
    ['talk', '语音与对话'],
    ['system', '系统与交互'],
    ['advanced', '高级与数据'],
  ] as Array<[string, string]>) {
    const cell = element('tab-' + id);
    cell.dataset.tab = id;
    cell.textContent = title;
  }
  // HTML 里两个徽标带 hidden 初始态；假 DOM 不解析标记，这里按标记的初值补上。
  element('dirty-pet').hidden = true;
  element('dirty-ai').hidden = true;
  const navCells = (): FakeElement[] => [...elements.values()].filter((cell) => cell.dataset.tab !== undefined);
  // document 替身：title 由 selectTab 写入，用来核对浏览器标签页标题随板块变化。
  const doc = {
    title: '',
    getElementById: element,
    createElement: node,
    createElementNS: node,
    createTextNode: (text: string) => ({ nodeType: 3, textContent: text }),
    querySelectorAll: (selector: string) => (selector === '[data-tab]' || selector === '.navCell' ? navCells() : []),
    addEventListener() {},
    removeEventListener() {},
    body,
  };
  runInNewContext(settingsScript, {
    URLSearchParams,
    setTimeout,
    clearTimeout,
    console,
    window: { addEventListener() {}, removeEventListener() {}, innerHeight: 800, confirm: () => false },
    document: doc,
    location: { hash: '#token=process-capability', pathname: '/standalone-ai/' },
    history: {
      replaceState: (_a: unknown, _b: unknown, path: string) => {
        stripped = path;
      },
    },
    fetch: async (url: string, options: RecordedRequest['options']) => {
      requests.push({ url, options });
      if (url === '/standalone-ai/models') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            models: [
              { id: 'm-one', name: 'M One' },
              { id: 'm-two', name: 'm-two' },
            ],
          }),
        };
      }
      if (url === '/standalone-ai/balance') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            provider: 'deepseek-official',
            shape: 'money',
            data: { wallets: [{ currency: 'CNY', total: '12.34', granted: '0.00', toppedUp: '12.34' }] },
          }),
        };
      }
      if (url === '/dsh-pet-7340/config/meta') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ user: 'C:/dsh/user/main-config.jsonc', default: 'C:/dsh/default/config.jsonc' }),
        };
      }
      if (url === '/dsh-pet-7340/config' || url === '/dsh-pet-7340/pet-config') {
        // 读写都回同一份成品：保存成功后页面会用响应重排，与真实宿主的协议一致。
        return { ok: true, status: 200, json: async () => fixtures.config ?? { main: { pets: [] } } };
      }
      const clearing =
        url === '/standalone-ai/settings' && options.body ? JSON.parse(options.body).clearKey === true : false;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          service: 'deepseek-official',
          protocol: 'anthropic',
          baseUrl: 'https://example.test',
          model: 'x',
          profiles: {
            custom: { protocol: 'openai-compatible', baseUrl: 'https://mine.test', model: 'my-model' },
            'deepseek-official': { protocol: 'anthropic', baseUrl: 'https://example.test', model: 'x' },
            'opencode-go': { protocol: 'openai-compatible', baseUrl: 'https://opencode.test/v1', model: 'go-model' },
            commandcode: { protocol: 'openai-compatible', baseUrl: 'https://cc.test/v1', model: '' },
          },
          services: [
            { id: 'custom', label: '自定义', keyName: 'CUSTOM_API_KEY', protocol: 'openai-compatible' },
            {
              id: 'deepseek-official',
              label: 'DeepSeek 官方',
              keyName: 'DEEPSEEK_API_KEY',
              protocol: 'openai-compatible',
            },
            { id: 'opencode-go', label: 'opencode Go', keyName: 'OPENCODE_GO_API_KEY', protocol: 'openai-compatible' },
            { id: 'commandcode', label: 'commandcode', keyName: 'COMMANDCODE_API_KEY', protocol: 'openai-compatible' },
          ],
          savedKeys: clearing ? [] : ['DEEPSEEK_API_KEY'],
          hasKey: !clearing,
          automaticWhispers: false,
          whisperIntervalSec: 300,
          maxTokens: 1024,
        }),
      };
    },
  });
  await new Promise((resolve) => setImmediate(resolve));

  const aiRequests = () => requests.filter(({ url }) => url === '/standalone-ai/settings');
  return {
    element,
    requests,
    body,
    title: () => doc.title,
    stripped: () => stripped,
    aiRequests,
    lastAiBody: () => {
      const list = aiRequests();
      return JSON.parse(list[list.length - 1].options.body ?? '{}');
    },
    lastDialogActions: () => {
      const masks = body.children.filter((kid) => kid.className === 'dialogMask');
      const panel = masks[masks.length - 1]?.children[0];
      return panel ? panel.children[2].children : [];
    },
  };
}

/** 等两轮事件循环，让脚本里的 await 链落定。 */
async function settle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

test('settings validation accepts per-service keys and profiles, rejects unknown fields', () => {
  const input = {
    service: 'custom',
    keys: { CUSTOM_API_KEY: '' },
    profiles: {
      custom: { protocol: 'openai-compatible', baseUrl: 'https://example.test/v1', model: 'model' },
    },
    automaticWhispers: false,
    whisperIntervalSec: 300,
    maxTokens: 512,
  };
  assert.deepEqual(validateSettings(input), input);
  assert.deepEqual(validateSettings({ clearKey: true }), { clearKey: true });
  for (const input of [
    null,
    [],
    { protocol: 'other' },
    { clearKey: 'yes' },
    { whisperIntervalSec: 59 },
    { whisperIntervalSec: 1.5 },
    { maxTokens: 99999 },
    { apiKey: 123 },
    { hasKey: true },
    { enabled: true },
    { baseUrl: 'file:///a' },
    {
      profiles: {
        custom: { protocol: 'openai-compatible', baseUrl: 'https://user:secret@example.test/v1', model: '' },
      },
    },
    { profiles: { custom: { protocol: 'openai-compatible', baseUrl: 'https://example.test/?key=secret', model: '' } } },
  ]) {
    assert.throws(() => validateSettings(input), Error, JSON.stringify(input));
  }
});

test('public settings are an allowlist even if backend accidentally includes credentials', () => {
  const actual = publicSettings({
    protocol: 'anthropic',
    service: 'deepseek-official',
    profiles: { custom: { protocol: 'anthropic', baseUrl: '', model: '' } },
    services: [{ id: 'custom', label: '自定义' }],
    apiKey: 'never expose',
    token: 'never expose',
    hasKey: true,
    model: 'x',
    enabled: false,
  });
  assert.deepEqual(actual, {
    protocol: 'anthropic',
    service: 'deepseek-official',
    profiles: { custom: { protocol: 'anthropic', baseUrl: '', model: '' } },
    services: [{ id: 'custom', label: '自定义' }],
    hasKey: true,
    model: 'x',
  });
  assert.equal(JSON.stringify(actual).includes('never expose'), false);
});

test('settings shell is accessible, self contained, and never saves browser secrets', () => {
  assert.match(settingsPage, /lang="zh-CN"/);
  assert.match(settingsPage, /type="password"/);
  assert.match(settingsPage, /aria-live="polite"/);
  assert.match(settingsPage, /data-tab="chat"/);
  // 六个设置板块：data-tab 与 panel id 必须成对出现，旧的单一 config 分区不能再残留。
  for (const id of ['pet', 'look', 'motion', 'talk', 'system', 'advanced']) {
    assert.match(settingsPage, new RegExp(`data-tab="${id}"`));
    assert.match(settingsPage, new RegExp(`id="panel-${id}"`));
  }
  assert.doesNotMatch(settingsPage, /data-tab="config"/);
  assert.doesNotMatch(settingsPage, /id="panel-config"/);
  assert.match(settingsPage, /aria-orientation="vertical"/);
  assert.match(settingsPage, /id="action-bar"/);
  assert.match(settingsPage, /form="settings"/);
  assert.match(settingsScript, /history\.replaceState/);
  assert.match(settingsScript, /X-DSH-Pet-Token/);
  assert.doesNotMatch(settingsScript, /localStorage|sessionStorage|document\.cookie|innerHTML/);
  assert.doesNotMatch(settingsPage, /https?:\/\/(?!example)/);
  assert.match(settingsStyle, /focus-visible/);
});

test('导航与六个设置板块：id、名称、顺序与 zh 字典一致，对话排在板块之前', () => {
  const ids = ['pet', 'look', 'motion', 'talk', 'system', 'advanced'];
  const tabPositions = ids.map((id) => settingsPage.indexOf(`data-tab="${id}"`));
  const panelPositions = ids.map((id) => settingsPage.indexOf(`id="panel-${id}"`));
  const sorted = (list: number[]): number[] => [...list].sort((left, right) => left - right);
  assert.deepEqual(tabPositions, sorted(tabPositions), '导航顺序必须与板块表一致');
  assert.deepEqual(panelPositions, sorted(panelPositions), '面板顺序必须与板块表一致');
  // 对话是独立模式自己的面板，不是设置板块：它排在六个板块之前，并且有分组线。
  assert.ok(settingsPage.indexOf('data-tab="chat"') < tabPositions[0], '对话面板必须排在设置板块之前');
  assert.match(settingsPage, /class="navSep"/);
  // 顶部标题栏已并入浏览器标签页：页面不再渲染重复标题，也不再重复声明板块名。
  assert.equal(settingsPage.includes('class="topbar"'), false, '顶栏必须删掉，标题只留在卡片里');
  assert.equal(settingsPage.includes('page-title'), false, '顶栏标题元素必须删掉');
  assert.equal(settingsPage.includes('data-title='), false, '板块名只留导航上的可见文字一份');
  assert.equal(settingsStyle.includes('.topbar'), false, '顶栏样式必须一起删掉');
  assert.ok(settingsScript.includes('document.title'), '切板块要同步浏览器标签页标题');
  for (const id of ids) {
    // 板块名以 zh 字典为真源；独立模式页面固定中文，chrome.ts 写死的名字必须逐字一致。
    const name = zh[`section.${id}` as keyof typeof zh];
    assert.ok(settingsPage.includes(`title="${name}"`), `${id} 的导航要有 title 兜底截断：${name}`);
    assert.ok(settingsPage.includes(`>${name}</span>`), `${id} 的导航文字要与 zh 一致：${name}`);
    assert.ok(settingsPage.includes(`id="section-${id}"`), `${id} 板块必须有自己的卡片宿主`);
  }
  // talk 面板中间夹着静态 AI 表单，后半段卡片需要单独的尾部宿主。
  assert.ok(settingsPage.includes('id="section-talk-tail"'));
  // 保存按钮靠 form 属性关联面板里的 AI 表单，不再依赖按钮在 form 内部。
  assert.ok(settingsPage.includes('type="submit" form="settings"'));
});

test('导航图标：七个页签各一枚 16×16 线性 SVG，六个板块与 DSH 版同路径', () => {
  const buttons = [
    ...settingsPage.matchAll(/<button[^>]*class="navCell"[^>]*data-tab="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g),
  ];
  assert.equal(buttons.length, 7);
  const ids = buttons.map((match) => match[1]);
  assert.deepEqual(ids, ['chat', 'pet', 'look', 'motion', 'talk', 'system', 'advanced']);
  // 七个页签共用一套外壳：尺寸、描边色与线宽都在 svg 根上，子元素只带几何。
  const shell =
    '<svg class="navGlyph" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
  const glyphs = new Map<string, string>();
  for (const match of buttons) {
    const id = match[1];
    const html = match[2];
    const start = html.indexOf(shell);
    assert.ok(start >= 0, `${id} 页签要有统一外壳的线性图标`);
    const inner = html.slice(start + shell.length, html.indexOf('</svg>', start + shell.length));
    assert.ok(inner.length > 0, `${id} 图标不能是空占位`);
    assert.doesNotMatch(html, /<span class="navGlyph"/, `${id} 不该再留空占位 span`);
    glyphs.set(id, inner);
  }
  // 六个设置板块的图标互不相同，且每个都要有路径。
  const sections = ['pet', 'look', 'motion', 'talk', 'system', 'advanced'];
  assert.equal(new Set(sections.map((id) => glyphs.get(id))).size, sections.length, '六个板块图标不能复用同一造型');
  // 与 DSH 版同一套 path：每条 d 都必须在 client/settings.ts 的 NAV_GLYPHS 里原样存在。
  const clientSource = readFileSync(new URL('../client/settings.ts', import.meta.url), 'utf8');
  for (const id of sections) {
    const paths = [...(glyphs.get(id) ?? '').matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);
    assert.ok(paths.length > 0, `${id} 图标要有路径`);
    for (const d of paths) assert.ok(clientSource.includes(`d: '${d}'`), `${id} 的 path 与 DSH 版不一致：${d}`);
  }
});

test('导航玻璃：颗粒与极光加浓、选中态描边更清楚，两套设置页同值', () => {
  const clientCss = readFileSync(new URL('../client/settings/css.ts', import.meta.url), 'utf8');
  // 颗粒与极光只改强度，图层仍在背景栈内：不做伪元素，不压导航文字。
  const tokens = [
    '--dshpet-grain-ink:oklch(0% 0 0 / .16)',
    '--dshpet-grain-lite:oklch(100% 0 0 / .18)',
    '--dshpet-aurora-a:color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent)',
    '--dshpet-aurora-b:color-mix(in srgb,var(--dsw-alias-label-primary) 12%,transparent)',
  ];
  for (const token of tokens) {
    assert.ok(settingsStyle.includes(token), `独立模式缺少：${token}`);
    assert.ok(clientCss.includes(token), `DSH 版缺少：${token}`);
  }
  assert.doesNotMatch(settingsStyle, /\.side::(?:before|after)/);
  assert.doesNotMatch(clientCss, /__rail::(?:before|after)/);
  // 选中态：38% 外描边 + 18% 内侧 1px 描边，玻璃底与投影不变。
  const selected =
    'border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary) 38%,transparent);color:var(--dsw-alias-label-primary);font-weight:500;box-shadow:inset 0 1px 0 var(--dshpet-hi),inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-state-business-primary) 18%,transparent),0 8px 18px -14px oklch(0% 0 0 / .45)';
  assert.ok(settingsStyle.includes(selected), '独立模式选中态没有 38% 边框 + 18% 内描边');
  assert.ok(clientCss.includes(selected), 'DSH 版选中态没有 38% 边框 + 18% 内描边');
});

test('卡片路由：六个板块宿主各收自己的卡片，talk 的模型/记忆/余额接在静态 AI 表单之后', async () => {
  const page = await setupPage({
    config: {
      main: {
        pets: [{ id: 'pet-1', name: '小白', size: 462, display: 'none', balanceEnabled: true }],
      },
    },
  });
  await settle();
  // pet 面板：实例卡（实例选择条在卡片内部）；look / motion / system / advanced 各是独立卡片。
  assert.equal(page.element('section-pet').children.length, 1);
  assert.equal(page.element('section-look').children.length, 2);
  assert.equal(page.element('section-motion').children.length, 2);
  // talk：语音卡在静态 AI 表单之前，模型 / 记忆 / 余额在表单之后的尾部宿主里，顺序与 DSH 版一致。
  assert.equal(page.element('section-talk').children.length, 1);
  assert.equal(page.element('section-talk-tail').children.length, 3);
  assert.equal(page.element('section-system').children.length, 1);
  assert.equal(page.element('section-advanced').children.length, 1);
});

test('启动：地址片段被清掉，密钥框清空并显示已保存', async () => {
  const page = await setupPage();
  assert.equal(page.stripped(), '/standalone-ai/');
  assert.equal(page.element('apiKey').value, '');
  assert.equal(page.element('key-state').textContent, '已保存 · 不回显');
  assert.ok(
    page.aiRequests().every(({ options }) => options.headers['X-DSH-Pet-Token'] === 'process-capability'),
    'AI 请求必须带本次运行的访问令牌',
  );
});

test('保存：密钥只写不回显，按当前服务商提交 keys 与 profile', async () => {
  const page = await setupPage();
  page.element('apiKey').value = 'write-only-fake-key';
  await page.element('settings').listeners.submit({ preventDefault() {} });
  const body = page.lastAiBody() as unknown as {
    service: string;
    keys: Record<string, string>;
    profiles: Record<string, { protocol: string; baseUrl: string; model: string }>;
  };
  assert.equal(page.element('apiKey').value, '');
  assert.equal(body.service, 'deepseek-official');
  assert.deepEqual(body.keys, { DEEPSEEK_API_KEY: 'write-only-fake-key' });
  assert.deepEqual(body.profiles, {
    'deepseek-official': { protocol: 'anthropic', baseUrl: 'https://example.test', model: 'x' },
  });
  assert.equal('enabled' in body, false, '页面不再提交启用位');
});

test('查询余额：选了服务商才可点，结果拼成一行金额并带上访问令牌', async () => {
  const page = await setupPage();
  await settle();
  const button = page.element('balance-btn');
  const result = page.element('balance-result');
  assert.equal(button.disabled, false, '已保存 deepseek-official，按钮应可点');

  const balanceRequests = () => page.requests.filter(({ url }) => url === '/standalone-ai/balance');
  await button.listeners.click();
  await settle();

  assert.equal(balanceRequests().length, 1);
  assert.equal(balanceRequests()[0].options.headers['X-DSH-Pet-Token'], 'process-capability');
  assert.match(result.textContent, /CNY 12\.34/);
  assert.equal(result.dataset.ok, 'true');
  assert.equal(button.disabled, false, '查询结束后按钮恢复可点');
});

test('删除密钥：先弹确认框，取消不发请求，确认才提交 clearKey 与当前服务商', async () => {
  const page = await setupPage();
  page.element('key-delete').listeners.click();
  await settle();
  assert.equal(page.lastDialogActions().length, 2, '删除前必须先弹确认框');

  const before = page.aiRequests().length;
  page.lastDialogActions()[0].listeners.click();
  await settle();
  assert.equal(page.aiRequests().length, before, '取消后不得发出删除请求');

  page.element('key-delete').listeners.click();
  await settle();
  page.lastDialogActions()[1].listeners.click();
  await settle();
  assert.equal(page.lastAiBody().clearKey, true);
  assert.equal(page.lastAiBody().service, 'deepseek-official', '删的必须是用户当前看到的这家');
  assert.equal(page.element('key-state').textContent, '尚未设置');
  assert.equal(page.element('key-actions').hidden, true, '没有密钥时不再显示删除入口');
});

test('拉取模型：用表单草稿请求端点，选中后写回输入框并标记未保存', async () => {
  const page = await setupPage();
  page.element('baseUrl').value = 'https://draft.test/v1';
  page.element('apiKey').value = 'draft-key';
  page.element('model-toggle').listeners.click();
  await settle();

  const modelRequests = () => page.requests.filter(({ url }) => url === '/standalone-ai/models');
  assert.equal(modelRequests().length, 1);
  assert.deepEqual(JSON.parse(modelRequests()[0].options.body ?? '{}'), {
    protocol: 'anthropic',
    baseUrl: 'https://draft.test/v1',
    apiKey: 'draft-key',
  });
  assert.equal(modelRequests()[0].options.headers['X-DSH-Pet-Token'], 'process-capability');
  assert.match(page.element('model-result').textContent, /已拉取 2 个模型/);
  assert.equal(page.element('model').value, 'x', '拉取本身不得改动已填的模型');

  const menus = page.body.children.filter((kid) => kid.className === 'selectMenu');
  const menu = menus[menus.length - 1];
  assert.ok(menu, '拉到模型后必须直接弹出候选菜单');
  assert.equal(menu.children[0].className, 'selectSearchRow', '模型菜单必须先给一个搜索框');
  menu.children[1].listeners.click();
  assert.equal(page.element('model').value, 'm-one');
  assert.equal(page.element('dirty-ai').hidden, false, 'AI 表单改动只点亮 AI 组徽标');
  assert.equal(page.element('dirty-pet').hidden, true, '桌宠组徽标不该被 AI 改动点亮');
});

test('模型搜索：输入即过滤，大小写无关，清空恢复全部', async () => {
  const page = await setupPage();
  page.element('baseUrl').value = 'https://draft.test/v1';
  page.element('apiKey').value = 'draft-key';
  page.element('model-toggle').listeners.click();
  await settle();

  const menu = page.body.children.filter((kid) => kid.className === 'selectMenu').pop() as FakeNode;
  const search = menu.children[0].children[0];
  const first = menu.children[1];
  const second = menu.children[2];

  search.value = 'ONE';
  search.listeners.input();
  assert.equal(first.hidden, false, '「ONE」应该命中 M One');
  assert.equal(second.hidden, true, 'm-two 不该留在结果里');

  search.value = '';
  search.listeners.input();
  assert.equal(first.hidden, false);
  assert.equal(second.hidden, false);
});

/** 假 DOM 节点的最小形状：按文本找按钮、按类名找节点都够用。 */
interface LooseNode {
  textContent?: string;
  className?: string;
  children?: unknown[];
  listeners?: Record<string, () => void>;
}

/** 递归遍历假 DOM 树。 */
function walkNodes(roots: unknown[], visit: (node: LooseNode) => void): void {
  for (const root of roots) {
    if (root === null || root === undefined || typeof root !== 'object') continue;
    const node = root as LooseNode;
    visit(node);
    if (Array.isArray(node.children)) walkNodes(node.children, visit);
  }
}

/** 按可见文本找按钮；找不到返回 null。 */
function findButton(roots: unknown[], text: string): { listeners: Record<string, () => void> } | null {
  let found: { listeners: Record<string, () => void> } | null = null;
  walkNodes(roots, (node) => {
    if (found) return;
    if (node.textContent === text && node.listeners && typeof node.listeners.click === 'function') {
      found = node as { listeners: Record<string, () => void> };
    }
  });
  return found;
}

test('板块切换：操作条只在设置板块出现，AI 组按钮只在「语音与对话」显示，内容列回顶', async () => {
  const page = await setupPage();
  await settle();
  const clickTab = (id: string): void => {
    page.element('tab-' + id).listeners.click();
  };

  assert.equal(page.element('action-bar').hidden, true, '对话页不显示常驻操作条');
  assert.equal(page.title(), '桌宠设置 · 对话', '首屏浏览器标签页标题跟随当前板块');
  clickTab('pet');
  assert.equal(page.element('action-bar').hidden, false);
  assert.equal(page.title(), '桌宠设置 · 宠物', '切板块后浏览器标签页标题同步');
  assert.equal(page.element('pet-group').hidden, false, '桌宠组常驻');
  assert.equal(page.element('ai-group').hidden, true, '非 talk 板块不显示 AI 保存按钮');

  page.element('scroll-pet').scrollTop = 180;
  clickTab('look');
  clickTab('pet');
  assert.equal(page.element('scroll-pet').scrollTop, 0, '切回板块时内容列要回顶');

  clickTab('talk');
  assert.equal(page.element('ai-group').hidden, false, 'talk 板块显示 AI 保存按钮');
  assert.equal(page.element('pet-group').hidden, false);
  assert.equal(page.title(), '桌宠设置 · 语音与对话');

  clickTab('chat');
  assert.equal(page.element('action-bar').hidden, true);
  assert.equal(page.title(), '桌宠设置 · 对话', '回到对话页也要把标签页标题切回去');
});

test('未保存徽标：桌宠组与 AI 组各自独立，保存只清自己那一组', async () => {
  const page = await setupPage({ config: { main: { pets: [{ id: 'pet-1', name: '小白' }] } } });
  await settle();
  assert.equal(page.element('dirty-pet').hidden, true);
  assert.equal(page.element('dirty-ai').hidden, true);

  const add = findButton([page.element('section-pet')], '新增');
  assert.ok(add, '宠物卡片要有新增按钮');
  add.listeners.click();
  assert.equal(page.element('dirty-pet').hidden, false, '改桌宠配置点亮桌宠组徽标');
  assert.equal(page.element('dirty-ai').hidden, true, 'AI 组徽标不受桌宠改动影响');

  page.element('baseUrl').value = 'https://draft.test/v1';
  page.element('baseUrl').listeners.input();
  assert.equal(page.element('dirty-ai').hidden, false, 'AI 表单改动点亮 AI 组徽标');
  assert.equal(page.element('dirty-pet').hidden, false, '桌宠组徽标不受 AI 改动影响');

  await page.element('pet-save').listeners.click();
  await settle();
  assert.equal(page.element('dirty-pet').hidden, true, '桌宠保存成功清桌宠组徽标');
  assert.equal(page.element('dirty-ai').hidden, false, 'AI 组未保存，徽标必须还在');

  await page.element('settings').listeners.submit({ preventDefault() {} });
  await settle();
  assert.equal(page.element('dirty-ai').hidden, true, 'AI 保存成功清 AI 组徽标');
});

test('文件宠物条目：其余五个板块禁用且键盘跳过，切回默认条目后立即恢复', async () => {
  const page = await setupPage({
    config: {
      main: { pets: [{ id: 'pet-1', name: '小白' }] },
      'pack-one': { pets: [{ id: 'pack-1', name: '文件宠物' }] },
    },
  });
  await settle();

  const packTab = findButton([page.element('section-pet')], 'pack-one');
  assert.ok(packTab, '条目条要有文件宠物页签');
  packTab.listeners.click();

  // 说明卡只留在宠物板块，并给出切回默认条目的入口。
  assert.ok(findButton([page.element('section-pet')], '切回默认条目'), '说明卡里要有切回默认条目的按钮');
  for (const id of ['look', 'motion', 'talk', 'system', 'advanced']) {
    assert.equal(page.element('tab-' + id).getAttribute('aria-disabled'), 'true', `${id} 页签应禁用`);
    assert.equal(page.element('tab-' + id).tabIndex, -1);
  }
  page.element('tab-look').listeners.click();
  assert.equal(page.element('panel-look').hidden, true, '禁用的页签点了也不切换');

  // 方向键只在可用页签间循环：从 pet 往右，五个板块都禁用，应落到 chat。
  page.element('tab-pet').focused = false;
  page.element('tab-chat').focused = false;
  page.element('tab-pet').listeners.keydown({ key: 'ArrowRight', preventDefault() {} });
  assert.equal(page.element('tab-chat').focused, true, '方向键必须跳过禁用页签');
  assert.equal(page.element('panel-chat').hidden, false);

  const back = findButton([page.element('section-pet')], '切回默认条目');
  assert.ok(back);
  back.listeners.click();
  for (const id of ['look', 'motion', 'talk', 'system', 'advanced']) {
    assert.equal(page.element('tab-' + id).getAttribute('aria-disabled'), null, `${id} 恢复 main 后应可用`);
  }
  page.element('tab-look').listeners.click();
  assert.equal(page.element('panel-look').hidden, false, '恢复默认条目后立刻能切板块');
});

test('AI 保存被拦：invalid 时先切到 talk 面板，再把原因写进可见状态', async () => {
  const page = await setupPage();
  await settle();
  page.element('tab-system').listeners.click();
  assert.equal(page.element('panel-talk').hidden, true);
  assert.equal(page.element('ai-group').hidden, true);

  page.element('settings').listeners.invalid({ preventDefault() {} });
  await new Promise((resolve) => setTimeout(resolve, 0));
  await settle();

  assert.equal(page.element('panel-talk').hidden, false, '必须先切到 talk 面板再提示');
  assert.equal(page.element('tab-talk').getAttribute('aria-selected'), 'true');
  assert.equal(page.element('ai-group').hidden, false, '切到 talk 后 AI 保存组可见');
  assert.match(page.element('status').textContent, /AI 设置未保存/);
  assert.equal(page.element('status').dataset.error, 'true');
});

test('窄屏导航：<640 折行、收图标与内距，两套设置页都不做横向滚动', () => {
  const start = settingsStyle.indexOf('@media (max-width:639px)');
  assert.ok(start >= 0, '独立模式缺少 <640 断点');
  const end = settingsStyle.indexOf('/* 过渡只在允许动效时启用', start);
  const narrow = settingsStyle.slice(start, end < 0 ? undefined : end);
  assert.match(narrow, /\.navList\{flex-direction:row;flex-wrap:wrap;gap:4px;min-height:0\}/, '窄屏导航必须允许折行');
  assert.match(
    narrow,
    /\.navCell\{flex:0 0 auto;height:36px;padding:0 10px;border-radius:12px\}/,
    '窄屏项内距收到 10px',
  );
  assert.match(narrow, /\.navGlyph\{display:none\}/, '窄屏收掉图标槽');
  assert.doesNotMatch(narrow, /overflow-x:auto/, '窄屏不能再横向滚动');

  const clientCss = readFileSync(new URL('../client/settings/css.ts', import.meta.url), 'utf8');
  assert.match(
    clientCss,
    /@container \(max-width:639px\)\{\.dsh-pet-cfg__nav\{flex-wrap:wrap;overflow:visible\}/,
    'DSH 版同断点也要折行',
  );
  assert.ok(clientCss.includes('.dsh-pet-cfg__navItem{padding:0 10px}'), 'DSH 版窄屏项内距收 10px');
  assert.ok(clientCss.includes('.dsh-pet-cfg__navIcon{display:none}'), 'DSH 版窄屏收掉图标槽');
});

/** 假 `h` 造出的节点。 */
interface HNode {
  tag: unknown;
  props: Record<string, unknown>;
}

/** 摊平假 React 树。 */
function flattenH(node: unknown): HNode[] {
  if (node === null || node === undefined || typeof node === 'string') return [];
  if (Array.isArray(node)) return node.flatMap(flattenH);
  const element = node as HNode;
  return [element, ...flattenH(element.props?.children)];
}

const hForActions = (tag: unknown, props: Record<string, unknown>): HNode => ({ tag, props });
const DshActions = makeActions({ h: hForActions as never, t: (key: string) => key } as never);

/** 按类名取假 React 树里的节点。 */
const byClass = (tree: unknown, className: string): HNode[] =>
  flattenH(tree).filter((node) => String(node.props.className ?? '').includes(className));

test('DSH 操作条：未保存时出现提示与主色点，保存反馈带 status 语义', () => {
  const render = (dirty: boolean, msg: { kind: '' | 'ok' | 'err'; text: string } = { kind: '', text: '' }): unknown =>
    DshActions({
      busy: false,
      msg,
      permMsg: { kind: '', text: '' },
      dirty,
      onSave() {},
      onSync() {},
      onTestNotification() {},
    } as never);

  const clean = render(false);
  assert.equal(byClass(clean, 'dsh-pet-cfg__dirty').length, 0);
  assert.equal(byClass(clean, 'dsh-pet-cfg__saveDot').length, 0);
  const save = byClass(clean, 'dsh-pet-cfg__btnSave')[0];
  assert.ok(save, '保存按钮要有稳定类名');
  assert.equal((save.props.children as unknown[])[1], 'saveAll', '操作条文案走 saveAll 字典键');

  const dirty = render(true);
  assert.equal(byClass(dirty, 'dsh-pet-cfg__dirty').length, 1, '有未保存改动时显示提示');
  assert.equal(byClass(dirty, 'dsh-pet-cfg__saveDot').length, 1, '保存按钮加主色点');

  const failed = render(false, { kind: 'err', text: 'boom' });
  const msg = byClass(failed, 'dsh-pet-cfg__msg')[0];
  assert.ok(msg);
  assert.equal(msg.props.role, 'status');
  assert.equal(msg.props['aria-live'], 'polite');
});

test('DSH 设置页：切板块清反馈、所有卡片改动置脏、切板块回顶都有统一入口', () => {
  const source = readFileSync(new URL('../client/settings.ts', import.meta.url), 'utf8');
  assert.match(source, /const switchTab = useCallback/, '切板块必须有统一入口');
  assert.match(source, /setMsg\(\{ kind: '', text: '' \}\)/, '切板块要清掉上一个板块的保存 / 失败反馈');
  assert.match(source, /onClick: \(\) => switchTab\(section\.id\)/, '点击导航必须走 switchTab');
  assert.match(source, /switchTab\(target\.id\)/, '键盘导航必须走 switchTab');
  assert.match(source, /const \[dirty, setDirty\] = useState\(false\)/);
  assert.match(source, /if \(feedback\.kind === 'ok'\) setDirty\(false\)/, '保存成功要清脏标记');
  // 回顶交给 scrollSectionToTop：只滚最近的真正可滚动祖先，导航栏跟着 section 一起留在视口内；
  // 旧做法把内容列 scrollIntoView 到顶部，单列布局下 rail 在内容列上方，会被整条顶出视口，不许回加。
  assert.match(source, /scrollSectionToTop\(rootRef\.current\)/, '切换板块要回到整页顶部');
  assert.doesNotMatch(source, /mainRef\.current\?\.scrollIntoView/, '不得再滚内容列：会把导航栏顶出视口');
  assert.match(source, /h\(Actions, \{[\s\S]{0,200}?dirty,/, '操作条要拿到脏标记');
  for (const handler of [
    'dirtying(update)',
    'dirtying(patchFont)',
    'dirtying(patchPhysics)',
    'dirtying(setWeights)',
    'dirtying(setVoiceEnabled)',
    'dirtying(setModel)',
    'dirtying(setGlobalFlag)',
    'dirtying(setMenu)',
  ]) {
    assert.ok(source.includes(handler), `卡片改动必须置脏：${handler}`);
  }
});
