import type { CadenceDesktopPowerTelemetry } from '../types/desktop';
import type { DailyEnergyLog } from '../types/models';
import { toDateKey } from './formatters';
import { notifyAiMemoryUpdated } from './geminiEmailService';

export const DAILY_ENERGY_LOGS_STORAGE_KEY = 'cadence_daily_energy_logs_v1';
export const WEB_DEVICE_ID_STORAGE_KEY = 'cadence_web_device_id_v1';
export const LAST_JSON_PULL_UPDATED_AT_KEY = 'cadence_last_json_pull_updated_at_v1';
export const LAST_DRIVE_PULL_UPDATED_AT_KEY = 'cadence_last_drive_pull_updated_at_v1';
export const ENERGY_DATA_UPDATED_EVENT = 'cadence:energy-data-updated';
export const MAX_DAILY_ENERGY_LOGS = 1460; // ~2 years across 2 devices

export const DEFAULT_DESKTOP_IDLE_WATTS = 65;
export const DEFAULT_DESKTOP_MAX_WATTS = 220;
export const DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH = 10;

let lastBackupNotifyAtMs = 0;
let accumulatedDeltaSinceNotifyKwh = 0;

export function getCurrentDeviceId(): string {
  try {
    const desktopId = window.cadenceDesktop?.deviceId;
    if (typeof desktopId === 'string' && desktopId.trim()) {
      return desktopId.trim().slice(0, 80);
    }
    const existing = window.localStorage.getItem(WEB_DEVICE_ID_STORAGE_KEY);
    if (existing && existing.trim()) {
      return existing.trim().slice(0, 80);
    }
    const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
    const generated = `WEB-${rand}`;
    window.localStorage.setItem(WEB_DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return 'cadence-device';
  }
}

export function makeEnergyLogKey(dateKey: string, deviceId: string): string {
  return `${dateKey}::${deviceId}`;
}

export function notifyEnergyDataUpdated(): void {
  try {
    window.dispatchEvent(new Event(ENERGY_DATA_UPDATED_EVENT));
  } catch {
    // Ignore non-DOM environments
  }
}

export function getLastPulledBackupUpdatedAt(target: 'json' | 'drive'): string {
  try {
    const key =
      target === 'drive' ? LAST_DRIVE_PULL_UPDATED_AT_KEY : LAST_JSON_PULL_UPDATED_AT_KEY;
    return (window.localStorage.getItem(key) || '').trim();
  } catch {
    return '';
  }
}

export function setLastPulledBackupUpdatedAt(target: 'json' | 'drive', iso: string): void {
  try {
    const trimmed = String(iso || '').trim();
    if (!trimmed) return;
    const key =
      target === 'drive' ? LAST_DRIVE_PULL_UPDATED_AT_KEY : LAST_JSON_PULL_UPDATED_AT_KEY;
    window.localStorage.setItem(key, trimmed);
  } catch {
    // Ignore storage errors
  }
}

export function sanitizeDailyEnergyLogs(raw: unknown): DailyEnergyLog[] | null {
  if (!Array.isArray(raw)) return null;
  const byKey = new Map<string, DailyEnergyLog>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<DailyEnergyLog>;
    const dateKey = typeof rec.dateKey === 'string' ? rec.dateKey.trim() : '';
    const deviceId = typeof rec.deviceId === 'string' ? rec.deviceId.trim().slice(0, 80) : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !deviceId) continue;

    const kwh = Math.max(0, Math.round((Number(rec.kwh) || 0) * 100000) / 100000);
    const activeSeconds = Math.max(0, Math.round(Number(rec.activeSeconds) || 0));
    const avgWatts = Math.max(0, Math.round((Number(rec.avgWatts) || 0) * 10) / 10);
    const peakWatts = Math.max(avgWatts, Math.round((Number(rec.peakWatts) || 0) * 10) / 10);
    const lastWatts = Math.max(0, Math.round((Number(rec.lastWatts) || 0) * 10) / 10);
    const deviceType: 'laptop' | 'desktop' = rec.deviceType === 'laptop' ? 'laptop' : 'desktop';
    const lastSourceLabel =
      typeof rec.lastSourceLabel === 'string' && rec.lastSourceLabel.trim()
        ? rec.lastSourceLabel.trim().slice(0, 40)
        : deviceType === 'laptop'
          ? 'Battery Draw'
          : 'PC Est.';
    const updatedAt =
      typeof rec.updatedAt === 'string' && rec.updatedAt.trim()
        ? rec.updatedAt.trim()
        : new Date().toISOString();

    const key = makeEnergyLogKey(dateKey, deviceId);
    const clean: DailyEnergyLog = {
      id: key,
      dateKey,
      deviceId,
      deviceType,
      kwh,
      activeSeconds,
      avgWatts,
      peakWatts,
      lastWatts,
      lastSourceLabel,
      updatedAt,
    };

    const existing = byKey.get(key);
    if (!existing || clean.kwh > existing.kwh || clean.updatedAt > existing.updatedAt) {
      byKey.set(key, clean);
    }
  }

  return Array.from(byKey.values())
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || a.deviceId.localeCompare(b.deviceId))
    .slice(0, MAX_DAILY_ENERGY_LOGS);
}

export function getStoredDailyEnergyLogs(): DailyEnergyLog[] {
  try {
    const raw = window.localStorage.getItem(DAILY_ENERGY_LOGS_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeDailyEnergyLogs(JSON.parse(raw) as unknown) || [];
  } catch {
    return [];
  }
}

export function saveStoredDailyEnergyLogs(
  logs: DailyEnergyLog[],
  options?: { silent?: boolean }
): void {
  try {
    const sanitized = sanitizeDailyEnergyLogs(logs) || [];
    window.localStorage.setItem(DAILY_ENERGY_LOGS_STORAGE_KEY, JSON.stringify(sanitized));
    notifyEnergyDataUpdated();
    if (!options?.silent) {
      const latestMonth = sanitized[0]?.dateKey?.slice(0, 7);
      notifyAiMemoryUpdated('monthly', latestMonth);
    }
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Merges daily energy logs from two devices keyed uniquely by `dateKey + deviceId`.
 * Desktop PC and Laptop logs on the same date have distinct keys so they never overwrite each other.
 * For matching `(dateKey, deviceId)` keys, keeps the higher monotonic kWh / activeSeconds and newest metadata.
 */
export function mergeDailyEnergyLogs(
  local: DailyEnergyLog[],
  remote: DailyEnergyLog[]
): { merged: DailyEnergyLog[]; pulledChanges: number } {
  const localMap = new Map(local.map((item) => [makeEnergyLogKey(item.dateKey, item.deviceId), item]));
  const remoteMap = new Map(
    remote.map((item) => [makeEnergyLogKey(item.dateKey, item.deviceId), item])
  );
  const allKeys = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);
  const merged: DailyEnergyLog[] = [];
  let pulledChanges = 0;

  for (const key of allKeys) {
    const loc = localMap.get(key);
    const rem = remoteMap.get(key);
    if (loc && !rem) {
      merged.push(loc);
    } else if (!loc && rem) {
      merged.push(rem);
      pulledChanges += 1;
    } else if (loc && rem) {
      const remoteNewer = rem.updatedAt > loc.updatedAt;
      const bestKwh = Math.max(loc.kwh, rem.kwh);
      const bestActiveSecs = Math.max(loc.activeSeconds, rem.activeSeconds);
      const bestPeak = Math.max(loc.peakWatts, rem.peakWatts);
      const winner = remoteNewer ? rem : loc;
      const computedAvg =
        bestActiveSecs > 0
          ? Math.round(((bestKwh * 3_600_000) / bestActiveSecs) * 10) / 10
          : winner.avgWatts;

      const combined: DailyEnergyLog = {
        ...winner,
        id: key,
        kwh: Math.round(bestKwh * 100000) / 100000,
        activeSeconds: bestActiveSecs,
        peakWatts: Math.round(bestPeak * 10) / 10,
        avgWatts: computedAvg,
      };
      if (
        combined.kwh !== loc.kwh ||
        combined.activeSeconds !== loc.activeSeconds ||
        combined.updatedAt !== loc.updatedAt
      ) {
        pulledChanges += 1;
      }
      merged.push(combined);
    }
  }

  merged.sort((a, b) => b.dateKey.localeCompare(a.dateKey) || a.deviceId.localeCompare(b.deviceId));
  return {
    merged: merged.slice(0, MAX_DAILY_ENERGY_LOGS),
    pulledChanges,
  };
}

/**
 * Records a 5-second power telemetry reading into today's `(dateKey, deviceId)` energy log.
 * Accumulates kWh safely without triggering noisy disk writes on every 5-second tick.
 */
export function recordPowerTelemetrySample(sample: CadenceDesktopPowerTelemetry): DailyEnergyLog | null {
  if (!sample || !Number.isFinite(sample.watts) || sample.watts <= 0) return null;

  const deviceId = (sample.deviceId || getCurrentDeviceId()).trim().slice(0, 80);
  const dateKey = toDateKey(new Date(sample.timestampMs || Date.now()));
  const key = makeEnergyLogKey(dateKey, deviceId);
  const intervalSeconds = Math.max(0, Math.min(30, Math.round(Number(sample.intervalSeconds) || 0)));
  const deltaKwh = intervalSeconds > 0 ? (sample.watts * intervalSeconds) / 3_600_000 : 0;
  const nowIso = new Date(sample.timestampMs || Date.now()).toISOString();

  const existingLogs = getStoredDailyEnergyLogs();
  const prev = existingLogs.find((item) => makeEnergyLogKey(item.dateKey, item.deviceId) === key);

  const nextKwh = Math.round(((prev?.kwh || 0) + deltaKwh) * 100000) / 100000;
  const nextActiveSecs = (prev?.activeSeconds || 0) + intervalSeconds;
  const nextPeak = Math.max(prev?.peakWatts || 0, sample.watts);
  const nextAvg =
    nextActiveSecs > 0
      ? Math.round(((nextKwh * 3_600_000) / nextActiveSecs) * 10) / 10
      : Math.round(sample.watts * 10) / 10;

  const updated: DailyEnergyLog = {
    id: key,
    dateKey,
    deviceId,
    deviceType: sample.deviceType === 'laptop' ? 'laptop' : 'desktop',
    kwh: nextKwh,
    activeSeconds: nextActiveSecs,
    avgWatts: nextAvg,
    peakWatts: Math.round(nextPeak * 10) / 10,
    lastWatts: Math.round(sample.watts * 10) / 10,
    lastSourceLabel: sample.label || (sample.deviceType === 'laptop' ? 'Battery Draw' : 'PC Est.'),
    updatedAt: nowIso,
  };

  const nextList = [
    updated,
    ...existingLogs.filter((item) => makeEnergyLogKey(item.dateKey, item.deviceId) !== key),
  ];

  // Persist silently for fast UI updates, and notify Auto Sync JSON periodically (~60s or >=0.005 kWh)
  const nowMs = Date.now();
  accumulatedDeltaSinceNotifyKwh += deltaKwh;
  const shouldNotifyBackup =
    !prev ||
    accumulatedDeltaSinceNotifyKwh >= 0.005 ||
    nowMs - lastBackupNotifyAtMs >= 60_000;

  saveStoredDailyEnergyLogs(nextList, { silent: !shouldNotifyBackup });
  if (shouldNotifyBackup) {
    lastBackupNotifyAtMs = nowMs;
    accumulatedDeltaSinceNotifyKwh = 0;
  }

  return updated;
}

export interface DeviceEnergyAggregate {
  deviceId: string;
  deviceType: 'laptop' | 'desktop';
  kwh: number;
  activeSeconds: number;
  avgWatts: number;
  peakWatts: number;
  lastSourceLabel: string;
  sharePercent: number;
  costBdt: number;
}

export interface PeriodEnergySummary {
  totalKwh: number;
  totalActiveSeconds: number;
  totalCostBdt: number;
  deviceCount: number;
  byDevice: DeviceEnergyAggregate[];
  byDate: Array<{ dateKey: string; kwh: number; costBdt: number }>;
}

export function summarizeEnergyForPeriod(
  logs: DailyEnergyLog[],
  periodPrefix: string,
  rateBdtPerKwh: number = DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH
): PeriodEnergySummary {
  const safeRate = Number.isFinite(rateBdtPerKwh) && rateBdtPerKwh >= 0 ? rateBdtPerKwh : DEFAULT_ELECTRICITY_RATE_BDT_PER_KWH;
  const matched = logs.filter((log) => log.dateKey.startsWith(periodPrefix));

  const deviceMap = new Map<
    string,
    {
      deviceId: string;
      deviceType: 'laptop' | 'desktop';
      kwh: number;
      activeSeconds: number;
      peakWatts: number;
      lastSourceLabel: string;
      latestUpdatedAt: string;
    }
  >();
  const dateMap = new Map<string, number>();

  let totalKwh = 0;
  let totalActiveSeconds = 0;

  for (const log of matched) {
    totalKwh += log.kwh;
    totalActiveSeconds += log.activeSeconds;
    dateMap.set(log.dateKey, (dateMap.get(log.dateKey) || 0) + log.kwh);

    const existing = deviceMap.get(log.deviceId);
    if (existing) {
      existing.kwh += log.kwh;
      existing.activeSeconds += log.activeSeconds;
      existing.peakWatts = Math.max(existing.peakWatts, log.peakWatts);
      if (log.updatedAt >= existing.latestUpdatedAt) {
        existing.deviceType = log.deviceType;
        existing.lastSourceLabel = log.lastSourceLabel;
        existing.latestUpdatedAt = log.updatedAt;
      }
    } else {
      deviceMap.set(log.deviceId, {
        deviceId: log.deviceId,
        deviceType: log.deviceType,
        kwh: log.kwh,
        activeSeconds: log.activeSeconds,
        peakWatts: log.peakWatts,
        lastSourceLabel: log.lastSourceLabel,
        latestUpdatedAt: log.updatedAt,
      });
    }
  }

  const byDevice: DeviceEnergyAggregate[] = Array.from(deviceMap.values())
    .map((d) => {
      const avgWatts =
        d.activeSeconds > 0 ? Math.round(((d.kwh * 3_600_000) / d.activeSeconds) * 10) / 10 : 0;
      const kwhRounded = Math.round(d.kwh * 1000) / 1000;
      return {
        deviceId: d.deviceId,
        deviceType: d.deviceType,
        kwh: kwhRounded,
        activeSeconds: d.activeSeconds,
        avgWatts,
        peakWatts: Math.round(d.peakWatts * 10) / 10,
        lastSourceLabel: d.lastSourceLabel,
        sharePercent: totalKwh > 0 ? Math.round((d.kwh / totalKwh) * 100) : 0,
        costBdt: Math.round(d.kwh * safeRate * 100) / 100,
      };
    })
    .sort((a, b) => b.kwh - a.kwh || a.deviceId.localeCompare(b.deviceId));

  const byDate = Array.from(dateMap.entries())
    .map(([dateKey, kwh]) => ({
      dateKey,
      kwh: Math.round(kwh * 1000) / 1000,
      costBdt: Math.round(kwh * safeRate * 100) / 100,
    }))
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));

  return {
    totalKwh: Math.round(totalKwh * 1000) / 1000,
    totalActiveSeconds,
    totalCostBdt: Math.round(totalKwh * safeRate * 100) / 100,
    deviceCount: byDevice.length,
    byDevice,
    byDate,
  };
}

export function formatKwh(kwh: number, decimals = 2): string {
  const safe = Number.isFinite(kwh) ? Math.max(0, kwh) : 0;
  if (safe > 0 && safe < 0.01 && decimals <= 2) {
    return `${safe.toFixed(3)} kWh`;
  }
  return `${safe.toFixed(decimals)} kWh`;
}
