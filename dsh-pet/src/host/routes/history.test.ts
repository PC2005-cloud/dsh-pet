/**
 * GET /history 契约：聊天记录（memory.json）与 messages.jsonl 合并排序、搜索、before 分页、pet 过滤与参数校验。
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MESSAGE_HISTORY_FILE } from '../message-history.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';
import { handleHistoryRoutes } from './history.ts';

type MemoryFixture = Record<string, Record<string, { messages: Record<string, unknown>[] }>>;

const MEMORY: MemoryFixture = {
  main: {
    main: {
      messages: [
        { role: 'user', content: '你在干嘛', ts: 1000 },
        { role: 'assistant', content: '在吃米饭呀', ts: 1000, meme: '就一碗', action: '端碗' },
        { role: 'user', content: '帮我看看这个报错', ts: 2000 },
        { role: 'assistant', content: '看起来是网络超时', ts: 2000 },
      ],
    },
    other: {
      messages: [
        { role: 'user', content: 'hi', ts: 1500 },
        { role: 'assistant', content: 'hello from other', ts: 1500 },
      ],
    },
  },
};

function makeDeps(userRoot: string): PetRouteDeps {
  return {
    userRoot,
    configPaths: {},
    readMemory: async () => MEMORY,
    requirePet: () => ({ ok: true, petId: 'main', entry: 'main', conf: {}, pet: { id: 'main' } }),
  } as unknown as PetRouteDeps;
}

function get(query: string, method = 'GET'): RouteInput {
  return { url: new URL('http://127.0.0.1/dsh-pet-7340/history?' + query), rest: 'history', method };
}

function jsonBody(result: Awaited<ReturnType<typeof handleHistoryRoutes>>): Record<string, unknown> {
  assert.equal(result?.kind, 'json');
  return (result as { obj: Record<string, unknown> }).obj;
}

async function withHistory<T>(stored: Record<string, unknown>[], fn: (deps: PetRouteDeps) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-pet-hist-'));
  try {
    await writeFile(join(dir, MESSAGE_HISTORY_FILE), stored.map((m) => JSON.stringify(m)).join('\n') + '\n');
    return await fn(makeDeps(dir));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('GET /history', () => {
  test('合并聊天回复（带 context/配图/动作）与气泡消息，按时间升序；只收 assistant 回复', async () => {
    const body = await withHistory(
      [
        { ts: 1500, petId: 'main', kind: 'glance-auto', text: '在看屏幕', shot: '2026-12-31_231049_auto.jpg' },
        { ts: 2500, petId: 'main', kind: 'whisper', text: '有点饿', image: '就一碗' },
        { ts: 1800, petId: 'other', kind: 'whisper', text: '别的宠物' },
      ],
      async (deps) => jsonBody(await handleHistoryRoutes(deps, get('pet=main'))),
    );
    const messages = body.messages as Record<string, unknown>[];
    assert.equal(body.ok, true);
    assert.equal(body.hasMore, false);
    assert.deepEqual(messages.map((m) => [m.ts, m.kind, m.text]), [
      [1000, 'chat', '在吃米饭呀'],
      [1500, 'glance-auto', '在看屏幕'],
      [2000, 'chat', '看起来是网络超时'],
      [2500, 'whisper', '有点饿'],
    ]);
    assert.equal(messages[0]?.context, '你在干嘛');
    assert.equal(messages[0]?.image, '就一碗');
    assert.equal(messages[0]?.action, '端碗');
    assert.equal(messages[1]?.shot, '2026-12-31_231049_auto.jpg', '看屏幕截图归档名随历史原样返回');
    assert.equal(messages[2]?.context, '帮我看看这个报错');
    assert.equal(messages[3]?.image, '就一碗');
    assert.equal(messages.some((m) => m.text === '你在干嘛'), false, 'user 消息不单列');
  });

  test('不传 pet：返回所有宠物的消息', async () => {
    const body = await withHistory(
      [{ ts: 1800, petId: 'other', kind: 'whisper', text: '别的宠物' }],
      async (deps) => jsonBody(await handleHistoryRoutes(deps, get(''))),
    );
    const texts = (body.messages as Record<string, unknown>[]).map((m) => m.text);
    assert.deepEqual(texts, ['在吃米饭呀', 'hello from other', '别的宠物', '看起来是网络超时']);
  });

  test('q 搜索：不区分大小写，匹配正文或 context（聊天里你那一句也能搜到）', async () => {
    const body = await withHistory(
      [{ ts: 2500, petId: 'main', kind: 'whisper', text: '有点饿 Rice' }],
      async (deps) => jsonBody(await handleHistoryRoutes(deps, get('pet=main&q=' + encodeURIComponent('报错')))),
    );
    assert.deepEqual((body.messages as Record<string, unknown>[]).map((m) => m.text), ['看起来是网络超时']);

    const body2 = await withHistory(
      [{ ts: 2500, petId: 'main', kind: 'whisper', text: '有点饿 Rice' }],
      async (deps) => jsonBody(await handleHistoryRoutes(deps, get('pet=main&q=rice'))),
    );
    assert.deepEqual((body2.messages as Record<string, unknown>[]).map((m) => m.text), ['有点饿 Rice']);
  });

  test('limit 取最新一段且 hasMore=true；before 取更早一段', async () => {
    const stored = [
      { ts: 1500, petId: 'main', kind: 'glance-auto', text: '在看屏幕' },
      { ts: 2500, petId: 'main', kind: 'whisper', text: '有点饿' },
    ];
    await withHistory(stored, async (deps) => {
      const latest = jsonBody(await handleHistoryRoutes(deps, get('pet=main&limit=2')));
      assert.deepEqual((latest.messages as Record<string, unknown>[]).map((m) => m.ts), [2000, 2500]);
      assert.equal(latest.hasMore, true);

      const older = jsonBody(
        await handleHistoryRoutes(deps, get('pet=main&limit=2&before=' + String((latest.messages as Record<string, unknown>[])[0]!.ts))),
      );
      assert.deepEqual((older.messages as Record<string, unknown>[]).map((m) => m.ts), [1000, 1500]);
      assert.equal(older.hasMore, false);
    });
  });

  test('坏参数 → bad-request；POST → 405；非 history 路径 → undefined', async () => {
    await withHistory([], async (deps) => {
      assert.equal(jsonBody(await handleHistoryRoutes(deps, get('limit=0'))).reason, 'bad-request');
      assert.equal(jsonBody(await handleHistoryRoutes(deps, get('limit=abc'))).reason, 'bad-request');
      assert.equal(jsonBody(await handleHistoryRoutes(deps, get('limit=301'))).reason, 'bad-request');
      assert.equal(jsonBody(await handleHistoryRoutes(deps, get('before=oops'))).reason, 'bad-request');
      const wrongMethod = await handleHistoryRoutes(deps, get('', 'POST'));
      assert.equal(wrongMethod?.kind, 'json');
      assert.equal((wrongMethod as { status?: number }).status, 405);
      const other = await handleHistoryRoutes(deps, {
        url: new URL('http://127.0.0.1/dsh-pet-7340/chat'),
        rest: 'chat',
        method: 'GET',
      });
      assert.equal(other, undefined);
    });
  });

  test('events=1：只返回气泡消息（碎碎念/看屏幕/投喂/待办），不含聊天回复与梦话', async () => {
    const body = await withHistory(
      [
        { ts: 1500, petId: 'main', kind: 'glance-auto', text: '在看屏幕' },
        { ts: 1600, petId: 'main', kind: 'sleep-talk', text: '梦话刷屏' },
        { ts: 1700, petId: 'main', kind: 'whisper', text: '碎碎念' },
        { ts: 1800, petId: 'main', kind: 'broadcast', text: '投喂' },
        { ts: 1900, petId: 'main', kind: 'todo', text: '待办提醒' },
        { ts: 2000, petId: 'main', kind: 'glance-manual', text: '手动看屏幕' },
        { ts: 2100, petId: 'other', kind: 'whisper', text: '别的宠物' },
      ],
      async (deps) => jsonBody(await handleHistoryRoutes(deps, get('pet=main&events=1'))),
    );
    assert.equal(body.ok, true);
    assert.deepEqual(
      (body.messages as Record<string, unknown>[]).map((m) => [m.kind, m.text]),
      [
        ['glance-auto', '在看屏幕'],
        ['whisper', '碎碎念'],
        ['broadcast', '投喂'],
        ['todo', '待办提醒'],
        ['glance-manual', '手动看屏幕'],
      ],
    );
    assert.equal(body.hasMore, false);
  });
});

describe('DELETE /history', () => {
  async function exists(path: string): Promise<boolean> {
    try {
      await stat(path);
      return true;
    } catch {
      return false;
    }
  }

  async function withDeleteHistory<T>(
    stored: Record<string, unknown>[],
    shots: string[],
    fn: (deps: PetRouteDeps, dir: string, out: string) => Promise<T>,
  ): Promise<T> {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-pet-hist-del-'));
    const out = join(dir, 'shots');
    try {
      await mkdir(out, { recursive: true });
      await writeFile(join(dir, 'screen-watch.json'), JSON.stringify({ save: { enabled: true, dir: out } }));
      for (const name of shots) await writeFile(join(out, name), 'jpeg');
      await writeFile(join(dir, MESSAGE_HISTORY_FILE), stored.map((m) => JSON.stringify(m)).join('\n') + '\n');
      return await fn(makeDeps(dir), dir, out);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  test('按 ts 删除看屏幕记录并删对应截图；聊天记忆、其它消息与别的宠物不受影响', async () => {
    await withDeleteHistory(
      [
        { ts: 100, petId: 'main', kind: 'glance-auto', text: '看屏幕1', shot: '2026-12-31_225530_auto.jpg' },
        { ts: 200, petId: 'main', kind: 'whisper', text: '碎碎念' },
        { ts: 300, petId: 'main', kind: 'glance-manual', text: '看屏幕2', shot: '2026-12-31_225630_manual.jpg' },
        { ts: 150, petId: 'other', kind: 'glance-auto', text: '别的宠物', shot: '2026-12-31_225600_auto.jpg' },
      ],
      ['2026-12-31_225530_auto.jpg', '2026-12-31_225630_manual.jpg', '2026-12-31_225600_auto.jpg'],
      async (deps, _dir, out) => {
        const body = jsonBody(await handleHistoryRoutes(deps, get('pet=main&ts=100', 'DELETE')));
        assert.deepEqual(body, { ok: true, removed: 1, removedShots: 1 });
        assert.equal(await exists(join(out, '2026-12-31_225530_auto.jpg')), false, '删掉的记录对应截图应删除');
        assert.equal(await exists(join(out, '2026-12-31_225630_manual.jpg')), true);
        assert.equal(await exists(join(out, '2026-12-31_225600_auto.jpg')), true, '别的宠物截图不删');
        const left = jsonBody(await handleHistoryRoutes(deps, get('pet=main&events=1')));
        assert.deepEqual((left.messages as Record<string, unknown>[]).map((m) => m.ts), [200, 300]);
        const all = jsonBody(await handleHistoryRoutes(deps, get('')));
        assert.equal((all.messages as Record<string, unknown>[]).some((m) => m.kind === 'chat'), true, 'memory.json 不受影响');
      },
    );
  });

  test('同一张截图仍被其它记录引用时保留文件，最后一条删掉才删图', async () => {
    await withDeleteHistory(
      [
        { ts: 100, petId: 'main', kind: 'glance-auto', text: '第一条', shot: '2026-12-31_225530_auto.jpg' },
        { ts: 120, petId: 'main', kind: 'glance-auto', text: '引用同一张', shot: '2026-12-31_225530_auto.jpg' },
      ],
      ['2026-12-31_225530_auto.jpg'],
      async (deps, _dir, out) => {
        let body = jsonBody(await handleHistoryRoutes(deps, get('pet=main&ts=100', 'DELETE')));
        assert.deepEqual(body, { ok: true, removed: 1, removedShots: 0 });
        assert.equal(await exists(join(out, '2026-12-31_225530_auto.jpg')), true);
        body = jsonBody(await handleHistoryRoutes(deps, get('pet=main&ts=120', 'DELETE')));
        assert.deepEqual(body, { ok: true, removed: 1, removedShots: 1 });
        assert.equal(await exists(join(out, '2026-12-31_225530_auto.jpg')), false);
      },
    );
  });

  test('ts 缺省 = 清空这只宠物的全部冒泡消息及其中看屏幕记录的截图；别的宠物保留', async () => {
    await withDeleteHistory(
      [
        { ts: 100, petId: 'main', kind: 'glance-auto', text: '看屏幕', shot: '2026-12-31_225530_auto.jpg' },
        { ts: 200, petId: 'main', kind: 'whisper', text: '碎碎念' },
        { ts: 300, petId: 'main', kind: 'todo', text: '待办提醒' },
        { ts: 150, petId: 'other', kind: 'glance-auto', text: '别的宠物', shot: '2026-12-31_225600_auto.jpg' },
      ],
      ['2026-12-31_225530_auto.jpg', '2026-12-31_225600_auto.jpg'],
      async (deps, _dir, out) => {
        const body = jsonBody(await handleHistoryRoutes(deps, get('pet=main', 'DELETE')));
        assert.deepEqual(body, { ok: true, removed: 3, removedShots: 1 });
        assert.equal(await exists(join(out, '2026-12-31_225530_auto.jpg')), false);
        assert.equal(await exists(join(out, '2026-12-31_225600_auto.jpg')), true);
        const left = jsonBody(await handleHistoryRoutes(deps, get('pet=main&events=1')));
        assert.deepEqual(left.messages, []);
        const allEvents = jsonBody(await handleHistoryRoutes(deps, get('events=1')));
        assert.deepEqual(
          (allEvents.messages as Record<string, unknown>[]).map((m) => [m.petId, m.ts]),
          [['other', 150]],
          '别的宠物的冒泡消息保留',
        );
      },
    );
  });

  test('坏 ts → 400 且不删任何东西；文件名不合规的 shot 不会碰截图目录外的文件', async () => {
    await withDeleteHistory(
      [{ ts: 100, petId: 'main', kind: 'glance-auto', text: '伪造路径', shot: '../screen-watch.json' }],
      [],
      async (deps, dir) => {
        const raw = await readFile(join(dir, MESSAGE_HISTORY_FILE), 'utf8');
        for (const query of ['pet=main&ts=abc', 'pet=main&ts=', 'pet=main&ts=-1', 'pet=main&ts=1.5']) {
          const bad = jsonBody(await handleHistoryRoutes(deps, get(query, 'DELETE')));
          assert.equal(bad.reason, 'bad-request', query);
        }
        assert.equal(await readFile(join(dir, MESSAGE_HISTORY_FILE), 'utf8'), raw, '坏参数不删消息');
        const ok = jsonBody(await handleHistoryRoutes(deps, get('pet=main&ts=100', 'DELETE')));
        assert.deepEqual(ok, { ok: true, removed: 1, removedShots: 0 });
        assert.deepEqual(JSON.parse(await readFile(join(dir, 'screen-watch.json'), 'utf8')).save.dir, join(dir, 'shots'));
      },
    );
  });
});
