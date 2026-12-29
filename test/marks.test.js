import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linesToMark, matchingLines } from '../public/document.js';

const report = [
  'Product: Imaginary Body Wash, NART 111111111111.',
  'Results: Mean radiance scores were significantly higher than baseline at week 4.',
  'Limitations: There was no control group. Participants with sensitive skin were not enrolled.',
];

test('marks the lines that support the citing sentence', () => {
  assert.deepEqual(linesToMark(report, 'Radiance scores were significantly higher than baseline at week 4.'), [false, true, false]);
  assert.deepEqual(linesToMark(report, 'It had no control group, and participants with sensitive skin were not enrolled.'), [false, false, true]);
});

test('marks the whole passage when no line stands out', () => {
  assert.deepEqual(linesToMark(report, 'Unrelated words entirely'), [true, true, true]);
  assert.deepEqual(linesToMark(report, undefined), [true, true, true]);
});

test('marks only the matching claim in a document table', () => {
  const table = ['Imagine | Imaginary Body Wash | NART: 111111111111', 'It gives me beautiful skin | Study 0126', 'Great for all skin types | Study 1024', 'Leaves Skin Radiant | Study 0111', 'Ingredients:'];
  const claim = 'Study 0111 supports “Leaves Skin Radiant” after 4 weeks of daily use of Imaginary Body Wash. The change at week 2 was not significant.';
  assert.deepEqual(linesToMark(table, claim), [false, false, false, true, false]);
});

test('matches word forms in a one-word search', () => {
  assert.deepEqual(linesToMark(['Leaves skin radiant', 'Ingredients'], 'radiance'), [true, false]);
});

test('a search preview shows the lines that matched, not the start of the file', () => {
  assert.deepEqual(matchingLines(report.join('\n'), 'sensitive skin'), [report[2]]);
});
