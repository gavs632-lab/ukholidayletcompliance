import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateRenewalDate} from '../renewal-calculator.mjs';

test('a renewal uses the calendar month of the supplied interval', () => {
  assert.equal(calculateRenewalDate('2026-12-15', 1), '2027-01-15');
  assert.equal(calculateRenewalDate('2026-10-30', 60), '2031-10-30');
});

test('a renewal clamps month-end dates, including leap day', () => {
  assert.equal(calculateRenewalDate('2028-01-31', 1), '2028-02-29');
  assert.equal(calculateRenewalDate('2028-02-29', 12), '2029-02-28');
  assert.equal(calculateRenewalDate('2026-05-31', 1), '2026-06-30');
});

test('a renewal rejects invalid dates, intervals and unrepresentable years', () => {
  assert.equal(calculateRenewalDate('2026-02-29', 12), null);
  assert.equal(calculateRenewalDate('', 12), null);
  assert.equal(calculateRenewalDate('2026-12-05', 0), null);
  assert.equal(calculateRenewalDate('2026-12-05', 1.5), null);
  assert.equal(calculateRenewalDate('9999-11-15', 2), null);
});
