import {
  getStoredGeminiApiKey,
  getStoredGeminiModel,
  markAppPreferencesUpdated,
  notifyAiMemoryUpdated,
} from './geminiEmailService';
import type { CadenceGmailBankEmailItem } from '../types/desktop';

export type BdtBankName = 'Prime Bank' | 'UCB' | 'DBBL' | 'Cash / Manual';
export type BdtEmailBankName = 'Prime Bank' | 'UCB' | 'DBBL';
export type BdtTransactionType = 'Credit' | 'Debit' | 'Transfer';
export type FinanceTimeframe = 'daily' | 'monthly' | 'yearly';

export interface BdtTransactionSplit {
  id: string;
  description: string;
  category: string;
  amount: number; // Always positive BDT amount
}

export interface BdtTransaction {
  id: string;
  transactionId: string;
  date: string; // YYYY-MM-DD
  bank: BdtBankName;
  type: BdtTransactionType;
  amount: number; // Always positive BDT amount
  description: string;
  category: string;
  source: 'imap' | 'manual';
  imapMessageId?: string;
  splits?: BdtTransactionSplit[];
  archived?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type CategoryBudgets = Record<string, number>;

export interface GmailImapSettings {
  email: string;
  appPassword: string;
  autoSyncEnabled: boolean;
}

export interface GmailBankSyncSummary {
  importedCount: number;
  skippedDuplicates: number;
  checkedCount: number;
  ignoredCount: number;
  syncedAt: string;
}

// Local-only device keys — NEVER exported in cadence-backup.json or Google Drive backups
export const GMAIL_IMAP_EMAIL_STORAGE_KEY = 'cadence_gmail_imap_email_v1';
export const GMAIL_IMAP_APP_PASSWORD_STORAGE_KEY = 'cadence_gmail_imap_app_password_v1';

// Syncable preference keys — included in cadence-backup.json
export const GMAIL_IMAP_AUTOSYNC_STORAGE_KEY = 'cadence_gmail_imap_autosync_v1';
export const GMAIL_IMAP_LAST_SYNC_STORAGE_KEY = 'cadence_gmail_imap_last_sync_v1';

// Backup-synced finance keys — included in cadence-backup.json
export const BDT_TRANSACTIONS_STORAGE_KEY = 'cadence_bdt_transactions_v1';
export const BDT_DELETED_IDS_STORAGE_KEY = 'cadence_bdt_deleted_ids_v1';
export const PROCESSED_IMAP_IDS_STORAGE_KEY = 'cadence_processed_imap_ids_v1';
export const CATEGORY_BUDGETS_STORAGE_KEY = 'cadence_category_budgets_v1';
export const CATEGORY_BUDGETS_UPDATED_AT_STORAGE_KEY = 'cadence_category_budgets_updated_at_v1';

export const FINANCE_DATA_UPDATED_EVENT = 'cadence:finance-data-updated';
export const FINANCE_SETTINGS_UPDATED_EVENT = 'cadence:finance-settings-updated';

export const MAX_PROCESSED_IMAP_IDS = 2500;
export const MAX_BDT_TRANSACTIONS = 5000;

export const TRACKED_BANKS: readonly BdtEmailBankName[] = ['Prime Bank', 'UCB', 'DBBL'];

export const ALL_BDT_BANKS: readonly BdtBankName[] = [
  'Prime Bank',
  'UCB',
  'DBBL',
  'Cash / Manual',
];

export const DEFAULT_BUDGET_CATEGORIES: readonly string[] = [
  'Living',
  'Bills',
  'Food',
  'Transport',
  'Shopping',
  'Equipment',
];

export const ALL_BDT_CATEGORIES: readonly string[] = [
  'Living',
  'Bills',
  'Food',
  'Transport',
  'Shopping',
  'Equipment',
  'Health',
  'Family',
  'Savings',
  'Income',
  'Transfer',
  'Other',
];

export const BANK_ACCENT_COLORS: Record<BdtBankName, string> = {
  'Prime Bank': '#2563EB',
  UCB: '#0D9488',
  DBBL: '#7C3AED',
  'Cash / Manual': '#64748B',
};

export const CATEGORY_COLORS: Record<string, string> = {
  Living: '#2563EB',
  Bills: '#D97706',
  Food: '#059669',
  Transport: '#0284C7',
  Shopping: '#7C3AED',
  Equipment: '#DC2626',
  Health: '#0D9488',
  Family: '#EC4899',
  Savings: '#10B981',
  Income: '#22C55E',
  Transfer: '#64748B',
  Other: '#94A3B8',
};

export function notifyFinanceDataUpdated(): void {
  try {
    window.dispatchEvent(new Event(FINANCE_DATA_UPDATED_EVENT));
  } catch {
    // Ignore non-DOM errors
  }
}

export function notifyFinanceSettingsUpdated(): void {
  try {
    window.dispatchEvent(new Event(FINANCE_SETTINGS_UPDATED_EVENT));
  } catch {
    // Ignore non-DOM errors
  }
}

export function formatBdt(amount: number, showDecimals = false): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : abs % 1 !== 0 && abs < 1000 ? 2 : 0,
  });
  return `${sign}৳${formatted}`;
}

export function formatUsd(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function normalizeTransactionId(txId: string): string {
  return String(txId || '')
    .trim()
    .replace(/\s+/g, '')
    .toLowerCase();
}

export function createFinanceId(prefix = 'bdt'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ============================================================================
// LOCAL-ONLY GMAIL IMAP CREDENTIALS (NEVER INCLUDED IN BACKUPS)
// ============================================================================

export function getStoredGmailImapSettings(): GmailImapSettings {
  try {
    return {
      email: (window.localStorage.getItem(GMAIL_IMAP_EMAIL_STORAGE_KEY) || '').trim(),
      appPassword: (window.localStorage.getItem(GMAIL_IMAP_APP_PASSWORD_STORAGE_KEY) || '').trim(),
      autoSyncEnabled: window.localStorage.getItem(GMAIL_IMAP_AUTOSYNC_STORAGE_KEY) === 'true',
    };
  } catch {
    return { email: '', appPassword: '', autoSyncEnabled: false };
  }
}

export function saveStoredGmailImapSettings(
  settings: Partial<GmailImapSettings>,
  options?: { silent?: boolean }
): void {
  try {
    const prevAutoSync = getStoredGmailImapSettings().autoSyncEnabled;
    if (settings.email !== undefined) {
      const cleaned = settings.email.trim();
      if (cleaned) {
        window.localStorage.setItem(GMAIL_IMAP_EMAIL_STORAGE_KEY, cleaned);
      } else {
        window.localStorage.removeItem(GMAIL_IMAP_EMAIL_STORAGE_KEY);
      }
    }
    if (settings.appPassword !== undefined) {
      const cleaned = settings.appPassword.replace(/\s+/g, '').trim();
      if (cleaned) {
        window.localStorage.setItem(GMAIL_IMAP_APP_PASSWORD_STORAGE_KEY, cleaned);
      } else {
        window.localStorage.removeItem(GMAIL_IMAP_APP_PASSWORD_STORAGE_KEY);
      }
    }
    if (settings.autoSyncEnabled !== undefined) {
      window.localStorage.setItem(
        GMAIL_IMAP_AUTOSYNC_STORAGE_KEY,
        settings.autoSyncEnabled ? 'true' : 'false'
      );
      if (!options?.silent && settings.autoSyncEnabled !== prevAutoSync) {
        markAppPreferencesUpdated();
        notifyAiMemoryUpdated();
      }
    }
    notifyFinanceSettingsUpdated();
  } catch {
    // Ignore storage quota errors
  }
}

export function getLastBankEmailSyncAt(): string | null {
  try {
    const val = window.localStorage.getItem(GMAIL_IMAP_LAST_SYNC_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function saveLastBankEmailSyncAt(
  iso: string | null,
  options?: { silent?: boolean }
): void {
  try {
    if (iso && iso.trim()) {
      window.localStorage.setItem(GMAIL_IMAP_LAST_SYNC_STORAGE_KEY, iso.trim());
    } else {
      window.localStorage.removeItem(GMAIL_IMAP_LAST_SYNC_STORAGE_KEY);
    }
    notifyFinanceDataUpdated();
    if (!options?.silent) {
      markAppPreferencesUpdated();
      notifyAiMemoryUpdated();
    }
  } catch {
    // Ignore
  }
}

export function sanitizeBdtDeletedIds(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    const ts = typeof v === 'string' ? v.trim() : '';
    if (key && ts) {
      out[key] = ts;
    }
  }
  return out;
}

export function getStoredBdtDeletedIds(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(BDT_DELETED_IDS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeBdtDeletedIds(JSON.parse(raw) as unknown) || {};
  } catch {
    return {};
  }
}

export function saveStoredBdtDeletedIds(
  deletedIds: Record<string, string>,
  options?: { silent?: boolean }
): void {
  try {
    const sanitized = sanitizeBdtDeletedIds(deletedIds) || {};
    window.localStorage.setItem(BDT_DELETED_IDS_STORAGE_KEY, JSON.stringify(sanitized));
    if (!options?.silent) {
      notifyAiMemoryUpdated();
    }
  } catch {
    // Ignore
  }
}

export function getStoredCategoryBudgetsUpdatedAt(): string {
  try {
    return (window.localStorage.getItem(CATEGORY_BUDGETS_UPDATED_AT_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function saveStoredCategoryBudgetsUpdatedAt(iso: string): void {
  try {
    if (iso.trim()) {
      window.localStorage.setItem(CATEGORY_BUDGETS_UPDATED_AT_STORAGE_KEY, iso.trim());
    }
  } catch {
    // Ignore
  }
}

// ============================================================================
// SYNCABLE FINANCE DATA STORAGE (INCLUDED IN cadence-backup.json)
// ============================================================================

function normalizeDateKey(raw: unknown, fallbackDateHeader?: string): string {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return s;
  }
  const isoPrefix = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoPrefix) return isoPrefix[1];

  const tryParse = (candidate: string): string | null => {
    if (!candidate) return null;
    const d = new Date(candidate);
    if (Number.isNaN(d.getTime())) return null;
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  return tryParse(s) || tryParse(fallbackDateHeader || '') || new Date().toISOString().slice(0, 10);
}

function normalizeBankName(raw: unknown): BdtBankName | null {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'prime bank' || s.includes('prime')) return 'Prime Bank';
  if (s === 'ucb' || s.includes('united commercial')) return 'UCB';
  if (s === 'dbbl' || s.includes('dutch-bangla') || s.includes('dutch bangla')) return 'DBBL';
  if (s === 'cash / manual' || s === 'cash' || s === 'manual') return 'Cash / Manual';
  return null;
}

function normalizeTransactionType(raw: unknown): BdtTransactionType {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'credit' || s === 'credited' || s === 'income' || s === 'deposit') return 'Credit';
  if (s === 'transfer' || s === 'self transfer' || s === 'internal transfer') return 'Transfer';
  return 'Debit';
}

function normalizeCategory(raw: unknown, type: BdtTransactionType): string {
  const s = String(raw || '').trim();
  if (!s) {
    if (type === 'Credit') return 'Income';
    if (type === 'Transfer') return 'Transfer';
    return 'Other';
  }
  const matched = ALL_BDT_CATEGORIES.find((cat) => cat.toLowerCase() === s.toLowerCase());
  return matched || s.slice(0, 40);
}

export function sanitizeBdtTransactionsList(raw: unknown): BdtTransaction[] | null {
  if (!Array.isArray(raw)) return null;
  const out: BdtTransaction[] = [];
  const seenIds = new Set<string>();
  const seenTxIds = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<BdtTransaction>;
    const bank = normalizeBankName(rec.bank);
    if (!bank) continue;
    const amount = Number(rec.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const type = normalizeTransactionType(rec.type);
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : createFinanceId('bdt');
    if (seenIds.has(id)) continue;

    const rawTxId = typeof rec.transactionId === 'string' ? rec.transactionId.trim() : '';
    const normTx = normalizeTransactionId(rawTxId);
    if (normTx && seenTxIds.has(normTx)) continue;

    seenIds.add(id);
    if (normTx) seenTxIds.add(normTx);

    const rawSplits = Array.isArray(rec.splits) ? rec.splits : [];
    const sanitizedSplits: BdtTransactionSplit[] = [];
    const seenSplitIds = new Set<string>();
    for (const sp of rawSplits) {
      if (!sp || typeof sp !== 'object') continue;
      const sRec = sp as Partial<BdtTransactionSplit>;
      const spAmount = Number(sRec.amount);
      if (!Number.isFinite(spAmount) || spAmount <= 0) continue;
      const spId =
        typeof sRec.id === 'string' && sRec.id.trim() ? sRec.id.trim() : createFinanceId('spl');
      if (seenSplitIds.has(spId)) continue;
      seenSplitIds.add(spId);
      sanitizedSplits.push({
        id: spId,
        description: String(sRec.description || '').trim().slice(0, 160) || 'Breakdown item',
        category: normalizeCategory(sRec.category, type),
        amount: Math.round(spAmount * 100) / 100,
      });
    }

    const nowIso = new Date().toISOString();
    const createdAt =
      typeof rec.createdAt === 'string' && rec.createdAt.trim() ? rec.createdAt.trim() : nowIso;
    const updatedAt =
      typeof rec.updatedAt === 'string' && rec.updatedAt.trim() ? rec.updatedAt.trim() : createdAt;
    out.push({
      id,
      transactionId: rawTxId || id,
      date: normalizeDateKey(rec.date),
      bank,
      type,
      amount: Math.round(amount * 100) / 100,
      description: String(rec.description || '').trim().slice(0, 240) || `${bank} ${type}`,
      category: normalizeCategory(rec.category, type),
      source: rec.source === 'imap' ? 'imap' : 'manual',
      ...(typeof rec.imapMessageId === 'string' && rec.imapMessageId.trim()
        ? { imapMessageId: rec.imapMessageId.trim() }
        : {}),
      ...(sanitizedSplits.length > 0 ? { splits: sanitizedSplits } : {}),
      ...(rec.archived ? { archived: true } : {}),
      createdAt,
      updatedAt,
    });
  }

  out.sort((a, b) => {
    const dateDiff = b.date.localeCompare(a.date);
    if (dateDiff !== 0) return dateDiff;
    return b.createdAt.localeCompare(a.createdAt);
  });

  return out.slice(0, MAX_BDT_TRANSACTIONS);
}

export function getStoredBdtTransactions(): BdtTransaction[] {
  try {
    const raw = window.localStorage.getItem(BDT_TRANSACTIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return sanitizeBdtTransactionsList(parsed) || [];
  } catch {
    return [];
  }
}

export function saveStoredBdtTransactions(
  list: BdtTransaction[],
  options?: { silent?: boolean }
): void {
  try {
    const sanitized = sanitizeBdtTransactionsList(list) || [];
    window.localStorage.setItem(BDT_TRANSACTIONS_STORAGE_KEY, JSON.stringify(sanitized));
    notifyFinanceDataUpdated();
    if (!options?.silent) {
      notifyAiMemoryUpdated();
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function sanitizeProcessedImapIds(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const set = new Set<string>();
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      set.add(item.trim());
    }
  }
  const arr = Array.from(set);
  return arr.slice(-MAX_PROCESSED_IMAP_IDS);
}

export function getStoredProcessedImapIds(): string[] {
  try {
    const raw = window.localStorage.getItem(PROCESSED_IMAP_IDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return sanitizeProcessedImapIds(parsed) || [];
  } catch {
    return [];
  }
}

export function saveStoredProcessedImapIds(
  ids: string[],
  options?: { silent?: boolean }
): void {
  try {
    const sanitized = sanitizeProcessedImapIds(ids) || [];
    window.localStorage.setItem(PROCESSED_IMAP_IDS_STORAGE_KEY, JSON.stringify(sanitized));
    if (!options?.silent) {
      notifyAiMemoryUpdated();
    }
  } catch {
    // Ignore
  }
}

export function sanitizeCategoryBudgets(raw: unknown): CategoryBudgets | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: CategoryBudgets = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const cleanKey = key.trim().slice(0, 40);
    const num = Number(val);
    if (cleanKey && Number.isFinite(num) && num >= 0) {
      out[cleanKey] = Math.round(num);
    }
  }
  return out;
}

export function getStoredCategoryBudgets(): CategoryBudgets {
  try {
    const raw = window.localStorage.getItem(CATEGORY_BUDGETS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return sanitizeCategoryBudgets(parsed) || {};
  } catch {
    return {};
  }
}

export function saveStoredCategoryBudgets(
  budgets: CategoryBudgets,
  options?: { silent?: boolean }
): void {
  try {
    const sanitized = sanitizeCategoryBudgets(budgets) || {};
    window.localStorage.setItem(CATEGORY_BUDGETS_STORAGE_KEY, JSON.stringify(sanitized));
    notifyFinanceDataUpdated();
    if (!options?.silent) {
      notifyAiMemoryUpdated();
    }
  } catch {
    // Ignore
  }
}

// ============================================================================
// CRUD HELPERS FOR BDT TRANSACTIONS & BUDGETS
// ============================================================================

export function addManualBdtTransaction(input: {
  date: string;
  bank: BdtBankName;
  type: BdtTransactionType;
  amount: number;
  description: string;
  category: string;
  transactionId?: string;
}): { ok: true; transaction: BdtTransaction } | { ok: false; error: string } {
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: 'Enter a valid positive BDT amount.' };
  }

  const existing = getStoredBdtTransactions();
  const customTxId = (input.transactionId || '').trim();
  if (customTxId) {
    const norm = normalizeTransactionId(customTxId);
    const duplicate = existing.some((tx) => normalizeTransactionId(tx.transactionId) === norm);
    if (duplicate) {
      return {
        ok: false,
        error: `Transaction ID "${customTxId}" already exists in your BDT ledger.`,
      };
    }
  }

  const nowIso = new Date().toISOString();
  const id = createFinanceId('bdt');
  const tx: BdtTransaction = {
    id,
    transactionId: customTxId || `MAN-${Date.now().toString(36).toUpperCase()}`,
    date: normalizeDateKey(input.date),
    bank: input.bank,
    type: input.type,
    amount: Math.round(amount * 100) / 100,
    description: input.description.trim() || `${input.bank} ${input.type}`,
    category: normalizeCategory(input.category, input.type),
    source: 'manual',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  saveStoredBdtTransactions([tx, ...existing]);
  return { ok: true, transaction: tx };
}

export function updateBdtTransactionCategory(id: string, category: string): BdtTransaction[] {
  const existing = getStoredBdtTransactions();
  const nowIso = new Date().toISOString();
  const next = existing.map((tx) =>
    tx.id === id
      ? {
          ...tx,
          category: normalizeCategory(category, tx.type),
          updatedAt: nowIso,
        }
      : tx
  );
  saveStoredBdtTransactions(next);
  return next;
}

export function updateBdtTransactionType(
  id: string,
  type: BdtTransactionType
): BdtTransaction[] {
  const existing = getStoredBdtTransactions();
  const nowIso = new Date().toISOString();
  const next = existing.map((tx) =>
    tx.id === id
      ? {
          ...tx,
          type,
          updatedAt: nowIso,
        }
      : tx
  );
  saveStoredBdtTransactions(next);
  return next;
}

export function updateBdtTransaction(
  id: string,
  patch: Partial<{
    date: string;
    bank: BdtBankName;
    type: BdtTransactionType;
    amount: number;
    description: string;
    category: string;
    transactionId: string;
    archived: boolean;
    splits: BdtTransactionSplit[];
  }>
): BdtTransaction[] {
  const existing = getStoredBdtTransactions();
  const nowIso = new Date().toISOString();
  const next = existing.map((tx) => {
    if (tx.id !== id) return tx;
    const nextType = patch.type ?? tx.type;
    const nextBank = patch.bank ?? tx.bank;
    const nextAmount =
      patch.amount !== undefined && Number.isFinite(Number(patch.amount)) && Number(patch.amount) > 0
        ? Math.round(Number(patch.amount) * 100) / 100
        : tx.amount;
    const nextSplits =
      patch.splits !== undefined
        ? patch.splits
            .filter((sp) => Number.isFinite(Number(sp.amount)) && Number(sp.amount) > 0)
            .map((sp) => ({
              id: sp.id?.trim() || createFinanceId('spl'),
              description: String(sp.description || '').trim().slice(0, 160) || 'Breakdown item',
              category: normalizeCategory(sp.category, nextType),
              amount: Math.round(Number(sp.amount) * 100) / 100,
            }))
        : tx.splits;

    const updated: BdtTransaction = {
      ...tx,
      date: patch.date !== undefined ? normalizeDateKey(patch.date) : tx.date,
      bank: nextBank,
      type: nextType,
      amount: nextAmount,
      description:
        patch.description !== undefined
          ? patch.description.trim().slice(0, 240) || `${nextBank} ${nextType}`
          : tx.description,
      category:
        patch.category !== undefined
          ? normalizeCategory(patch.category, nextType)
          : tx.category,
      transactionId:
        patch.transactionId !== undefined && patch.transactionId.trim()
          ? patch.transactionId.trim()
          : tx.transactionId,
      ...(nextSplits && nextSplits.length > 0 ? { splits: nextSplits } : { splits: undefined }),
      ...(patch.archived !== undefined
        ? patch.archived
          ? { archived: true }
          : { archived: undefined }
        : tx.archived
          ? { archived: true }
          : {}),
      updatedAt: nowIso,
    };
    return updated;
  });
  saveStoredBdtTransactions(next);
  return next;
}

export function toggleBdtTransactionArchived(id: string, archived: boolean): BdtTransaction[] {
  return updateBdtTransaction(id, { archived });
}

export function addBdtTransactionSplit(
  txId: string,
  split: { description: string; category: string; amount: number }
): BdtTransaction[] {
  const amount = Number(split.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return getStoredBdtTransactions();
  }
  const existing = getStoredBdtTransactions();
  const nowIso = new Date().toISOString();
  const next = existing.map((tx) => {
    if (tx.id !== txId) return tx;
    const newSplit: BdtTransactionSplit = {
      id: createFinanceId('spl'),
      description: split.description.trim().slice(0, 160) || 'Expense item',
      category: normalizeCategory(split.category, tx.type),
      amount: Math.round(amount * 100) / 100,
    };
    return {
      ...tx,
      splits: [...(tx.splits || []), newSplit],
      updatedAt: nowIso,
    };
  });
  saveStoredBdtTransactions(next);
  return next;
}

export function updateBdtTransactionSplit(
  txId: string,
  splitId: string,
  patch: Partial<Pick<BdtTransactionSplit, 'description' | 'category' | 'amount'>>
): BdtTransaction[] {
  const existing = getStoredBdtTransactions();
  const nowIso = new Date().toISOString();
  const next = existing.map((tx) => {
    if (tx.id !== txId || !tx.splits?.length) return tx;
    const nextSplits = tx.splits.map((sp) => {
      if (sp.id !== splitId) return sp;
      const nextAmt =
        patch.amount !== undefined && Number.isFinite(Number(patch.amount)) && Number(patch.amount) > 0
          ? Math.round(Number(patch.amount) * 100) / 100
          : sp.amount;
      return {
        ...sp,
        description:
          patch.description !== undefined
            ? patch.description.trim().slice(0, 160) || sp.description
            : sp.description,
        category:
          patch.category !== undefined
            ? normalizeCategory(patch.category, tx.type)
            : sp.category,
        amount: nextAmt,
      };
    });
    return {
      ...tx,
      splits: nextSplits,
      updatedAt: nowIso,
    };
  });
  saveStoredBdtTransactions(next);
  return next;
}

export function deleteBdtTransactionSplit(txId: string, splitId: string): BdtTransaction[] {
  const existing = getStoredBdtTransactions();
  const nowIso = new Date().toISOString();
  const next = existing.map((tx) => {
    if (tx.id !== txId || !tx.splits?.length) return tx;
    const remainingSplits = tx.splits.filter((sp) => sp.id !== splitId);
    const updated: BdtTransaction = {
      ...tx,
      updatedAt: nowIso,
    };
    if (remainingSplits.length > 0) {
      updated.splits = remainingSplits;
    } else {
      delete updated.splits;
    }
    return updated;
  });
  saveStoredBdtTransactions(next);
  return next;
}

export function deleteBdtTransaction(id: string): BdtTransaction[] {
  const existing = getStoredBdtTransactions();
  const target = existing.find((tx) => tx.id === id);
  const next = existing.filter((tx) => tx.id !== id);
  if (target) {
    const nowIso = new Date().toISOString();
    const deletedIds = { ...getStoredBdtDeletedIds(), [target.id]: nowIso };
    const normTxId = normalizeTransactionId(target.transactionId);
    if (normTxId) {
      deletedIds[`tx:${normTxId}`] = nowIso;
    }
    saveStoredBdtDeletedIds(deletedIds, { silent: true });
  }
  saveStoredBdtTransactions(next);
  return next;
}

export function updateCategoryBudget(category: string, monthlyLimitBdt: number): CategoryBudgets {
  const existing = getStoredCategoryBudgets();
  const next = { ...existing };
  const safe = Math.max(0, Math.round(Number(monthlyLimitBdt) || 0));
  if (safe > 0) {
    next[category] = safe;
  } else {
    delete next[category];
  }
  saveStoredCategoryBudgetsUpdatedAt(new Date().toISOString());
  saveStoredCategoryBudgets(next);
  return next;
}

// ============================================================================
// GEMINI BANK EMAIL PARSER + STRICT 3-BANK IMAP SYNC
// ============================================================================

interface GeminiInteractionResponse {
  output_text?: string | null;
  steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
  outputs?: Array<{ type?: string; text?: string }>;
  error?: { message?: string; status?: string };
}

function extractInteractionText(data: GeminiInteractionResponse | null): string {
  if (!data) return '';
  if (Array.isArray(data.steps)) {
    const chunks: string[] = [];
    for (const step of data.steps) {
      if (step.type === 'model_output' && Array.isArray(step.content)) {
        for (const part of step.content) {
          if (part.type === 'text' && typeof part.text === 'string') {
            chunks.push(part.text);
          }
        }
      }
    }
    if (chunks.join('').trim()) return chunks.join('').trim();
  }
  if (Array.isArray(data.outputs)) {
    const chunks = data.outputs
      .filter((p) => (p.type === 'text' || !p.type) && typeof p.text === 'string')
      .map((p) => p.text as string);
    if (chunks.join('').trim()) return chunks.join('').trim();
  }
  if (typeof data.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim();
  }
  return '';
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

const BANK_PARSER_SYSTEM_INSTRUCTION = `You are a strict financial transaction email parser for Bangladeshi personal bank alerts.
Extract structured JSON ONLY for real BDT bank transactions from:
- "Prime Bank"
- "UCB" (United Commercial Bank)
- "DBBL" (Dutch-Bangla Bank)

CRITICAL EXCLUSIONS:
- If the email is from Payoneer, Wise, TransferWise, Elevate Pay, Upwork, Fiverr, PayPal, Stripe, or any non-bank platform, return {"ignore": true}.
- If the email is an OTP, login alert, marketing promo, statement reminder, password reset, or NOT an actual completed transaction with a monetary amount, return {"ignore": true}.

When it IS a real Prime Bank, UCB, or DBBL transaction, return ONLY raw valid JSON (no markdown fences, no commentary) with this exact schema:
{
  "ignore": false,
  "transactionId": "exact bank transaction/reference/TXN/TrxID/Auth code if present, else empty string",
  "date": "YYYY-MM-DD",
  "bank": "Prime Bank" | "UCB" | "DBBL",
  "type": "Credit" | "Debit" | "Transfer",
  "amount": 12500.50,
  "description": "concise clean merchant/counterparty/purpose description (max 90 chars)",
  "category": "Living" | "Bills" | "Food" | "Transport" | "Shopping" | "Equipment" | "Health" | "Family" | "Savings" | "Income" | "Transfer" | "Other"
}

Type rules (IMPORTANT):
- If money entered / was credited / deposited into the bank account -> "Credit".
- If money left / was debited / withdrawn / paid / transferred OUT from the bank account (including bKash, Nagad, Rocket, NPSB, BEFTN, EFT, fund transfers out, ATM, POS, card payments) -> "Debit" (and set category to "Transfer" if it is a fund transfer to bKash/another wallet/account).
- Use "Transfer" only for neutral/outgoing transfers when debit wording is omitted; never classify an outgoing transfer as "Credit".

Category rules:
- Rent, utilities, internet, gas, electricity, phone bill -> "Bills" or "Living"
- Groceries, restaurants, Pathao Food, Foodpanda, dining -> "Food"
- Uber, Pathao, CNG, fuel, ride, ticket -> "Transport"
- Retail, Daraz, clothing, online store -> "Shopping"
- Laptop, monitor, software, gadgets, desk gear -> "Equipment"
- Incoming remittance, salary, client deposit, credit -> "Income"
- Fund transfer to bKash, Nagad, Rocket, or another account (NPSB / EFT / BEFTN) -> "Transfer"`;

interface ParsedBankEmailTx {
  transactionId: string;
  date: string;
  bank: BdtEmailBankName;
  type: BdtTransactionType;
  amount: number;
  description: string;
  category: string;
}

async function callGeminiBankParser(
  email: CadenceGmailBankEmailItem,
  apiKey: string
): Promise<ParsedBankEmailTx | null> {
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  const prompt = [
    `From: ${email.from}`,
    `Subject: ${email.subject}`,
    `Date Header: ${email.date}`,
    `Detected Bank Hint: ${email.bankHint}`,
    '',
    'Email Body:',
    email.text.slice(0, 4000),
  ].join('\n');

  const selectedModel = getStoredGeminiModel();

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      model: selectedModel,
      system_instruction: BANK_PARSER_SYSTEM_INSTRUCTION,
      input: prompt,
      store: false,
    }),
  });

  let data: GeminiInteractionResponse | null = null;
  try {
    data = (await response.json()) as GeminiInteractionResponse;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const msg = data?.error?.message || '';
    const isKeyErr =
      response.status === 401 ||
      response.status === 403 ||
      msg.toLowerCase().includes('api key');
    if (isKeyErr) {
      throw new Error(
        'Your Google AI Studio API Key was rejected while parsing bank emails. Check it in Settings.'
      );
    }
    throw new Error(
      msg || `Gemini API (${selectedModel}) returned HTTP ${response.status} while parsing bank emails.`
    );
  }

  const rawOutput = extractInteractionText(data);

  const parsed = extractJsonObject(rawOutput);
  if (!parsed || parsed.ignore === true) {
    return null;
  }

  const bankRaw = normalizeBankName(parsed.bank || email.bankHint);
  if (bankRaw !== 'Prime Bank' && bankRaw !== 'UCB' && bankRaw !== 'DBBL') {
    return null;
  }

  const amountVal =
    typeof parsed.amount === 'number'
      ? parsed.amount
      : Number(String(parsed.amount || '').replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(amountVal) || amountVal <= 0) {
    return null;
  }

  const type = normalizeTransactionType(parsed.type);
  const date = normalizeDateKey(parsed.date, email.date);
  const description =
    String(parsed.description || email.subject || `${bankRaw} ${type}`)
      .trim()
      .slice(0, 200);
  const category = normalizeCategory(parsed.category, type);

  const rawTxId = String(parsed.transactionId || '').trim();
  const txId =
    rawTxId ||
    `${bankRaw.replace(/\s+/g, '').toUpperCase()}-${date}-${Math.round(amountVal * 100)}-${email.uid}`;

  return {
    transactionId: txId,
    date,
    bank: bankRaw,
    type,
    amount: Math.round(amountVal * 100) / 100,
    description,
    category,
  };
}

let activeSyncPromise: Promise<GmailBankSyncSummary> | null = null;

export async function runGmailBankEmailSync(
  onProgress?: (statusText: string) => void
): Promise<GmailBankSyncSummary> {
  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  const run = async (): Promise<GmailBankSyncSummary> => {
    if (!window.cadenceDesktop?.syncGmailBankEmails) {
      throw new Error(
        'Gmail IMAP Bank Sync requires the Cadence desktop app (Node TLS IMAP bridge).'
      );
    }

    const imapSettings = getStoredGmailImapSettings();
    if (!imapSettings.email || !imapSettings.appPassword) {
      throw new Error(
        'Configure your Gmail Address and 16-Character Gmail App Password in Targets & Backup Settings first.'
      );
    }

    const apiKey = getStoredGeminiApiKey();
    if (!apiKey) {
      throw new Error(
        'Add your Google AI Studio API Key in Targets & Backup Settings so Cadence can extract bank transactions.'
      );
    }

    onProgress?.('Connecting to Gmail IMAP (Prime Bank, UCB, DBBL)...');

    const processedIds = getStoredProcessedImapIds();
    const imapResult = await window.cadenceDesktop.syncGmailBankEmails({
      email: imapSettings.email,
      appPassword: imapSettings.appPassword,
      processedIds,
    });

    if (!imapResult.ok) {
      throw new Error(imapResult.error || 'Failed to connect to Gmail IMAP.');
    }

    const emails = imapResult.emails || [];
    const newlyCheckedIds = imapResult.checkedIds || [];

    const existingTransactions = getStoredBdtTransactions();
    const existingTxIdSet = new Set<string>(
      existingTransactions.map((tx) => normalizeTransactionId(tx.transactionId)).filter(Boolean)
    );

    const addedTransactions: BdtTransaction[] = [];
    let skippedDuplicates = 0;
    let ignoredCount = 0;

    for (let i = 0; i < emails.length; i += 1) {
      const email = emails[i];
      onProgress?.(`Analyzing bank email ${i + 1} of ${emails.length} (${email.bankHint})...`);

      const parsed = await callGeminiBankParser(email, apiKey);
      if (!parsed) {
        ignoredCount += 1;
        continue;
      }

      // Strict case-insensitive Transaction ID deduplication
      const normTxId = normalizeTransactionId(parsed.transactionId);
      if (normTxId && existingTxIdSet.has(normTxId)) {
        skippedDuplicates += 1;
        continue;
      }

      if (normTxId) {
        existingTxIdSet.add(normTxId);
      }

      const nowIso = new Date().toISOString();
      addedTransactions.push({
        id: createFinanceId('bdt'),
        transactionId: parsed.transactionId,
        date: parsed.date,
        bank: parsed.bank,
        type: parsed.type,
        amount: parsed.amount,
        description: parsed.description,
        category: parsed.category,
        source: 'imap',
        imapMessageId: email.messageId,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    // Persist newly checked Gmail UIDs / Message-IDs so old emails are not re-processed
    const mergedProcessedIds = Array.from(new Set([...processedIds, ...newlyCheckedIds])).slice(
      -MAX_PROCESSED_IMAP_IDS
    );

    if (addedTransactions.length > 0) {
      saveStoredProcessedImapIds(mergedProcessedIds, { silent: true });
      saveStoredBdtTransactions([...addedTransactions, ...existingTransactions]);
    } else if (mergedProcessedIds.length !== processedIds.length) {
      saveStoredProcessedImapIds(mergedProcessedIds);
    }

    const syncedAt = new Date().toISOString();
    saveLastBankEmailSyncAt(syncedAt);

    return {
      importedCount: addedTransactions.length,
      skippedDuplicates,
      checkedCount: emails.length,
      ignoredCount,
      syncedAt,
    };
  };

  activeSyncPromise = run().finally(() => {
    activeSyncPromise = null;
  });

  return activeSyncPromise;
}
