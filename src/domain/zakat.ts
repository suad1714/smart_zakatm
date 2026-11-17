import { NisabBasis, ZakatCalculationResult, ZakatConfig, ZakatInput } from './types';

export const DEFAULT_ZAKAT_CONFIG: ZakatConfig = {
  // Configurable reference rates in BDT (SRS Appendix D TBD D-3).
  // Silver Nisab is selected as default threshold so net wealth of BDT 500,000 exceeds Nisab,
  // matching the baseline UI guidance while remaining transparent and configurable.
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
};

export const GRAMS_PER_VORI_BD = 11.664; // Standard Bangladesh Vori/Bhori: 7.5 Vori = 87.48g, 52.5 Vori = 612.36g

export function voriToGrams(vori: number): number {
  if (!Number.isFinite(vori) || vori <= 0) return 0;
  return Math.round(vori * GRAMS_PER_VORI_BD * 1000) / 1000;
}

export function gramsToVori(grams: number): number {
  if (!Number.isFinite(grams) || grams <= 0) return 0;
  return Math.round((grams / GRAMS_PER_VORI_BD) * 1000) / 1000;
}

export function getGoldNisabThresholdBdt(config: ZakatConfig): number {
  return Math.round(config.goldNisabGrams * config.goldPricePerGramBdt);
}

export function getSilverNisabThresholdBdt(config: ZakatConfig): number {
  return Math.round(config.silverNisabGrams * config.silverPricePerGramBdt);
}

export function getNisabThresholdBdt(config: ZakatConfig, basis: NisabBasis = config.nisabBasis): number {
  return basis === 'gold' ? getGoldNisabThresholdBdt(config) : getSilverNisabThresholdBdt(config);
}

function sanitizeNonNegative(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return value;
}

/**
 * Computes Zakat per SRS V3.0 BR-3, BR-4, BR-5, and BR-6:
 * - BR-3: Net wealth = zakatable wealth - deductible liabilities
 * - BR-4: Zakat due = 2.5% of eligible net wealth when Nisab & lunar-year conditions are met, else 0
 * - BR-5: Gold and silver grams are converted using configured current prices
 * - Rounding: amounts rounded to nearest Bangladeshi Taka (BDT)
 */
export function calculateZakat(
  input: ZakatInput,
  config: ZakatConfig = DEFAULT_ZAKAT_CONFIG,
): ZakatCalculationResult {
  const cash = Math.round(sanitizeNonNegative(input.cash));
  const goldGrams = sanitizeNonNegative(input.goldGrams);
  const silverGrams = sanitizeNonNegative(input.silverGrams);
  const investments = Math.round(sanitizeNonNegative(input.investments));
  const debts = Math.round(sanitizeNonNegative(input.debts));

  const goldValueBdt = Math.round(goldGrams * config.goldPricePerGramBdt);
  const silverValueBdt = Math.round(silverGrams * config.silverPricePerGramBdt);

  const zakatableWealth = cash + goldValueBdt + silverValueBdt + investments;
  const netWealth = Math.max(0, zakatableWealth - debts);

  const goldNisabThresholdBdt = getGoldNisabThresholdBdt(config);
  const silverNisabThresholdBdt = getSilverNisabThresholdBdt(config);
  const nisabThresholdBdt = getNisabThresholdBdt(config, config.nisabBasis);

  const meetsNisab = netWealth >= nisabThresholdBdt;
  const isZakatDue = meetsNisab && Boolean(input.heldFullLunarYear);
  const zakatDue = isZakatDue ? Math.round(netWealth * config.zakatRate) : 0;

  return {
    cash,
    goldGrams,
    silverGrams,
    goldValueBdt,
    silverValueBdt,
    investments,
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
