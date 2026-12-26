import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calculator,
  Check,
  Copy,
  FolderPlus,
  History,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  FINANCE_SETTINGS_UPDATED_EVENT,
  formatBdt,
  formatUsd,
  getStoredUsdToBdtRate,
  saveStoredUsdToBdtRate,
} from '../lib/financeService';
import {
  BIM_SCOPE_TEMPLATES,
  buildClientQuoteSummaryText,
  computeQuoteTotals,
  createDefaultLineItems,
  createQuoteLineItemId,
  deleteQuoteDraft,
  getStoredQuoteDrafts,
  QUOTE_PLATFORM_PRESETS,
  upsertQuoteDraft,
  type QuoteLineItem,
  type QuotePlatform,
  type QuotePricingMode,
  type SavedQuoteDraft,
} from '../lib/quoteEstimatorService';
import { pickBoolean, pickEnum, pickString, readTabState, writeTabState } from '../lib/tabStateStorage';

const QUOTE_UI_STATE_KEY = 'cadence_quote_estimator_ui_v1';
const VALID_PLATFORMS = ['fiverr', 'upwork', 'direct', 'custom'] as const;
const VALID_MODES = ['fixed', 'hourly'] as const;

interface QuoteEstimatorViewProps {
  onProjectCreated?: (projectId: string) => void;
}

export function QuoteEstimatorView({ onProjectCreated }: QuoteEstimatorViewProps) {
  const { settings, createProject } = useWorkspace();
  const defaultRate = settings.defaultHourlyRate > 0 ? settings.defaultHourlyRate : 35;

  const saved = useMemo(() => readTabState(QUOTE_UI_STATE_KEY), []);

  const [draftId, setDraftId] = useState<string>(() =>
    pickString(saved?.draftId, '', 128)
  );
  const [title, setTitle] = useState<string>(() =>
    pickString(saved?.title, 'BIM Coordination Quote', 120)
  );
  const [clientName, setClientName] = useState<string>(() =>
    pickString(saved?.clientName, '', 80)
  );
  const [platform, setPlatform] = useState<QuotePlatform>(() =>
    pickEnum(saved?.platform, VALID_PLATFORMS, 'upwork')
  );
  const [customFeePercent, setCustomFeePercent] = useState<number>(() =>
    typeof saved?.customFeePercent === 'number' && Number.isFinite(saved.customFeePercent)
      ? saved.customFeePercent
      : 5
  );
  const [pricingMode, setPricingMode] = useState<QuotePricingMode>(() =>
    pickEnum(saved?.pricingMode, VALID_MODES, 'fixed')
  );
  const [lineItems, setLineItems] = useState<QuoteLineItem[]>(() => {
    if (Array.isArray(saved?.lineItems) && saved.lineItems.length > 0) {
      return saved.lineItems as QuoteLineItem[];
    }
    return createDefaultLineItems(defaultRate);
  });
  const [hourlyContractRate, setHourlyContractRate] = useState<number>(() =>
    typeof saved?.hourlyContractRate === 'number' && Number.isFinite(saved.hourlyContractRate)
      ? saved.hourlyContractRate
      : defaultRate
  );
  const [hourlyContractHours, setHourlyContractHours] = useState<number>(() =>
    typeof saved?.hourlyContractHours === 'number' && Number.isFinite(saved.hourlyContractHours)
      ? saved.hourlyContractHours
      : 20
  );
  const [addBuffer15, setAddBuffer15] = useState<boolean>(() =>
    pickBoolean(saved?.addBuffer15, false)
  );
  const [addRush25, setAddRush25] = useState<boolean>(() =>
    pickBoolean(saved?.addRush25, false)
  );
  const [flatAddonUsd, setFlatAddonUsd] = useState<number>(() =>
    typeof saved?.flatAddonUsd === 'number' && Number.isFinite(saved.flatAddonUsd)
      ? saved.flatAddonUsd
      : 0
  );
  const [exchangeRate, setExchangeRate] = useState<number>(() => getStoredUsdToBdtRate());
  const [drafts, setDrafts] = useState<SavedQuoteDraft[]>(() => getStoredQuoteDrafts());
  const [creatingProject, setCreatingProject] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Sync USD->BDT rate if updated in Finance or another tab
  useEffect(() => {
    const syncRate = () => setExchangeRate(getStoredUsdToBdtRate());
    window.addEventListener(FINANCE_SETTINGS_UPDATED_EVENT, syncRate);
    window.addEventListener('storage', syncRate);
    return () => {
      window.removeEventListener(FINANCE_SETTINGS_UPDATED_EVENT, syncRate);
      window.removeEventListener('storage', syncRate);
    };
  }, []);

  useEffect(() => {
    writeTabState(QUOTE_UI_STATE_KEY, {
      draftId,
      title,
      clientName,
      platform,
      customFeePercent,
      pricingMode,
      lineItems,
      hourlyContractRate,
      hourlyContractHours,
      addBuffer15,
      addRush25,
      flatAddonUsd,
    });
  }, [
    draftId,
    title,
    clientName,
    platform,
    customFeePercent,
    pricingMode,
    lineItems,
    hourlyContractRate,
    hourlyContractHours,
    addBuffer15,
    addRush25,
    flatAddonUsd,
  ]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  const totals = useMemo(
    () =>
      computeQuoteTotals({
        platform,
        customFeePercent,
        pricingMode,
        lineItems,
        hourlyContractRate,
        hourlyContractHours,
        addBuffer15,
        addRush25,
        flatAddonUsd,
        exchangeRate,
      }),
    [
      platform,
      customFeePercent,
      pricingMode,
      lineItems,
      hourlyContractRate,
      hourlyContractHours,
      addBuffer15,
      addRush25,
      flatAddonUsd,
      exchangeRate,
    ]
  );

  const handleExchangeRateChange = (val: string) => {
    const n = Number(val);
    setExchangeRate(Number.isFinite(n) ? n : 120);
    if (Number.isFinite(n) && n >= 10 && n <= 1000) {
      saveStoredUsdToBdtRate(n);
    }
  };

  const handleUpdateLineItem = (
    id: string,
    patch: Partial<Pick<QuoteLineItem, 'description' | 'hours' | 'rate'>>
  ) => {
    setLineItems((prev) => prev.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const handleAddLineItem = (desc = '', hours = 4) => {
    setLineItems((prev) => [
      ...prev,
      {
        id: createQuoteLineItemId(),
        description: desc,
        hours,
        rate: defaultRate,
      },
    ]);
  };

  const handleRemoveLineItem = (id: string) => {
    setLineItems((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.id !== id)));
  };

  const handleCopySummary = async () => {
    const summary = buildClientQuoteSummaryText({
      title,
      clientName,
      pricingMode,
      lineItems,
      hourlyContractRate,
      hourlyContractHours,
      addBuffer15,
      addRush25,
      flatAddonUsd,
      totals,
    });
    try {
      await navigator.clipboard.writeText(summary);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = summary;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(ta);
      }
    }
    showToast('Copied client-ready quote');
  };

  const handleSaveDraft = () => {
    const id = draftId || `qd_${Date.now()}`;
    const draft: SavedQuoteDraft = {
      id,
      title: title.trim() || 'Untitled Quote',
      clientName: clientName.trim(),
      platform,
      customFeePercent,
      pricingMode,
      lineItems,
      hourlyContractRate,
      hourlyContractHours,
      addBuffer15,
      addRush25,
      flatAddonUsd,
      exchangeRate,
      updatedAt: new Date().toISOString(),
    };
    setDraftId(id);
    setDrafts(upsertQuoteDraft(draft));
    showToast('Quote saved to drafts');
  };

  const handleLoadDraft = (d: SavedQuoteDraft) => {
    setDraftId(d.id);
    setTitle(d.title);
    setClientName(d.clientName || '');
    setPlatform(d.platform);
    setCustomFeePercent(d.customFeePercent);
    setPricingMode(d.pricingMode);
    setLineItems(d.lineItems);
    setHourlyContractRate(d.hourlyContractRate);
    setHourlyContractHours(d.hourlyContractHours);
    setAddBuffer15(Boolean(d.addBuffer15));
    setAddRush25(Boolean(d.addRush25));
    setFlatAddonUsd(d.flatAddonUsd || 0);
    if (d.exchangeRate > 0) setExchangeRate(d.exchangeRate);
    showToast(`Loaded "${d.title}"`);
  };

  const handleDeleteDraft = (id: string) => {
    setDrafts(deleteQuoteDraft(id));
    if (draftId === id) setDraftId('');
  };

  const handleConvertToProject = async () => {
    if (creatingProject) return;
    setCreatingProject(true);
    try {
      const name = title.trim() || 'New Quoted Project';
      const newProjectId = await createProject({
        name: name.slice(0, 80),
        client: clientName.trim().slice(0, 80) || 'Personal',
        color: '#0284C7',
        billingType: pricingMode,
        hourlyRate: pricingMode === 'hourly' ? hourlyContractRate : defaultRate,
        fixedAmount: pricingMode === 'fixed' ? Math.round(totals.grossQuoteUsd * 100) / 100 : 0,
        budgetHours: Math.round(totals.baseHours * 10) / 10,
        deadline: '',
        priority: 'medium',
      });
      showToast(`Created project "${name}"`);
      onProjectCreated?.(newProjectId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create project');
    } finally {
      setCreatingProject(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_360px] gap-4 items-start">
        {/* Left Inputs Panel */}
        <div className="rounded-[4px] border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#111821] p-4 sm:p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Calculator className="w-4 h-4 text-sky-600 dark:text-[#42D5F5] shrink-0" />
              <h2 className="text-[15px] font-semibold text-slate-900 dark:text-white tracking-tight">
                Quote Estimator
              </h2>
            </div>

            {/* Pricing Mode Toggle */}
            <div
              role="group"
              aria-label="Pricing mode"
              className="inline-flex items-center p-0.5 rounded-[4px] bg-slate-100 dark:bg-[#0B0F14] border border-slate-200 dark:border-[#293746]"
            >
              <button
                type="button"
                onClick={() => setPricingMode('fixed')}
                className={`h-7 px-3 rounded-[3px] text-[12px] font-medium transition-colors whitespace-nowrap ${
                  pricingMode === 'fixed'
                    ? 'bg-white dark:bg-[#151E28] text-sky-700 dark:text-[#42D5F5] border border-slate-200 dark:border-[#42D5F5]/40'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-transparent'
                }`}
              >
                Fixed-Price Quote
              </button>
              <button
                type="button"
                onClick={() => setPricingMode('hourly')}
                className={`h-7 px-3 rounded-[3px] text-[12px] font-medium transition-colors whitespace-nowrap ${
                  pricingMode === 'hourly'
                    ? 'bg-white dark:bg-[#151E28] text-sky-700 dark:text-[#42D5F5] border border-slate-200 dark:border-[#42D5F5]/40'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-transparent'
                }`}
              >
                Hourly Contract
              </button>
            </div>
          </div>

          {/* Quote Title & Client */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="quote-title"
                className="block text-[11.5px] font-medium text-slate-600 dark:text-[#B4BDC8] mb-1"
              >
                Project / Quote Title
              </label>
              <input
                id="quote-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Level 2 MEP Revit Model"
                className="w-full h-9 px-3 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#0B0F14] text-[13px] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
              />
            </div>
            <div>
              <label
                htmlFor="quote-client"
                className="block text-[11.5px] font-medium text-slate-600 dark:text-[#B4BDC8] mb-1"
              >
                Client Name (optional)
              </label>
              <input
                id="quote-client"
                type="text"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="e.g. Apex Engineering"
                className="w-full h-9 px-3 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#0B0F14] text-[13px] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
              />
            </div>
          </div>

          {/* Platform Fee Selector */}
          <div className="space-y-2">
            <span className="block text-[11.5px] font-medium text-slate-600 dark:text-[#B4BDC8]">
              Platform Fee
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {QUOTE_PLATFORM_PRESETS.map((p) => {
                const active = platform === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPlatform(p.id)}
                    className={`h-8 px-3 rounded-[4px] border text-[12px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-sky-500/10 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border-sky-500/40 dark:border-[#42D5F5]/45'
                        : 'bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#293746] hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setPlatform('custom')}
                className={`h-8 px-3 rounded-[4px] border text-[12px] font-medium transition-colors whitespace-nowrap ${
                  platform === 'custom'
                    ? 'bg-sky-500/10 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border-sky-500/40 dark:border-[#42D5F5]/45'
                    : 'bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#293746] hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Custom %
              </button>

              {platform === 'custom' && (
                <div className="inline-flex items-center gap-1">
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.5}
                    value={customFeePercent}
                    onChange={(e) => setCustomFeePercent(Number(e.target.value))}
                    aria-label="Custom platform fee percent"
                    className="w-16 h-8 px-2 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#0B0F14] font-mono tabular-nums text-[12px] text-slate-900 dark:text-slate-100"
                  />
                  <span className="font-mono text-[12px] text-slate-400">%</span>
                </div>
              )}
            </div>
          </div>

          {/* Scope Line Items (Fixed Mode) OR Hourly Contract Inputs */}
          {pricingMode === 'fixed' ? (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-slate-600 dark:text-[#B4BDC8]">
                  Scope Line Items
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {BIM_SCOPE_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.description}
                      type="button"
                      onClick={() => handleAddLineItem(tpl.description, tpl.defaultHours)}
                      className="h-6 px-2 rounded-[4px] border border-slate-200 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-[11px] text-slate-600 dark:text-slate-300 hover:border-sky-500/40 dark:hover:border-[#42D5F5]/40 hover:text-sky-700 dark:hover:text-[#42D5F5] transition-colors whitespace-nowrap"
                    >
                      + {tpl.description}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-[4px] border border-slate-200 dark:border-[#293746] divide-y divide-slate-200/70 dark:divide-[#293746]">
                {lineItems.map((row) => {
                  const rowTotal = Math.max(0, row.hours || 0) * Math.max(0, row.rate || 0);
                  return (
                    <div
                      key={row.id}
                      className="p-2.5 grid grid-cols-12 gap-2 items-center bg-slate-50/40 dark:bg-[#151E28]/60"
                    >
                      <input
                        type="text"
                        value={row.description}
                        onChange={(e) =>
                          handleUpdateLineItem(row.id, { description: e.target.value })
                        }
                        placeholder="Scope description"
                        aria-label="Scope description"
                        className="col-span-12 sm:col-span-5 h-8 px-2.5 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#0B0F14] text-[12.5px] text-slate-900 dark:text-slate-100"
                      />
                      <div className="col-span-4 sm:col-span-2 flex items-center gap-1">
                        <input
                          type="number"
                          min={0}
                          step={0.5}
                          value={row.hours}
                          onChange={(e) =>
                            handleUpdateLineItem(row.id, { hours: Number(e.target.value) })
                          }
                          aria-label="Estimated hours"
                          className="w-full h-8 px-2 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#0B0F14] font-mono tabular-nums text-[12.5px] text-right"
                        />
                        <span className="font-mono text-[11px] text-slate-400">h</span>
                      </div>
                      <div className="col-span-4 sm:col-span-2 flex items-center gap-1">
                        <span className="font-mono text-[11px] text-slate-400">$</span>
                        <input
                          type="number"
                          min={0}
                          step={1}
                          value={row.rate}
                          onChange={(e) =>
                            handleUpdateLineItem(row.id, { rate: Number(e.target.value) })
                          }
                          aria-label="Hourly rate USD"
                          className="w-full h-8 px-2 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#0B0F14] font-mono tabular-nums text-[12.5px] text-right"
                        />
                      </div>
                      <div className="col-span-3 sm:col-span-2 text-right font-mono tabular-nums text-[12.5px] font-semibold text-slate-800 dark:text-slate-100">
                        {formatUsd(rowTotal)}
                      </div>
                      <div className="col-span-1 flex justify-end">
                        <button
                          type="button"
                          disabled={lineItems.length <= 1}
                          onClick={() => handleRemoveLineItem(row.id)}
                          aria-label="Remove scope line item"
                          className="p-1.5 rounded-[4px] text-slate-400 hover:text-rose-500 disabled:opacity-30"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => handleAddLineItem('', 4)}
                className="h-8 px-3 rounded-[4px] border border-dashed border-slate-300 dark:border-[#293746] text-[12px] font-medium text-slate-600 dark:text-slate-300 hover:border-sky-500/50 dark:hover:border-[#42D5F5]/50 hover:text-sky-700 dark:hover:text-[#42D5F5] inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Line Item</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-[4px] border border-slate-200 dark:border-[#293746] bg-slate-50/50 dark:bg-[#151E28]">
              <div>
                <label
                  htmlFor="hourly-rate"
                  className="block text-[11.5px] font-medium text-slate-600 dark:text-[#B4BDC8] mb-1"
                >
                  Hourly Rate (USD/hr)
                </label>
                <input
                  id="hourly-rate"
                  type="number"
                  min={0}
                  step={1}
                  value={hourlyContractRate}
                  onChange={(e) => setHourlyContractRate(Number(e.target.value))}
                  className="w-full h-9 px-3 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#0B0F14] font-mono tabular-nums text-[13.5px]"
                />
              </div>
              <div>
                <label
                  htmlFor="hourly-est"
                  className="block text-[11.5px] font-medium text-slate-600 dark:text-[#B4BDC8] mb-1"
                >
                  Estimated Contract Hours
                </label>
                <input
                  id="hourly-est"
                  type="number"
                  min={0}
                  step={0.5}
                  value={hourlyContractHours}
                  onChange={(e) => setHourlyContractHours(Number(e.target.value))}
                  className="w-full h-9 px-3 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#0B0F14] font-mono tabular-nums text-[13.5px]"
                />
              </div>
            </div>
          )}

          {/* Add-ons / Rush Multiplier + USD -> BDT Exchange Rate */}
          <div className="pt-3 border-t border-slate-200/70 dark:border-[#293746] flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-2">
              <span className="block text-[11.5px] font-medium text-slate-600 dark:text-[#B4BDC8]">
                Adjustments &amp; Add-ons
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-pressed={addBuffer15}
                  onClick={() => setAddBuffer15((v) => !v)}
                  className={`h-8 px-3 rounded-[4px] border text-[12px] font-mono font-medium transition-colors ${
                    addBuffer15
                      ? 'bg-emerald-500/12 text-emerald-700 dark:text-[#34D399] border-emerald-500/40 dark:border-[#34D399]/45'
                      : 'bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#293746]'
                  }`}
                >
                  +15% Buffer
                </button>
                <button
                  type="button"
                  aria-pressed={addRush25}
                  onClick={() => setAddRush25((v) => !v)}
                  className={`h-8 px-3 rounded-[4px] border text-[12px] font-mono font-medium transition-colors ${
                    addRush25
                      ? 'bg-amber-500/12 text-amber-700 dark:text-[#F5B942] border-amber-500/40 dark:border-[#F5B942]/45'
                      : 'bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#293746]'
                  }`}
                >
                  +25% Rush
                </button>
                <div className="inline-flex items-center gap-1.5">
                  <label htmlFor="quote-flat-addon" className="text-[11.5px] text-slate-500 dark:text-slate-400">
                    Flat +$
                  </label>
                  <input
                    id="quote-flat-addon"
                    type="number"
                    min={0}
                    step={10}
                    value={flatAddonUsd}
                    onChange={(e) => setFlatAddonUsd(Number(e.target.value))}
                    className="w-20 h-8 px-2 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#0B0F14] font-mono tabular-nums text-[12.5px] text-right"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="quote-ex-rate"
                className="block text-[11.5px] font-medium text-slate-600 dark:text-[#B4BDC8]"
              >
                USD → BDT Rate
              </label>
              <div className="inline-flex items-center gap-1.5">
                <span className="font-mono text-[12px] text-slate-400">1$ = ৳</span>
                <input
                  id="quote-ex-rate"
                  type="number"
                  min={10}
                  max={1000}
                  step={0.5}
                  value={exchangeRate}
                  onChange={(e) => handleExchangeRateChange(e.target.value)}
                  className="w-20 h-8 px-2 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#0B0F14] font-mono tabular-nums text-[12.5px] text-right"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right Live Output Summary Card */}
        <aside className="rounded-[4px] border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#111821] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/80 dark:border-[#293746]">
            <h3 className="text-[13px] font-semibold uppercase tracking-[0.06em] text-slate-700 dark:text-[#42D5F5]">
              Quote Summary
            </h3>
            <span className="font-mono tabular-nums text-[11.5px] text-slate-500 dark:text-slate-400">
              {totals.baseHours.toFixed(1).replace(/\.0$/, '')} hrs
            </span>
          </div>

          <div className="space-y-3">
            <div className="p-3 rounded-[4px] border border-slate-200 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28]">
              <p className="text-[11.5px] text-slate-500 dark:text-[#B4BDC8]">
                Gross Quote (USD)
              </p>
              <p className="mt-1 text-[26px] font-bold font-mono tabular-nums text-slate-900 dark:text-white leading-none">
                {formatUsd(totals.grossQuoteUsd)}
              </p>
            </div>

            <div className="flex items-center justify-between text-[13px] px-1">
              <span className="text-slate-600 dark:text-[#B4BDC8]">
                Platform Fee ({totals.feePercent}%)
              </span>
              <span className="font-mono tabular-nums font-medium text-amber-600 dark:text-[#F5B942]">
                −{formatUsd(totals.platformFeeUsd)}
              </span>
            </div>

            <div className="p-3.5 rounded-[4px] border border-emerald-500/35 dark:border-[#34D399]/35 bg-emerald-50/70 dark:bg-[#34D399]/10 space-y-1">
              <p className="text-[11.5px] font-medium text-emerald-700 dark:text-[#34D399]">
                Net You Receive
              </p>
              <p className="text-[22px] font-bold font-mono tabular-nums text-emerald-800 dark:text-[#34D399] leading-tight">
                {formatUsd(totals.netUsd)}
              </p>
              <p className="text-[14px] font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                {formatBdt(totals.netBdt)} BDT
              </p>
            </div>

            <div className="flex items-center justify-between px-3 py-2.5 rounded-[4px] border border-slate-200 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28]">
              <span className="text-[12px] text-slate-600 dark:text-[#B4BDC8]">
                Effective Net Rate
              </span>
              <span className="font-mono tabular-nums text-[14px] font-bold text-sky-700 dark:text-[#42D5F5]">
                {formatUsd(totals.effectiveNetHourlyUsd)}/hr
              </span>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-200/80 dark:border-[#293746]">
            <button
              type="button"
              onClick={() => void handleCopySummary()}
              className="w-full h-9 px-3 rounded-[4px] bg-sky-600 hover:bg-sky-700 dark:bg-[#42D5F5] dark:hover:bg-[#67E8F9] text-white dark:text-[#08121B] text-[12.5px] font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy Quote Summary</span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleSaveDraft}
                className="h-8 px-2.5 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#151E28] text-slate-800 dark:text-slate-100 hover:border-sky-500/45 dark:hover:border-[#42D5F5]/45 text-[12px] font-medium inline-flex items-center justify-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save Draft</span>
              </button>
              <button
                type="button"
                disabled={creatingProject}
                onClick={() => void handleConvertToProject()}
                className="h-8 px-2.5 rounded-[4px] border border-emerald-500/40 dark:border-[#34D399]/40 bg-emerald-500/10 dark:bg-[#34D399]/10 text-emerald-700 dark:text-[#34D399] hover:bg-emerald-500/18 text-[12px] font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>{creatingProject ? 'Creating...' : 'To Project'}</span>
              </button>
            </div>
          </div>
        </aside>
      </div>

      {/* Saved Quote Drafts History */}
      <div className="rounded-[4px] border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#111821] overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200/80 dark:border-[#293746] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-slate-800 dark:text-slate-100">
            <History className="w-3.5 h-3.5 text-slate-400" />
            <span>Saved Quotes</span>
            <span className="font-mono text-[11px] tabular-nums text-slate-400">
              {drafts.length}
            </span>
          </div>
        </div>

        {drafts.length === 0 ? (
          <div className="px-4 py-6 text-center text-[12.5px] text-slate-500 dark:text-slate-400">
            Save a quote draft to reopen, tweak, or convert it later.
          </div>
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-[#293746]/70">
            {drafts.map((d) => {
              const t = computeQuoteTotals({
                platform: d.platform,
                customFeePercent: d.customFeePercent,
                pricingMode: d.pricingMode,
                lineItems: d.lineItems,
                hourlyContractRate: d.hourlyContractRate,
                hourlyContractHours: d.hourlyContractHours,
                addBuffer15: d.addBuffer15,
                addRush25: d.addRush25,
                flatAddonUsd: d.flatAddonUsd,
                exchangeRate: d.exchangeRate || exchangeRate,
              });
              return (
                <div
                  key={d.id}
                  className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-[#151E28]/70 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => handleLoadDraft(d)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <p className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {d.title}
                    </p>
                    <p className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                      {d.clientName || 'No client'} · {d.platform} · {t.baseHours}h · Net{' '}
                      <span className="text-emerald-600 dark:text-[#34D399]">
                        {formatUsd(t.netUsd)}
                      </span>
                    </p>
                  </button>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono tabular-nums text-[12.5px] font-semibold text-slate-800 dark:text-slate-100">
                      {formatUsd(t.grossQuoteUsd)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDeleteDraft(d.id)}
                      aria-label={`Delete quote ${d.title}`}
                      className="p-1.5 rounded-[4px] text-slate-400 hover:text-rose-500 hover:bg-rose-500/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Toast */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-12 right-5 z-50 px-3.5 py-2 rounded-[4px] border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#111821] shadow-lg text-[12.5px] font-medium text-slate-900 dark:text-slate-100 flex items-center gap-2"
        >
          <Check className="w-3.5 h-3.5 text-emerald-500 dark:text-[#34D399]" />
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
}
