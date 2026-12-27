/**
 * `POST /position` 的路由契约测试：真实读默认配置，状态写入用替身记录。
 *
 * 主要钉住路由把可选的 anim 交给决策层、把实际动作名写进位置叶子并回给调用方；
 * 运动学与时序由 walk/motion 的驱动测试覆盖，这里不重复。
 */
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { PetRouteDeps, RouteInput } from './types.ts';
import { handleMotionRoutes } from './motion.ts';

/** 内置默认配置：真读包内 assets/config.jsonc，宠物与动作池校验才有依据。 */
const CONFIG_PATH = fileURLToPath(new URL('../../../assets/config.jsonc', import.meta.url));

interface Write {
  petId: string;
  leaf: string;
  data: unknown;
}

/** 造最小路由依赖：只记录 position 叶子写入，门禁全部放行。 */
function makeDeps(): { deps: PetRouteDeps; writes: Write[] } {
  const writes: Write[] = [];
  const deps = {
    configPaths: {
      defaultFile: CONFIG_PATH,
      userFile: '/nonexistent/dsh-pet-motion-test/main-config.jsonc',
      petDir: '/nonexistent/dsh-pet-motion-test/pet',
    },
    state: {
      writePet: (petId: string, leaf: string, data: unknown) => writes.push({ petId, leaf, data }),
    },
    surfaceBlocked: () => null,
    lockBlocked: () => null,
  } as unknown as PetRouteDeps;
  return { deps, writes };
}

/** 一次 POST /position。 */
function post(body: unknown, query = '?pet=main&surface=web'): RouteInput {
  return {
    url: new URL('http://127.0.0.1/dsh-pet-7340/position' + query),
    rest: 'position',
    method: 'POST',
    body: JSON.stringify(body),
  };
}

/** 取 JSON 应答体。 */
function bodyOf(result: Awaited<ReturnType<typeof handleMotionRoutes>>): Record<string, unknown> {
  assert.equal(result?.kind, 'json');
  return (result as { obj: Record<string, unknown> }).obj;
}

describe('/position —— 可选移动动画路由', () => {
  test('带具体 anim：写叶子含实际动作名、不含 duration，响应也回该名字', async () => {
    const { deps, writes } = makeDeps();
    const body = bodyOf(await handleMotionRoutes(deps, post({ x: 0.5, y: 0.35, mode: 'line', anim: '螃蟹走路' })));
    assert.deepEqual(body, { ok: true, x: 0.5, y: 0.35, anim: '螃蟹走路' });
    assert.deepEqual(writes, [
      { petId: 'main', leaf: 'position', data: { x: 0.5, y: 0.35, mode: 'line', anim: '螃蟹走路' } },
    ]);
  });

  test('不带 anim：原 spring 叶子与响应完全不变，不出现 anim 键', async () => {
    const { deps, writes } = makeDeps();
    const body = bodyOf(await handleMotionRoutes(deps, post({ x: 0.5, y: 0.35, mode: 'spring' })));
    assert.deepEqual(body, { ok: true, x: 0.5, y: 0.35 });
    assert.deepEqual(writes, [{ petId: 'main', leaf: 'position', data: { x: 0.5, y: 0.35, mode: 'spring' } }]);
  });

  test('anim 配 instant / 未知动作名 → bad-request，且不写叶子', async () => {
    for (const payload of [
      { x: 0.5, y: 0.35, mode: 'instant', anim: '螃蟹走路' },
      { x: 0.5, y: 0.35, mode: 'line', anim: '不存在' },
    ]) {
      const { deps, writes } = makeDeps();
      const body = bodyOf(await handleMotionRoutes(deps, post(payload)));
      assert.equal(body.ok, false);
      assert.equal(body.reason, 'bad-request');
      assert.deepEqual(writes, []);
    }
  });

  test('random 写入并返回具体动作名，而不是 random 字面量', async () => {
    const { deps, writes } = makeDeps();
    const body = bodyOf(await handleMotionRoutes(deps, post({ x: 0.5, y: 0.35, mode: 'line', anim: 'random' })));
    assert.equal(body.ok, true);
    assert.ok(typeof body.anim === 'string' && body.anim !== '' && body.anim !== 'random');
    const written = writes[0]?.data as Record<string, unknown>;
    assert.equal(written.anim, body.anim);
    assert.equal('duration' in written, false);
  });
});
