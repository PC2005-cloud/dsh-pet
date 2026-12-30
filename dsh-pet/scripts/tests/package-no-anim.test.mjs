/**
 * 无动画发布包（scripts/package-no-anim.mjs）的版本、文件清单与临时目录测试。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { noAnimFiles, noAnimVersion, pickNoAnimVersion, stageNoAnimPackage } from '../package-no-anim.mjs';

test('noAnimVersion：默认不带数字，可选序号追加点号后缀', () => {
  assert.equal(noAnimVersion('0.4.14'), '0.4.14-no-anim');
  assert.equal(noAnimVersion('0.4.14', 1), '0.4.14-no-anim.1');
});

test('pickNoAnimVersion：无序号版本未占用时直接使用', () => {
  const checked = [];
  const version = pickNoAnimVersion('0.4.14', (candidate) => {
    checked.push(candidate);
    return false;
  });
  assert.equal(version, '0.4.14-no-anim');
  assert.deepEqual(checked, ['0.4.14-no-anim']);
});

test('pickNoAnimVersion：无序号版本被占用时顺延到下一个空闲序号', () => {
  const taken = new Set(['0.4.14-no-anim', '0.4.14-no-anim.1', '0.4.14-no-anim.2']);
  assert.equal(
    pickNoAnimVersion('0.4.14', (candidate) => taken.has(candidate)),
    '0.4.14-no-anim.3',
  );
});

test('noAnimFiles：只剔除 assets/webm，保留其它条目与顺序', () => {
  const files = [
    'lib',
    'src',
    'assets/webm',
    'assets/fonts',
    'assets/memes',
    'assets/config.jsonc',
    'cordis.patch.yml',
  ];
  assert.deepEqual(noAnimFiles(files), [
    'lib',
    'src',
    'assets/fonts',
    'assets/memes',
    'assets/config.jsonc',
    'cordis.patch.yml',
  ]);
});

test('stageNoAnimPackage：临时包不含动画，保留其它文件并写入版本与裁剪后的清单', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pet-no-anim-test-'));
  const stageDir = join(root, 'stage');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'assets', 'webm'), { recursive: true });
  mkdirSync(join(root, 'assets', 'pic'), { recursive: true });
  mkdirSync(join(root, 'lib'), { recursive: true });
  writeFileSync(join(root, 'assets', 'webm', 'idle.webm'), 'animation');
  writeFileSync(join(root, 'assets', 'pic', 'logo.png'), 'image');
  writeFileSync(join(root, 'assets', 'config.jsonc'), '{}');
  writeFileSync(join(root, 'lib', 'index.js'), 'code');
  writeFileSync(join(root, 'README.md'), '# readme\n');
  writeFileSync(join(root, 'LICENSE'), 'MIT\n');
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'dsh-pet',
      version: '0.4.14',
      files: ['lib', 'assets/webm', 'assets/pic', 'assets/config.jsonc'],
    }),
  );

  stageNoAnimPackage({ root, stageDir, version: '0.4.14-no-anim' });

  const staged = JSON.parse(readFileSync(join(stageDir, 'package.json'), 'utf8'));
  assert.equal(staged.name, 'dsh-pet');
  assert.equal(staged.version, '0.4.14-no-anim');
  assert.deepEqual(staged.files, ['lib', 'assets/pic', 'assets/config.jsonc']);
  assert.equal(existsSync(join(stageDir, 'assets', 'webm')), false, '临时包不能包含动画目录');
  assert.equal(existsSync(join(stageDir, 'lib', 'index.js')), true);
  assert.equal(existsSync(join(stageDir, 'assets', 'pic', 'logo.png')), true);
  assert.equal(existsSync(join(stageDir, 'assets', 'config.jsonc')), true);
  assert.equal(readFileSync(join(stageDir, 'README.md'), 'utf8'), '# readme\n');
  assert.equal(existsSync(join(stageDir, 'LICENSE')), true);
});

test('stageNoAnimPackage：主包清单缺少动画目录时拒绝生成', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pet-no-anim-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'dsh-pet', version: '0.4.14', files: ['lib'] }));
  assert.throws(
    () => stageNoAnimPackage({ root, stageDir: join(root, 'stage'), version: '0.4.14-no-anim' }),
    /files 缺少动画目录/,
  );
});
