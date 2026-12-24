import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addDays,
  addMonths,
  addYears,
  endOfMonth,
  format,
  parseISO,
  startOfMonth,
  subMonths,
} from 'date-fns';
import {
  Archive,
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  DollarSign,
  Landmark,
  Laptop,
  Pencil,
  PiggyBank,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  createDefaultCadenceFilter,
  FILTER_BAR_STYLES,
  hasActiveCadenceFilter,
  resolveFilterDateBounds,
  type CadenceFilterState,
} from '../lib/filterSystem';
import {
  pickBoolean,
  pickBooleanRecord,
  pickDateFromIso,
  pickEnum,
  pickPositiveInt,
  pickString,
  readTabState,
  sanitizeCadenceFilterState,
  writeTabState,
} from '../lib/tabStateStorage';
import { PaginationBar } from './PaginationBar';
import { UnifiedFilterBar, type ExtraFilterTab } from './UnifiedFilterBar';
import {
  addManualBdtTransaction,
  ALL_BDT_BANKS,
  ALL_BDT_CATEGORIES,
  BANK_ACCENT_COLORS,
  CATEGORY_COLORS,
  DEFAULT_BUDGET_CATEGORIES,
  FINANCE_DATA_UPDATED_EVENT,
  formatBdt,
  formatUsd,
  getLastBankEmailSyncAt,
  getStoredBdtTransactions,
  getStoredCategoryBudgets,
  runGmailBankEmailSync,
  TRACKED_BANKS,
  updateCategoryBudget,
  type BdtBankName,
  type BdtTransaction,
  type BdtTransactionType,
  type CategoryBudgets,
  type FinanceTimeframe,
} from '../lib/financeService';
import type { AgentPlatform } from '../lib/agentInboxService';
import {
  DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH,
  ENERGY_DATA_UPDATED_EVENT,
  formatKwh,
  getStoredDailyEnergyLogs,
  summarizeEnergyForPeriod,
} from '../lib/energyService';
import type { DailyEnergyLog, InspectableEntity } from '../types/models';

interface FinanceViewProps {
  onOpenSettings: () => void;
  onInspectItem?: (item: InspectableEntity) => void;
  onOpenInboxHub?: (platform?: AgentPlatform) => void;
}

type FinanceCurrencySubView = 'bdt' | 'usd';
type CashflowChartMode = 'timeline' | 'bank';

function formatShortSyncTime(iso: string | null): string {
  if (!iso) return 'Never synced';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Recently';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getTodayKey(): string {
  return format(new Date(), 'yyyy-MM-dd');
}

export function FinanceView({ onOpenSettings, onInspectItem, onOpenInboxHub }: FinanceViewProps) {
  const { projects, clients, timeEntries, settings, deviceId, livePowerTelemetry } = useWorkspace();

  const savedFinanceRef = useRef<Record<string, unknown> | null | undefined>(undefined);
  if (savedFinanceRef.current === undefined) {
    savedFinanceRef.current = readTabState('cadence_tab_state_finance_v1');
  }
  const savedFinance = savedFinanceRef.current;

  const [currencyTab, setCurrencyTab] = useState<FinanceCurrencySubView>(() =>
    pickEnum(savedFinance?.currencyTab, ['bdt', 'usd'], 'bdt')
  );

  // BDT State
  const [transactions, setTransactions] = useState<BdtTransaction[]>(() =>
    getStoredBdtTransactions()
  );
  const [dailyEnergyLogs, setDailyEnergyLogs] = useState<DailyEnergyLog[]>(() =>
    getStoredDailyEnergyLogs()
  );
  const [categoryBudgets, setCategoryBudgets] = useState<CategoryBudgets>(() =>
    getStoredCategoryBudgets()
  );
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(() => getLastBankEmailSyncAt());

  // BDT Timeframe & Navigation
  const [timeframe, setTimeframe] = useState<FinanceTimeframe>(() =>
    pickEnum(savedFinance?.timeframe, ['daily', 'monthly', 'yearly'], 'monthly')
  );
  const [anchorDate, setAnchorDate] = useState<Date>(() =>
    pickDateFromIso(savedFinance?.anchorDate, () => new Date())
  );
  const [cashflowMode, setCashflowMode] = useState<CashflowChartMode>(() =>
    pickEnum(savedFinance?.cashflowMode, ['timeline', 'bank'], 'timeline')
  );

  // BDT Ledger Filters
  const [searchQuery, setSearchQuery] = useState<string>(() =>
    pickString(savedFinance?.searchQuery, '', 200)
  );
  const [bankFilter, setBankFilter] = useState<string>(() =>
    pickString(savedFinance?.bankFilter, 'all', 80)
  );
  const [typeFilter, setTypeFilter] = useState<string>(() =>
    pickString(savedFinance?.typeFilter, 'all', 40)
  );
  const [categoryFilter, setCategoryFilter] = useState<string>(() =>
    pickString(savedFinance?.categoryFilter, 'all', 80)
  );
  const [showArchived, setShowArchived] = useState<boolean>(() =>
    pickBoolean(savedFinance?.showArchived, false)
  );

  // Inline budget edit state
  const [editingBudgetCat, setEditingBudgetCat] = useState<string | null>(null);
  const [editingBudgetVal, setEditingBudgetVal] = useState('');

  // Read-only expandable transaction breakdown (splits) state
  const [expandedTxIds, setExpandedTxIds] = useState<Record<string, boolean>>(() =>
    pickBooleanRecord(savedFinance?.expandedTxIds, {})
  );

  // Sync feedback state
  const [syncing, setSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Manual Entry Modal state
  const [manualOpen, setManualOpen] = useState(false);
  const [manualDate, setManualDate] = useState(getTodayKey);
  const [manualBank, setManualBank] = useState<BdtBankName>('Cash / Manual');
  const [manualType, setManualType] = useState<BdtTransactionType>('Debit');
  const [manualAmount, setManualAmount] = useState('');
  const [manualCategory, setManualCategory] = useState('Food');
  const [manualDescription, setManualDescription] = useState('');
  const [manualTxId, setManualTxId] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);

  // USD View State (uses canonical Focus filter system)
  const todayKey = useMemo(() => getTodayKey(), []);
  const [usdFilter, setUsdFilter] = useState<CadenceFilterState>(() =>
    sanitizeCadenceFilterState(
      savedFinance?.usdFilter,
      createDefaultCadenceFilter(getTodayKey(), 'month')
    )
  );
  const [ledgerPage, setLedgerPage] = useState<number>(() =>
    pickPositiveInt(savedFinance?.ledgerPage, 1)
  );
  const [usdRowsPage, setUsdRowsPage] = useState<number>(() =>
    pickPositiveInt(savedFinance?.usdRowsPage, 1)
  );
  const ledgerResetMountRef = useRef(true);
  const usdResetMountRef = useRef(true);

  const LEDGER_PAGE_SIZE = 25;
  const USD_ROWS_PAGE_SIZE = 15;

  useEffect(() => {
    writeTabState('cadence_tab_state_finance_v1', {
      currencyTab,
      timeframe,
      anchorDate: anchorDate.toISOString(),
      cashflowMode,
      searchQuery,
      bankFilter,
      typeFilter,
      categoryFilter,
      showArchived,
      expandedTxIds,
      usdFilter,
      ledgerPage,
      usdRowsPage,
    });
  }, [
    currencyTab,
    timeframe,
    anchorDate,
    cashflowMode,
    searchQuery,
    bankFilter,
    typeFilter,
    categoryFilter,
    showArchived,
    expandedTxIds,
    usdFilter,
    ledgerPage,
    usdRowsPage,
  ]);

  useEffect(() => {
    if (ledgerResetMountRef.current) {
      ledgerResetMountRef.current = false;
      return;
    }
    setLedgerPage(1);
  }, [timeframe, anchorDate, bankFilter, typeFilter, categoryFilter, searchQuery, showArchived]);

  useEffect(() => {
    if (usdResetMountRef.current) {
      usdResetMountRef.current = false;
      return;
    }
    setUsdRowsPage(1);
  }, [usdFilter]);

  const refreshFromStorage = useCallback(() => {
    setTransactions(getStoredBdtTransactions());
    setDailyEnergyLogs(getStoredDailyEnergyLogs());
    setCategoryBudgets(getStoredCategoryBudgets());
    setLastSyncAt(getLastBankEmailSyncAt());
  }, []);

  useEffect(() => {
    const onData = () => refreshFromStorage();
    const onEnergy = () => setDailyEnergyLogs(getStoredDailyEnergyLogs());
    window.addEventListener(FINANCE_DATA_UPDATED_EVENT, onData);
    window.addEventListener(ENERGY_DATA_UPDATED_EVENT, onEnergy);
    return () => {
      window.removeEventListener(FINANCE_DATA_UPDATED_EVENT, onData);
      window.removeEventListener(ENERGY_DATA_UPDATED_EVENT, onEnergy);
    };
  }, [refreshFromStorage]);

  const handleSyncBankEmails = async () => {
    setSyncNotice(null);
    setSyncing(true);
    setSyncStatus('Scanning Gmail in Inbox Browser Hub...');
    try {
      const summary = await runGmailBankEmailSync((msg) => setSyncStatus(msg));
      refreshFromStorage();
      const parts: string[] = [];
      if (summary.importedCount > 0) {
        parts.push(
          `Imported ${summary.importedCount} new BDT transaction${summary.importedCount === 1 ? '' : 's'}`
        );
      } else {
        parts.push('Inbox up to date — no new Prime Bank, UCB, or DBBL transactions found');
      }
      if (summary.skippedDuplicates > 0) {
        parts.push(`${summary.skippedDuplicates} duplicate TXN skipped`);
      }
      setSyncNotice({ type: 'ok', text: `${parts.join(' · ')}.` });
    } catch (err) {
      setSyncNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to sync bank emails.',
      });
    } finally {
      setSyncing(false);
      setSyncStatus(null);
    }
  };

  // ============================================================================
  // BDT PERIOD FILTERING & ANALYTICS
  // ============================================================================

  const activePeriodKey = useMemo(() => {
    if (timeframe === 'daily') return format(anchorDate, 'yyyy-MM-dd');
    if (timeframe === 'monthly') return format(anchorDate, 'yyyy-MM');
    return format(anchorDate, 'yyyy');
  }, [timeframe, anchorDate]);

  const activePeriodLabel = useMemo(() => {
    if (timeframe === 'daily') return format(anchorDate, 'EEE, MMM d, yyyy');
    if (timeframe === 'monthly') return format(anchorDate, 'MMMM yyyy');
    return format(anchorDate, 'yyyy');
  }, [timeframe, anchorDate]);

  const handleShiftPeriod = (dir: -1 | 1) => {
    setAnchorDate((prev) => {
      if (timeframe === 'daily') return addDays(prev, dir);
      if (timeframe === 'monthly') return addMonths(prev, dir);
      return addYears(prev, dir);
    });
  };

  const activeTransactions = useMemo(
    () => transactions.filter((tx) => !tx.archived),
    [transactions]
  );

  const archivedTransactions = useMemo(
    () => transactions.filter((tx) => Boolean(tx.archived)),
    [transactions]
  );

  const periodTransactions = useMemo(() => {
    return activeTransactions.filter((tx) => {
      if (timeframe === 'daily') return tx.date === activePeriodKey;
      if (timeframe === 'monthly') return tx.date.startsWith(activePeriodKey);
      return tx.date.startsWith(activePeriodKey);
    });
  }, [activeTransactions, timeframe, activePeriodKey]);

  const electricityRate = settings.electricityRateBdtPerKwh ?? DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH;
  const periodEnergy = useMemo(
    () => summarizeEnergyForPeriod(dailyEnergyLogs, activePeriodKey, electricityRate),
    [dailyEnergyLogs, activePeriodKey, electricityRate]
  );

  const bdtTotals = useMemo(() => {
    let totalCredit = 0;
    let totalDebit = 0;
    let totalTransfer = 0;
    for (const tx of periodTransactions) {
      if (tx.type === 'Credit') {
        totalCredit += tx.amount;
      } else if (tx.type === 'Debit') {
        totalDebit += tx.amount;
      } else {
        // Transfer is neutral (not plus / not minus)
        totalTransfer += tx.amount;
      }
    }
    const netSavings = totalCredit - totalDebit;
    const savingsRate = totalCredit > 0 ? (netSavings / totalCredit) * 100 : null;
    return { totalCredit, totalDebit, totalTransfer, netSavings, savingsRate };
  }, [periodTransactions]);

  const bankCardsData = useMemo(() => {
    const map = new Map<
      BdtBankName,
      { bank: BdtBankName; credit: number; debit: number; transfer: number; count: number }
    >();
    for (const b of TRACKED_BANKS) {
      map.set(b, { bank: b, credit: 0, debit: 0, transfer: 0, count: 0 });
    }
    let manualCount = 0;
    let manualCredit = 0;
    let manualDebit = 0;

    for (const tx of periodTransactions) {
      if (tx.bank === 'Cash / Manual') {
        manualCount += 1;
        if (tx.type === 'Credit') manualCredit += tx.amount;
        else if (tx.type === 'Debit') manualDebit += tx.amount;
        continue;
      }
      const entry = map.get(tx.bank);
      if (!entry) continue;
      entry.count += 1;
      if (tx.type === 'Credit') {
        entry.credit += tx.amount;
      } else if (tx.type === 'Debit') {
        entry.debit += tx.amount;
      } else {
        entry.transfer += tx.amount;
      }
    }

    return {
      banks: TRACKED_BANKS.map((b) => map.get(b)!),
      manualSummary: { count: manualCount, credit: manualCredit, debit: manualDebit },
    };
  }, [periodTransactions]);

  // Cashflow Chart Data (Credit = +, Debit = -, Transfer = neutral)
  const timelineChartData = useMemo(() => {
    if (timeframe === 'yearly') {
      const yearStr = format(anchorDate, 'yyyy');
      const months = Array.from({ length: 12 }, (_, idx) => {
        const mKey = `${yearStr}-${String(idx + 1).padStart(2, '0')}`;
        const label = format(new Date(Number(yearStr), idx, 1), 'MMM');
        return { key: mKey, label, credit: 0, debit: 0 };
      });
      const monthMap = new Map(months.map((m) => [m.key, m]));
      for (const tx of periodTransactions) {
        const bucket = monthMap.get((tx.date || '').slice(0, 7));
        if (!bucket) continue;
        if (tx.type === 'Credit') bucket.credit += tx.amount;
        else if (tx.type === 'Debit') bucket.debit += tx.amount;
      }
      return months;
    }

    if (timeframe === 'monthly') {
      const start = startOfMonth(anchorDate);
      const end = endOfMonth(anchorDate);
      const daysInMonth = end.getDate();
      const ym = format(start, 'yyyy-MM');
      const days = Array.from({ length: daysInMonth }, (_, idx) => {
        const dayNum = String(idx + 1).padStart(2, '0');
        return { key: `${ym}-${dayNum}`, label: String(idx + 1), credit: 0, debit: 0 };
      });
      const dayMap = new Map(days.map((d) => [d.key, d]));
      for (const tx of periodTransactions) {
        const bucket = dayMap.get(tx.date);
        if (!bucket) continue;
        if (tx.type === 'Credit') bucket.credit += tx.amount;
        else if (tx.type === 'Debit') bucket.debit += tx.amount;
      }
      return days;
    }

    // Daily view -> show trailing 7 days ending on anchorDate for useful context
    const days = Array.from({ length: 7 }, (_, idx) => {
      const d = addDays(anchorDate, idx - 6);
      return {
        key: format(d, 'yyyy-MM-dd'),
        label: format(d, 'MMM d'),
        credit: 0,
        debit: 0,
      };
    });
    const dayMap = new Map(days.map((d) => [d.key, d]));
    for (const tx of activeTransactions) {
      const bucket = dayMap.get(tx.date);
      if (!bucket) continue;
      if (tx.type === 'Credit') bucket.credit += tx.amount;
      else if (tx.type === 'Debit') bucket.debit += tx.amount;
    }
    return days;
  }, [timeframe, anchorDate, periodTransactions, activeTransactions]);

  const bankChartData = useMemo(() => {
    const rows: Array<{ key: string; label: string; credit: number; debit: number }> =
      bankCardsData.banks.map((b) => ({
        key: b.bank,
        label: b.bank,
        credit: Math.round(b.credit),
        debit: Math.round(b.debit),
      }));
    if (bankCardsData.manualSummary.count > 0) {
      rows.push({
        key: 'Cash / Manual',
        label: 'Cash / Manual',
        credit: Math.round(bankCardsData.manualSummary.credit),
        debit: Math.round(bankCardsData.manualSummary.debit),
      });
    }
    return rows;
  }, [bankCardsData]);

  // Helper to allocate a Debit transaction across its breakdown splits (with any remaining under parent category)
  const accumulateDebitByCategory = useCallback(
    (targetMap: Map<string, number>, tx: BdtTransaction): number => {
      if (tx.type !== 'Debit') return 0;
      if (tx.splits && tx.splits.length > 0) {
        let allocated = 0;
        for (const sp of tx.splits) {
          targetMap.set(sp.category, (targetMap.get(sp.category) || 0) + sp.amount);
          allocated += sp.amount;
        }
        const remainder = Math.max(0, tx.amount - allocated);
        if (remainder > 0.009) {
          targetMap.set(tx.category, (targetMap.get(tx.category) || 0) + remainder);
        }
        return Math.max(tx.amount, allocated);
      }
      targetMap.set(tx.category, (targetMap.get(tx.category) || 0) + tx.amount);
      return tx.amount;
    },
    []
  );

  // Category Spending Breakdown (Debit only, split-aware)
  const categoryBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    let total = 0;
    for (const tx of periodTransactions) {
      total += accumulateDebitByCategory(map, tx);
    }
    return Array.from(map.entries())
      .map(([name, amount]) => ({
        name,
        amount: Math.round(amount),
        share: total > 0 ? (amount / total) * 100 : 0,
        color: CATEGORY_COLORS[name] || '#64748B',
      }))
      .sort((a, b) => b.amount - a.amount);
  }, [periodTransactions, accumulateDebitByCategory]);

  // Monthly Category Budgets (always calculated against the active month for budget accuracy)
  const budgetMonthKey = useMemo(() => {
    if (timeframe === 'yearly') {
      const now = new Date();
      return format(now, 'yyyy') === format(anchorDate, 'yyyy')
        ? format(now, 'yyyy-MM')
        : `${format(anchorDate, 'yyyy')}-01`;
    }
    return format(anchorDate, 'yyyy-MM');
  }, [timeframe, anchorDate]);

  const budgetMonthLabel = useMemo(() => {
    try {
      return format(parseISO(`${budgetMonthKey}-01`), 'MMMM yyyy');
    } catch {
      return budgetMonthKey;
    }
  }, [budgetMonthKey]);

  const monthlyBudgetRows = useMemo(() => {
    const spentByCategory = new Map<string, number>();
    for (const tx of activeTransactions) {
      if (tx.type !== 'Debit') continue;
      if (!tx.date.startsWith(budgetMonthKey)) continue;
      accumulateDebitByCategory(spentByCategory, tx);
    }

    const catSet = new Set<string>([
      ...DEFAULT_BUDGET_CATEGORIES,
      ...Object.keys(categoryBudgets),
      ...Array.from(spentByCategory.keys()).filter((c) => c !== 'Income' && c !== 'Transfer'),
    ]);

    return Array.from(catSet).map((category) => {
      const spent = Math.round(spentByCategory.get(category) || 0);
      const limit = categoryBudgets[category] || 0;
      const pct = limit > 0 ? Math.min(100, (spent / limit) * 100) : 0;
      const overAmount = limit > 0 && spent > limit ? spent - limit : 0;
      const remaining = limit > 0 ? Math.max(0, limit - spent) : 0;
      return {
        category,
        spent,
        limit,
        pct,
        overAmount,
        remaining,
        color: CATEGORY_COLORS[category] || '#64748B',
      };
    });
  }, [activeTransactions, budgetMonthKey, categoryBudgets, accumulateDebitByCategory]);

  const totalBudgetSummary = useMemo(() => {
    let totalLimit = 0;
    let totalSpentOnBudgeted = 0;
    for (const row of monthlyBudgetRows) {
      if (row.limit > 0) {
        totalLimit += row.limit;
        totalSpentOnBudgeted += row.spent;
      }
    }
    return { totalLimit, totalSpentOnBudgeted };
  }, [monthlyBudgetRows]);

  // Filtered Ledger Rows (either active period transactions or all archived transactions)
  const ledgerSource = showArchived ? archivedTransactions : periodTransactions;

  const filteredLedger = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ledgerSource.filter((tx) => {
      if (bankFilter !== 'all' && tx.bank !== bankFilter) return false;
      if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
      if (categoryFilter !== 'all') {
        const splitMatch = tx.splits?.some((sp) => sp.category === categoryFilter);
        if (tx.category !== categoryFilter && !splitMatch) return false;
      }
      if (q) {
        const splitText = (tx.splits || [])
          .map((sp) => `${sp.description} ${sp.category}`)
          .join(' ');
        const hay =
          `${tx.description} ${tx.transactionId} ${tx.bank} ${tx.category} ${splitText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [ledgerSource, bankFilter, typeFilter, categoryFilter, searchQuery]);

  const handleSaveBudget = (category: string) => {
    const parsed = Number(editingBudgetVal.replace(/[^0-9.]/g, ''));
    const next = updateCategoryBudget(category, Number.isFinite(parsed) ? parsed : 0);
    setCategoryBudgets(next);
    setEditingBudgetCat(null);
    setEditingBudgetVal('');
  };

  const handleToggleExpandTx = (tx: BdtTransaction) => {
    setExpandedTxIds((prev) => ({ ...prev, [tx.id]: !prev[tx.id] }));
  };

  const handleSubmitManualEntry = (e: React.FormEvent) => {
    e.preventDefault();
    setManualError(null);
    const res = addManualBdtTransaction({
      date: manualDate,
      bank: manualBank,
      type: manualType,
      amount: Number(manualAmount),
      category: manualCategory,
      description: manualDescription,
      transactionId: manualTxId,
    });
    if (!res.ok) {
      setManualError(res.error);
      return;
    }
    setTransactions(getStoredBdtTransactions());
    setManualAmount('');
    setManualDescription('');
    setManualTxId('');
    setManualOpen(false);
  };

  // ============================================================================
  // USD WORK & LOG EARNINGS (COMPLETELY SEPARATE FROM BDT BANKING)
  // ============================================================================

  const usdData = useMemo(() => {
    const now = new Date();
    const usdDateBounds = resolveFilterDateBounds(
      usdFilter,
      todayKey,
      settings.workweekStart ?? 'monday'
    );

    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const clientMap = new Map(clients.map((c) => [c.id, c.name]));

    const filteredEntries = timeEntries.filter((entry) => {
      if (entry.archived) return false;
      if (
        usdDateBounds &&
        (entry.dateKey < usdDateBounds.startKey || entry.dateKey > usdDateBounds.endKey)
      ) {
        return false;
      }
      if (usdFilter.billing === 'billable' && !entry.billable) return false;
      if (usdFilter.billing === 'non_billable' && entry.billable) return false;
      return true;
    });

    const byProject = new Map<
      string,
      {
        projectId: string;
        projectName: string;
        clientName: string;
        color: string;
        billingType: 'hourly' | 'fixed';
        rateLabel: string;
        billableSeconds: number;
        totalSeconds: number;
        usdEarned: number;
      }
    >();

    let totalBillableSeconds = 0;
    let totalHourlyUsd = 0;

    for (const entry of filteredEntries) {
      const project = projectMap.get(entry.projectId);
      const pid = project?.id || entry.projectId || 'unassigned';
      const clientName =
        (project?.clientId ? clientMap.get(project.clientId) : '') ||
        project?.client ||
        'Personal';
      const billingType = project?.billingType || 'hourly';
      const hourlyRate =
        project && project.hourlyRate > 0 ? project.hourlyRate : settings.defaultHourlyRate;

      let row = byProject.get(pid);
      if (!row) {
        row = {
          projectId: pid,
          projectName: project?.name || 'Unassigned Project',
          clientName,
          color: project?.color || '#2563EB',
          billingType,
          rateLabel:
            billingType === 'fixed'
              ? `Fixed (${formatUsd(project?.fixedAmount || 0)})`
              : `${formatUsd(hourlyRate)}/hr`,
          billableSeconds: 0,
          totalSeconds: 0,
          usdEarned: 0,
        };
        byProject.set(pid, row);
      }

      row.totalSeconds += entry.durationSeconds;
      if (entry.billable) {
        row.billableSeconds += entry.durationSeconds;
        totalBillableSeconds += entry.durationSeconds;
        if (billingType === 'hourly') {
          const earned = (entry.durationSeconds / 3600) * hourlyRate;
          row.usdEarned += earned;
          totalHourlyUsd += earned;
        }
      }
    }

    // For fixed-price projects that have logged work in this period, include their fixed contract amount
    let totalFixedUsd = 0;
    for (const row of byProject.values()) {
      if (row.billingType === 'fixed') {
        const proj = projectMap.get(row.projectId);
        const fixedAmt = proj?.fixedAmount || 0;
        row.usdEarned = fixedAmt;
        totalFixedUsd += fixedAmt;
      }
    }

    const totalUsdEarned = totalHourlyUsd + totalFixedUsd;
    const totalBillableHours = totalBillableSeconds / 3600;
    const effectiveRate = totalBillableHours > 0 ? totalUsdEarned / totalBillableHours : 0;

    // Monthly USD trend (last 6 months of hourly logged USD)
    const trendMonths = Array.from({ length: 6 }, (_, idx) => {
      const d = subMonths(now, 5 - idx);
      return {
        key: format(d, 'yyyy-MM'),
        label: format(d, 'MMM yy'),
        usd: 0,
        hours: 0,
      };
    });
    const trendMap = new Map(trendMonths.map((m) => [m.key, m]));
    const fixedCountedPerMonth = new Set<string>();

    for (const entry of timeEntries) {
      if (entry.archived) continue;
      const bucket = trendMap.get((entry.dateKey || '').slice(0, 7));
      if (!bucket || !entry.billable) continue;
      const project = projectMap.get(entry.projectId);
      bucket.hours += entry.durationSeconds / 3600;
      if (project?.billingType === 'fixed') {
        const key = `${bucket.key}:${project.id}`;
        if (!fixedCountedPerMonth.has(key)) {
          fixedCountedPerMonth.add(key);
          bucket.usd += project.fixedAmount || 0;
        }
      } else {
        const rate =
          project && project.hourlyRate > 0 ? project.hourlyRate : settings.defaultHourlyRate;
        bucket.usd += (entry.durationSeconds / 3600) * rate;
      }
    }

    const projectRows = Array.from(byProject.values()).sort((a, b) => b.usdEarned - a.usdEarned);

    return {
      totalUsdEarned,
      totalHourlyUsd,
      totalFixedUsd,
      totalBillableHours,
      effectiveRate,
      projectRows,
      trendMonths: trendMonths.map((m) => ({
        ...m,
        usd: Math.round(m.usd * 100) / 100,
        hours: Math.round(m.hours * 10) / 10,
      })),
    };
  }, [projects, clients, timeEntries, settings.defaultHourlyRate, settings.workweekStart, usdFilter, todayKey]);

  const isDesktop = Boolean(window.cadenceDesktop?.inboxHubScanAll);

  return (
    <div className="space-y-6">
      {/* Top Header & Strict Currency Switcher */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-cadence-text flex items-center gap-2">
            <Wallet className="w-5 h-5 text-sky-600 dark:text-cadence-cyan" />
            <span>Finance</span>
          </h1>
          <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted mt-0.5">
            {currencyTab === 'bdt'
              ? 'Local BDT banking & expenses (Prime Bank, UCB, DBBL) via your Inbox Browser Hub Gmail session.'
              : 'USD earnings calculated directly from Cadence logged hours & project rates.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Separated Currency Sub-View Toggle */}
          <div
            className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-cadence-panel border border-slate-200/80 dark:border-cadence-border"
            role="tablist"
            aria-label="Currency finance views"
          >
            <button
              type="button"
              role="tab"
              aria-selected={currencyTab === 'bdt'}
              onClick={() => setCurrencyTab('bdt')}
              className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                currencyTab === 'bdt'
                  ? 'bg-white dark:bg-cadence-card text-sky-700 dark:text-cadence-cyan border border-slate-200/80 dark:border-cadence-cyan/35 shadow-xs'
                  : 'text-slate-500 dark:text-cadence-muted hover:text-slate-800 dark:hover:text-cadence-text border border-transparent'
              }`}
            >
              BDT Banking (৳)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={currencyTab === 'usd'}
              onClick={() => setCurrencyTab('usd')}
              className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                currencyTab === 'usd'
                  ? 'bg-white dark:bg-cadence-card text-sky-700 dark:text-cadence-cyan border border-slate-200/80 dark:border-cadence-cyan/35 shadow-xs'
                  : 'text-slate-500 dark:text-cadence-muted hover:text-slate-800 dark:hover:text-cadence-text border border-transparent'
              }`}
            >
              USD Work Earnings ($)
            </button>
          </div>

          {currencyTab === 'bdt' && (
            <>
              <button
                type="button"
                disabled={syncing}
                onClick={() => void handleSyncBankEmails()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'Syncing...' : 'Sync Bank Emails'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setManualDate(getTodayKey());
                  setManualError(null);
                  setManualOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-card hover:bg-slate-50 dark:hover:bg-cadence-panel border border-slate-200 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Manual BDT Entry</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* ==================================================================== */}
      {/* VIEW 1: BDT BANKING & EXPENSE OVERVIEW (PRIMARY)                     */}
      {/* ==================================================================== */}
      {currencyTab === 'bdt' && (
        <div className="space-y-6">
          {(syncStatus || syncNotice) && (
            <div
              className={`px-4 py-2.5 rounded-xl text-[12.5px] border flex items-center justify-between gap-3 ${
                syncStatus
                  ? 'bg-sky-50/70 dark:bg-cadence-cyan/10 border-sky-200/80 dark:border-cadence-cyan/30 text-sky-700 dark:text-cadence-cyan'
                  : syncNotice?.type === 'ok'
                    ? 'bg-emerald-50/70 dark:bg-cadence-success/10 border-emerald-200/80 dark:border-cadence-success/30 text-emerald-700 dark:text-cadence-success'
                    : 'bg-red-50/70 dark:bg-red-500/10 border-red-200/80 dark:border-red-500/25 text-red-700 dark:text-red-300'
              }`}
            >
              <span>{syncStatus || syncNotice?.text}</span>
              {!syncStatus && (
                <button
                  type="button"
                  onClick={() => setSyncNotice(null)}
                  className="p-0.5 opacity-70 hover:opacity-100"
                  aria-label="Dismiss notice"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {/* Timeframe Bar + Last Sync Info */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className={FILTER_BAR_STYLES.segmentedGroup}>
                {(['daily', 'monthly', 'yearly'] as FinanceTimeframe[]).map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => setTimeframe(tf)}
                    className={`${FILTER_BAR_STYLES.segmentedBtnBase} capitalize ${
                      timeframe === tf
                        ? FILTER_BAR_STYLES.segmentedBtnActiveCyan
                        : FILTER_BAR_STYLES.segmentedBtnIdle
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-cadence-border bg-white dark:bg-cadence-card px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => handleShiftPeriod(-1)}
                  className="p-1 text-slate-500 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text rounded"
                  aria-label="Previous period"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 text-[12.5px] font-mono font-medium text-slate-800 dark:text-cadence-text tabular-nums min-w-[118px] text-center">
                  {activePeriodLabel}
                </span>
                <button
                  type="button"
                  onClick={() => handleShiftPeriod(1)}
                  className="p-1 text-slate-500 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text rounded"
                  aria-label="Next period"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setAnchorDate(new Date())}
                className="px-2.5 py-1.5 text-sm text-slate-500 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-cyan transition-colors"
              >
                Current
              </button>
            </div>

            <div className="text-[12px] font-mono text-slate-400 dark:text-cadence-muted flex items-center gap-2">
              <span>Last bank sync: {formatShortSyncTime(lastSyncAt)}</span>
              {isDesktop && onOpenInboxHub && (
                <button
                  type="button"
                  onClick={() => onOpenInboxHub('gmail')}
                  className="font-sans text-sky-600 dark:text-cadence-cyan hover:underline"
                >
                  · Gmail Session
                </button>
              )}
            </div>
          </div>

          {/* Primary BDT Summary Cards (Credit, Debit, Net Savings, Savings Rate %) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="relative p-4.5 rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border">
              <span className="pointer-events-none absolute top-1.5 left-1.5 w-2 h-2 border-t border-l border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <span className="pointer-events-none absolute bottom-1.5 right-1.5 w-2 h-2 border-b border-r border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-cadence-muted">
                <span>Total BDT Credit</span>
                <ArrowDownLeft className="w-4 h-4 text-emerald-500 dark:text-cadence-success" />
              </div>
              <p className="mt-2 text-xl font-mono font-semibold tabular-nums text-emerald-600 dark:text-cadence-success">
                {formatBdt(bdtTotals.totalCredit)}
              </p>
              <p className="mt-1 text-[12px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted">
                {periodTransactions.filter((t) => t.type === 'Credit').length} credit entries
              </p>
            </div>

            <div className="relative p-4.5 rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border">
              <span className="pointer-events-none absolute top-1.5 left-1.5 w-2 h-2 border-t border-l border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <span className="pointer-events-none absolute bottom-1.5 right-1.5 w-2 h-2 border-b border-r border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-cadence-muted">
                <span>Total BDT Debit</span>
                <ArrowUpRight className="w-4 h-4 text-rose-500" />
              </div>
              <p className="mt-2 text-xl font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                {formatBdt(bdtTotals.totalDebit)}
              </p>
              <p className="mt-1 text-[12px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted">
                {periodTransactions.filter((t) => t.type === 'Debit').length} debit entries
                {bdtTotals.totalTransfer > 0
                  ? ` · ${periodTransactions.filter((t) => t.type === 'Transfer').length} neutral transfer`
                  : ''}
              </p>
            </div>

            <div className="relative p-4.5 rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border">
              <span className="pointer-events-none absolute top-1.5 left-1.5 w-2 h-2 border-t border-l border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <span className="pointer-events-none absolute bottom-1.5 right-1.5 w-2 h-2 border-b border-r border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-cadence-muted">
                <span>Net Savings</span>
                <Landmark className="w-4 h-4 text-sky-500 dark:text-cadence-cyan" />
              </div>
              <p
                className={`mt-2 text-xl font-mono font-semibold tabular-nums ${
                  bdtTotals.netSavings >= 0
                    ? 'text-slate-900 dark:text-cadence-text'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {bdtTotals.netSavings > 0 ? '+' : ''}
                {formatBdt(bdtTotals.netSavings)}
              </p>
              <p className="mt-1 text-[12px] text-slate-400 dark:text-cadence-muted">
                Credit minus Debit ({activePeriodLabel})
              </p>
            </div>

            <div className="relative p-4.5 rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border">
              <span className="pointer-events-none absolute top-1.5 left-1.5 w-2 h-2 border-t border-l border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <span className="pointer-events-none absolute bottom-1.5 right-1.5 w-2 h-2 border-b border-r border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-cadence-muted">
                <span>Savings Rate</span>
                <PiggyBank className="w-4 h-4 text-emerald-500 dark:text-cadence-success" />
              </div>
              <p
                className={`mt-2 text-xl font-mono font-semibold tabular-nums ${
                  bdtTotals.savingsRate === null
                    ? 'text-slate-400 dark:text-cadence-muted'
                    : bdtTotals.savingsRate >= 20
                      ? 'text-emerald-600 dark:text-cadence-success'
                      : bdtTotals.savingsRate >= 0
                        ? 'text-amber-600 dark:text-cadence-warning'
                        : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {bdtTotals.savingsRate === null ? '—' : `${bdtTotals.savingsRate.toFixed(1)}%`}
              </p>
              <p className="mt-1 text-[12px] font-mono text-slate-400 dark:text-cadence-muted">
                (Credit − Debit) / Credit
              </p>
            </div>
          </div>

          {/* Bank-Wise Breakdown Cards (Prime Bank, UCB, DBBL) */}
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-cyan">
                Bank-Wise Breakdown
              </h2>
              {bankCardsData.manualSummary.count > 0 && (
                <span className="text-[12px] font-mono text-slate-400 dark:text-cadence-muted tabular-nums">
                  Cash / Manual: {bankCardsData.manualSummary.count} entries (Debit{' '}
                  {formatBdt(bankCardsData.manualSummary.debit)})
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {bankCardsData.banks.map((b) => {
                const net = b.credit - b.debit;
                const accent = BANK_ACCENT_COLORS[b.bank];
                return (
                  <button
                    key={b.bank}
                    type="button"
                    onClick={() =>
                      setBankFilter((prev) => (prev === b.bank ? 'all' : b.bank))
                    }
                    className={`text-left p-5 rounded-xl bg-white dark:bg-cadence-card border transition-colors ${
                      bankFilter === b.bank
                        ? 'border-sky-500 dark:border-cadence-cyan ring-1 ring-sky-500/20 dark:ring-cadence-cyan/25'
                        : 'border-slate-200/90 dark:border-cadence-border hover:border-slate-300 dark:hover:border-cadence-cyan/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: accent }}
                        />
                        <span className="text-sm font-semibold text-slate-900 dark:text-cadence-text truncate">
                          {b.bank}
                        </span>
                      </div>
                      <span className="text-[12px] font-mono text-slate-400 dark:text-cadence-muted tabular-nums shrink-0">
                        {b.count} txns
                      </span>
                    </div>

                    <div className="mt-3 grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-cadence-border">
                      <div>
                        <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-400 dark:text-cadence-muted">
                          Credit
                        </p>
                        <p className="mt-0.5 text-[12.5px] font-mono font-semibold tabular-nums text-emerald-600 dark:text-cadence-success">
                          {formatBdt(b.credit)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-400 dark:text-cadence-muted">
                          Debit
                        </p>
                        <p className="mt-0.5 text-[12.5px] font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                          {formatBdt(b.debit)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-400 dark:text-cadence-muted">
                          Net
                        </p>
                        <p
                          className={`mt-0.5 text-[12.5px] font-mono font-semibold tabular-nums ${
                            net >= 0
                              ? 'text-slate-800 dark:text-cadence-text'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {formatBdt(net)}
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Workstation Energy & Electricity Cost (Combined Desktop PC + Laptop) */}
          <div className="p-5 rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-cadence-text flex items-center gap-2">
                  <Zap className="w-4 h-4 text-amber-500 dark:text-cadence-warning shrink-0" />
                  <span>Workstation Energy &amp; Electricity Estimate</span>
                </h2>
                <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted mt-0.5">
                  Combined kWh across all synced workstations ({activePeriodLabel}) at{' '}
                  <span className="font-mono tabular-nums text-slate-700 dark:text-cadence-text">
                    ৳{electricityRate}/kWh
                  </span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {livePowerTelemetry && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[12px] font-mono tabular-nums bg-amber-500/10 dark:bg-cadence-warning/10 border border-amber-500/30 dark:border-cadence-warning/35 text-amber-700 dark:text-cadence-warning whitespace-nowrap">
                    <Zap className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {livePowerTelemetry.watts.toFixed(1)}W · {livePowerTelemetry.label}
                    </span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[12.5px] font-medium text-slate-600 dark:text-cadence-text hover:text-slate-900 dark:hover:text-cadence-cyan bg-white dark:bg-cadence-panel border border-slate-200 dark:border-cadence-border rounded-md transition-colors whitespace-nowrap"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  <span>Power Profile</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-3.5 rounded-lg bg-slate-50/70 dark:bg-cadence-panel border border-slate-200/80 dark:border-cadence-border">
                <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-400 dark:text-cadence-muted">
                  Combined Energy
                </p>
                <p className="mt-1 text-lg font-mono font-semibold tabular-nums text-slate-900 dark:text-cadence-cyan">
                  {formatKwh(periodEnergy.totalKwh)}
                </p>
                <p className="mt-0.5 text-[12px] font-mono text-slate-500 dark:text-cadence-muted tabular-nums">
                  {periodEnergy.deviceCount > 0
                    ? `${periodEnergy.deviceCount} active machine${periodEnergy.deviceCount === 1 ? '' : 's'}`
                    : `This device: ${deviceId}`}
                </p>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50/70 dark:bg-cadence-panel border border-slate-200/80 dark:border-cadence-border">
                <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-400 dark:text-cadence-muted">
                  Est. Electricity Cost
                </p>
                <p className="mt-1 text-lg font-mono font-semibold tabular-nums text-amber-600 dark:text-cadence-warning">
                  {formatBdt(periodEnergy.totalCostBdt)}
                </p>
                <p className="mt-0.5 text-[12px] font-mono text-slate-500 dark:text-cadence-muted tabular-nums">
                  {(periodEnergy.totalActiveSeconds / 3600).toFixed(1)}h tracked power runtime
                </p>
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50/70 dark:bg-cadence-panel border border-slate-200/80 dark:border-cadence-border">
                <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-400 dark:text-cadence-muted">
                  Current Workstation
                </p>
                <p className="mt-1 text-sm font-mono font-semibold text-slate-900 dark:text-cadence-text truncate">
                  {deviceId}
                </p>
                <p className="mt-1 text-[12px] font-mono text-slate-500 dark:text-cadence-muted truncate">
                  {livePowerTelemetry
                    ? `${livePowerTelemetry.deviceType === 'laptop' ? 'Laptop' : 'Desktop PC'} · CPU ${livePowerTelemetry.cpuLoadPercent}%`
                    : 'Auto-detected on Desktop app'}
                </p>
              </div>
            </div>

            {periodEnergy.byDevice.length > 0 ? (
              <div className="divide-y divide-slate-200/60 dark:divide-cadence-border rounded-lg border border-slate-200/80 dark:border-cadence-border overflow-hidden">
                {periodEnergy.byDevice.map((dev) => (
                  <div
                    key={dev.deviceId}
                    className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px] bg-slate-50/40 dark:bg-cadence-bg/70"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {dev.deviceType === 'laptop' ? (
                        <Laptop className="w-3.5 h-3.5 text-sky-500 dark:text-cadence-cyan shrink-0" />
                      ) : (
                        <Cpu className="w-3.5 h-3.5 text-emerald-500 dark:text-cadence-success shrink-0" />
                      )}
                      <span className="font-mono font-medium text-slate-900 dark:text-cadence-text truncate">
                        {dev.deviceId}
                      </span>
                      <span className="text-slate-500 dark:text-cadence-muted whitespace-nowrap">
                        {dev.lastSourceLabel}
                        {dev.avgWatts > 0 ? ` · avg ${dev.avgWatts.toFixed(0)}W` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 font-mono tabular-nums shrink-0">
                      <span className="text-slate-500 dark:text-cadence-muted">
                        {dev.sharePercent}%
                      </span>
                      <span className="font-medium text-slate-900 dark:text-cadence-text">
                        {formatKwh(dev.kwh)}
                      </span>
                      <span className="text-amber-600 dark:text-cadence-warning font-medium">
                        {formatBdt(dev.costBdt)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted">
                No workstation energy samples recorded for {activePeriodLabel} yet. Power draw is logged automatically every 5 seconds in the Cadence Desktop app and merged per machine via Auto Sync JSON.
              </p>
            )}
          </div>

          {/* Visual Charts Row: Cashflow + Category Spending */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Cashflow Chart */}
            <div className="lg:col-span-7 p-5 rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border">
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-cadence-text">
                    BDT Cashflow
                  </h2>
                  <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted">
                    {cashflowMode === 'timeline'
                      ? timeframe === 'yearly'
                        ? 'Monthly Credit vs. Debit'
                        : timeframe === 'monthly'
                          ? 'Daily Credit vs. Debit'
                          : 'Last 7 Days Credit vs. Debit'
                      : 'Bank-Wise Credit vs. Debit'}
                  </p>
                </div>

                <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-cadence-panel border border-slate-200/70 dark:border-cadence-border">
                  <button
                    type="button"
                    onClick={() => setCashflowMode('timeline')}
                    className={`px-2 py-1 text-sm font-medium rounded-md transition-colors ${
                      cashflowMode === 'timeline'
                        ? 'bg-white dark:bg-cadence-card text-sky-700 dark:text-cadence-cyan shadow-2xs'
                        : 'text-slate-500 dark:text-cadence-muted hover:text-slate-800 dark:hover:text-cadence-text'
                    }`}
                  >
                    Timeline
                  </button>
                  <button
                    type="button"
                    onClick={() => setCashflowMode('bank')}
                    className={`px-2 py-1 text-sm font-medium rounded-md transition-colors ${
                      cashflowMode === 'bank'
                        ? 'bg-white dark:bg-cadence-card text-sky-700 dark:text-cadence-cyan shadow-2xs'
                        : 'text-slate-500 dark:text-cadence-muted hover:text-slate-800 dark:hover:text-cadence-text'
                    }`}
                  >
                    By Bank
                  </button>
                </div>
              </div>

              <div className="h-[230px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={cashflowMode === 'timeline' ? timelineChartData : bankChartData}
                    margin={{ top: 6, right: 8, left: -12, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="#293746"
                      strokeOpacity={0.35}
                      vertical={false}
                    />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: '#93A4B7', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: '#93A4B7', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: number) =>
                        v >= 1000 ? `৳${Math.round(v / 1000)}k` : `৳${v}`
                      }
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(66, 213, 245, 0.06)' }}
                      contentStyle={{
                        backgroundColor: '#111821',
                        border: '1px solid #293746',
                        borderRadius: '10px',
                        fontSize: '12px',
                        color: '#F0F5FA',
                      }}
                      formatter={(value: unknown, name: unknown) => [
                        formatBdt(Number(value) || 0),
                        name === 'credit' ? 'Credit' : 'Debit',
                      ]}
                    />
                    <Bar dataKey="credit" fill="#34D399" radius={[4, 4, 0, 0]} maxBarSize={24} />
                    <Bar dataKey="debit" fill="#F43F5E" radius={[4, 4, 0, 0]} maxBarSize={24} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Category Spending Breakdown */}
            <div className="lg:col-span-5 p-5 rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border flex flex-col">
              <div className="mb-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-cadence-text">
                  Category Spending
                </h2>
                <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted">
                  BDT Debit breakdown ({activePeriodLabel})
                </p>
              </div>

              {categoryBreakdown.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-[12.5px] text-slate-400 dark:text-cadence-muted py-10">
                  No BDT Debit transactions in this period yet.
                </div>
              ) : (
                <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                  <div className="h-[180px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={categoryBreakdown}
                          dataKey="amount"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={48}
                          outerRadius={74}
                          paddingAngle={2}
                          stroke="none"
                        >
                          {categoryBreakdown.map((item) => (
                            <Cell key={item.name} fill={item.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#111821',
                            border: '1px solid #293746',
                            borderRadius: '10px',
                            fontSize: '12px',
                            color: '#F0F5FA',
                          }}
                          formatter={(value: unknown) => formatBdt(Number(value) || 0)}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="space-y-2 max-h-[190px] overflow-y-auto pr-1">
                    {categoryBreakdown.map((item) => (
                      <div key={item.name} className="flex items-center justify-between gap-2 text-[12.5px]">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: item.color }}
                          />
                          <span className="truncate text-slate-700 dark:text-cadence-text/90">
                            {item.name}
                          </span>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <span className="font-medium text-slate-900 dark:text-cadence-text">
                            {formatBdt(item.amount)}
                          </span>
                          <span className="ml-1.5 text-[12px] text-slate-400 dark:text-cadence-muted">
                            {item.share.toFixed(0)}%
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Monthly Category Budgets & Progress Bars */}
          <div className="p-5 rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-cadence-text">
                  Category Budgets — {budgetMonthLabel}
                </h2>
                <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted">
                  Click any category budget limit to set or adjust your monthly BDT target.
                </p>
              </div>
              {totalBudgetSummary.totalLimit > 0 && (
                <div className="text-[12.5px] font-mono tabular-nums text-slate-600 dark:text-cadence-muted">
                  Used{' '}
                  <span className="font-semibold text-slate-900 dark:text-cadence-text">
                    {formatBdt(totalBudgetSummary.totalSpentOnBudgeted)}
                  </span>{' '}
                  of{' '}
                  <span className="font-semibold text-slate-900 dark:text-cadence-text">
                    {formatBdt(totalBudgetSummary.totalLimit)}
                  </span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {monthlyBudgetRows.map((row) => {
                const isEditing = editingBudgetCat === row.category;
                const isOver = row.limit > 0 && row.spent > row.limit;
                const isNear = row.limit > 0 && !isOver && row.pct >= 80;
                const barColor = isOver
                  ? 'bg-rose-500'
                  : isNear
                    ? 'bg-amber-500 dark:bg-cadence-warning'
                    : 'bg-emerald-500 dark:bg-cadence-success';

                return (
                  <div
                    key={row.category}
                    className="p-3 rounded-lg bg-slate-50/70 dark:bg-cadence-panel border border-slate-200/80 dark:border-cadence-border"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: row.color }}
                        />
                        <span className="text-[12.5px] font-medium text-slate-800 dark:text-cadence-text truncate">
                          {row.category}
                        </span>
                      </div>

                      {isEditing ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleSaveBudget(row.category);
                          }}
                          className="flex items-center gap-1"
                        >
                          <input
                            type="number"
                            min={0}
                            step={500}
                            autoFocus
                            value={editingBudgetVal}
                            onChange={(e) => setEditingBudgetVal(e.target.value)}
                            onBlur={() => handleSaveBudget(row.category)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                setEditingBudgetCat(null);
                              }
                            }}
                            placeholder="BDT"
                            className="w-24 px-2 py-0.5 text-sm font-mono bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-cadence-cyan rounded focus:outline-none"
                          />
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBudgetCat(row.category);
                            setEditingBudgetVal(row.limit > 0 ? String(row.limit) : '');
                          }}
                          className="inline-flex items-center gap-1 text-sm font-mono text-slate-500 dark:text-cadence-muted hover:text-sky-600 dark:hover:text-cadence-cyan tabular-nums"
                        >
                          <span>{row.limit > 0 ? formatBdt(row.limit) : 'Set budget'}</span>
                          <Pencil className="w-3 h-3 opacity-60" />
                        </button>
                      )}
                    </div>

                    <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 dark:bg-cadence-bg overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${barColor}`}
                        style={{ width: `${row.limit > 0 ? row.pct : 0}%` }}
                      />
                    </div>

                    <div className="mt-1.5 flex items-center justify-between text-[12px] font-mono tabular-nums">
                      <span className="text-slate-600 dark:text-cadence-muted">
                        Spent {formatBdt(row.spent)}
                      </span>
                      {row.limit > 0 ? (
                        isOver ? (
                          <span className="text-rose-600 dark:text-rose-400 font-medium">
                            Over {formatBdt(row.overAmount)}
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-cadence-muted">
                            {formatBdt(row.remaining)} left
                          </span>
                        )
                      ) : (
                        <span className="text-slate-400 dark:text-cadence-muted">No limit</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Searchable & Filterable BDT Transaction Ledger */}
          <div className="rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border overflow-hidden">
            <div className="p-4 bg-slate-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-cadence-text">
                    {showArchived ? 'Archived BDT Transactions' : 'BDT Transaction Ledger'}
                  </h2>
                  <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted">
                    <span className="font-mono tabular-nums">
                      {filteredLedger.length} of {ledgerSource.length}
                    </span>{' '}
                    entries shown · Click any transaction to inspect, edit, archive, or delete
                  </p>
                </div>

                {(archivedTransactions.length > 0 || showArchived) && (
                  <button
                    type="button"
                    onClick={() => setShowArchived((v) => !v)}
                    aria-pressed={showArchived}
                    className={`h-7 inline-flex items-center gap-1.5 px-2.5 text-[11.5px] font-medium rounded-[4px] border transition-colors whitespace-nowrap ${
                      showArchived
                        ? 'bg-amber-50 dark:bg-[#F5B942]/16 border-amber-300/90 dark:border-[#F5B942]/55 text-amber-700 dark:text-[#F5B942]'
                        : 'bg-slate-50 dark:bg-[#151E28] border-slate-200/90 dark:border-[#293746] text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                    }`}
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>Archived ({archivedTransactions.length})</span>
                  </button>
                )}
              </div>

              <UnifiedFilterBar
                storageKey="cadence_filter_tab_finance_bdt_v1"
                title="Ledger Filter"
                ariaLabel="BDT ledger filter sections"
                tabs={[]}
                todayKey={todayKey}
                hasChanges={
                  bankFilter !== 'all' ||
                  typeFilter !== 'all' ||
                  categoryFilter !== 'all' ||
                  searchQuery.trim().length > 0
                }
                onReset={() => {
                  setBankFilter('all');
                  setTypeFilter('all');
                  setCategoryFilter('all');
                  setSearchQuery('');
                }}
                extraTabs={[
                  {
                    id: 'bank',
                    label: 'Bank',
                    icon: Landmark,
                    activeBadge: bankFilter === 'all' ? null : bankFilter,
                    dotClass: 'bg-sky-500 dark:bg-[#42D5F5]',
                    panel: (
                      <div role="tabpanel" aria-label="Filter by bank" className={FILTER_BAR_STYLES.panel}>
                        <div className={FILTER_BAR_STYLES.segmentedGroup}>
                          <button
                            type="button"
                            aria-pressed={bankFilter === 'all'}
                            onClick={() => setBankFilter('all')}
                            className={`${FILTER_BAR_STYLES.segmentedBtnBase} ${
                              bankFilter === 'all'
                                ? FILTER_BAR_STYLES.segmentedBtnActiveNeutral
                                : FILTER_BAR_STYLES.segmentedBtnIdle
                            }`}
                          >
                            All Banks
                          </button>
                          {ALL_BDT_BANKS.map((bank) => (
                            <button
                              key={bank}
                              type="button"
                              aria-pressed={bankFilter === bank}
                              onClick={() => setBankFilter(bank)}
                              className={`${FILTER_BAR_STYLES.segmentedBtnBase} ${
                                bankFilter === bank
                                  ? FILTER_BAR_STYLES.segmentedBtnActiveCyan
                                  : FILTER_BAR_STYLES.segmentedBtnIdle
                              }`}
                            >
                              {bank}
                            </button>
                          ))}
                        </div>
                      </div>
                    ),
                  },
                  {
                    id: 'type',
                    label: 'Type',
                    icon: ArrowUpRight,
                    activeBadge: typeFilter === 'all' ? null : typeFilter,
                    dotClass:
                      typeFilter === 'Debit'
                        ? 'bg-amber-500 dark:bg-[#F5B942]'
                        : 'bg-emerald-500 dark:bg-[#34D399]',
                    panel: (
                      <div role="tabpanel" aria-label="Filter by transaction type" className={FILTER_BAR_STYLES.panel}>
                        <div className={FILTER_BAR_STYLES.segmentedGroup}>
                          {(['all', 'Credit', 'Debit', 'Transfer'] as const).map((t) => (
                            <button
                              key={t}
                              type="button"
                              aria-pressed={typeFilter === t}
                              onClick={() => setTypeFilter(t)}
                              className={`${FILTER_BAR_STYLES.segmentedBtnBase} ${
                                typeFilter === t
                                  ? t === 'Credit'
                                    ? FILTER_BAR_STYLES.segmentedBtnActiveEmerald
                                    : t === 'Debit'
                                      ? FILTER_BAR_STYLES.segmentedBtnActiveAmber
                                      : FILTER_BAR_STYLES.segmentedBtnActiveNeutral
                                  : FILTER_BAR_STYLES.segmentedBtnIdle
                              }`}
                            >
                              {t === 'all' ? 'All Types' : t}
                            </button>
                          ))}
                        </div>
                      </div>
                    ),
                  },
                  {
                    id: 'category',
                    label: 'Category',
                    icon: Wallet,
                    activeBadge: categoryFilter === 'all' ? null : categoryFilter,
                    dotClass: 'bg-sky-500 dark:bg-[#42D5F5]',
                    panel: (
                      <div role="tabpanel" aria-label="Filter by category" className={FILTER_BAR_STYLES.panel}>
                        <select
                          aria-label="Filter by category"
                          value={categoryFilter}
                          onChange={(e) => setCategoryFilter(e.target.value)}
                          className={`${FILTER_BAR_STYLES.input} font-sans font-medium`}
                        >
                          <option value="all" className="bg-white dark:bg-[#111821]">All Categories</option>
                          {ALL_BDT_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat} className="bg-white dark:bg-[#111821]">
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>
                    ),
                  },
                  {
                    id: 'search',
                    label: 'Search',
                    icon: Search,
                    activeBadge: searchQuery.trim() ? 'Active' : null,
                    dotClass: 'bg-sky-500 dark:bg-[#42D5F5]',
                    panel: (
                      <div role="tabpanel" aria-label="Search transactions" className={FILTER_BAR_STYLES.panel}>
                        <div className="relative min-w-[220px] flex-1 max-w-[360px]">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search description or TXN ID..."
                            aria-label="Search description or TXN ID"
                            className={`w-full pl-7 pr-2 font-sans ${FILTER_BAR_STYLES.input}`}
                          />
                        </div>
                      </div>
                    ),
                  },
                ] satisfies ExtraFilterTab[]}
                summary={
                  <span className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]">
                    {filteredLedger.length}/{ledgerSource.length}
                  </span>
                }
              />
            </div>

            {filteredLedger.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <Building2 className="w-7 h-7 text-slate-300 dark:text-cadence-muted mx-auto mb-2" />
                <p className="text-sm font-medium text-slate-700 dark:text-cadence-text">
                  {showArchived
                    ? 'No archived BDT transactions'
                    : `No BDT transactions found for ${activePeriodLabel}`}
                </p>
                <p className="text-[12.5px] text-slate-400 dark:text-cadence-muted mt-1">
                  {showArchived
                    ? 'Archived transactions appear here so you can review or restore them anytime.'
                    : 'Click "Sync Bank Emails" to import Prime Bank, UCB, and DBBL alerts, or add a manual cash entry.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200/80 dark:border-cadence-border bg-slate-50/50 dark:bg-cadence-panel/60 font-mono text-[11px] uppercase tracking-wider text-slate-400 dark:text-cadence-muted">
                      <th className="py-2.5 pl-3 pr-2 font-medium w-8" aria-label="Expand breakdown" />
                      <th className="py-2.5 px-2 font-medium">Date</th>
                      <th className="py-2.5 px-3 font-medium">Bank</th>
                      <th className="py-2.5 px-3 font-medium">Description &amp; TXN ID</th>
                      <th className="py-2.5 px-3 font-medium">Type</th>
                      <th className="py-2.5 px-3 font-medium">Category</th>
                      <th className="py-2.5 px-4 font-medium text-right">Amount (BDT)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-cadence-border/70 text-[12.5px]">
                    {filteredLedger
                      .slice(
                        (ledgerPage - 1) * LEDGER_PAGE_SIZE,
                        ledgerPage * LEDGER_PAGE_SIZE
                      )
                      .map((tx) => {
                      const isExpanded = Boolean(expandedTxIds[tx.id]);
                      const splits = tx.splits || [];
                      const splitTotal = splits.reduce((sum, s) => sum + s.amount, 0);
                      const splitRemaining = Math.round((tx.amount - splitTotal) * 100) / 100;

                      return (
                        <React.Fragment key={tx.id}>
                          <tr
                            onClick={() => onInspectItem?.({ kind: 'financeEntry', id: tx.id })}
                            title="Click to inspect, edit, archive, or delete transaction"
                            className="hover:bg-slate-50/70 dark:hover:bg-cadence-panel/70 transition-colors cursor-pointer"
                          >
                            <td
                              className="py-2.5 pl-3 pr-1 align-middle"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {splits.length > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => handleToggleExpandTx(tx)}
                                  title={
                                    isExpanded
                                      ? 'Collapse expense breakdown'
                                      : 'Expand expense breakdown'
                                  }
                                  aria-expanded={isExpanded}
                                  aria-label={`Toggle breakdown for ${tx.description}`}
                                  className="p-1 text-slate-400 hover:text-slate-700 dark:text-cadence-muted dark:hover:text-cadence-text rounded transition-colors inline-flex items-center"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              ) : (
                                <span className="inline-block w-5" />
                              )}
                            </td>
                            <td className="py-2.5 px-2 font-mono text-[12px] text-slate-500 dark:text-cadence-muted whitespace-nowrap">
                              {tx.date}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-cadence-text font-medium">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{
                                    backgroundColor: BANK_ACCENT_COLORS[tx.bank] || '#64748B',
                                  }}
                                />
                                {tx.bank}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 max-w-[300px]">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <p className="text-sm text-slate-900 dark:text-cadence-text truncate font-medium">
                                  {tx.description}
                                </p>
                                {tx.archived && (
                                  <span className="px-1.5 py-0.5 text-[11px] font-mono font-medium rounded bg-amber-500/15 dark:bg-cadence-warning/15 text-amber-600 dark:text-cadence-warning shrink-0">
                                    Archived
                                  </span>
                                )}
                                {splits.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleToggleExpandTx(tx);
                                    }}
                                    className="px-1.5 py-0.5 text-[11px] font-mono font-medium rounded bg-sky-500/10 dark:bg-cadence-cyan/15 text-sky-600 dark:text-cadence-cyan shrink-0 hover:bg-sky-500/20"
                                  >
                                    {splits.length} split{splits.length === 1 ? '' : 's'}
                                  </button>
                                )}
                              </div>
                              <p className="text-[11.5px] font-mono text-slate-400 dark:text-cadence-muted truncate mt-0.5">
                                TXN: {tx.transactionId}
                              </p>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11.5px] font-mono font-medium ${
                                  tx.type === 'Credit'
                                    ? 'bg-emerald-500/10 dark:bg-cadence-success/15 text-emerald-700 dark:text-cadence-success'
                                    : tx.type === 'Debit'
                                      ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                                      : 'bg-slate-500/10 dark:bg-cadence-panel text-slate-600 dark:text-cadence-muted'
                                }`}
                              >
                                {tx.type}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap text-slate-700 dark:text-cadence-muted">
                              {splits.length > 0 && splitRemaining <= 0.009
                                ? `Classified (${splits.length})`
                                : tx.category}
                            </td>
                            <td
                              className={`py-2.5 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap text-sm ${
                                tx.type === 'Credit'
                                  ? 'text-emerald-600 dark:text-cadence-success'
                                  : tx.type === 'Debit'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-500 dark:text-cadence-muted'
                              }`}
                            >
                              {tx.type === 'Credit' ? '+' : tx.type === 'Debit' ? '-' : ''}
                              {formatBdt(tx.amount)}
                            </td>
                          </tr>

                          {/* Read-Only Expanded Breakdown Summary (edits handled in Details Modal) */}
                          {isExpanded && splits.length > 0 && (
                            <tr className="bg-slate-50/70 dark:bg-cadence-bg">
                              <td colSpan={7} className="px-6 py-3.5 border-t border-slate-200/60 dark:border-cadence-border">
                                <div className="space-y-2">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                                    <span className="font-medium text-slate-700 dark:text-cadence-text">
                                      Expense Breakdown
                                    </span>
                                    <div className="flex items-center gap-3 font-mono tabular-nums">
                                      <span className="text-slate-500 dark:text-cadence-muted">
                                        Allocated: {formatBdt(splitTotal)} / {formatBdt(tx.amount)}
                                      </span>
                                      {splitRemaining > 0.009 && (
                                        <span className="text-slate-500 dark:text-cadence-muted">
                                          Remaining: {formatBdt(splitRemaining)} ({tx.category})
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onInspectItem?.({ kind: 'financeEntry', id: tx.id })
                                        }
                                        className="font-sans text-sm font-medium text-sky-600 dark:text-cadence-cyan hover:underline"
                                      >
                                        Manage in Details
                                      </button>
                                    </div>
                                  </div>

                                  <div className="space-y-1">
                                    {splits.map((sp) => (
                                      <div
                                        key={sp.id}
                                        onClick={() =>
                                          onInspectItem?.({ kind: 'financeEntry', id: tx.id })
                                        }
                                        className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-white dark:bg-cadence-card border border-slate-200/70 dark:border-cadence-border cursor-pointer hover:border-slate-300 dark:hover:border-cadence-cyan/40 transition-colors"
                                      >
                                        <span className="text-sm text-slate-800 dark:text-cadence-text truncate">
                                          {sp.description}
                                        </span>
                                        <div className="flex items-center gap-3 shrink-0">
                                          <span className="text-[12.5px] text-slate-500 dark:text-cadence-muted">
                                            {sp.category}
                                          </span>
                                          <span className="text-sm font-mono tabular-nums font-medium text-slate-900 dark:text-cadence-text">
                                            {formatBdt(sp.amount)}
                                          </span>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
                <PaginationBar
                  page={ledgerPage}
                  pageSize={LEDGER_PAGE_SIZE}
                  totalItems={filteredLedger.length}
                  onPageChange={setLedgerPage}
                  itemLabel="transactions"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* VIEW 2: USD WORK & LOG EARNINGS (COMPLETELY SEPARATE PANEL)          */}
      {/* ==================================================================== */}
      {currencyTab === 'usd' && (
        <div className="space-y-6">
          <UnifiedFilterBar
            storageKey="cadence_filter_tab_finance_usd_v1"
            title="Revenue Filter"
            ariaLabel="USD work and earnings filter sections"
            tabs={['date', 'billing']}
            filter={usdFilter}
            onFilterChange={(patch) => setUsdFilter((prev) => ({ ...prev, ...patch }))}
            todayKey={todayKey}
            itemNoun="Logs"
            hasChanges={hasActiveCadenceFilter(usdFilter, 'month')}
            onReset={() => setUsdFilter(createDefaultCadenceFilter(todayKey, 'month'))}
            dateHint="Source: Cadence time logs & project rates (isolated from BDT banking)"
            billingHint="Filters USD earnings & project hours by billable status"
            summary={
              <span className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]">
                <span className="text-emerald-600 dark:text-[#34D399] font-semibold">
                  {formatUsd(usdData.totalUsdEarned)}
                </span>
              </span>
            }
          />

          {/* USD Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="relative p-4.5 rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border">
              <span className="pointer-events-none absolute top-1.5 left-1.5 w-2 h-2 border-t border-l border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <span className="pointer-events-none absolute bottom-1.5 right-1.5 w-2 h-2 border-b border-r border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-cadence-muted">
                <span>Total USD Earnings</span>
                <DollarSign className="w-4 h-4 text-emerald-500 dark:text-cadence-success" />
              </div>
              <p className="mt-2 text-xl font-mono font-semibold tabular-nums text-emerald-600 dark:text-cadence-success">
                {formatUsd(usdData.totalUsdEarned)}
              </p>
              <p className="mt-1 text-[12px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted">
                Hourly {formatUsd(usdData.totalHourlyUsd)}
                {usdData.totalFixedUsd > 0 ? ` · Fixed ${formatUsd(usdData.totalFixedUsd)}` : ''}
              </p>
            </div>

            <div className="relative p-4.5 rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border">
              <span className="pointer-events-none absolute top-1.5 left-1.5 w-2 h-2 border-t border-l border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <span className="pointer-events-none absolute bottom-1.5 right-1.5 w-2 h-2 border-b border-r border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-cadence-muted">
                <span>Billable Hours</span>
              </div>
              <p className="mt-2 text-xl font-mono font-semibold tabular-nums text-slate-900 dark:text-cadence-cyan">
                {usdData.totalBillableHours.toFixed(1)}h
              </p>
              <p className="mt-1 text-[12px] text-slate-400 dark:text-cadence-muted">
                From Cadence time entries
              </p>
            </div>

            <div className="relative p-4.5 rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border">
              <span className="pointer-events-none absolute top-1.5 left-1.5 w-2 h-2 border-t border-l border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <span className="pointer-events-none absolute bottom-1.5 right-1.5 w-2 h-2 border-b border-r border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-cadence-muted">
                <span>Effective Rate</span>
              </div>
              <p className="mt-2 text-xl font-mono font-semibold tabular-nums text-slate-900 dark:text-cadence-text">
                {usdData.effectiveRate > 0 ? `${formatUsd(usdData.effectiveRate)}/hr` : '—'}
              </p>
              <p className="mt-1 text-[12px] text-slate-400 dark:text-cadence-muted">
                Blended billable rate
              </p>
            </div>

            <div className="relative p-4.5 rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border">
              <span className="pointer-events-none absolute top-1.5 left-1.5 w-2 h-2 border-t border-l border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <span className="pointer-events-none absolute bottom-1.5 right-1.5 w-2 h-2 border-b border-r border-sky-400/50 dark:border-cadence-cyan/45" aria-hidden="true" />
              <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-cadence-muted">
                <span>Projects Logged</span>
              </div>
              <p className="mt-2 text-xl font-mono font-semibold tabular-nums text-slate-900 dark:text-cadence-text">
                {usdData.projectRows.length}
              </p>
              <p className="mt-1 text-[12px] text-slate-400 dark:text-cadence-muted">
                Active in selected range
              </p>
            </div>
          </div>

          {/* 6-Month USD Work Earnings Trend */}
          <div className="p-5 rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border">
            <div className="mb-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-cadence-text">
                Monthly USD Work Earnings (Last 6 Months)
              </h2>
              <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted">
                Calculated from billable time logs and project billing rates in USD ($).
              </p>
            </div>

            <div className="h-[220px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={usdData.trendMonths}
                  margin={{ top: 6, right: 12, left: -8, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="#293746"
                    strokeOpacity={0.35}
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#93A4B7', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: '#93A4B7', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) => `$${v}`}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(66, 213, 245, 0.06)' }}
                    contentStyle={{
                      backgroundColor: '#111821',
                      border: '1px solid #293746',
                      borderRadius: '10px',
                      fontSize: '12px',
                      color: '#F0F5FA',
                    }}
                    formatter={(value: unknown) => [formatUsd(Number(value) || 0), 'USD Earned']}
                  />
                  <Bar dataKey="usd" fill="#42D5F5" radius={[5, 5, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Project-Wise USD Breakdown Table */}
          <div className="rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border overflow-hidden">
            <div className="p-4 sm:p-5 bg-slate-50/70 dark:bg-cadence-panel border-b border-slate-200/80 dark:border-cadence-border">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-cadence-text">
                Project-Wise USD Earnings
              </h2>
              <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted">
                Breakdown by client &amp; project from logged Cadence sessions.
              </p>
            </div>

            {usdData.projectRows.length === 0 ? (
              <div className="px-6 py-10 text-center text-[12.5px] text-slate-400 dark:text-cadence-muted">
                No logged project hours found in this timeframe.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200/80 dark:border-cadence-border bg-slate-50/50 dark:bg-cadence-panel/60 font-mono text-[11px] uppercase tracking-wider text-slate-400 dark:text-cadence-muted">
                      <th className="py-2.5 px-4 font-medium">Project</th>
                      <th className="py-2.5 px-3 font-medium">Client</th>
                      <th className="py-2.5 px-3 font-medium">Rate</th>
                      <th className="py-2.5 px-3 font-medium text-right">Billable Hours</th>
                      <th className="py-2.5 px-4 font-medium text-right">USD Earned</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-cadence-border/70 text-[12.5px]">
                    {usdData.projectRows
                      .slice(
                        (usdRowsPage - 1) * USD_ROWS_PAGE_SIZE,
                        usdRowsPage * USD_ROWS_PAGE_SIZE
                      )
                      .map((row) => (
                      <tr
                        key={row.projectId}
                        className="hover:bg-slate-50/70 dark:hover:bg-cadence-panel/70 transition-colors"
                      >
                        <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-cadence-text">
                          <span className="inline-flex items-center gap-2">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: row.color }}
                            />
                            {row.projectName}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 dark:text-cadence-muted">
                          {row.clientName}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[12px] text-slate-500 dark:text-cadence-muted">
                          {row.rateLabel}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-cadence-text/90">
                          {(row.billableSeconds / 3600).toFixed(2)}h
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-emerald-600 dark:text-cadence-success">
                          {formatUsd(row.usdEarned)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <PaginationBar
                  page={usdRowsPage}
                  pageSize={USD_ROWS_PAGE_SIZE}
                  totalItems={usdData.projectRows.length}
                  onPageChange={setUsdRowsPage}
                  itemLabel="projects"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* MODAL: + ADD MANUAL BDT ENTRY                                        */}
      {/* ==================================================================== */}
      {manualOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="manual-bdt-modal-title"
        >
          <div className="w-full max-w-md bg-white dark:bg-cadence-card border border-slate-200 dark:border-cadence-border rounded-xl overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 bg-slate-50/70 dark:bg-cadence-panel border-b border-slate-200 dark:border-cadence-border flex items-center justify-between">
              <h2
                id="manual-bdt-modal-title"
                className="text-sm font-semibold text-slate-900 dark:text-cadence-text"
              >
                Add Manual BDT Entry
              </h2>
              <button
                type="button"
                onClick={() => setManualOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:text-cadence-muted dark:hover:text-cadence-text rounded"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitManualEntry} className="p-5 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="manual-bdt-date"
                    className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1"
                  >
                    Date
                  </label>
                  <input
                    id="manual-bdt-date"
                    type="date"
                    required
                    value={manualDate}
                    onChange={(e) => setManualDate(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm font-mono bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                  />
                </div>

                <div>
                  <label
                    htmlFor="manual-bdt-type"
                    className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1"
                  >
                    Type
                  </label>
                  <select
                    id="manual-bdt-type"
                    value={manualType}
                    onChange={(e) => {
                      const nextType = e.target.value as BdtTransactionType;
                      setManualType(nextType);
                      if (nextType === 'Credit') setManualCategory('Income');
                      else if (nextType === 'Transfer') setManualCategory('Transfer');
                      else if (manualCategory === 'Income' || manualCategory === 'Transfer') {
                        setManualCategory('Food');
                      }
                    }}
                    className="w-full px-3 py-1.5 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                  >
                    <option value="Debit">Debit (Expense)</option>
                    <option value="Credit">Credit (Income)</option>
                    <option value="Transfer">Transfer</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="manual-bdt-bank"
                    className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1"
                  >
                    Account / Bank
                  </label>
                  <select
                    id="manual-bdt-bank"
                    value={manualBank}
                    onChange={(e) => setManualBank(e.target.value as BdtBankName)}
                    className="w-full px-3 py-1.5 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                  >
                    {ALL_BDT_BANKS.map((bank) => (
                      <option key={bank} value={bank}>
                        {bank}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="manual-bdt-amount"
                    className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1"
                  >
                    Amount (BDT ৳)
                  </label>
                  <input
                    id="manual-bdt-amount"
                    type="number"
                    min="0.01"
                    step="any"
                    required
                    value={manualAmount}
                    onChange={(e) => setManualAmount(e.target.value)}
                    placeholder="e.g. 1250"
                    className="w-full px-3 py-1.5 text-sm font-mono bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="manual-bdt-category"
                  className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1"
                >
                  Category
                </label>
                <select
                  id="manual-bdt-category"
                  value={manualCategory}
                  onChange={(e) => setManualCategory(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                >
                  {ALL_BDT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="manual-bdt-desc"
                  className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1"
                >
                  Description
                </label>
                <input
                  id="manual-bdt-desc"
                  type="text"
                  required
                  maxLength={200}
                  value={manualDescription}
                  onChange={(e) => setManualDescription(e.target.value)}
                  placeholder="e.g. Groceries, Uber ride, Electricity bill..."
                  className="w-full px-3 py-1.5 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                />
              </div>

              <div>
                <label
                  htmlFor="manual-bdt-txid"
                  className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1"
                >
                  Transaction ID (Optional)
                </label>
                <input
                  id="manual-bdt-txid"
                  type="text"
                  maxLength={80}
                  value={manualTxId}
                  onChange={(e) => setManualTxId(e.target.value)}
                  placeholder="Auto-generated if left blank"
                  className="w-full px-3 py-1.5 text-sm font-mono bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                />
              </div>

              {manualError && (
                <p className="text-[12.5px] text-rose-600 dark:text-rose-400">{manualError}</p>
              )}

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setManualOpen(false)}
                  className="px-3.5 py-1.5 text-sm font-medium text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 text-sm font-medium text-white bg-cadence-action hover:bg-blue-500 rounded-lg transition-colors"
                >
                  Save Entry
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
