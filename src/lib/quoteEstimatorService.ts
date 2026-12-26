export type QuotePlatform = 'fiverr' | 'upwork' | 'direct' | 'custom';
export type QuotePricingMode = 'fixed' | 'hourly';

export interface QuoteLineItem {
  id: string;
  description: string;
  hours: number;
  rate: number;
}

export interface QuoteTotals {
  baseHours: number;
  baseSubtotal: number;
  bufferAmount: number;
  rushAmount: number;
  flatAddon: number;
  grossQuoteUsd: number;
  feePercent: number;
  platformFeeUsd: number;
  netUsd: number;
  netBdt: number;
  effectiveNetHourlyUsd: number;
}

export interface SavedQuoteDraft {
  id: string;
  title: string;
  clientName: string;
  platform: QuotePlatform;
  customFeePercent: number;
  pricingMode: QuotePricingMode;
  lineItems: QuoteLineItem[];
  hourlyContractRate: number;
  hourlyContractHours: number;
  addBuffer15: boolean;
  addRush25: boolean;
  flatAddonUsd: number;
  exchangeRate: number;
  updatedAt: string;
}

export const QUOTE_DRAFTS_STORAGE_KEY = 'cadence_quote_drafts_v1';
export const MAX_SAVED_QUOTE_DRAFTS = 30;

export const QUOTE_PLATFORM_PRESETS: ReadonlyArray<{
  id: Exclude<QuotePlatform, 'custom'>;
  label: string;
  feePercent: number;
}> = [
  { id: 'fiverr', label: 'Fiverr (20% fee)', feePercent: 20 },
  { id: 'upwork', label: 'Upwork (10% fee)', feePercent: 10 },
  { id: 'direct', label: 'Direct (0% fee)', feePercent: 0 },
];

export const BIM_SCOPE_TEMPLATES: ReadonlyArray<{
  description: string;
  defaultHours: number;
}> = [
  { description: '2D Floor Plans', defaultHours: 8 },
  { description: 'MEP Coordination', defaultHours: 12 },
  { description: 'Scan-to-BIM', defaultHours: 16 },
  { description: 'Parametric Family', defaultHours: 6 },
  { description: 'Buffer / Revisions', defaultHours: 4 },
];

export function createQuoteLineItemId(): string {
  return `qli_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultLineItems(defaultRate: number): QuoteLineItem[] {
  const safeRate = Number.isFinite(defaultRate) && defaultRate > 0 ? defaultRate : 35;
  return [
    {
      id: createQuoteLineItemId(),
      description: '2D Floor Plans',
      hours: 8,
      rate: safeRate,
    },
    {
      id: createQuoteLineItemId(),
      description: 'MEP Coordination',
      hours: 10,
      rate: safeRate,
    },
    {
      id: createQuoteLineItemId(),
      description: 'Buffer / Revisions',
      hours: 3,
      rate: safeRate,
    },
  ];
}

export function resolveFeePercent(platform: QuotePlatform, customFeePercent: number): number {
  if (platform === 'fiverr') return 20;
  if (platform === 'upwork') return 10;
  if (platform === 'direct') return 0;
  return Math.max(0, Math.min(50, Number.isFinite(customFeePercent) ? customFeePercent : 0));
}

export function computeQuoteTotals(params: {
  platform: QuotePlatform;
  customFeePercent: number;
  pricingMode: QuotePricingMode;
  lineItems: QuoteLineItem[];
  hourlyContractRate: number;
  hourlyContractHours: number;
  addBuffer15: boolean;
  addRush25: boolean;
  flatAddonUsd: number;
  exchangeRate: number;
}): QuoteTotals {
  let baseHours = 0;
  let baseSubtotal = 0;

  if (params.pricingMode === 'fixed') {
    for (const item of params.lineItems) {
      const h = Math.max(0, Number.isFinite(item.hours) ? item.hours : 0);
      const r = Math.max(0, Number.isFinite(item.rate) ? item.rate : 0);
      baseHours += h;
      baseSubtotal += h * r;
    }
  } else {
    baseHours = Math.max(0, Number.isFinite(params.hourlyContractHours) ? params.hourlyContractHours : 0);
    const r = Math.max(0, Number.isFinite(params.hourlyContractRate) ? params.hourlyContractRate : 0);
    baseSubtotal = baseHours * r;
  }

  const bufferAmount = params.addBuffer15 ? baseSubtotal * 0.15 : 0;
  const rushAmount = params.addRush25 ? baseSubtotal * 0.25 : 0;
  const flatAddon = Math.max(0, Number.isFinite(params.flatAddonUsd) ? params.flatAddonUsd : 0);

  const grossQuoteUsd = baseSubtotal + bufferAmount + rushAmount + flatAddon;
  const feePercent = resolveFeePercent(params.platform, params.customFeePercent);
  const platformFeeUsd = grossQuoteUsd * (feePercent / 100);
  const netUsd = Math.max(0, grossQuoteUsd - platformFeeUsd);
  const safeExRate =
    Number.isFinite(params.exchangeRate) && params.exchangeRate > 0 ? params.exchangeRate : 120;
  const netBdt = netUsd * safeExRate;
  const effectiveNetHourlyUsd = baseHours > 0 ? netUsd / baseHours : 0;

  return {
    baseHours,
    baseSubtotal,
    bufferAmount,
    rushAmount,
    flatAddon,
    grossQuoteUsd,
    feePercent,
    platformFeeUsd,
    netUsd,
    netBdt,
    effectiveNetHourlyUsd,
  };
}

function fmtUsd(val: number): string {
  return `$${(Number.isFinite(val) ? val : 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Generates a clean client-ready quote breakdown — strictly omits internal platform fees and BDT.
 */
export function buildClientQuoteSummaryText(params: {
  title: string;
  clientName: string;
  pricingMode: QuotePricingMode;
  lineItems: QuoteLineItem[];
  hourlyContractRate: number;
  hourlyContractHours: number;
  addBuffer15: boolean;
  addRush25: boolean;
  flatAddonUsd: number;
  totals: QuoteTotals;
}): string {
  const lines: string[] = [];
  const heading = params.title.trim() || 'Project Quote Estimate';
  lines.push(heading);
  if (params.clientName.trim()) {
    lines.push(`Prepared for: ${params.clientName.trim()}`);
  }
  lines.push('');

  if (params.pricingMode === 'fixed') {
    lines.push('Scope Breakdown:');
    for (const item of params.lineItems) {
      const desc = item.description.trim() || 'Scope item';
      const h = Math.max(0, Number.isFinite(item.hours) ? item.hours : 0);
      const r = Math.max(0, Number.isFinite(item.rate) ? item.rate : 0);
      const lineTotal = h * r;
      lines.push(`• ${desc} — ${h} hrs × ${fmtUsd(r)}/hr = ${fmtUsd(lineTotal)}`);
    }
  } else {
    lines.push(
      `Hourly Rate: ${fmtUsd(params.hourlyContractRate)}/hr · Estimated Effort: ${params.hourlyContractHours} hrs`
    );
  }

  if (params.addBuffer15) {
    lines.push(`• Revision / Contingency Buffer (+15%): ${fmtUsd(params.totals.bufferAmount)}`);
  }
  if (params.addRush25) {
    lines.push(`• Rush Turnaround (+25%): ${fmtUsd(params.totals.rushAmount)}`);
  }
  if (params.totals.flatAddon > 0) {
    lines.push(`• Additional Fee / Add-on: ${fmtUsd(params.totals.flatAddon)}`);
  }

  lines.push('');
  lines.push(`Total Estimated Hours: ${params.totals.baseHours.toFixed(1).replace(/\.0$/, '')} hrs`);
  lines.push(
    params.pricingMode === 'fixed'
      ? `Total Fixed-Price Quote: ${fmtUsd(params.totals.grossQuoteUsd)} USD`
      : `Estimated Total (${params.hourlyContractHours} hrs): ${fmtUsd(params.totals.grossQuoteUsd)} USD`
  );

  return lines.join('\n');
}

export function getStoredQuoteDrafts(): SavedQuoteDraft[] {
  try {
    const raw = window.localStorage.getItem(QUOTE_DRAFTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((d): d is SavedQuoteDraft => {
        return (
          d &&
          typeof d === 'object' &&
          typeof d.id === 'string' &&
          typeof d.title === 'string' &&
          Array.isArray(d.lineItems)
        );
      })
      .slice(0, MAX_SAVED_QUOTE_DRAFTS);
  } catch {
    return [];
  }
}

export function saveStoredQuoteDrafts(drafts: SavedQuoteDraft[]): void {
  try {
    window.localStorage.setItem(
      QUOTE_DRAFTS_STORAGE_KEY,
      JSON.stringify(drafts.slice(0, MAX_SAVED_QUOTE_DRAFTS))
    );
  } catch {
    // Ignore storage errors
  }
}

export function upsertQuoteDraft(draft: SavedQuoteDraft): SavedQuoteDraft[] {
  const existing = getStoredQuoteDrafts();
  const next = [draft, ...existing.filter((d) => d.id !== draft.id)].slice(
    0,
    MAX_SAVED_QUOTE_DRAFTS
  );
  saveStoredQuoteDrafts(next);
  return next;
}

export function deleteQuoteDraft(id: string): SavedQuoteDraft[] {
  const next = getStoredQuoteDrafts().filter((d) => d.id !== id);
  saveStoredQuoteDrafts(next);
  return next;
}
