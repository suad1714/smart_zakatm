import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateZakat, DEFAULT_ZAKAT_CONFIG, gramsToVori, voriToGrams } from './zakat';

test('calculateZakat calculates net wealth and 2.5% accurately when Nisab & lunar year are met', () => {
  const result = calculateZakat(
    {
      cash: 450000,
      goldGrams: 0,
      silverGrams: 0,
      investments: 80000,
      debts: 30000,
      heldFullLunarYear: true,
    },
    DEFAULT_ZAKAT_CONFIG,
  );

  assert.equal(result.zakatableWealth, 530000);
  assert.equal(result.netWealth, 500000);
  assert.equal(result.meetsNisab, true);
  assert.equal(result.isZakatDue, true);
  assert.equal(result.zakatDue, 12500);
});

test('calculateZakat converts gold and silver using configured prices (BR-5)', () => {
  const result = calculateZakat(
    {
      cash: 100000,
      goldGrams: 40,
      silverGrams: 100,
      investments: 50000,
      debts: 20000,
      heldFullLunarYear: true,
    },
    {
      ...DEFAULT_ZAKAT_CONFIG,
      goldPricePerGramBdt: 10000,
      silverPricePerGramBdt: 150,
    },
  );

  assert.equal(result.goldValueBdt, 400000);
  assert.equal(result.silverValueBdt, 15000);
  assert.equal(result.zakatableWealth, 565000);
  assert.equal(result.netWealth, 545000);
  assert.equal(result.zakatDue, Math.round(545000 * 0.025));
});

test('calculateZakat returns 0 when below Nisab or lunar year not met (BR-4)', () => {
  const belowNisab = calculateZakat(
    {
      cash: 50000,
      goldGrams: 0,
      silverGrams: 0,
      investments: 0,
      debts: 10000,
      heldFullLunarYear: true,
    },
    DEFAULT_ZAKAT_CONFIG,
  );
  assert.equal(belowNisab.meetsNisab, false);
  assert.equal(belowNisab.isZakatDue, false);
  assert.equal(belowNisab.zakatDue, 0);

  const noLunarYear = calculateZakat(
    {
      cash: 500000,
      goldGrams: 0,
      silverGrams: 0,
      investments: 0,
      debts: 0,
      heldFullLunarYear: false,
    },
    DEFAULT_ZAKAT_CONFIG,
  );
  assert.equal(noLunarYear.meetsNisab, true);
  assert.equal(noLunarYear.isZakatDue, false);
  assert.equal(noLunarYear.zakatDue, 0);
});

test('calculateZakat floors net wealth at 0 when debts exceed assets', () => {
  const result = calculateZakat({
    cash: 20000,
    goldGrams: 0,
    silverGrams: 0,
    investments: 0,
    debts: 50000,
    heldFullLunarYear: true,
  });

  assert.equal(result.netWealth, 0);
  assert.equal(result.zakatDue, 0);
});

test('Bangladesh Vori/Bhori conversions align with 7.5 Vori gold and 52.5 Vori silver Nisab', () => {
  assert.equal(voriToGrams(7.5), 87.48);
  assert.equal(voriToGrams(52.5), 612.36);
  assert.equal(gramsToVori(87.48), 7.5);
  assert.equal(gramsToVori(612.36), 52.5);
});

test('calculateZakat includes businessAssets and preserves exact decimal-safe precision', () => {
  const result = calculateZakat(
    {
      cash: 150000,
      goldGrams: 10.1,
      silverGrams: 50.5,
      investments: 75000,
      businessAssets: 125000,
      debts: 20000,
      heldFullLunarYear: true,
    },
    {
      ...DEFAULT_ZAKAT_CONFIG,
      goldPricePerGramBdt: 11200,
      silverPricePerGramBdt: 145,
      nisabBasis: 'silver',
    },
  );

  // 10.1 * 11200 = 113120; 50.5 * 145 = 7322.5 -> rounded half-up = 7323
  assert.equal(result.goldValueBdt, 113120);
  assert.equal(result.silverValueBdt, 7323);
  assert.equal(result.businessAssets, 125000);
  assert.equal(result.zakatableWealth, 150000 + 113120 + 7323 + 75000 + 125000);
  assert.equal(result.netWealth, result.zakatableWealth - 20000);
  assert.equal(result.silverNisabThresholdBdt, 88792); // 612.36 * 145 = 88792.2 -> 88792
  assert.equal(result.goldNisabThresholdBdt, 979776); // 87.48 * 11200 = 979776
  assert.equal(result.meetsNisab, true);
  assert.equal(result.zakatDue, Math.round((result.netWealth * 25) / 1000));
});

test('calculateZakat respects Gold vs Silver Nisab basis thresholds cleanly', () => {
  const wealthBetweenSilverAndGold = {
    cash: 500000,
    goldGrams: 0,
    silverGrams: 0,
    investments: 0,
    businessAssets: 0,
    debts: 0,
    heldFullLunarYear: true,
  };

  const silverEval = calculateZakat(wealthBetweenSilverAndGold, {
    ...DEFAULT_ZAKAT_CONFIG,
    nisabBasis: 'silver',
  });
  const goldEval = calculateZakat(wealthBetweenSilverAndGold, {
    ...DEFAULT_ZAKAT_CONFIG,
    nisabBasis: 'gold',
  });

  assert.equal(silverEval.meetsNisab, true);
  assert.equal(silverEval.zakatDue, 12500);
  assert.equal(goldEval.meetsNisab, false);
  assert.equal(goldEval.zakatDue, 0);
});
