import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  DollarSign,
  Landmark,
  Pencil,
  PiggyBank,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  Wallet,
  X,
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
import { getStoredGeminiApiKey } from '../lib/geminiEmailService';
import {
  addBdtTransactionSplit,
  addManualBdtTransaction,
  ALL_BDT_BANKS,
  ALL_BDT_CATEGORIES,
  BANK_ACCENT_COLORS,
  CATEGORY_COLORS,
  DEFAULT_BUDGET_CATEGORIES,
  deleteBdtTransaction,
  deleteBdtTransactionSplit,
  FINANCE_DATA_UPDATED_EVENT,
  FINANCE_SETTINGS_UPDATED_EVENT,
  formatBdt,
  formatUsd,
  getLastBankEmailSyncAt,
  getStoredBdtTransactions,
  getStoredCategoryBudgets,
  getStoredGmailImapSettings,
  runGmailBankEmailSync,
  TRACKED_BANKS,
  updateBdtTransactionCategory,
  updateBdtTransactionSplit,
  updateBdtTransactionType,
  updateCategoryBudget,
  type BdtBankName,
  type BdtTransaction,
  type BdtTransactionType,
  type CategoryBudgets,
  type FinanceTimeframe,
} from '../lib/financeService';

interface FinanceViewProps {
  onOpenSettings: () => void;
}

type FinanceCurrencySubView = 'bdt' | 'usd';
type UsdRangeOption = 'this_month' | 'last_month' | 'this_year' | 'all_time';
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

export function FinanceView({ onOpenSettings }: FinanceViewProps) {
  const { projects, clients, timeEntries, settings } = useWorkspace();

  const [currencyTab, setCurrencyTab] = useState<FinanceCurrencySubView>('bdt');

  // BDT State
  const [transactions, setTransactions] = useState<BdtTransaction[]>(() =>
    getStoredBdtTransactions()
  );
  const [categoryBudgets, setCategoryBudgets] = useState<CategoryBudgets>(() =>
    getStoredCategoryBudgets()
  );
  const [imapConfigured, setImapConfigured] = useState(() => {
    const s = getStoredGmailImapSettings();
    return Boolean(s.email && s.appPassword);
  });
  const [geminiConfigured, setGeminiConfigured] = useState(() => Boolean(getStoredGeminiApiKey()));
  const [autoSyncOn, setAutoSyncOn] = useState(
    () => getStoredGmailImapSettings().autoSyncEnabled
  );
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(() => getLastBankEmailSyncAt());

  // BDT Timeframe & Navigation
  const [timeframe, setTimeframe] = useState<FinanceTimeframe>('monthly');
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [cashflowMode, setCashflowMode] = useState<CashflowChartMode>('timeline');

  // BDT Ledger Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [bankFilter, setBankFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  // Inline budget edit state
  const [editingBudgetCat, setEditingBudgetCat] = useState<string | null>(null);
  const [editingBudgetVal, setEditingBudgetVal] = useState('');

  // Expandable transaction breakdown (splits) state
  const [expandedTxIds, setExpandedTxIds] = useState<Record<string, boolean>>({});
  const [splitDrafts, setSplitDrafts] = useState<
    Record<string, { description: string; category: string; amount: string }>
  >({});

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

  // USD View State
  const [usdRange, setUsdRange] = useState<UsdRangeOption>('this_month');

  const refreshFromStorage = useCallback(() => {
    setTransactions(getStoredBdtTransactions());
    setCategoryBudgets(getStoredCategoryBudgets());
    setLastSyncAt(getLastBankEmailSyncAt());
  }, []);

  const refreshSettings = useCallback(() => {
    const s = getStoredGmailImapSettings();
    setImapConfigured(Boolean(s.email && s.appPassword));
    setAutoSyncOn(Boolean(s.autoSyncEnabled));
    setGeminiConfigured(Boolean(getStoredGeminiApiKey()));
  }, []);

  useEffect(() => {
    const onData = () => refreshFromStorage();
    const onSettings = () => refreshSettings();
    window.addEventListener(FINANCE_DATA_UPDATED_EVENT, onData);
    window.addEventListener(FINANCE_SETTINGS_UPDATED_EVENT, onSettings);
    window.addEventListener('cadence:email-settings-updated', onSettings);
    return () => {
      window.removeEventListener(FINANCE_DATA_UPDATED_EVENT, onData);
      window.removeEventListener(FINANCE_SETTINGS_UPDATED_EVENT, onSettings);
      window.removeEventListener('cadence:email-settings-updated', onSettings);
    };
  }, [refreshFromStorage, refreshSettings]);

  const handleSyncBankEmails = async () => {
    setSyncNotice(null);
    setSyncing(true);
    setSyncStatus('Connecting to Gmail IMAP...');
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

  const periodTransactions = useMemo(() => {
    return transactions.filter((tx) => {
      if (timeframe === 'daily') return tx.date === activePeriodKey;
      if (timeframe === 'monthly') return tx.date.startsWith(activePeriodKey);
      return tx.date.startsWith(activePeriodKey);
    });
  }, [transactions, timeframe, activePeriodKey]);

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
        const bucket = monthMap.get(tx.date.slice(0, 7));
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
    for (const tx of transactions) {
      const bucket = dayMap.get(tx.date);
      if (!bucket) continue;
      if (tx.type === 'Credit') bucket.credit += tx.amount;
      else if (tx.type === 'Debit') bucket.debit += tx.amount;
    }
    return days;
  }, [timeframe, anchorDate, periodTransactions, transactions]);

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
    for (const tx of transactions) {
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
  }, [transactions, budgetMonthKey, categoryBudgets, accumulateDebitByCategory]);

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

  // Filtered Ledger Rows
  const filteredLedger = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return periodTransactions.filter((tx) => {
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
  }, [periodTransactions, bankFilter, typeFilter, categoryFilter, searchQuery]);

  const handleSaveBudget = (category: string) => {
    const parsed = Number(editingBudgetVal.replace(/[^0-9.]/g, ''));
    const next = updateCategoryBudget(category, Number.isFinite(parsed) ? parsed : 0);
    setCategoryBudgets(next);
    setEditingBudgetCat(null);
    setEditingBudgetVal('');
  };

  const handleCategoryChange = (id: string, nextCategory: string) => {
    const updated = updateBdtTransactionCategory(id, nextCategory);
    setTransactions(updated);
  };

  const handleTypeChange = (id: string, nextType: BdtTransactionType) => {
    const updated = updateBdtTransactionType(id, nextType);
    setTransactions(updated);
  };

  const getDefaultDraftForTx = (tx: BdtTransaction) => {
    const allocated = (tx.splits || []).reduce((sum, s) => sum + s.amount, 0);
    const remaining = Math.max(0, Math.round((tx.amount - allocated) * 100) / 100);
    const defaultCat =
      tx.type === 'Credit'
        ? 'Income'
        : tx.category && tx.category !== 'Transfer' && tx.category !== 'Income'
          ? tx.category
          : 'Food';
    return {
      description: '',
      category: defaultCat,
      amount: remaining > 0 ? String(remaining) : '',
    };
  };

  const handleToggleExpandTx = (tx: BdtTransaction) => {
    setExpandedTxIds((prev) => {
      const nextOpen = !prev[tx.id];
      if (nextOpen) {
        setSplitDrafts((drafts) => ({
          ...drafts,
          [tx.id]: drafts[tx.id] || getDefaultDraftForTx(tx),
        }));
      }
      return { ...prev, [tx.id]: nextOpen };
    });
  };

  const handleOpenBreakdownAdd = (tx: BdtTransaction) => {
    setExpandedTxIds((prev) => ({ ...prev, [tx.id]: true }));
    setSplitDrafts((prev) => ({
      ...prev,
      [tx.id]: getDefaultDraftForTx(tx),
    }));
  };

  const handleAddSplitItem = (tx: BdtTransaction, e: React.FormEvent) => {
    e.preventDefault();
    const draft = splitDrafts[tx.id] || getDefaultDraftForTx(tx);
    const amountNum = Number(draft.amount);
    if (!Number.isFinite(amountNum) || amountNum <= 0) return;

    const updatedList = addBdtTransactionSplit(tx.id, {
      description: draft.description || draft.category,
      category: draft.category,
      amount: amountNum,
    });
    setTransactions(updatedList);
    const updatedTx = updatedList.find((item) => item.id === tx.id);
    if (updatedTx) {
      setSplitDrafts((prev) => ({
        ...prev,
        [tx.id]: getDefaultDraftForTx(updatedTx),
      }));
    }
  };

  const handleUpdateSplitItem = (
    txId: string,
    splitId: string,
    patch: { description?: string; category?: string; amount?: number }
  ) => {
    const updated = updateBdtTransactionSplit(txId, splitId, patch);
    setTransactions(updated);
  };

  const handleDeleteSplitItem = (txId: string, splitId: string) => {
    const updated = deleteBdtTransactionSplit(txId, splitId);
    setTransactions(updated);
    const updatedTx = updated.find((item) => item.id === txId);
    if (updatedTx) {
      setSplitDrafts((prev) => ({
        ...prev,
        [txId]: getDefaultDraftForTx(updatedTx),
      }));
    }
  };

  const handleDeleteTx = (id: string) => {
    const updated = deleteBdtTransaction(id);
    setTransactions(updated);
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
    const thisMonthPrefix = format(now, 'yyyy-MM');
    const lastMonthPrefix = format(subMonths(now, 1), 'yyyy-MM');
    const thisYearPrefix = format(now, 'yyyy');

    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const clientMap = new Map(clients.map((c) => [c.id, c.name]));

    const filteredEntries = timeEntries.filter((entry) => {
      if (usdRange === 'this_month') return entry.dateKey.startsWith(thisMonthPrefix);
      if (usdRange === 'last_month') return entry.dateKey.startsWith(lastMonthPrefix);
      if (usdRange === 'this_year') return entry.dateKey.startsWith(thisYearPrefix);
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
      const bucket = trendMap.get(entry.dateKey.slice(0, 7));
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
  }, [projects, clients, timeEntries, settings.defaultHourlyRate, usdRange]);

  const isDesktop = Boolean(window.cadenceDesktop?.syncGmailBankEmails);

  return (
    <div className="space-y-6">
      {/* Top Header & Strict Currency Switcher */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Wallet className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <span>Finance</span>
          </h1>
          <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
            {currencyTab === 'bdt'
              ? 'Local BDT banking & expenses (Prime Bank, UCB, DBBL) via Gmail IMAP.'
              : 'USD earnings calculated directly from Cadence logged hours & project rates.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Separated Currency Sub-View Toggle */}
          <div
            className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08]"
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
                  ? 'bg-white dark:bg-[#171B26] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100'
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
                  ? 'bg-white dark:bg-[#171B26] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100'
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-100 bg-white dark:bg-[#141720] hover:bg-slate-50 dark:hover:bg-[#1B1F2C] border border-slate-200 dark:border-white/[0.09] rounded-lg transition-colors whitespace-nowrap"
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
          {/* Setup / Sync Status Strip */}
          {(!imapConfigured || !geminiConfigured) && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl bg-slate-50 dark:bg-[#12151E] border border-slate-200/80 dark:border-white/[0.08]">
              <div className="text-[12.5px] text-slate-600 dark:text-slate-300">
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  Gmail IMAP Bank Sync setup required:
                </span>{' '}
                {!imapConfigured && !geminiConfigured
                  ? 'Add your Gmail Address, 16-Character Gmail App Password, and Google AI Studio API Key in Settings.'
                  : !imapConfigured
                    ? 'Add your Gmail Address and 16-Character Gmail App Password in Settings to auto-import Prime Bank, UCB, and DBBL emails.'
                    : 'Add your Google AI Studio API Key in Settings so Cadence can parse bank emails into BDT entries.'}
              </div>
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 hover:bg-blue-100 dark:hover:bg-blue-500/20 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span>Open Settings</span>
              </button>
            </div>
          )}

          {(syncStatus || syncNotice) && (
            <div
              className={`px-4 py-2.5 rounded-xl text-[12.5px] border flex items-center justify-between gap-3 ${
                syncStatus
                  ? 'bg-blue-50/70 dark:bg-blue-500/10 border-blue-200/80 dark:border-blue-500/20 text-blue-700 dark:text-blue-300'
                  : syncNotice?.type === 'ok'
                    ? 'bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-200/80 dark:border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                    : 'bg-red-50/70 dark:bg-red-500/10 border-red-200/80 dark:border-red-500/20 text-red-700 dark:text-red-300'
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
              <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08]">
                {(['daily', 'monthly', 'yearly'] as FinanceTimeframe[]).map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    onClick={() => setTimeframe(tf)}
                    className={`px-2.5 py-1 text-sm font-medium rounded-md capitalize transition-colors ${
                      timeframe === tf
                        ? 'bg-white dark:bg-[#171B26] text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100'
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>

              <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#12151E] px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => handleShiftPeriod(-1)}
                  className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded"
                  aria-label="Previous period"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 text-[12.5px] font-medium text-slate-800 dark:text-slate-100 tabular-nums min-w-[118px] text-center">
                  {activePeriodLabel}
                </span>
                <button
                  type="button"
                  onClick={() => handleShiftPeriod(1)}
                  className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded"
                  aria-label="Next period"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setAnchorDate(new Date())}
                className="px-2.5 py-1.5 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
              >
                Current
              </button>
            </div>

            <div className="text-[12.5px] text-slate-400 dark:text-slate-400 flex items-center gap-2">
              <span>Last bank sync: {formatShortSyncTime(lastSyncAt)}</span>
              {autoSyncOn && isDesktop && (
                <span className="text-emerald-600 dark:text-emerald-400">· Auto 15m ON</span>
              )}
            </div>
          </div>

          {/* Primary BDT Summary Cards (Credit, Debit, Net Savings, Savings Rate %) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="p-5 rounded-xl bg-white dark:bg-[#12151E] border border-slate-200/80 dark:border-white/[0.07]">
              <div className="flex items-center justify-between text-[12.5px] text-slate-500 dark:text-slate-400">
                <span>Total BDT Credit</span>
                <ArrowDownLeft className="w-4 h-4 text-emerald-500" />
              </div>
              <p className="mt-2 text-xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatBdt(bdtTotals.totalCredit)}
              </p>
              <p className="mt-1 text-[12.5px] text-slate-400 dark:text-slate-400">
                {periodTransactions.filter((t) => t.type === 'Credit').length} credit entries
              </p>
            </div>

            <div className="p-5 rounded-xl bg-white dark:bg-[#12151E] border border-slate-200/80 dark:border-white/[0.07]">
              <div className="flex items-center justify-between text-[12.5px] text-slate-500 dark:text-slate-400">
                <span>Total BDT Debit</span>
                <ArrowUpRight className="w-4 h-4 text-rose-500" />
              </div>
              <p className="mt-2 text-xl font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                {formatBdt(bdtTotals.totalDebit)}
              </p>
              <p className="mt-1 text-[12.5px] text-slate-400 dark:text-slate-400">
                {periodTransactions.filter((t) => t.type === 'Debit').length} debit entries
                {bdtTotals.totalTransfer > 0
                  ? ` · ${periodTransactions.filter((t) => t.type === 'Transfer').length} neutral transfer`
                  : ''}
              </p>
            </div>

            <div className="p-5 rounded-xl bg-white dark:bg-[#12151E] border border-slate-200/80 dark:border-white/[0.07]">
              <div className="flex items-center justify-between text-[12.5px] text-slate-500 dark:text-slate-400">
                <span>Net Savings</span>
                <Landmark className="w-4 h-4 text-blue-500" />
              </div>
              <p
                className={`mt-2 text-xl font-semibold tabular-nums ${
                  bdtTotals.netSavings >= 0
                    ? 'text-slate-900 dark:text-slate-100'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {bdtTotals.netSavings > 0 ? '+' : ''}
                {formatBdt(bdtTotals.netSavings)}
              </p>
              <p className="mt-1 text-[12.5px] text-slate-400 dark:text-slate-400">
                Credit minus Debit ({activePeriodLabel})
              </p>
            </div>

            <div className="p-5 rounded-xl bg-white dark:bg-[#12151E] border border-slate-200/80 dark:border-white/[0.07]">
              <div className="flex items-center justify-between text-[12.5px] text-slate-500 dark:text-slate-400">
                <span>Savings Rate</span>
                <PiggyBank className="w-4 h-4 text-emerald-500" />
              </div>
              <p
                className={`mt-2 text-xl font-semibold tabular-nums ${
                  bdtTotals.savingsRate === null
                    ? 'text-slate-400 dark:text-slate-400'
                    : bdtTotals.savingsRate >= 20
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : bdtTotals.savingsRate >= 0
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {bdtTotals.savingsRate === null ? '—' : `${bdtTotals.savingsRate.toFixed(1)}%`}
              </p>
              <p className="mt-1 text-[12.5px] text-slate-400 dark:text-slate-400">
                (Credit − Debit) / Credit
              </p>
            </div>
          </div>

          {/* Bank-Wise Breakdown Cards (Prime Bank, UCB, DBBL) */}
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h2 className="text-[12.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Bank-Wise Breakdown
              </h2>
              {bankCardsData.manualSummary.count > 0 && (
                <span className="text-[12.5px] text-slate-400 dark:text-slate-400 tabular-nums">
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
                    className={`text-left p-5 rounded-xl bg-white dark:bg-[#12151E] border transition-colors ${
                      bankFilter === b.bank
                        ? 'border-blue-500 dark:border-blue-400 ring-1 ring-blue-500/20'
                        : 'border-slate-200/80 dark:border-white/[0.07] hover:border-slate-300 dark:hover:border-white/[0.14]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: accent }}
                        />
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {b.bank}
                        </span>
                      </div>
                      <span className="text-[12.5px] text-slate-400 dark:text-slate-400 tabular-nums shrink-0">
                        {b.count} txns
                      </span>
                    </div>

                    <div className="mt-3 grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-white/[0.06]">
                      <div>
                        <p className="text-[12.5px] uppercase tracking-wide text-slate-400 dark:text-slate-400">
                          Credit
                        </p>
                        <p className="mt-0.5 text-[12.5px] font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                          {formatBdt(b.credit)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[12.5px] uppercase tracking-wide text-slate-400 dark:text-slate-400">
                          Debit
                        </p>
                        <p className="mt-0.5 text-[12.5px] font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                          {formatBdt(b.debit)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[12.5px] uppercase tracking-wide text-slate-400 dark:text-slate-400">
                          Net
                        </p>
                        <p
                          className={`mt-0.5 text-[12.5px] font-semibold tabular-nums ${
                            net >= 0
                              ? 'text-slate-800 dark:text-slate-100'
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

          {/* Visual Charts Row: Cashflow + Category Spending */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Cashflow Chart */}
            <div className="lg:col-span-7 p-5 rounded-xl bg-white dark:bg-[#12151E] border border-slate-200/80 dark:border-white/[0.07]">
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    BDT Cashflow
                  </h2>
                  <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
                    {cashflowMode === 'timeline'
                      ? timeframe === 'yearly'
                        ? 'Monthly Credit vs. Debit'
                        : timeframe === 'monthly'
                          ? 'Daily Credit vs. Debit'
                          : 'Last 7 Days Credit vs. Debit'
                      : 'Bank-Wise Credit vs. Debit'}
                  </p>
                </div>

                <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-white/[0.05] border border-slate-200/70 dark:border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => setCashflowMode('timeline')}
                    className={`px-2 py-1 text-sm font-medium rounded-md transition-colors ${
                      cashflowMode === 'timeline'
                        ? 'bg-white dark:bg-[#171B26] text-slate-900 dark:text-slate-100'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Timeline
                  </button>
                  <button
                    type="button"
                    onClick={() => setCashflowMode('bank')}
                    className={`px-2 py-1 text-sm font-medium rounded-md transition-colors ${
                      cashflowMode === 'bank'
                        ? 'bg-white dark:bg-[#171B26] text-slate-900 dark:text-slate-100'
                        : 'text-slate-500 dark:text-slate-400'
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
                      stroke="rgba(148, 163, 184, 0.14)"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: '#94A3B8', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: '#94A3B8', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: number) =>
                        v >= 1000 ? `৳${Math.round(v / 1000)}k` : `৳${v}`
                      }
                    />
                    <Tooltip
                      cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }}
                      contentStyle={{
                        backgroundColor: '#141720',
                        border: '1px solid rgba(255,255,255,0.1)',
                        borderRadius: '10px',
                        fontSize: '12px',
                        color: '#F1F5F9',
                      }}
                      formatter={(value: unknown, name: unknown) => [
                        formatBdt(Number(value) || 0),
                        name === 'credit' ? 'Credit' : 'Debit',
                      ]}
                    />
                    <Bar dataKey="credit" fill="#10B981" radius={[4, 4, 0, 0]} maxBarSize={24} />
                    <Bar dataKey="debit" fill="#F43F5E" radius={[4, 4, 0, 0]} maxBarSize={24} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Category Spending Breakdown */}
            <div className="lg:col-span-5 p-5 rounded-xl bg-white dark:bg-[#12151E] border border-slate-200/80 dark:border-white/[0.07] flex flex-col">
              <div className="mb-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Category Spending
                </h2>
                <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
                  BDT Debit breakdown ({activePeriodLabel})
                </p>
              </div>

              {categoryBreakdown.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-[12.5px] text-slate-400 dark:text-slate-400 py-10">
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
                            backgroundColor: '#141720',
                            border: '1px solid rgba(255,255,255,0.1)',
                            borderRadius: '10px',
                            fontSize: '12px',
                            color: '#F1F5F9',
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
                          <span className="truncate text-slate-700 dark:text-slate-300">
                            {item.name}
                          </span>
                        </div>
                        <div className="text-right tabular-nums shrink-0">
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {formatBdt(item.amount)}
                          </span>
                          <span className="ml-1.5 text-[12.5px] text-slate-400 dark:text-slate-400">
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
          <div className="p-5 rounded-xl bg-white dark:bg-[#12151E] border border-slate-200/80 dark:border-white/[0.07]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Category Budgets — {budgetMonthLabel}
                </h2>
                <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
                  Click any category budget limit to set or adjust your monthly BDT target.
                </p>
              </div>
              {totalBudgetSummary.totalLimit > 0 && (
                <div className="text-[12.5px] tabular-nums text-slate-600 dark:text-slate-300">
                  Used{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {formatBdt(totalBudgetSummary.totalSpentOnBudgeted)}
                  </span>{' '}
                  of{' '}
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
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
                    ? 'bg-amber-500'
                    : 'bg-blue-500';

                return (
                  <div
                    key={row.category}
                    className="p-3 rounded-lg bg-slate-50/70 dark:bg-white/[0.025] border border-slate-200/70 dark:border-white/[0.06]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: row.color }}
                        />
                        <span className="text-[12.5px] font-medium text-slate-800 dark:text-slate-100 truncate">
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
                            className="w-24 px-2 py-0.5 text-sm font-mono bg-white dark:bg-[#0E1118] text-slate-900 dark:text-slate-100 border border-blue-500 rounded focus:outline-none"
                          />
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBudgetCat(row.category);
                            setEditingBudgetVal(row.limit > 0 ? String(row.limit) : '');
                          }}
                          className="inline-flex items-center gap-1 text-sm text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 tabular-nums"
                        >
                          <span>{row.limit > 0 ? formatBdt(row.limit) : 'Set budget'}</span>
                          <Pencil className="w-3 h-3 opacity-60" />
                        </button>
                      )}
                    </div>

                    <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 dark:bg-white/[0.07] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${barColor}`}
                        style={{ width: `${row.limit > 0 ? row.pct : 0}%` }}
                      />
                    </div>

                    <div className="mt-1.5 flex items-center justify-between text-[12.5px] tabular-nums">
                      <span className="text-slate-600 dark:text-slate-300">
                        Spent {formatBdt(row.spent)}
                      </span>
                      {row.limit > 0 ? (
                        isOver ? (
                          <span className="text-rose-600 dark:text-rose-400 font-medium">
                            Over {formatBdt(row.overAmount)}
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-400">
                            {formatBdt(row.remaining)} left
                          </span>
                        )
                      ) : (
                        <span className="text-slate-400 dark:text-slate-400">No limit</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Searchable & Filterable BDT Transaction Ledger */}
          <div className="rounded-xl bg-white dark:bg-[#12151E] border border-slate-200/80 dark:border-white/[0.07] overflow-hidden">
            <div className="p-4 border-b border-slate-200/80 dark:border-white/[0.07] flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  BDT Transaction Ledger
                </h2>
                <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
                  {filteredLedger.length} of {periodTransactions.length} entries shown · Inline category editing enabled
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search description or TXN ID..."
                    className="pl-8 pr-3 py-1.5 text-sm w-52 bg-slate-50 dark:bg-[#0E1118] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border border-slate-200 dark:border-white/[0.09] rounded-lg focus:outline-none focus:border-blue-500"
                  />
                </div>

                <select
                  aria-label="Filter by bank"
                  value={bankFilter}
                  onChange={(e) => setBankFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-sm bg-slate-50 dark:bg-[#0E1118] text-slate-700 dark:text-slate-100 border border-slate-200 dark:border-white/[0.09] rounded-lg focus:outline-none focus:border-blue-500"
                >
                  <option value="all">All Banks</option>
                  {ALL_BDT_BANKS.map((bank) => (
                    <option key={bank} value={bank}>
                      {bank}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by transaction type"
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-sm bg-slate-50 dark:bg-[#0E1118] text-slate-700 dark:text-slate-100 border border-slate-200 dark:border-white/[0.09] rounded-lg focus:outline-none focus:border-blue-500"
                >
                  <option value="all">All Types</option>
                  <option value="Credit">Credit</option>
                  <option value="Debit">Debit</option>
                  <option value="Transfer">Transfer</option>
                </select>

                <select
                  aria-label="Filter by category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-sm bg-slate-50 dark:bg-[#0E1118] text-slate-700 dark:text-slate-100 border border-slate-200 dark:border-white/[0.09] rounded-lg focus:outline-none focus:border-blue-500"
                >
                  <option value="all">All Categories</option>
                  {ALL_BDT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filteredLedger.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <Building2 className="w-7 h-7 text-slate-300 dark:text-slate-400 mx-auto mb-2" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No BDT transactions found for {activePeriodLabel}
                </p>
                <p className="text-[12.5px] text-slate-400 dark:text-slate-400 mt-1">
                  Click &ldquo;Sync Bank Emails&rdquo; to import Prime Bank, UCB, and DBBL alerts, or add a manual cash entry.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200/80 dark:border-white/[0.06] text-[12.5px] uppercase tracking-wider text-slate-400 dark:text-slate-400">
                      <th className="py-2.5 pl-3 pr-2 font-medium w-8" aria-label="Expand breakdown" />
                      <th className="py-2.5 px-2 font-medium">Date</th>
                      <th className="py-2.5 px-3 font-medium">Bank</th>
                      <th className="py-2.5 px-3 font-medium">Description &amp; TXN ID</th>
                      <th className="py-2.5 px-3 font-medium">Type</th>
                      <th className="py-2.5 px-3 font-medium">Category</th>
                      <th className="py-2.5 px-4 font-medium text-right">Amount (BDT)</th>
                      <th className="py-2.5 pr-4 font-medium text-right w-20">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05] text-[12.5px]">
                    {filteredLedger.map((tx) => {
                      const isExpanded = Boolean(expandedTxIds[tx.id]);
                      const splits = tx.splits || [];
                      const splitTotal = splits.reduce((sum, s) => sum + s.amount, 0);
                      const splitRemaining = Math.round((tx.amount - splitTotal) * 100) / 100;
                      const draft = splitDrafts[tx.id] || getDefaultDraftForTx(tx);

                      return (
                        <React.Fragment key={tx.id}>
                          <tr className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02] transition-colors">
                            <td className="py-2.5 pl-3 pr-1 align-middle">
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
                                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 rounded transition-colors inline-flex items-center"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </td>
                            <td className="py-2.5 px-2 font-mono text-[12.5px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {tx.date}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-100 font-medium">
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
                                <p className="text-slate-900 dark:text-slate-100 truncate font-medium">
                                  {tx.description}
                                </p>
                                {splits.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleExpandTx(tx)}
                                    className="px-1.5 py-0.5 text-sm font-medium rounded bg-blue-500/10 text-blue-600 dark:text-blue-400 shrink-0 hover:bg-blue-500/20"
                                  >
                                    {splits.length} split{splits.length === 1 ? '' : 's'}
                                  </button>
                                )}
                              </div>
                              <p className="text-[12.5px] font-mono text-slate-400 dark:text-slate-400 truncate mt-0.5">
                                TXN: {tx.transactionId}
                              </p>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <select
                                aria-label={`Type for ${tx.description}`}
                                value={tx.type}
                                onChange={(e) =>
                                  handleTypeChange(tx.id, e.target.value as BdtTransactionType)
                                }
                                className="px-2 py-1 text-sm bg-slate-50 dark:bg-[#0E1118] text-slate-700 dark:text-slate-100 border border-slate-200 dark:border-white/[0.08] rounded-md focus:outline-none focus:border-blue-500"
                              >
                                <option value="Debit">Debit (−)</option>
                                <option value="Credit">Credit (+)</option>
                                <option value="Transfer">Transfer (Neutral)</option>
                              </select>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              {splits.length > 0 && splitRemaining <= 0.009 ? (
                                <button
                                  type="button"
                                  onClick={() => handleToggleExpandTx(tx)}
                                  className="px-2 py-1 text-sm text-blue-600 dark:text-blue-400 bg-blue-500/10 hover:bg-blue-500/15 border border-blue-500/20 rounded-md transition-colors"
                                >
                                  Classified ({splits.length})
                                </button>
                              ) : (
                                <select
                                  aria-label={`Category for ${tx.description}`}
                                  value={tx.category}
                                  onChange={(e) => handleCategoryChange(tx.id, e.target.value)}
                                  className="px-2 py-1 text-sm bg-slate-50 dark:bg-[#0E1118] text-slate-700 dark:text-slate-100 border border-slate-200 dark:border-white/[0.08] rounded-md focus:outline-none focus:border-blue-500"
                                >
                                  {Array.from(new Set([...ALL_BDT_CATEGORIES, tx.category])).map(
                                    (cat) => (
                                      <option key={cat} value={cat}>
                                        {cat}
                                      </option>
                                    )
                                  )}
                                </select>
                              )}
                            </td>
                            <td
                              className={`py-2.5 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                                tx.type === 'Credit'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : tx.type === 'Debit'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {tx.type === 'Credit' ? '+' : tx.type === 'Debit' ? '-' : ''}
                              {formatBdt(tx.amount)}
                            </td>
                            <td className="py-2.5 pr-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenBreakdownAdd(tx)}
                                  title="Break down / classify this transaction"
                                  aria-label={`Add breakdown item for ${tx.description}`}
                                  className="p-1 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-500/10 rounded transition-colors"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteTx(tx.id)}
                                  title="Delete transaction"
                                  aria-label={`Delete ${tx.description}`}
                                  className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 rounded transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>

                          {/* Expanded Per-Transaction Breakdown Dropdown Panel */}
                          {isExpanded && (
                            <tr className="bg-slate-50/70 dark:bg-[#0C0F16]">
                              <td colSpan={8} className="px-6 py-3.5 border-t border-slate-200/60 dark:border-white/[0.05]">
                                <div className="space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                                    <span className="font-medium text-slate-700 dark:text-slate-300">
                                      Expense Breakdown &amp; Classification
                                    </span>
                                    <div className="flex items-center gap-3 font-mono tabular-nums">
                                      <span className="text-slate-500 dark:text-slate-400">
                                        Allocated: {formatBdt(splitTotal)} / {formatBdt(tx.amount)}
                                      </span>
                                      {splitRemaining > 0.009 ? (
                                        <span className="text-slate-400 dark:text-slate-400">
                                          Remaining: {formatBdt(splitRemaining)} ({tx.category})
                                        </span>
                                      ) : splitRemaining < -0.009 ? (
                                        <span className="text-amber-600 dark:text-amber-400">
                                          Over by {formatBdt(Math.abs(splitRemaining))}
                                        </span>
                                      ) : (
                                        <span className="text-emerald-600 dark:text-emerald-400">
                                          Fully classified
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  {/* Existing Breakdown Items */}
                                  {splits.length > 0 && (
                                    <div className="space-y-1.5">
                                      {splits.map((sp) => (
                                        <div
                                          key={sp.id}
                                          className="flex flex-wrap sm:flex-nowrap items-center gap-2 p-2 rounded-lg bg-white dark:bg-[#12151E] border border-slate-200/70 dark:border-white/[0.07]"
                                        >
                                          <input
                                            key={`${sp.id}-desc-${sp.description}`}
                                            type="text"
                                            defaultValue={sp.description}
                                            onKeyDown={(e) => {
                                              if (e.key === 'Enter') {
                                                e.currentTarget.blur();
                                              }
                                            }}
                                            onBlur={(e) => {
                                              const val = e.target.value.trim();
                                              if (val && val !== sp.description) {
                                                handleUpdateSplitItem(tx.id, sp.id, {
                                                  description: val,
                                                });
                                              }
                                            }}
                                            aria-label="Breakdown item description"
                                            className="flex-1 min-w-[160px] px-2.5 py-1 text-sm bg-transparent text-slate-800 dark:text-slate-100 border border-transparent hover:border-slate-200 dark:hover:border-white/[0.08] focus:border-blue-500 rounded focus:outline-none"
                                          />

                                          <select
                                            aria-label={`Category for ${sp.description}`}
                                            value={sp.category}
                                            onChange={(e) =>
                                              handleUpdateSplitItem(tx.id, sp.id, {
                                                category: e.target.value,
                                              })
                                            }
                                            className="px-2 py-1 text-sm bg-slate-50 dark:bg-[#0E1118] text-slate-700 dark:text-slate-100 border border-slate-200 dark:border-white/[0.08] rounded-md focus:outline-none focus:border-blue-500 shrink-0"
                                          >
                                            {Array.from(
                                              new Set([...ALL_BDT_CATEGORIES, sp.category])
                                            ).map((cat) => (
                                              <option key={cat} value={cat}>
                                                {cat}
                                              </option>
                                            ))}
                                          </select>

                                          <div className="relative flex items-center shrink-0">
                                            <span className="text-[12.5px] text-slate-400 mr-1 font-mono">
                                              ৳
                                            </span>
                                            <input
                                              key={`${sp.id}-amt-${sp.amount}`}
                                              type="number"
                                              min="0.01"
                                              step="any"
                                              defaultValue={sp.amount}
                                              onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                  e.currentTarget.blur();
                                                }
                                              }}
                                              onBlur={(e) => {
                                                const num = Number(e.target.value);
                                                if (
                                                  Number.isFinite(num) &&
                                                  num > 0 &&
                                                  num !== sp.amount
                                                ) {
                                                  handleUpdateSplitItem(tx.id, sp.id, {
                                                    amount: num,
                                                  });
                                                }
                                              }}
                                              aria-label={`Amount for ${sp.description}`}
                                              className="w-24 px-2 py-1 text-sm font-mono text-right bg-slate-50 dark:bg-[#0E1118] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-white/[0.08] rounded-md focus:outline-none focus:border-blue-500"
                                            />
                                          </div>

                                          <button
                                            type="button"
                                            onClick={() => handleDeleteSplitItem(tx.id, sp.id)}
                                            title="Remove breakdown item"
                                            aria-label={`Remove ${sp.description}`}
                                            className="p-1 text-slate-400 hover:text-rose-500 rounded shrink-0"
                                          >
                                            <X className="w-3.5 h-3.5" />
                                          </button>
                                        </div>
                                      ))}
                                    </div>
                                  )}

                                  {/* Add New Breakdown Item Inline Form */}
                                  <form
                                    onSubmit={(e) => handleAddSplitItem(tx, e)}
                                    className="flex flex-wrap sm:flex-nowrap items-center gap-2 pt-1"
                                  >
                                    <input
                                      type="text"
                                      value={draft.description}
                                      onChange={(e) =>
                                        setSplitDrafts((prev) => ({
                                          ...prev,
                                          [tx.id]: { ...draft, description: e.target.value },
                                        }))
                                      }
                                      placeholder="Item note (e.g. Groceries, Uber, Internet bill)..."
                                      className="flex-1 min-w-[180px] px-2.5 py-1.5 text-sm bg-white dark:bg-[#12151E] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border border-slate-200 dark:border-white/[0.09] rounded-md focus:outline-none focus:border-blue-500"
                                    />

                                    <select
                                      aria-label="New breakdown item category"
                                      value={draft.category}
                                      onChange={(e) =>
                                        setSplitDrafts((prev) => ({
                                          ...prev,
                                          [tx.id]: { ...draft, category: e.target.value },
                                        }))
                                      }
                                      className="px-2.5 py-1.5 text-sm bg-white dark:bg-[#12151E] text-slate-700 dark:text-slate-100 border border-slate-200 dark:border-white/[0.09] rounded-md focus:outline-none focus:border-blue-500 shrink-0"
                                    >
                                      {ALL_BDT_CATEGORIES.map((cat) => (
                                        <option key={cat} value={cat}>
                                          {cat}
                                        </option>
                                      ))}
                                    </select>

                                    <input
                                      type="number"
                                      min="0.01"
                                      step="any"
                                      required
                                      value={draft.amount}
                                      onChange={(e) =>
                                        setSplitDrafts((prev) => ({
                                          ...prev,
                                          [tx.id]: { ...draft, amount: e.target.value },
                                        }))
                                      }
                                      placeholder="BDT ৳"
                                      className="w-28 px-2.5 py-1.5 text-sm font-mono text-right bg-white dark:bg-[#12151E] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border border-slate-200 dark:border-white/[0.09] rounded-md focus:outline-none focus:border-blue-500 shrink-0"
                                    />

                                    <button
                                      type="submit"
                                      className="inline-flex items-center gap-1 px-3 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0"
                                    >
                                      <Plus className="w-3.5 h-3.5" />
                                      <span>Add Split</span>
                                    </button>
                                  </form>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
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
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-white/[0.05] border border-slate-200/80 dark:border-white/[0.08]">
              {(
                [
                  { id: 'this_month', label: 'This Month' },
                  { id: 'last_month', label: 'Last Month' },
                  { id: 'this_year', label: 'This Year' },
                  { id: 'all_time', label: 'All Time' },
                ] as Array<{ id: UsdRangeOption; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setUsdRange(opt.id)}
                  className={`px-3 py-1 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                    usdRange === opt.id
                      ? 'bg-white dark:bg-[#171B26] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <span className="text-[12.5px] text-slate-400 dark:text-slate-400">
              Source: Cadence time logs &amp; project rates only (strictly isolated from BDT banking)
            </span>
          </div>

          {/* USD Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="p-5 rounded-xl bg-white dark:bg-[#12151E] border border-slate-200/80 dark:border-white/[0.07]">
              <div className="flex items-center justify-between text-[12.5px] text-slate-500 dark:text-slate-400">
                <span>Total USD Logged Earnings</span>
                <DollarSign className="w-4 h-4 text-emerald-500" />
              </div>
              <p className="mt-2 text-xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatUsd(usdData.totalUsdEarned)}
              </p>
              <p className="mt-1 text-[12.5px] tabular-nums text-slate-400 dark:text-slate-400">
                Hourly {formatUsd(usdData.totalHourlyUsd)}
                {usdData.totalFixedUsd > 0 ? ` · Fixed ${formatUsd(usdData.totalFixedUsd)}` : ''}
              </p>
            </div>

            <div className="p-5 rounded-xl bg-white dark:bg-[#12151E] border border-slate-200/80 dark:border-white/[0.07]">
              <div className="flex items-center justify-between text-[12.5px] text-slate-500 dark:text-slate-400">
                <span>Billable Hours Logged</span>
              </div>
              <p className="mt-2 text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {usdData.totalBillableHours.toFixed(1)}h
              </p>
              <p className="mt-1 text-[12.5px] text-slate-400 dark:text-slate-400">
                From Cadence time entries
              </p>
            </div>

            <div className="p-5 rounded-xl bg-white dark:bg-[#12151E] border border-slate-200/80 dark:border-white/[0.07]">
              <div className="flex items-center justify-between text-[12.5px] text-slate-500 dark:text-slate-400">
                <span>Effective USD Rate</span>
              </div>
              <p className="mt-2 text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {usdData.effectiveRate > 0 ? `${formatUsd(usdData.effectiveRate)}/hr` : '—'}
              </p>
              <p className="mt-1 text-[12.5px] text-slate-400 dark:text-slate-400">
                Blended billable rate
              </p>
            </div>

            <div className="p-5 rounded-xl bg-white dark:bg-[#12151E] border border-slate-200/80 dark:border-white/[0.07]">
              <div className="flex items-center justify-between text-[12.5px] text-slate-500 dark:text-slate-400">
                <span>Projects Logged</span>
              </div>
              <p className="mt-2 text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {usdData.projectRows.length}
              </p>
              <p className="mt-1 text-[12.5px] text-slate-400 dark:text-slate-400">
                Active in selected range
              </p>
            </div>
          </div>

          {/* 6-Month USD Work Earnings Trend */}
          <div className="p-5 rounded-xl bg-white dark:bg-[#12151E] border border-slate-200/80 dark:border-white/[0.07]">
            <div className="mb-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Monthly USD Work Earnings (Last 6 Months)
              </h2>
              <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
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
                    stroke="rgba(148, 163, 184, 0.14)"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#94A3B8', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: '#94A3B8', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: number) => `$${v}`}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }}
                    contentStyle={{
                      backgroundColor: '#141720',
                      border: '1px solid rgba(255,255,255,0.1)',
                      borderRadius: '10px',
                      fontSize: '12px',
                      color: '#F1F5F9',
                    }}
                    formatter={(value: unknown) => [formatUsd(Number(value) || 0), 'USD Earned']}
                  />
                  <Bar dataKey="usd" fill="#2563EB" radius={[5, 5, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Project-Wise USD Breakdown Table */}
          <div className="rounded-xl bg-white dark:bg-[#12151E] border border-slate-200/80 dark:border-white/[0.07] overflow-hidden">
            <div className="p-5 border-b border-slate-200/80 dark:border-white/[0.07]">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Project-Wise USD Earnings
              </h2>
              <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
                Breakdown by client &amp; project from logged Cadence sessions.
              </p>
            </div>

            {usdData.projectRows.length === 0 ? (
              <div className="px-6 py-10 text-center text-[12.5px] text-slate-400 dark:text-slate-400">
                No logged project hours found in this timeframe.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200/80 dark:border-white/[0.06] text-[12.5px] uppercase tracking-wider text-slate-400 dark:text-slate-400">
                      <th className="py-2.5 px-4 font-medium">Project</th>
                      <th className="py-2.5 px-3 font-medium">Client</th>
                      <th className="py-2.5 px-3 font-medium">Rate</th>
                      <th className="py-2.5 px-3 font-medium text-right">Billable Hours</th>
                      <th className="py-2.5 px-4 font-medium text-right">USD Earned</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05] text-[12.5px]">
                    {usdData.projectRows.map((row) => (
                      <tr
                        key={row.projectId}
                        className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02]"
                      >
                        <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                          <span className="inline-flex items-center gap-2">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: row.color }}
                            />
                            {row.projectName}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">
                          {row.clientName}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[12.5px] text-slate-500 dark:text-slate-400">
                          {row.rateLabel}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {(row.billableSeconds / 3600).toFixed(2)}h
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                          {formatUsd(row.usdEarned)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="manual-bdt-modal-title"
        >
          <div className="w-full max-w-md bg-white dark:bg-[#12151E] border border-slate-200 dark:border-white/[0.1] rounded-xl overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between">
              <h2
                id="manual-bdt-modal-title"
                className="text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                Add Manual BDT Entry
              </h2>
              <button
                type="button"
                onClick={() => setManualOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 rounded"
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
                    className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Date
                  </label>
                  <input
                    id="manual-bdt-date"
                    type="date"
                    required
                    value={manualDate}
                    onChange={(e) => setManualDate(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm bg-white dark:bg-[#0E1118] text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-white/[0.1] rounded-lg focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label
                    htmlFor="manual-bdt-type"
                    className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1"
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
                    className="w-full px-3 py-1.5 text-sm bg-white dark:bg-[#0E1118] text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-white/[0.1] rounded-lg focus:outline-none focus:border-blue-500"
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
                    className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Account / Bank
                  </label>
                  <select
                    id="manual-bdt-bank"
                    value={manualBank}
                    onChange={(e) => setManualBank(e.target.value as BdtBankName)}
                    className="w-full px-3 py-1.5 text-sm bg-white dark:bg-[#0E1118] text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-white/[0.1] rounded-lg focus:outline-none focus:border-blue-500"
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
                    className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1"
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
                    className="w-full px-3 py-1.5 text-sm font-mono bg-white dark:bg-[#0E1118] text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-white/[0.1] rounded-lg focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="manual-bdt-category"
                  className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Category
                </label>
                <select
                  id="manual-bdt-category"
                  value={manualCategory}
                  onChange={(e) => setManualCategory(e.target.value)}
                  className="w-full px-3 py-1.5 text-sm bg-white dark:bg-[#0E1118] text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-white/[0.1] rounded-lg focus:outline-none focus:border-blue-500"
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
                  className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1"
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
                  className="w-full px-3 py-1.5 text-sm bg-white dark:bg-[#0E1118] text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-white/[0.1] rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label
                  htmlFor="manual-bdt-txid"
                  className="block text-[12.5px] font-medium text-slate-700 dark:text-slate-300 mb-1"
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
                  className="w-full px-3 py-1.5 text-sm font-mono bg-white dark:bg-[#0E1118] text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-white/[0.1] rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>

              {manualError && (
                <p className="text-[12.5px] text-rose-600 dark:text-rose-400">{manualError}</p>
              )}

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setManualOpen(false)}
                  className="px-3.5 py-1.5 text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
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
