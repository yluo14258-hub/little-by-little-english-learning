import assert from 'node:assert/strict';
import test from 'node:test';
import { getSpellingHint } from '../lib/vocabulary/spelling-hint';
import { getSpellingMastery } from '../lib/vocabulary/spelling-mastery';
import { createLearningActivity } from '../lib/learning-state/repository';

test('spelling hints reveal progressively by position without leaking short words', () => {
  assert.equal(getSpellingHint('apple', 1)?.mask, 'a____');
  assert.equal(getSpellingHint('apple', 2)?.mask, 'a___e');
  assert.equal(getSpellingHint('apple', 3)?.mask, 'a_p_e');
  assert.equal(getSpellingHint('cat', 1)?.mask, 'c__');
  assert.equal(getSpellingHint('cat', 2)?.mask, 'c_t');
  assert.equal(getSpellingHint('cat', 3)?.level, 2);
  assert.equal(getSpellingHint('cat', 3)?.mask, 'c_t');
  assert.equal(getSpellingHint('at', 3)?.level, 1);
  assert.equal(getSpellingHint('at', 3)?.mask, 'a_');
  assert.equal(getSpellingHint('letter', 3)?.mask, 'l_t__r');
  assert.equal(getSpellingHint('---', 1), undefined);
});

const attempt = (id: string, date: string, correct: boolean, hintLevel?: 0 | 1 | 2 | 3, answerViewed = false) => createLearningActivity({
  module: 'spelling', entryId: 'ent_apple', learningItemId: 'itm_apple-fruit', answer: { correct },
  ...(hintLevel === undefined ? {} : { spelling: { sessionId: id, hintLevel, answerViewed } }),
  occurredAt: `${date}T12:00:00.000Z`, timeZone: 'UTC',
}, { id });

test('spelling mastery counts only explicit independent correct answers on distinct local dates', () => {
  assert.equal(getSpellingMastery([], 'ent_apple', 'itm_apple-fruit'), 'not-assessed');
  assert.equal(getSpellingMastery([attempt('legacy', '2026-10-20', true)], 'ent_apple', 'itm_apple-fruit'), 'not-assessed');
  assert.equal(getSpellingMastery([attempt('wrong', '2026-10-20', false, 0), attempt('assisted', '2026-10-20', true, 1)], 'ent_apple', 'itm_apple-fruit'), 'needs-reinforcement');
  assert.equal(getSpellingMastery([attempt('first', '2026-10-20', true, 0)], 'ent_apple', 'itm_apple-fruit'), 'independently-correct');
  assert.equal(getSpellingMastery([attempt('first', '2026-10-20', true, 0), attempt('second', '2026-10-21', true, 0)], 'ent_apple', 'itm_apple-fruit'), 'preliminarily-stable');
  assert.equal(getSpellingMastery([attempt('first', '2026-10-20', true, 0), attempt('wrong', '2026-10-21', false, 0)], 'ent_apple', 'itm_apple-fruit'), 'independently-correct');
  assert.equal(getSpellingMastery([attempt('first', '2026-10-20', true, 0), attempt('second', '2026-10-21', true, 0), attempt('wrong', '2026-10-22', false, 0)], 'ent_apple', 'itm_apple-fruit'), 'independently-correct');
  assert.equal(getSpellingMastery([attempt('viewed', '2026-10-20', true, 3, true)], 'ent_apple', 'itm_apple-fruit'), 'not-assessed');
});
