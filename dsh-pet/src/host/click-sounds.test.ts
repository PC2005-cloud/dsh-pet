/** 点击音效目录扫描与解析：文件名合并、用户覆盖内置、非法与缺失路径。 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listClickSoundFiles, resolveClickSoundFile } from './click-sounds.ts';

let root = '';
let userDir = '';
let packageDir = '';

before(() => {
  root = mkdtempSync(join(tmpdir(), 'dsh-pet-click-sounds-'));
  userDir = join(root, 'user');
  packageDir = join(root, 'package');
  mkdirSync(userDir, { recursive: true });
  mkdirSync(packageDir, { recursive: true });
});

after(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('click-sounds —— 列表', () => {
  test('内置在前，用户新增在后，同名只出现一次，忽略不支持文件', () => {
    writeFileSync(join(packageDir, 'click-duck.wav'), 'builtin');
    writeFileSync(join(packageDir, 'zeta.WAV'), 'builtin-zeta');
    writeFileSync(join(packageDir, 'notes.txt'), 'ignore');
    writeFileSync(join(userDir, 'alpha.mp3'), 'user-alpha');
    writeFileSync(join(userDir, 'click-duck.wav'), 'user-override');
    writeFileSync(join(userDir, 'meow.txt'), 'ignore');
    mkdirSync(join(userDir, 'folder.mp3'));

    const files = listClickSoundFiles(userDir, packageDir);

    assert.equal(files[0], 'click-duck.wav', '内置文件应排在前面');
    assert.deepEqual(
      [...files].sort(),
      ['alpha.mp3', 'click-duck.wav', 'zeta.WAV'].sort(),
      '只收受支持的普通文件，同名用户文件不重复',
    );
  });

  test('目录不存在时返回空列表', () => {
    assert.deepEqual(listClickSoundFiles(join(root, 'missing-user'), join(root, 'missing-package')), []);
  });
});

describe('click-sounds —— 解析', () => {
  test('用户目录优先，用户文件删除后回落内置', () => {
    const name = 'click-duck.wav';
    assert.equal(resolveClickSoundFile(userDir, packageDir, name), join(userDir, name));
    unlinkSync(join(userDir, name));
    assert.equal(resolveClickSoundFile(userDir, packageDir, name), join(packageDir, name));
  });

  test('非法名、未知文件与同名目录都不解析', () => {
    assert.equal(resolveClickSoundFile(userDir, packageDir, '../click-duck.wav'), undefined);
    assert.equal(resolveClickSoundFile(userDir, packageDir, 'missing.wav'), undefined);
    assert.equal(resolveClickSoundFile(userDir, packageDir, 'folder.mp3'), undefined);
    assert.equal(resolveClickSoundFile(userDir, packageDir, 'meow.txt'), undefined);
  });
});
