/**
 * UK tax rates used by the estimate on the Accounts page. One object per tax
 * year so updating each April is a single addition. Figures are for England,
 * Wales and Northern Ireland; Scottish income tax bands differ and aren't
 * modelled (the page says so).
 *
 * Sources (check each April):
 * - https://www.gov.uk/income-tax-rates
 * - https://www.gov.uk/self-employed-national-insurance-rates
 * - https://www.gov.uk/tax-on-dividends
 * - https://www.gov.uk/corporation-tax-rates
 * - https://www.gov.uk/vat-registration/when-to-register
 */
export interface TaxYearRates {
  /** Tax year starting 6 April of this calendar year. */
  startYear: number;
  label: string;
  personalAllowance: number;
  /** Personal allowance falls £1 for every £2 of income over this. */
  allowanceTaperFrom: number;
  basicRateBand: number;
  additionalRateThreshold: number;
  rates: { basic: number; higher: number; additional: number };
  dividend: { allowance: number; basic: number; higher: number; additional: number };
  class4: { lowerProfits: number; upperProfits: number; main: number; upper: number };
  corporationTax: { smallProfits: number; mainRateFrom: number; small: number; main: number; marginalFraction: number };
  vatThreshold: number;
  lastChecked: string;
}

export const TAX_YEARS: TaxYearRates[] = [
  {
    startYear: 2025,
    label: "2025/26",
    personalAllowance: 12_570,
    allowanceTaperFrom: 100_000,
    basicRateBand: 37_700,
    additionalRateThreshold: 125_140,
    rates: { basic: 0.2, higher: 0.4, additional: 0.45 },
    dividend: { allowance: 500, basic: 0.0875, higher: 0.3375, additional: 0.3935 },
    class4: { lowerProfits: 12_570, upperProfits: 50_270, main: 0.06, upper: 0.02 },
    corporationTax: { smallProfits: 50_000, mainRateFrom: 250_000, small: 0.19, main: 0.25, marginalFraction: 3 / 200 },
    vatThreshold: 90_000,
    lastChecked: "2026-12-09",
  },
  {
    startYear: 2026,
    label: "2026/27",
    personalAllowance: 12_570,
    allowanceTaperFrom: 100_000,
    basicRateBand: 37_700,
    additionalRateThreshold: 125_140,
    rates: { basic: 0.2, higher: 0.4, additional: 0.45 },
    // Ordinary and upper dividend rates rose by 2 points from 6 April 2026.
    dividend: { allowance: 500, basic: 0.1075, higher: 0.3575, additional: 0.3935 },
    class4: { lowerProfits: 12_570, upperProfits: 50_270, main: 0.06, upper: 0.02 },
    corporationTax: { smallProfits: 50_000, mainRateFrom: 250_000, small: 0.19, main: 0.25, marginalFraction: 3 / 200 },
    vatThreshold: 90_000,
    lastChecked: "2026-12-09",
  },
];

/** The rates for the tax year a date falls in, or the latest we have. */
export function ratesFor(date: string): TaxYearRates {
  const d = new Date(date);
  const start = d.getMonth() > 3 || (d.getMonth() === 3 && d.getDate() >= 6) ? d.getFullYear() : d.getFullYear() - 1;
  return TAX_YEARS.find((y) => y.startYear === start) ?? TAX_YEARS[TAX_YEARS.length - 1];
}
