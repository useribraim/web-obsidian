import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { NoteWeeks } = createRequire(import.meta.url)('../public/weeks.js');
const day = date => date && date.toDateString();
const today = new Date(2026, 9, 31);

test('assigns journal dates without drifting into the future', () => {
  assert.equal(day(NoteWeeks.assignDates(['11/1'], today)[0]), day(new Date(2026, 10, 1)));
  const dates = NoteWeeks.assignDates(['9/11', '9/15', '3 november', '5 th nov', '6 th of nov'], new Date(2026, 11, 1));
  assert.deepEqual(dates.map(day), [
    new Date(2026, 8, 11), new Date(2026, 8, 15), new Date(2026, 10, 3), new Date(2026, 10, 5), new Date(2026, 10, 6),
  ].map(day));
});

test('reads Russian months, typos, and spaced ordinals', () => {
  const dates = NoteWeeks.assignDates(['27 oct', '29 oktabrya', '31 октября', '1 novmber', '2 noyabria'], today);
  assert.deepEqual(dates.map(day), [
    new Date(2026, 9, 27), new Date(2026, 9, 29), new Date(2026, 9, 31), new Date(2026, 10, 1), new Date(2026, 10, 2),
  ].map(day));
  assert.equal(day(NoteWeeks.parseDay('Friday 6 th of November 2026', today)), day(new Date(2026, 10, 6)));
});

test('rejects non-month words', () => {
  for (const heading of ['5 minutes', '5 октябрьский', '3 mayor', '2 market', '1 decision', '6 things']) {
    assert.equal(NoteWeeks.parseDay(heading, today), null, heading);
  }
});
