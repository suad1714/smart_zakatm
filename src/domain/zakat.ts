import { NisabBasis, ZakatCalculationResult, ZakatConfig, ZakatInput } from './types';

export const DEFAULT_ZAKAT_CONFIG: ZakatConfig = {
  // Configurable benchmark rates in BDT (editable by Administrator in Admin Workspace).
  // Silver Nisab is selected as default threshold so net wealth of BDT 500,000 exceeds Nisab,
  // matching baseline guidance while allowing donors to switch between Silver and Gold standards.
  goldPricePerGramBdt: 11200,
  silverPricePerGramBdt: 145,
  goldNisabGrams: 87.48,
  silverNisabGrams: 612.36,
  nisabBasis: 'silver',
  zakatRate: 0.025,
  minDonationBdt: 100,
  ramadanYear: 2027,
  ramadanStartDate: '2027-02-08',
  ramadanEndDate: '2027-03-09',
  metalPricesUpdatedAt: '2026-11-20',
};

export const GRAMS_PER_VORI_BD = 11.664; // Standard Bangladesh Vori/Bhori: 7.5 Vori = 87.48g, 52.5 Vori = 612.36g

const MILLI_SCALE = 1000;
const RATE_SCALE = 10000; // 0.025 -> 250 basis points / 10000

function sanitizeNonNegative(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return value;
}

/**
 * Exact integer-scaled multiplication rounded half-up to nearest integer BDT.
 * Avoids binary IEEE-754 drift (e.g. 612.36 * 145 or netWealth * 0.025).
 */
export function multiplyDecimalToRoundedBdt(gramsOrAmount: number, rateOrPrice: number): number {
  const safeA = sanitizeNonNegative(gramsOrAmount);
  const safeB = sanitizeNonNegative(rateOrPrice);
  const scaledA = BigInt(Math.round(safeA * MILLI_SCALE));
  const scaledB = BigInt(Math.round(safeB * MILLI_SCALE));
  const denom = BigInt(MILLI_SCALE * MILLI_SCALE);
  const product = scaledA * scaledB;
  // Half-up integer rounding
  return Number((product + denom / 2n) / denom);
}

/**
 * Computes exact Zakat at configured rate (default 2.5% = 250 / 10000) using integer arithmetic.
 */
export function computeRateAmountBdt(netWealthBdt: number, rate: number): number {
  const safeWealth = BigInt(Math.max(0, Math.round(sanitizeNonNegative(netWealthBdt))));
  const scaledRate = BigInt(Math.round(sanitizeNonNegative(rate) * RATE_SCALE));
  const denom = BigInt(RATE_SCALE);
  const numerator = safeWealth * scaledRate;
  return Number((numerator + denom / 2n) / denom);
}

export function voriToGrams(vori: number): number {
  if (!Number.isFinite(vori) || vori <= 0) return 0;
  const scaledVori = Math.round(vori * MILLI_SCALE);
  const scaledGramFactor = Math.round(GRAMS_PER_VORI_BD * MILLI_SCALE);
  return Math.round((scaledVori * scaledGramFactor) / MILLI_SCALE) / MILLI_SCALE;
}

export function gramsToVori(grams: number): number {
  if (!Number.isFinite(grams) || grams <= 0) return 0;
  return Math.round((grams / GRAMS_PER_VORI_BD) * MILLI_SCALE) / MILLI_SCALE;
}

export function getGoldNisabThresholdBdt(config: ZakatConfig): number {
  return multiplyDecimalToRoundedBdt(config.goldNisabGrams, config.goldPricePerGramBdt);
}

export function getSilverNisabThresholdBdt(config: ZakatConfig): number {
  return multiplyDecimalToRoundedBdt(config.silverNisabGrams, config.silverPricePerGramBdt);
}

export function getNisabThresholdBdt(config: ZakatConfig, basis: NisabBasis = config.nisabBasis): number {
  return basis === 'gold' ? getGoldNisabThresholdBdt(config) : getSilverNisabThresholdBdt(config);
}

/**
 * Computes Zakat per BR-3, BR-4, BR-5, and BR-6 with decimal-safe integer arithmetic:
 * - BR-3: Net wealth = (cash + goldValue + silverValue + investments + businessAssets) - deductible liabilities
 * - BR-4: Zakat due = 2.5% of eligible net wealth when Nisab & lunar-year (Hawl) conditions are met, else 0
 * - BR-5: Gold and silver grams are converted using configured benchmark prices
 * - Rounding: rounded half-up to nearest Bangladeshi Taka (BDT)
 */
export function calculateZakat(
  input: ZakatInput,
  config: ZakatConfig = DEFAULT_ZAKAT_CONFIG,
): ZakatCalculationResult {
  const cash = Math.round(sanitizeNonNegative(input.cash));
  const goldGrams = Math.round(sanitizeNonNegative(input.goldGrams) * MILLI_SCALE) / MILLI_SCALE;
  const silverGrams = Math.round(sanitizeNonNegative(input.silverGrams) * MILLI_SCALE) / MILLI_SCALE;
  const investments = Math.round(sanitizeNonNegative(input.investments));
  const businessAssets = Math.round(sanitizeNonNegative(input.businessAssets ?? 0));
  const debts = Math.round(sanitizeNonNegative(input.debts));

  const goldValueBdt = multiplyDecimalToRoundedBdt(goldGrams, config.goldPricePerGramBdt);
  const silverValueBdt = multiplyDecimalToRoundedBdt(silverGrams, config.silverPricePerGramBdt);

  const zakatableWealth = cash + goldValueBdt + silverValueBdt + investments + businessAssets;
  const netWealth = Math.max(0, zakatableWealth - debts);

  const goldNisabThresholdBdt = getGoldNisabThresholdBdt(config);
  const silverNisabThresholdBdt = getSilverNisabThresholdBdt(config);
  const nisabThresholdBdt = getNisabThresholdBdt(config, config.nisabBasis);

  const meetsNisab = netWealth >= nisabThresholdBdt;
  const isZakatDue = meetsNisab && Boolean(input.heldFullLunarYear);
  const zakatDue = isZakatDue ? computeRateAmountBdt(netWealth, config.zakatRate) : 0;

  return {
    cash,
    goldGrams,
    silverGrams,
    goldValueBdt,
    silverValueBdt,
    investments,
    businessAssets,
    debts,
    zakatableWealth,
    netWealth,
    nisabThresholdBdt,
    goldNisabThresholdBdt,
    silverNisabThresholdBdt,
    nisabBasis: config.nisabBasis,
    meetsNisab,
    heldFullLunarYear: Boolean(input.heldFullLunarYear),
    isZakatDue,
    zakatDue,
  };
}

