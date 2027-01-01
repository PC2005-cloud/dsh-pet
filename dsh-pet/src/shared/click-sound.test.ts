/** 点击音效共享规则：文件名白名单、下拉显示名与播放地址。 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { clickSoundDisplayName, clickSoundUrl, isClickSoundFileName } from './click-sound.ts';

describe('click-sound —— 文件名规则', () => {
  test('只接受单段、受支持扩展名的文件名', () => {
    for (const name of ['click-duck.wav', 'meow.mp3', '猫叫.m4a', 'loop.OGG']) {
      assert.equal(isClickSoundFileName(name), true, name);
    }
    for (const name of ['', '.hidden.wav', '../evil.wav', 'sub/meow.mp3', 'sub\\\\meow.mp3', 'meow.exe', 'meow', 42]) {
      assert.equal(isClickSoundFileName(name), false, String(name));
    }
  });

  test('显示名只去掉最后一个扩展名', () => {
    assert.equal(clickSoundDisplayName('click-duck.wav'), 'click-duck');
    assert.equal(clickSoundDisplayName('meow.mp3'), 'meow');
    assert.equal(clickSoundDisplayName('my.sound.m4a'), 'my.sound');
    assert.equal(clickSoundDisplayName('猫叫.ogg'), '猫叫');
  });

  test('播放地址按文件名编码，非法名回落内置音效', () => {
    assert.equal(clickSoundUrl('/dsh-pet-7340', 'meow.mp3'), '/dsh-pet-7340/sound/meow.mp3');
    assert.equal(
      clickSoundUrl('http://127.0.0.1/dsh-pet-7340', '猫叫.wav'),
      'http://127.0.0.1/dsh-pet-7340/sound/%E7%8C%AB%E5%8F%AB.wav',
    );
    assert.equal(clickSoundUrl('/dsh-pet-7340', '../evil.mp3'), '/dsh-pet-7340/sound/click-duck.wav');
    assert.equal(clickSoundUrl('/dsh-pet-7340', undefined), '/dsh-pet-7340/sound/click-duck.wav');
  });
});
