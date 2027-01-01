/** 点击音效路由：列表只回文件名，播放先用户后内置，非法请求不读盘。 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleAssetsRoutes } from './assets.ts';
import type { PetRouteDeps } from './types.ts';
import type { RouteResult } from '../http.ts';

let root = '';

before(() => {
  root = mkdtempSync(join(tmpdir(), 'dsh-pet-sound-route-'));
});

after(() => {
  rmSync(root, { recursive: true, force: true });
});

const deps = (): PetRouteDeps => ({ soundUserRoot: root }) as unknown as PetRouteDeps;

function soundRequest(rest: string, method = 'GET'): Promise<RouteResult | undefined> {
  return handleAssetsRoutes(deps(), { url: new URL('http://localhost/sound'), rest, method });
}

describe('handleAssetsRoutes —— /sound', () => {
  test('/sound/list 返回用户目录里的纯文件名，不支持的文件不出现', async () => {
    writeFileSync(join(root, 'meow.mp3'), 'mp3');
    writeFileSync(join(root, 'notes.txt'), 'ignore');
    const result = await soundRequest('sound/list');
    assert.ok(result?.kind === 'json');
    assert.deepEqual(result.obj, { files: ['meow.mp3'] });
  });

  test('/sound/list 只接受 GET', async () => {
    const result = await soundRequest('sound/list', 'POST');
    assert.ok(result?.kind === 'json');
    assert.equal(result.status, 405);
  });

  test('/sound/<file> 从用户目录取文件并返回正确 MIME', async () => {
    writeFileSync(join(root, '猫叫.wav'), 'wav');
    const result = await soundRequest('sound/猫叫.wav');
    assert.ok(result?.kind === 'file');
    assert.equal(result.file, join(root, '猫叫.wav'));
    assert.equal(result.contentType, 'audio/wav');
  });

  test('/sound/<file> 找不到或尝试越出目录 → 404', async () => {
    assert.equal((await soundRequest('sound/missing.mp3'))?.kind, 'text');
    const traversal = await soundRequest('sound/..\\click-duck.wav');
    assert.ok(traversal?.kind === 'text');
    assert.equal(traversal.status, 404);
  });
});
