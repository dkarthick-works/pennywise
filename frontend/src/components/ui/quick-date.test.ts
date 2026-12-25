// Run: npm test     Fixed "today": Friday 25 Dec 2026
import { assert, it } from 'vitest';
import Q from './quick-date.js';
const today = new Date(2026, 11, 25);
// [text, bias, expected ISO or '', expected alt ISO or '', order]
const cases: [string, 'past' | 'future', string, string?, ('dmy' | 'mdy')?][] = [
  ['t', 'past', '2026-12-25'], ['yesterday', 'future', '2026-12-24'], ['tmr', 'past', '2026-12-26'],
  ['25', 'future', '2026-12-25'], ['24', 'future', '2027-01-24'], ['26', 'past', '2026-11-26'], ['31', 'past', '2026-10-31'],
  ['fri', 'future', '2027-01-01'], ['fri', 'past', '2026-12-18'], ['next mon', 'past', '2026-12-28'], ['last mon', 'future', '2026-12-21'],
  ['+3', 'past', '2026-12-28'], ['-3', 'future', '2026-12-22'], ['3d', 'past', '2026-12-22'], ['3d', 'future', '2026-12-28'],
  ['2w', 'future', '2027-01-08'], ['1m', 'past', '2026-11-25'], ['2m', 'future', '2027-02-25'], ['1y', 'future', '2027-12-25'],
  ['3 days ago', 'future', '2026-12-22'], ['in 2 weeks', 'past', '2027-01-08'],
  ['2512', 'past', '2026-12-25'], ['512', 'future', '2027-12-05', '2027-05-12'],
  ['140590', 'past', '1990-05-14'], ['140526', 'past', '2026-05-14'], ['140590', 'future', '2090-05-14'],
  ['14051990', 'past', '1990-05-14'], ['20261231', 'past', '2026-12-31'], ['20121231', 'past', '2012-12-31'],
  ['25 dec', 'future', '2026-12-25'], ['dec 26', 'past', '2025-12-26'], ['25th December 2026', 'future', '2026-12-25'],
  ['14 may 90', 'past', '1990-05-14'], ['29 feb', 'future', '2028-02-29'], ['29 feb', 'past', '2024-02-29'],
  ['5/6', 'future', '2027-06-05', '2027-05-06'], ['5/6', 'future', '2027-05-06', '2027-06-05', 'mdy'], ['6/6', 'future', '2027-06-06'],
  ['25/12/2026', 'future', '2026-12-25'], ['12/25/2026', 'future', '2026-12-25'], ['2026-12-31', 'past', '2026-12-31'],
  ["Let's meet Tuesday 5th", 'future', '2027-01-05'], ['call on 5 jan at 10:30', 'future', '2027-01-05'],
  ['5 jan 10:30', 'future', '2027-01-05'], ['meet fri 3pm', 'future', '2027-01-01'], ['Fri, 1 Jan 2027', 'future', '2027-01-01'],
  ['31/2', 'future', ''], ['99', 'future', ''], ['12345', 'future', ''], ['may', 'future', ''], ['monkey', 'future', ''], ['', 'future', ''],
];

it('parses every specified case', () => {
  for (const [text, bias, want, alt = '', order] of cases) {
    const r = Q.parse(text, { today, bias, order });
    assert.strictEqual(r ? Q.iso(r.date) : '', want, `${text} (${bias})`);
    assert.strictEqual(r && r.alt ? Q.iso(r.alt) : '', alt, `alt of ${text} (${bias})`);
  }
  for (const [n, want] of [[0, 'Today'], [1, 'Tomorrow'], [-1, 'Yesterday'], [7, 'In 7 days'], [-59, '59 days ago'], [60, 'In 2 months']] as [number, string][])
    assert.strictEqual(Q.distance(Q.addDays(today, n), today), want);
  assert.strictEqual(Q.show(today), 'Fri, 25 Dec 2026');
  assert.strictEqual(Q.iso(Q.addMonths(new Date(2027, 0, 31), 1)), '2027-02-28');
  assert.strictEqual(Q.fromIso('2026-02-30'), null);
});
