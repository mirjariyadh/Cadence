/**
 * Machine-local device preferences (This Device Only).
 * Stored strictly in local browser/Electron localStorage so Workstation PC and Laptop
 * hardware/appearance preferences never overwrite each other during CadenceData/ sync.
 */

export type UiDensity = 'comfortable' | 'compact';

export interface DesktopNotificationPrefs {
  autoTrackSwitch: boolean;
  inboxAgentSummary: boolean;
  lateNightHealth: boolean;
}

export const UI_DENSITY_STORAGE_KEY = 'cadence_ui_density_v1';
export const DRAFTING_GRID_INTENSITY_STORAGE_KEY = 'cadence_drafting_grid_intensity_v1';
export const CREW_STRIP_ENABLED_STORAGE_KEY = 'cadence_crew_strip_enabled_v1';
export const DESKTOP_NOTIFICATIONS_STORAGE_KEY = 'cadence_desktop_notifications_v1';
export const AGENT_AUTO_SCAN_INTERVAL_STORAGE_KEY = 'cadence_agent_auto_scan_interval_min_v1';
export const AGENT_AUTO_SCAN_JITTER_STORAGE_KEY = 'cadence_agent_auto_scan_jitter_sec_v1';
export const COMPACTION_30D_ENABLED_STORAGE_KEY = 'cadence_compaction_30d_enabled_v1';
export const COMPACTION_LAST_RUN_STORAGE_KEY = 'cadence_compaction_last_run_v1';
export const FIRESTORE_AUTO_SYNC_ENABLED_STORAGE_KEY = 'cadence_firestore_auto_sync_enabled_v1';
export const FIRESTORE_PENDING_SYNC_STORAGE_KEY = 'cadence_firestore_pending_sync_v1';
export const DEVICE_PREFS_UPDATED_EVENT = 'cadence:device-prefs-updated';

export const DEFAULT_UI_DENSITY: UiDensity = 'comfortable';
export const DEFAULT_DRAFTING_GRID_INTENSITY = 50; // 0..100 (50 => 0.03 dark / 0.032 light)
export const DEFAULT_CREW_STRIP_ENABLED = true;
export const DEFAULT_AGENT_AUTO_SCAN_INTERVAL_MIN = 7; // 5..10 min
export const DEFAULT_AGENT_AUTO_SCAN_JITTER_SEC = 30; // 0..180 sec (+/- 0s to +/- 3m)
export const DEFAULT_DESKTOP_NOTIFICATION_PREFS: DesktopNotificationPrefs = {
  autoTrackSwitch: true,
  inboxAgentSummary: true,
  lateNightHealth: true,
};

export function clampGridIntensity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_DRAFTING_GRID_INTENSITY;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function clampAgentScanIntervalMinutes(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_AGENT_AUTO_SCAN_INTERVAL_MIN;
  return Math.max(5, Math.min(10, Math.round(value)));
}

export function clampAgentScanJitterSeconds(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_AGENT_AUTO_SCAN_JITTER_SEC;
  return Math.max(0, Math.min(180, Math.round(value)));
}

export function getStoredUiDensity(): UiDensity {
  try {
    const raw = window.localStorage.getItem(UI_DENSITY_STORAGE_KEY);
    if (raw === 'compact' || raw === 'comfortable') return raw;
  } catch {
    // Ignore storage read errors
  }
  return DEFAULT_UI_DENSITY;
}

export function saveStoredUiDensity(density: UiDensity): void {
  try {
    window.localStorage.setItem(UI_DENSITY_STORAGE_KEY, density);
    applyDeviceVisualPrefsToDom(density, getStoredDraftingGridIntensity());
    window.dispatchEvent(new Event(DEVICE_PREFS_UPDATED_EVENT));
  } catch {
    // Ignore storage errors
  }
}

export function getStoredDraftingGridIntensity(): number {
  try {
    const raw = window.localStorage.getItem(DRAFTING_GRID_INTENSITY_STORAGE_KEY);
    if (raw !== null) {
      return clampGridIntensity(Number(raw));
    }
  } catch {
    // Ignore storage read errors
  }
  return DEFAULT_DRAFTING_GRID_INTENSITY;
}

export function saveStoredDraftingGridIntensity(intensity: number): void {
  const safe = clampGridIntensity(intensity);
  try {
    window.localStorage.setItem(DRAFTING_GRID_INTENSITY_STORAGE_KEY, String(safe));
    applyDeviceVisualPrefsToDom(getStoredUiDensity(), safe);
    window.dispatchEvent(new Event(DEVICE_PREFS_UPDATED_EVENT));
  } catch {
    // Ignore storage errors
  }
}

export function getStoredCrewStripEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(CREW_STRIP_ENABLED_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    if (raw === '1' || raw === 'true') return true;
  } catch {
    // Ignore storage read errors
  }
  return DEFAULT_CREW_STRIP_ENABLED;
}

export function applyCrewStripOffsetToDom(enabled: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.style.setProperty('--cadence-bottom-offset', enabled ? '72px' : '32px');
}

export function saveStoredCrewStripEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(CREW_STRIP_ENABLED_STORAGE_KEY, enabled ? '1' : '0');
    applyCrewStripOffsetToDom(enabled);
    window.dispatchEvent(new Event(DEVICE_PREFS_UPDATED_EVENT));
  } catch {
    // Ignore storage errors
  }
}

export function applyDeviceVisualPrefsToDom(
  density: UiDensity,
  gridIntensity: number,
  crewStripEnabled?: boolean
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.density = density;
  const safe = clampGridIntensity(gridIntensity);
  // 0 => 0.000, 50 => 0.030 (dark) / 0.032 (light), 100 => 0.068 (dark) / 0.072 (light)
  const darkOpacity = safe === 0 ? 0 : Math.round((safe / 50) * 0.03 * 1000) / 1000;
  const lightOpacity = safe === 0 ? 0 : Math.round((safe / 50) * 0.032 * 1000) / 1000;
  root.style.setProperty('--cadence-grid-opacity-dark', String(darkOpacity));
  root.style.setProperty('--cadence-grid-opacity-light', String(lightOpacity));
  applyCrewStripOffsetToDom(
    typeof crewStripEnabled === 'boolean' ? crewStripEnabled : getStoredCrewStripEnabled()
  );
}

export function getStoredDesktopNotificationPrefs(): DesktopNotificationPrefs {
  try {
    const raw = window.localStorage.getItem(DESKTOP_NOTIFICATIONS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DESKTOP_NOTIFICATION_PREFS };
    const parsed = JSON.parse(raw) as Partial<DesktopNotificationPrefs>;
    return {
      autoTrackSwitch:
        typeof parsed.autoTrackSwitch === 'boolean'
          ? parsed.autoTrackSwitch
          : DEFAULT_DESKTOP_NOTIFICATION_PREFS.autoTrackSwitch,
      inboxAgentSummary:
        typeof parsed.inboxAgentSummary === 'boolean'
          ? parsed.inboxAgentSummary
          : DEFAULT_DESKTOP_NOTIFICATION_PREFS.inboxAgentSummary,
      lateNightHealth:
        typeof parsed.lateNightHealth === 'boolean'
          ? parsed.lateNightHealth
          : DEFAULT_DESKTOP_NOTIFICATION_PREFS.lateNightHealth,
    };
  } catch {
    return { ...DEFAULT_DESKTOP_NOTIFICATION_PREFS };
  }
}

export function saveStoredDesktopNotificationPrefs(prefs: DesktopNotificationPrefs): void {
  try {
    window.localStorage.setItem(DESKTOP_NOTIFICATIONS_STORAGE_KEY, JSON.stringify(prefs));
    window.dispatchEvent(new Event(DEVICE_PREFS_UPDATED_EVENT));
  } catch {
    // Ignore storage errors
  }
}

export function getStoredAgentAutoScanIntervalMinutes(): number {
  try {
    const raw = window.localStorage.getItem(AGENT_AUTO_SCAN_INTERVAL_STORAGE_KEY);
    if (raw !== null) {
      return clampAgentScanIntervalMinutes(Number(raw));
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_AGENT_AUTO_SCAN_INTERVAL_MIN;
}

export function saveStoredAgentAutoScanIntervalMinutes(minutes: number): void {
  const safe = clampAgentScanIntervalMinutes(minutes);
  try {
    window.localStorage.setItem(AGENT_AUTO_SCAN_INTERVAL_STORAGE_KEY, String(safe));
    window.dispatchEvent(new Event(DEVICE_PREFS_UPDATED_EVENT));
  } catch {
    // Ignore storage errors
  }
}

export function getStoredAgentAutoScanJitterSeconds(): number {
  try {
    const raw = window.localStorage.getItem(AGENT_AUTO_SCAN_JITTER_STORAGE_KEY);
    if (raw !== null) {
      return clampAgentScanJitterSeconds(Number(raw));
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_AGENT_AUTO_SCAN_JITTER_SEC;
}

export function saveStoredAgentAutoScanJitterSeconds(seconds: number): void {
  const safe = clampAgentScanJitterSeconds(seconds);
  try {
    window.localStorage.setItem(AGENT_AUTO_SCAN_JITTER_STORAGE_KEY, String(safe));
    window.dispatchEvent(new Event(DEVICE_PREFS_UPDATED_EVENT));
  } catch {
    // Ignore storage errors
  }
}

export function getStoredCompaction30dEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(COMPACTION_30D_ENABLED_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    if (raw === '1' || raw === 'true') return true;
  } catch {
    // Ignore storage errors
  }
  return true;
}

export function saveStoredCompaction30dEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(COMPACTION_30D_ENABLED_STORAGE_KEY, enabled ? '1' : '0');
    window.dispatchEvent(new Event(DEVICE_PREFS_UPDATED_EVENT));
  } catch {
    // Ignore storage errors
  }
}

export function getStoredLastCompactionAt(): string | null {
  try {
    return window.localStorage.getItem(COMPACTION_LAST_RUN_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

export function saveStoredLastCompactionAt(iso: string): void {
  try {
    window.localStorage.setItem(COMPACTION_LAST_RUN_STORAGE_KEY, iso);
    window.dispatchEvent(new Event(DEVICE_PREFS_UPDATED_EVENT));
  } catch {
    // Ignore storage errors
  }
}

export function getStoredFirestoreAutoSyncEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(FIRESTORE_AUTO_SYNC_ENABLED_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    if (raw === '1' || raw === 'true') return true;
  } catch {
    // Ignore storage errors
  }
  return true; // Default ON for event-driven cloud sync when signed in
}

export function saveStoredFirestoreAutoSyncEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(FIRESTORE_AUTO_SYNC_ENABLED_STORAGE_KEY, enabled ? '1' : '0');
    window.dispatchEvent(new Event(DEVICE_PREFS_UPDATED_EVENT));
  } catch {
    // Ignore storage errors
  }
}

export function getStoredFirestorePendingSync(): boolean {
  try {
    return window.localStorage.getItem(FIRESTORE_PENDING_SYNC_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveStoredFirestorePendingSync(pending: boolean): void {
  try {
    if (pending) {
      window.localStorage.setItem(FIRESTORE_PENDING_SYNC_STORAGE_KEY, '1');
    } else {
      window.localStorage.removeItem(FIRESTORE_PENDING_SYNC_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export const ACTIVE_TIMER_HEARTBEAT_STORAGE_KEY = 'cadence_active_timer_heartbeat_v1';

export function getStoredActiveTimerHeartbeatMs(): number | null {
  try {
    const raw = window.localStorage.getItem(ACTIVE_TIMER_HEARTBEAT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function saveStoredActiveTimerHeartbeatMs(timestampMs: number): void {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return;
  try {
    window.localStorage.setItem(ACTIVE_TIMER_HEARTBEAT_STORAGE_KEY, String(Math.round(timestampMs)));
  } catch {
    // Ignore storage errors
  }
}

export function clearStoredActiveTimerHeartbeat(): void {
  try {
    window.localStorage.removeItem(ACTIVE_TIMER_HEARTBEAT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function resetDeviceUiPreferences(): void {
  saveStoredUiDensity(DEFAULT_UI_DENSITY);
  saveStoredDraftingGridIntensity(DEFAULT_DRAFTING_GRID_INTENSITY);
  saveStoredCrewStripEnabled(DEFAULT_CREW_STRIP_ENABLED);
  saveStoredDesktopNotificationPrefs({ ...DEFAULT_DESKTOP_NOTIFICATION_PREFS });
}
