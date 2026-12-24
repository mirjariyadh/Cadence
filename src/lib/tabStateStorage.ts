import type {
  CadenceBillingFilter,
  CadenceDatePreset,
  CadenceFilterState,
  CadenceLoggedHoursFilter,
  CadencePriorityFilter,
  CadenceStatusFilter,
} from './filterSystem';

const VALID_DATE_PRESETS = new Set<CadenceDatePreset>([
  'all',
  'today',
  'yesterday',
  'week',
  'month',
  'single',
  'custom',
]);
const VALID_LOGGED_HOURS = new Set<CadenceLoggedHoursFilter>(['all', 'yes', 'no']);
const VALID_BILLING = new Set<CadenceBillingFilter>(['all', 'billable', 'non_billable']);
const VALID_STATUS = new Set<CadenceStatusFilter>([
  'all',
  'todo',
  'in_progress',
  'review',
  'done',
]);
const VALID_PRIORITY = new Set<CadencePriorityFilter>(['all', 'low', 'medium', 'high']);

export function readTabState(key: string): Record<string, unknown> | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function writeTabState(key: string, value: Record<string, unknown>): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function pickEnum<T extends string>(
  raw: unknown,
  allowed: ReadonlySet<T> | readonly T[],
  fallback: T
): T {
  if (typeof raw !== 'string') return fallback;
  const ok = allowed instanceof Set ? allowed.has(raw as T) : (allowed as readonly string[]).includes(raw);
  return ok ? (raw as T) : fallback;
}

export function pickString(raw: unknown, fallback: string, maxLen = 200): string {
  return typeof raw === 'string' ? raw.slice(0, maxLen) : fallback;
}

export function pickBoolean(raw: unknown, fallback: boolean): boolean {
  return typeof raw === 'boolean' ? raw : fallback;
}

export function pickPositiveInt(raw: unknown, fallback: number, max = 10000): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  const n = Math.floor(raw);
  return n >= 1 && n <= max ? n : fallback;
}

export function pickBooleanRecord(
  raw: unknown,
  fallback: Record<string, boolean> = {}
): Record<string, boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  const result: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 500)) {
    if (typeof v === 'boolean') {
      result[k] = v;
    }
  }
  return result;
}

export function pickStringArray<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  fallback: T[]
): T[] {
  if (!Array.isArray(raw)) return fallback;
  const valid = new Set<string>(allowed);
  const filtered = raw.filter((v): v is T => typeof v === 'string' && valid.has(v));
  return filtered.length > 0 ? filtered : fallback;
}

export function pickDateFromIso(raw: unknown, fallback: () => Date): Date {
  if (typeof raw === 'string' && raw) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed;
    }
  }
  return fallback();
}

export function sanitizeCadenceFilterState(
  raw: unknown,
  fallback: CadenceFilterState
): CadenceFilterState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  const obj = raw as Record<string, unknown>;
  return {
    datePreset: pickEnum(obj.datePreset, VALID_DATE_PRESETS, fallback.datePreset),
    singleDate: pickString(obj.singleDate, fallback.singleDate, 32),
    dateFrom: pickString(obj.dateFrom, fallback.dateFrom, 32),
    dateTo: pickString(obj.dateTo, fallback.dateTo, 32),
    loggedHours: pickEnum(obj.loggedHours, VALID_LOGGED_HOURS, fallback.loggedHours),
    billing: pickEnum(obj.billing, VALID_BILLING, fallback.billing),
    status: pickEnum(obj.status, VALID_STATUS, fallback.status),
    priority: pickEnum(obj.priority, VALID_PRIORITY, fallback.priority),
  };
}
