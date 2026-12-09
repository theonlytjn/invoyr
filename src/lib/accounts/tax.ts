import type { TaxYearRates } from "@/config/tax-rates";

/**
 * Rough UK tax estimates for the Accounts page. Deliberately simple and
 * labelled as an estimate: no Scottish rates, no student loans, no pension
 * relief, no losses brought forward, no associated companies. Always to be
 * checked by a qualified accountant.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;
const clamp0 = (n: number) => Math.max(0, n);

export function personalAllowance(totalIncome: number, rates: TaxYearRates): number {
  const over = clamp0(totalIncome - rates.allowanceTaperFrom);
  return clamp0(rates.personalAllowance - Math.floor(over / 2));
}

/**
 * Income tax on non-dividend income plus dividends stacked on top, using the
 * personal allowance against non-dividend income first.
 */
export function incomeTax(nonDividend: number, dividends: number, rates: TaxYearRates) {
  nonDividend = clamp0(nonDividend);
  dividends = clamp0(dividends);
  const total = nonDividend + dividends;
  let pa = personalAllowance(total, rates);

  const paOnNonDiv = Math.min(pa, nonDividend);
  pa -= paOnNonDiv;
  const taxableNonDiv = nonDividend - paOnNonDiv;
  const paOnDiv = Math.min(pa, dividends);
  const taxableDiv = dividends - paOnDiv;

  // Band edges measured in taxable income (after the allowance).
  const basicTop = rates.basicRateBand;
  const higherTop = clamp0(rates.additionalRateThreshold - personalAllowance(total, rates));

  const slice = (start: number, amount: number) => {
    const end = start + amount;
    const basic = clamp0(Math.min(end, basicTop) - start);
    const higher = clamp0(Math.min(end, higherTop) - Math.max(start, basicTop));
    const additional = clamp0(end - Math.max(start, higherTop));
    return { basic, higher, additional };
  };

  const nd = slice(0, taxableNonDiv);
  const nonDivTax = nd.basic * rates.rates.basic + nd.higher * rates.rates.higher + nd.additional * rates.rates.additional;

  // The dividend allowance is a 0% band: it still uses up band space.
  const dv = slice(taxableNonDiv, taxableDiv);
  let allowance = rates.dividend.allowance;
  const useAllowance = (amt: number) => { const u = Math.min(allowance, amt); allowance -= u; return amt - u; };
  const divTax =
    useAllowance(dv.basic) * rates.dividend.basic +
    useAllowance(dv.higher) * rates.dividend.higher +
    useAllowance(dv.additional) * rates.dividend.additional;

  return { nonDividendTax: r2(nonDivTax), dividendTax: r2(divTax), total: r2(nonDivTax + divTax), personalAllowance: personalAllowance(total, rates) };
}

export function class4NI(profit: number, rates: TaxYearRates): number {
  const { lowerProfits, upperProfits, main, upper } = rates.class4;
  const mainBand = clamp0(Math.min(profit, upperProfits) - lowerProfits);
  const upperBand = clamp0(profit - upperProfits);
  return r2(mainBand * main + upperBand * upper);
}

export function corporationTax(profit: number, rates: TaxYearRates): number {
  const ct = rates.corporationTax;
  if (profit <= 0) return 0;
  if (profit <= ct.smallProfits) return r2(profit * ct.small);
  if (profit >= ct.mainRateFrom) return r2(profit * ct.main);
  return r2(profit * ct.main - (ct.mainRateFrom - profit) * ct.marginalFraction);
}

export interface SoleTraderInput {
  profit: number;
  otherIncome: number;
  adjustments: number;
}

export function estimateSoleTrader(input: SoleTraderInput, rates: TaxYearRates) {
  const taxableProfit = clamp0(input.profit + input.adjustments);
  const tax = incomeTax(taxableProfit + clamp0(input.otherIncome), 0, rates);
  const taxOnOtherOnly = incomeTax(clamp0(input.otherIncome), 0, rates);
  const ni = class4NI(taxableProfit, rates);
  return {
    taxableProfit: r2(taxableProfit),
    incomeTax: tax.total,
    incomeTaxOnBusiness: r2(tax.total - taxOnOtherOnly.total),
    class4: ni,
    total: r2(tax.total + ni),
    personalAllowance: tax.personalAllowance,
  };
}

export interface CompanyInput {
  profit: number;
  adjustments: number;
  directorSalary: number;
  dividends: number;
}

export function estimateCompany(input: CompanyInput, rates: TaxYearRates) {
  const taxableProfit = clamp0(input.profit + input.adjustments);
  const ct = corporationTax(taxableProfit, rates);
  const available = r2(taxableProfit - ct);
  const personal = incomeTax(clamp0(input.directorSalary), clamp0(input.dividends), rates);
  return {
    taxableProfit: r2(taxableProfit),
    corporationTax: ct,
    profitAfterTax: available,
    dividendsExceedProfit: input.dividends > available,
    personalTax: personal.total,
    dividendTax: personal.dividendTax,
  };
}
