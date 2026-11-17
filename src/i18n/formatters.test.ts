import test from 'node:test';
import assert from 'node:assert/strict';
import { formatBdShortScale, formatBdt, formatCompactBdt, formatNumber } from './formatters';

test('formatNumber and formatBdt use Bangladesh en-IN digit grouping', () => {
  assert.equal(formatNumber(113000, 'en'), '1,13,000');
  assert.equal(formatBdt(113000, 'en'), 'BDT 1,13,000');
  assert.equal(formatBdt(1250000, 'en'), 'BDT 12,50,000');
  assert.equal(formatBdt(113000, 'bn'), 'BDT ১,১৩,০০০');
});

test('formatCompactBdt formats 113K as BDT 1.13 lakh and uses lakh/crore instead of K/M', () => {
  assert.equal(formatCompactBdt(113000, 'en'), 'BDT 1.13 lakh');
  assert.equal(formatCompactBdt(112500, 'en'), 'BDT 1.13 lakh');
  assert.equal(formatCompactBdt(100000, 'en'), 'BDT 1 lakh');
  assert.equal(formatCompactBdt(500000, 'en'), 'BDT 5 lakh');
  assert.equal(formatCompactBdt(12500000, 'en'), 'BDT 1.25 crore');
  assert.equal(formatCompactBdt(87500, 'en'), 'BDT 87,500');

  assert.equal(formatCompactBdt(113000, 'bn'), 'BDT ১.১৩ লাখ');
  assert.equal(formatCompactBdt(12500000, 'bn'), 'BDT ১.২৫ কোটি');
  assert.equal(formatBdShortScale(95000, 'en'), null);
});
