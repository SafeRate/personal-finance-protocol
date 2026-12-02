/**
 * Currency minor units, for converting between a source's decimal amounts and the schema's integer minor units
 * (fields ending in Cents). Exponents from the minor unit column of ISO 4217's active codes, checked 2026-12-01 against
 * the table reproduced on Wikipedia's "ISO 4217" page, not against SIX's own list (the maintenance agency's file).
 * Every active currency not named here has two decimal places; codes with no minor unit (XAU, XDR...) are treated as two.
 */
const EXPONENT: Record<string, number> = {
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0, RWF: 0, UGX: 0, UYI: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
  CLF: 4, UYW: 4,
};

/** The number of decimal places in a currency's minor unit: 2 for USD, 0 for JPY, 3 for KWD. */
export const minorUnitExponent = (currency: string) => EXPONENT[currency.toUpperCase()] ?? 2;

/** A decimal amount (12.34 USD) in integer minor units (1234). */
export const toMinorUnits = (amount: number, currency: string) => Math.round(amount * 10 ** minorUnitExponent(currency));

/** Integer minor units (1234) as a decimal amount (12.34 USD). */
export const fromMinorUnits = (minor: number, currency: string) => minor / 10 ** minorUnitExponent(currency);
