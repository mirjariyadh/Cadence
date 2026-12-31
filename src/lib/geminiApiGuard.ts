const RESPONSE_CACHE_STORAGE_KEY = 'cadence_gemini_response_cache_v1';
const COOLDOWN_STORAGE_KEY = 'cadence_gemini_cooldown_until_v1';
const INTERACTIONS_ONLY_MODELS_KEY = 'cadence_gemini_interactions_only_models_v1';
const WORKING_MODELS_KEY = 'cadence_gemini_working_models_v1';

export const DEFAULT_GEMINI_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const DEFAULT_MODEL_LIST_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_CACHE_ENTRIES = 60;
const SHORT_RATE_LIMIT_COOLDOWN_MS = 60 * 1000; // 60 seconds
const DAILY_RATE_LIMIT_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes

interface CachedEntry<T = unknown> {
  v: T;
  exp: number;
  ts: number;
}

interface CooldownRecord {
  until: number;
  reason: 'daily' | 'minute';
}

const inFlightRequests = new Map<string, Promise<unknown>>();
let memoryCacheMap: Record<string, CachedEntry> | null = null;

function canUseLocalStorage(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.localStorage);
  } catch {
    return false;
  }
}

export function hashApiCacheKey(input: string): string {
  const str = String(input || '');
  let h1 = 0x811c9dc5;
  let h2 = 5381;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 = Math.imul(h2, 33) ^ ch;
  }
  return `${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}_${str.length.toString(16)}`;
}

function readCooldownRecord(): CooldownRecord | null {
  if (!canUseLocalStorage()) return null;
  try {
    const raw = window.localStorage.getItem(COOLDOWN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CooldownRecord>;
    if (typeof parsed.until !== 'number' || !Number.isFinite(parsed.until)) {
      return null;
    }
    if (Date.now() >= parsed.until) {
      window.localStorage.removeItem(COOLDOWN_STORAGE_KEY);
      return null;
    }
    return {
      until: parsed.until,
      reason: parsed.reason === 'daily' ? 'daily' : 'minute',
    };
  } catch {
    return null;
  }
}

function formatRemainingWait(ms: number): string {
  const totalSeconds = Math.max(1, Math.ceil(ms / 1000));
  if (totalSeconds >= 120) {
    return `${Math.ceil(totalSeconds / 60)} min`;
  }
  if (totalSeconds > 60) {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins}m ${secs}s`;
  }
  return `${totalSeconds}s`;
}

export function getGeminiRateLimitCooldownMessage(): string | null {
  const rec = readCooldownRecord();
  if (!rec) return null;
  const remaining = formatRemainingWait(rec.until - Date.now());
  if (rec.reason === 'daily') {
    return `Gemini daily quota limit (RPD) reached. Pausing requests for ~${remaining} to protect your quota.`;
  }
  return `Gemini rate limit active. Wait ~${remaining} before retrying.`;
}

export function recordGeminiRateLimitCooldown(upstreamMessage?: string): string {
  const lower = String(upstreamMessage || '').toLowerCase();
  const isDailyLimit =
    lower.includes('per day') ||
    lower.includes('daily') ||
    lower.includes('rpd') ||
    lower.includes('perday') ||
    lower.includes('requests per day') ||
    lower.includes('generate_requests_per_model_per_day');

  const reason: 'daily' | 'minute' = isDailyLimit ? 'daily' : 'minute';
  const durationMs = isDailyLimit ? DAILY_RATE_LIMIT_COOLDOWN_MS : SHORT_RATE_LIMIT_COOLDOWN_MS;
  const until = Date.now() + durationMs;

  if (canUseLocalStorage()) {
    try {
      const payload: CooldownRecord = { until, reason };
      window.localStorage.setItem(COOLDOWN_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota issues
    }
  }

  const remaining = formatRemainingWait(durationMs);
  if (isDailyLimit) {
    return `Gemini daily request limit (RPD) reached. Requests are paused for ~${remaining} to avoid wasting quota.`;
  }
  return `Gemini API quota or rate limit reached. Pausing requests for ~${remaining} — try again shortly.`;
}

export function clearGeminiRateLimitCooldown(): void {
  if (!canUseLocalStorage()) return;
  try {
    window.localStorage.removeItem(COOLDOWN_STORAGE_KEY);
  } catch {
    // Ignore storage issues
  }
}

function loadCacheMap(): Record<string, CachedEntry> {
  if (memoryCacheMap) return memoryCacheMap;
  if (!canUseLocalStorage()) {
    memoryCacheMap = {};
    return memoryCacheMap;
  }
  try {
    const raw = window.localStorage.getItem(RESPONSE_CACHE_STORAGE_KEY);
    if (!raw) {
      memoryCacheMap = {};
      return memoryCacheMap;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      memoryCacheMap = parsed as Record<string, CachedEntry>;
      return memoryCacheMap;
    }
  } catch {
    // Ignore malformed cache
  }
  memoryCacheMap = {};
  return memoryCacheMap;
}

function persistCacheMap(map: Record<string, CachedEntry>): void {
  const now = Date.now();
  const entries = Object.entries(map).filter(([, entry]) => entry && entry.exp > now);
  entries.sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));

  const trimmed = entries.slice(0, MAX_CACHE_ENTRIES);
  const nextMap: Record<string, CachedEntry> = {};
  for (const [k, v] of trimmed) {
    nextMap[k] = v;
  }
  memoryCacheMap = nextMap;

  if (!canUseLocalStorage()) return;
  try {
    window.localStorage.setItem(RESPONSE_CACHE_STORAGE_KEY, JSON.stringify(nextMap));
  } catch {
    // If localStorage is tight, aggressively shrink to newest 15 entries
    try {
      const compact: Record<string, CachedEntry> = {};
      for (const [k, v] of trimmed.slice(0, 15)) {
        compact[k] = v;
      }
      memoryCacheMap = compact;
      window.localStorage.setItem(RESPONSE_CACHE_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore unrecoverable storage quota error
    }
  }
}

export function getCachedGeminiResponse<T>(key: string): T | null {
  if (!key) return null;
  const map = loadCacheMap();
  const entry = map[key];
  if (!entry) return null;
  if (typeof entry.exp !== 'number' || Date.now() >= entry.exp) {
    delete map[key];
    persistCacheMap(map);
    return null;
  }
  return entry.v as T;
}

export function setCachedGeminiResponse<T>(
  key: string,
  value: T,
  ttlMs: number = DEFAULT_GEMINI_CACHE_TTL_MS
): void {
  if (!key) return;
  const map = loadCacheMap();
  const now = Date.now();
  map[key] = {
    v: value,
    exp: now + Math.max(1000, ttlMs),
    ts: now,
  };
  persistCacheMap(map);
}

export function runWithInFlightDedup<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (!key) return fn();
  const existing = inFlightRequests.get(key);
  if (existing) {
    return existing as Promise<T>;
  }
  const promise = fn().finally(() => {
    if (inFlightRequests.get(key) === promise) {
      inFlightRequests.delete(key);
    }
  });
  inFlightRequests.set(key, promise);
  return promise;
}

function readInteractionsOnlySet(): Set<string> {
  if (!canUseLocalStorage()) return new Set();
  try {
    const raw = window.localStorage.getItem(INTERACTIONS_ONLY_MODELS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((item): item is string => typeof item === 'string' && item.length > 0));
    }
  } catch {
    // Ignore storage issues
  }
  return new Set();
}

export function isModelInteractionsOnly(model: string): boolean {
  const clean = String(model || '').trim().toLowerCase();
  if (!clean) return false;
  return readInteractionsOnlySet().has(clean);
}

export function markModelInteractionsOnly(model: string): void {
  const clean = String(model || '').trim().toLowerCase();
  if (!clean || !canUseLocalStorage()) return;
  try {
    const set = readInteractionsOnlySet();
    if (set.has(clean)) return;
    set.add(clean);
    window.localStorage.setItem(
      INTERACTIONS_ONLY_MODELS_KEY,
      JSON.stringify(Array.from(set).slice(-30))
    );
  } catch {
    // Ignore storage issues
  }
}

export function getPreferredWorkingModel(kind: 'audio' | 'text'): string | null {
  if (!canUseLocalStorage()) return null;
  try {
    const raw = window.localStorage.getItem(WORKING_MODELS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const val = parsed?.[kind];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  } catch {
    // Ignore storage issues
  }
  return null;
}

export function setPreferredWorkingModel(kind: 'audio' | 'text', model: string): void {
  const clean = String(model || '').trim();
  if (!clean || !canUseLocalStorage()) return;
  try {
    const raw = window.localStorage.getItem(WORKING_MODELS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    if (parsed[kind] === clean) return;
    parsed[kind] = clean;
    window.localStorage.setItem(WORKING_MODELS_KEY, JSON.stringify(parsed));
  } catch {
    // Ignore storage issues
  }
}
