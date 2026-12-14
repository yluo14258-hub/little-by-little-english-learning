import assert from 'node:assert/strict';
import test from 'node:test';
import { getSpellingFirstHint } from '../lib/vocabulary/spelling-hint';

test('first spelling hint gives only the initial letter and total letter count', () => {
  const hint = getSpellingFirstHint('apple');
  assert.equal(hint, '首字母是 a，单词共 5 个字母。可以点击上方“听单词”重听发音，再重新输入完整单词。');
  assert.ok(!hint?.includes('apple'));
});

test('letter count ignores spaces and punctuation in multiword forms', () => {
  assert.equal(getSpellingFirstHint("ice-cream"), '首字母是 i，单词共 8 个字母。可以点击上方“听单词”重听发音，再重新输入完整单词。');
});

test('hint is unavailable for text without letters', () => {
  assert.equal(getSpellingFirstHint('---'), undefined);
});
