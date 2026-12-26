import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Home,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  buildDayNightTrackGradient,
  computeBestMeetingWindow,
  DEFAULT_COMPARE_ZONES,
  formatMinutesAsClock,
  formatOffsetDiffLabel,
  formatReadableDatePill,
  getZoneLocalSnapshot,
  localDateTimeToUtcMs,
  parseCustomUtcOffsetZone,
  parseTimeJumpInput,
  sanitizeTimeZoneEntries,
  TIME_ZONE_CATALOG,
  type TimeZoneCatalogItem,
  type TimeZoneEntry,
} from '../lib/timeZoneData';
import { pickBoolean, pickEnum, pickString, readTabState, writeTabState } from '../lib/tabStateStorage';

const TIMEZONE_STORAGE_KEY = 'cadence_timezone_compare_state_v1';
const VALID_SNAP_INTERVALS = ['15', '30', '60'] as const;
type SnapIntervalStr = (typeof VALID_SNAP_INTERVALS)[number];

const RULER_HOURS = [0, 3, 6, 9, 12, 15, 18, 21] as const;
const HOURLY_TICKS = Array.from({ length: 24 }, (_, i) => i);

const WORK_HOUR_OPTIONS = Array.from({ length: 24 }, (_, i) => i);

function formatCompactHourOption(hour: number, use24Hour: boolean): string {
  return formatMinutesAsClock(hour * 60, use24Hour, true);
}

function buildGoogleCalendarUrl(
  startUtcMs: number,
  endUtcMs: number,
  title: string,
  details: string
): string {
  const fmt = (ms: number) =>
    new Date(ms)
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}Z$/, 'Z');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    dates: `${fmt(startUtcMs)}/${fmt(endUtcMs)}`,
    details,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function TimeZoneCompareView() {
  const { clients } = useWorkspace();

  const saved = useMemo(() => readTabState(TIMEZONE_STORAGE_KEY), []);

  const [zones, setZones] = useState<TimeZoneEntry[]>(() => {
    return sanitizeTimeZoneEntries(saved?.zones) ?? DEFAULT_COMPARE_ZONES;
  });
  const [use24Hour, setUse24Hour] = useState<boolean>(() =>
    pickBoolean(saved?.use24Hour, false)
  );
  const [snapIntervalStr, setSnapIntervalStr] = useState<SnapIntervalStr>(() =>
    pickEnum(saved?.snapInterval, VALID_SNAP_INTERVALS, '15')
  );
  const [showBestBanner, setShowBestBanner] = useState<boolean>(() =>
    pickBoolean(saved?.showBestBanner, true)
  );
  const [isLiveNow, setIsLiveNow] = useState<boolean>(() =>
    pickBoolean(saved?.isLiveNow, false)
  );
  const [referenceUtcMs, setReferenceUtcMs] = useState<number>(() => {
    const wasLive = pickBoolean(saved?.isLiveNow, false);
    if (!wasLive && typeof saved?.referenceUtcMs === 'number' && Number.isFinite(saved.referenceUtcMs)) {
      return saved.referenceUtcMs;
    }
    // Snap initial non-live view to current rounded 15 minutes for clean readability
    const now = Date.now();
    return Math.round(now / (15 * 60_000)) * (15 * 60_000);
  });

  // UI interactive state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [planMenuOpen, setPlanMenuOpen] = useState(false);
  const [copiedFeedback, setCopiedFeedback] = useState<string | null>(null);
  const [draggingZoneId, setDraggingZoneId] = useState<string | null>(null);

  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const planMenuRef = useRef<HTMLDivElement | null>(null);
  const dateInputRef = useRef<HTMLInputElement | null>(null);
  const trackRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const copyTimerRef = useRef<number | null>(null);

  const snapMinutes = Number(snapIntervalStr);
  const homeZone = zones[0] || DEFAULT_COMPARE_ZONES[0];

  // Remember settings across tab switches & reloads
  useEffect(() => {
    writeTabState(TIMEZONE_STORAGE_KEY, {
      zones,
      use24Hour,
      snapInterval: snapIntervalStr,
      showBestBanner,
      isLiveNow,
      referenceUtcMs,
    });
  }, [zones, use24Hour, snapIntervalStr, showBestBanner, isLiveNow, referenceUtcMs]);

  // Tick every 30s only when pinned to live "Now"
  useEffect(() => {
    if (!isLiveNow) return;
    const id = window.setInterval(() => {
      setReferenceUtcMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(id);
  }, [isLiveNow]);

  // Close popovers on outside click / Escape
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchContainerRef.current && !searchContainerRef.current.contains(target)) {
        setSearchOpen(false);
      }
      if (moreMenuRef.current && !moreMenuRef.current.contains(target)) {
        setMoreMenuOpen(false);
      }
      if (planMenuRef.current && !planMenuRef.current.contains(target)) {
        setPlanMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setMoreMenuOpen(false);
        setPlanMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const flashCopied = useCallback((label: string) => {
    setCopiedFeedback(label);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedFeedback(null);
      copyTimerRef.current = null;
    }, 2400);
  }, []);

  const copyText = useCallback(
    async (text: string, label: string) => {
      try {
        await navigator.clipboard.writeText(text);
        flashCopied(label);
      } catch {
        // Fallback for restricted clipboard contexts
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand('copy');
          flashCopied(label);
        } finally {
          document.body.removeChild(ta);
        }
      }
    },
    [flashCopied]
  );

  // Snapshots for every active zone at the shared UTC instant
  const zoneSnapshots = useMemo(() => {
    return zones.map((zone) => ({
      zone,
      snap: getZoneLocalSnapshot(referenceUtcMs, zone.timeZone, zone.abbrOverride),
    }));
  }, [zones, referenceUtcMs]);

  const homeSnapshot = zoneSnapshots[0]?.snap || getZoneLocalSnapshot(referenceUtcMs, homeZone.timeZone);

  // Best overlap / fairest compromise window for the selected home date
  const bestWindow = useMemo(() => {
    if (zones.length < 2) return null;
    return computeBestMeetingWindow(zones, homeSnapshot.dateKey, use24Hour, 60);
  }, [zones, homeSnapshot.dateKey, use24Hour]);

  // Client quick-add entries for active clients that have a configured timeZone
  const clientCatalogItems = useMemo<TimeZoneCatalogItem[]>(() => {
    return clients
      .filter((c) => !c.archived && Boolean(c.timeZone?.trim()))
      .map((c) => ({
        id: `client_${c.id}`,
        label: c.name,
        subtitle: `Client · ${c.timeZone}`,
        timeZone: c.timeZone!.trim(),
        flag: '👤',
        keywords: ['client', c.name.toLowerCase(), c.timeZone!.toLowerCase()],
      }));
  }, [clients]);

  // Parsed time jump expression if user types "3pm", "9:30 am", "14:00", etc.
  const parsedJumpMinutes = useMemo(() => parseTimeJumpInput(searchQuery), [searchQuery]);

  // Filtered search results (clients + catalog + custom UTC offset)
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const existingIds = new Set(zones.map((z) => z.id));
    const customUtc = q ? parseCustomUtcOffsetZone(q) : null;

    const matchItem = (item: TimeZoneCatalogItem) => {
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.timeZone.toLowerCase().includes(q) ||
        (item.abbrOverride && item.abbrOverride.toLowerCase().includes(q)) ||
        item.keywords.some((kw) => kw.includes(q))
      );
    };

    const matchingClients = clientCatalogItems.filter(
      (c) => !existingIds.has(c.id) && matchItem(c)
    );
    const matchingCities = TIME_ZONE_CATALOG.filter(
      (item) => !existingIds.has(item.id) && matchItem(item)
    ).slice(0, q ? 12 : 10);

    return {
      customUtc: customUtc && !existingIds.has(customUtc.id) ? customUtc : null,
      clients: matchingClients,
      cities: matchingCities,
    };
  }, [searchQuery, zones, clientCatalogItems]);

  const handleJumpToHomeMinutes = useCallback(
    (minutesOfDay: number) => {
      const clamped = Math.max(0, Math.min(1439, Math.round(minutesOfDay)));
      const h = Math.floor(clamped / 60);
      const m = clamped % 60;
      const nextUtc = localDateTimeToUtcMs(homeSnapshot.dateKey, h, m, homeZone.timeZone);
      setIsLiveNow(false);
      setReferenceUtcMs(nextUtc);
      setSearchQuery('');
      setSearchOpen(false);
    },
    [homeSnapshot.dateKey, homeZone.timeZone]
  );

  const handleAddZone = useCallback((item: TimeZoneCatalogItem) => {
    setZones((prev) => {
      if (prev.some((z) => z.id === item.id) || prev.length >= 10) return prev;
      return [
        ...prev,
        {
          id: item.id,
          label: item.label,
          subtitle: item.subtitle,
          timeZone: item.timeZone,
          ...(item.abbrOverride ? { abbrOverride: item.abbrOverride } : {}),
          ...(item.flag ? { flag: item.flag } : {}),
          workStartHour: 9,
          workEndHour: 18,
          ...(item.id.startsWith('client_')
            ? { isClient: true, clientId: item.id.slice('client_'.length) }
            : {}),
        },
      ];
    });
    setSearchQuery('');
    setSearchOpen(false);
  }, []);

  const handleRemoveZone = useCallback((id: string) => {
    setZones((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((z) => z.id !== id);
    });
  }, []);

  const handleMoveZone = useCallback((index: number, delta: -1 | 1) => {
    setZones((prev) => {
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(nextIndex, 0, moved);
      return copy;
    });
  }, []);

  const handleSetAsHome = useCallback((id: string) => {
    setZones((prev) => {
      const idx = prev.findIndex((z) => z.id === id);
      if (idx <= 0) return prev;
      const copy = [...prev];
      const [target] = copy.splice(idx, 1);
      copy.unshift(target);
      return copy;
    });
  }, []);

  const handleUpdateWorkHours = useCallback(
    (id: string, field: 'workStartHour' | 'workEndHour', value: number) => {
      setZones((prev) =>
        prev.map((z) => {
          if (z.id !== id) return z;
          if (field === 'workStartHour') {
            const ws = Math.max(0, Math.min(22, value));
            return { ...z, workStartHour: ws, workEndHour: Math.max(ws + 1, z.workEndHour) };
          }
          const we = Math.max(z.workStartHour + 1, Math.min(24, value));
          return { ...z, workEndHour: we };
        })
      );
    },
    []
  );

  const handleSnapToNow = useCallback(() => {
    setIsLiveNow(true);
    setReferenceUtcMs(Date.now());
  }, []);

  const handleDateChange = useCallback(
    (newDateKey: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(newDateKey)) return;
      const nextUtc = localDateTimeToUtcMs(
        newDateKey,
        homeSnapshot.hour,
        homeSnapshot.minute,
        homeZone.timeZone
      );
      setIsLiveNow(false);
      setReferenceUtcMs(nextUtc);
    },
    [homeSnapshot.hour, homeSnapshot.minute, homeZone.timeZone]
  );

  const applyZoneLocalMinutes = useCallback(
    (zone: TimeZoneEntry, targetMinutesRaw: number) => {
      const maxMin = 1440 - snapMinutes;
      const snapped = Math.round(targetMinutesRaw / snapMinutes) * snapMinutes;
      const clamped = Math.max(0, Math.min(maxMin, snapped));
      const currentSnap = getZoneLocalSnapshot(referenceUtcMs, zone.timeZone, zone.abbrOverride);
      const deltaMin = clamped - currentSnap.minutesOfDay;
      if (deltaMin === 0) return;
      setIsLiveNow(false);
      setReferenceUtcMs(referenceUtcMs + deltaMin * 60_000);
    },
    [referenceUtcMs, snapMinutes]
  );

  const getMinutesFromPointerEvent = useCallback(
    (zoneId: string, clientX: number): number | null => {
      const el = trackRefs.current.get(zoneId);
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return null;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return ratio * 1440;
    },
    []
  );

  const handleTrackPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    zone: TimeZoneEntry
  ) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingZoneId(zone.id);
    const rawMin = getMinutesFromPointerEvent(zone.id, e.clientX);
    if (rawMin !== null) {
      applyZoneLocalMinutes(zone, rawMin);
    }
  };

  const handleTrackPointerMove = (
    e: React.PointerEvent<HTMLDivElement>,
    zone: TimeZoneEntry
  ) => {
    if (draggingZoneId !== zone.id) return;
    const rawMin = getMinutesFromPointerEvent(zone.id, e.clientX);
    if (rawMin !== null) {
      applyZoneLocalMinutes(zone, rawMin);
    }
  };

  const handleTrackPointerUp = (
    e: React.PointerEvent<HTMLDivElement>,
    zone: TimeZoneEntry
  ) => {
    if (draggingZoneId !== zone.id) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDraggingZoneId(null);
  };

  const handleSliderKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
    zone: TimeZoneEntry,
    currentMinutes: number
  ) => {
    const step = e.shiftKey ? 60 : snapMinutes;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      applyZoneLocalMinutes(zone, currentMinutes - step);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      applyZoneLocalMinutes(zone, currentMinutes + step);
    } else if (e.key === 'Home') {
      e.preventDefault();
      applyZoneLocalMinutes(zone, 0);
    } else if (e.key === 'End') {
      e.preventDefault();
      applyZoneLocalMinutes(zone, 1440 - snapMinutes);
    }
  };

  const formatComparisonSummary = useCallback(
    (startMs: number, endMs?: number) => {
      const lines = zones.map((z) => {
        const s = getZoneLocalSnapshot(startMs, z.timeZone, z.abbrOverride);
        const startText = formatMinutesAsClock(s.minutesOfDay, use24Hour);
        if (typeof endMs === 'number') {
          const e = getZoneLocalSnapshot(endMs, z.timeZone, z.abbrOverride);
          const endText = formatMinutesAsClock(e.minutesOfDay, use24Hour);
          return `${z.label}: ${startText} – ${endText} (${s.dateLabel}, ${s.offsetLabel})`;
        }
        return `${z.label}: ${startText} (${s.dateLabel}, ${s.offsetLabel})`;
      });
      return lines.join('\n');
    },
    [zones, use24Hour]
  );

  const handleCopyCurrentComparison = () => {
    void copyText(
      `Time Comparison (${formatReadableDatePill(homeSnapshot.dateKey)}):\n${formatComparisonSummary(
        referenceUtcMs
      )}`,
      'Copied times'
    );
    setMoreMenuOpen(false);
  };

  const handleJumpToBestTime = () => {
    if (!bestWindow) return;
    setIsLiveNow(false);
    setReferenceUtcMs(bestWindow.startUtcMs);
    setPlanMenuOpen(false);
  };

  const handleCopyBestInvite = () => {
    const startMs = bestWindow ? bestWindow.startUtcMs : referenceUtcMs;
    const endMs = bestWindow ? bestWindow.endUtcMs : referenceUtcMs + 60 * 60_000;
    const header = bestWindow
      ? `Suggested Meeting Time (${bestWindow.homeStartLabel} – ${bestWindow.homeEndLabel} ${homeZone.label}):`
      : `Meeting Time (${formatReadableDatePill(homeSnapshot.dateKey)}):`;
    const body = `${header}\n${formatComparisonSummary(startMs, endMs)}`;
    void copyText(body, 'Invite copied');
    setPlanMenuOpen(false);
  };

  const handleResetDefaults = () => {
    setZones(DEFAULT_COMPARE_ZONES);
    setUse24Hour(false);
    setSnapIntervalStr('15');
    setShowBestBanner(true);
    setEditMode(false);
    setMoreMenuOpen(false);
  };

  const calendarStartMs = bestWindow ? bestWindow.startUtcMs : referenceUtcMs;
  const calendarEndMs = bestWindow ? bestWindow.endUtcMs : referenceUtcMs + 60 * 60_000;
  const googleCalHref = useMemo(
    () =>
      buildGoogleCalendarUrl(
        calendarStartMs,
        calendarEndMs,
        `Meeting (${zones.map((z) => z.label).join(' / ')})`,
        formatComparisonSummary(calendarStartMs, calendarEndMs)
      ),
    [calendarStartMs, calendarEndMs, zones, formatComparisonSummary]
  );

  // Subtle indicator for best-time window on the home bar
  const bestHomeRange = useMemo(() => {
    if (!bestWindow || !showBestBanner) return null;
    const s = getZoneLocalSnapshot(bestWindow.startUtcMs, homeZone.timeZone, homeZone.abbrOverride);
    const e = getZoneLocalSnapshot(bestWindow.endUtcMs, homeZone.timeZone, homeZone.abbrOverride);
    const leftPct = (s.minutesOfDay / 1440) * 100;
    const widthPct = Math.max(2, ((e.minutesOfDay - s.minutesOfDay + 1440) % 1440 || 60) / 1440 * 100);
    return { leftPct, widthPct };
  }, [bestWindow, showBestBanner, homeZone]);

  const savedLabel = useMemo(() => pickString(copiedFeedback, '', 40), [copiedFeedback]);

  return (
    <section className="space-y-4">
      {/* Main Unified Time Compare Panel */}
      <div className="rounded-xl border border-slate-200/90 dark:border-cadence-border bg-white dark:bg-[#0E141C] shadow-xs overflow-visible">
        {/* Top Toolbar */}
        <div className="px-4 py-3.5 sm:px-5 border-b border-slate-200/80 dark:border-[#243242] flex flex-wrap items-center gap-2.5">
          {/* Search / Quick-Jump Input */}
          <div ref={searchContainerRef} className="relative flex-1 min-w-[220px] max-w-md">
            <Search
              className="w-4 h-4 text-slate-400 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (parsedJumpMinutes !== null) {
                    e.preventDefault();
                    handleJumpToHomeMinutes(parsedJumpMinutes);
                  } else if (searchResults.customUtc) {
                    e.preventDefault();
                    handleAddZone(searchResults.customUtc);
                  } else if (searchResults.clients.length > 0) {
                    e.preventDefault();
                    handleAddZone(searchResults.clients[0]);
                  } else if (searchResults.cities.length > 0) {
                    e.preventDefault();
                    handleAddZone(searchResults.cities[0]);
                  }
                }
              }}
              placeholder="City, time zone, or 3pm"
              aria-label="Search city, time zone, or jump to time"
              className="w-full h-10 pl-9 pr-8 rounded-lg border border-slate-300 dark:border-[#34465A] bg-slate-50 dark:bg-[#111821] text-[13.5px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5] focus:ring-2 focus:ring-sky-500/20 dark:focus:ring-[#42D5F5]/20 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}

            {/* Dropdown Suggestions */}
            {searchOpen && (
              <div
                role="listbox"
                aria-label="Cities and time zones"
                className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-80 overflow-y-auto rounded-lg border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#111821] shadow-xl py-1.5 cadence-thin-scroll"
              >
                {parsedJumpMinutes !== null && (
                  <button
                    type="button"
                    onClick={() => handleJumpToHomeMinutes(parsedJumpMinutes)}
                    className="w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 text-[13px] bg-sky-50/70 dark:bg-[#42D5F5]/10 hover:bg-sky-100/80 dark:hover:bg-[#42D5F5]/18 text-sky-700 dark:text-[#42D5F5] border-b border-slate-200/70 dark:border-[#293746]"
                  >
                    <span>
                      Jump <strong>{homeZone.label}</strong> to{' '}
                      <span className="font-mono tabular-nums font-semibold">
                        {formatMinutesAsClock(parsedJumpMinutes, use24Hour)}
                      </span>
                    </span>
                    <span className="text-[11px] font-mono opacity-80">Enter</span>
                  </button>
                )}

                {searchResults.customUtc && (
                  <button
                    type="button"
                    onClick={() => handleAddZone(searchResults.customUtc!)}
                    className="w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 hover:bg-slate-100 dark:hover:bg-[#1A2431] text-[13px]"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 dark:text-slate-100">
                        Add {searchResults.customUtc.label}
                      </p>
                      <p className="text-[11.5px] text-slate-500 dark:text-slate-400">
                        {searchResults.customUtc.subtitle}
                      </p>
                    </div>
                    <Plus className="w-4 h-4 text-sky-600 dark:text-[#42D5F5] shrink-0" />
                  </button>
                )}

                {searchResults.clients.length > 0 && (
                  <>
                    <div className="px-3.5 pt-2 pb-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Your Clients
                    </div>
                    {searchResults.clients.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleAddZone(item)}
                        className="w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 hover:bg-slate-100 dark:hover:bg-[#1A2431] text-[13px] transition-colors"
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          <span aria-hidden="true" className="text-sm leading-none">
                            {item.flag}
                          </span>
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {item.label}
                            </p>
                            <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                              {item.subtitle}
                            </p>
                          </div>
                        </div>
                        <span className="font-mono text-[11.5px] tabular-nums text-sky-600 dark:text-[#42D5F5] shrink-0">
                          {formatMinutesAsClock(
                            getZoneLocalSnapshot(referenceUtcMs, item.timeZone).minutesOfDay,
                            use24Hour
                          )}
                        </span>
                      </button>
                    ))}
                  </>
                )}

                {searchResults.cities.length > 0 ? (
                  <>
                    {searchResults.clients.length > 0 && (
                      <div className="px-3.5 pt-2 pb-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-t border-slate-200/70 dark:border-[#243242] mt-1">
                        Cities &amp; Time Zones
                      </div>
                    )}
                    {searchResults.cities.map((item) => {
                      const previewSnap = getZoneLocalSnapshot(
                        referenceUtcMs,
                        item.timeZone,
                        item.abbrOverride
                      );
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleAddZone(item)}
                          className="w-full px-3.5 py-2 text-left flex items-center justify-between gap-2 hover:bg-slate-100 dark:hover:bg-[#1A2431] text-[13px] transition-colors"
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <span aria-hidden="true" className="text-sm leading-none">
                              {item.flag}
                            </span>
                            <div className="min-w-0">
                              <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                {item.label}
                                <span className="ml-1.5 text-[11.5px] font-normal text-sky-600 dark:text-[#42D5F5]">
                                  {previewSnap.abbr}
                                </span>
                              </p>
                              <p className="text-[11.5px] text-slate-500 dark:text-slate-400 truncate">
                                {item.subtitle} · {previewSnap.offsetLabel}
                              </p>
                            </div>
                          </div>
                          <span className="font-mono text-[11.5px] tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                            {formatMinutesAsClock(previewSnap.minutesOfDay, use24Hour)}
                          </span>
                        </button>
                      );
                    })}
                  </>
                ) : (
                  parsedJumpMinutes === null &&
                  !searchResults.customUtc &&
                  searchResults.clients.length === 0 && (
                    <div className="px-3.5 py-4 text-center text-[12.5px] text-slate-500 dark:text-slate-400">
                      No matching city or time zone. Try a city name, <span className="font-mono">UTC+6</span>, or <span className="font-mono">3pm</span>.
                    </div>
                  )
                )}
              </div>
            )}
          </div>

          {/* Date Picker Pill Button */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                const input = dateInputRef.current;
                if (!input) return;
                if (typeof input.showPicker === 'function') {
                  try {
                    input.showPicker();
                    return;
                  } catch {
                    // Fallback to focusing hidden date input
                  }
                }
                input.focus();
                input.click();
              }}
              aria-label="Pick comparison date"
              className="h-10 min-w-[168px] px-3.5 rounded-lg border border-slate-300 dark:border-[#34465A] bg-slate-50 dark:bg-[#111821] hover:border-slate-400 dark:hover:border-[#42D5F5]/55 text-[13.5px] font-medium text-slate-900 dark:text-slate-100 inline-flex items-center justify-between gap-3 transition-colors whitespace-nowrap"
            >
              <span className="tabular-nums">{formatReadableDatePill(homeSnapshot.dateKey)}</span>
              <Calendar className="w-4 h-4 text-slate-400 dark:text-slate-300 shrink-0" />
            </button>
            <input
              ref={dateInputRef}
              type="date"
              value={homeSnapshot.dateKey}
              onChange={(e) => handleDateChange(e.target.value)}
              tabIndex={-1}
              aria-hidden="true"
              className="sr-only"
            />
          </div>

          {/* Action Controls pushed right on wide screens */}
          <div className="flex items-center gap-2 ml-auto shrink-0">
            <button
              type="button"
              onClick={handleSnapToNow}
              title={
                isLiveNow
                  ? 'Synced to current live time'
                  : 'Reset slider to current time (Now)'
              }
              className={`h-10 px-4 rounded-lg text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                isLiveNow
                  ? 'bg-[#67E8F9] hover:bg-[#42D5F5] text-[#08121B]'
                  : 'bg-[#7CE3F6] hover:bg-[#42D5F5] text-[#08121B]'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span>Now</span>
            </button>

            <button
              type="button"
              onClick={() => setEditMode((v) => !v)}
              aria-pressed={editMode}
              className={`h-10 px-3.5 rounded-lg border text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                editMode
                  ? 'border-sky-500 dark:border-[#42D5F5] bg-sky-50 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5]'
                  : 'border-slate-300 dark:border-[#34465A] bg-white dark:bg-[#151E28] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:border-[#42D5F5]/45'
              }`}
            >
              <Pencil className="w-3.5 h-3.5 shrink-0" />
              <span>{editMode ? 'Done' : 'Edit'}</span>
            </button>

            {/* More Menu */}
            <div ref={moreMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setMoreMenuOpen((v) => !v)}
                aria-expanded={moreMenuOpen}
                aria-haspopup="menu"
                className="h-10 px-3.5 rounded-lg border border-slate-300 dark:border-[#34465A] bg-white dark:bg-[#151E28] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:border-[#42D5F5]/45 text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                <span className="hidden sm:inline">More</span>
                <MoreHorizontal className="w-4 h-4 sm:hidden shrink-0" />
                <ChevronDown className="w-3.5 h-3.5 opacity-75 shrink-0" />
              </button>

              {moreMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-[calc(100%+6px)] z-50 w-56 rounded-lg border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#111821] shadow-xl py-1.5 text-[12.5px]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setUse24Hour((v) => !v);
                      setMoreMenuOpen(false);
                    }}
                    className="w-full px-3.5 py-2 text-left flex items-center justify-between text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1A2431]"
                  >
                    <span>24-hour format</span>
                    {use24Hour && <Check className="w-3.5 h-3.5 text-sky-600 dark:text-[#42D5F5]" />}
                  </button>

                  <div className="px-3.5 py-2 border-y border-slate-200/70 dark:border-[#243242] my-1">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                      Slider snap
                    </p>
                    <div className="grid grid-cols-3 gap-1">
                      {VALID_SNAP_INTERVALS.map((step) => (
                        <button
                          key={step}
                          type="button"
                          onClick={() => setSnapIntervalStr(step)}
                          className={`h-7 rounded text-[11.5px] font-mono tabular-nums font-medium transition-colors ${
                            snapIntervalStr === step
                              ? 'bg-sky-600 dark:bg-[#42D5F5]/20 text-white dark:text-[#42D5F5] border border-transparent dark:border-[#42D5F5]/40'
                              : 'bg-slate-100 dark:bg-[#151E28] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-[#293746]'
                          }`}
                        >
                          {step}m
                        </button>
                      ))}
                    </div>
                  </div>

                  {!showBestBanner && zones.length >= 2 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowBestBanner(true);
                        setMoreMenuOpen(false);
                      }}
                      className="w-full px-3.5 py-2 text-left flex items-center gap-2 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1A2431]"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-sky-600 dark:text-[#42D5F5]" />
                      <span>Show best time banner</span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleCopyCurrentComparison}
                    className="w-full px-3.5 py-2 text-left flex items-center gap-2 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1A2431]"
                  >
                    <Copy className="w-3.5 h-3.5 opacity-80" />
                    <span>Copy current times</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleResetDefaults}
                    className="w-full px-3.5 py-2 text-left flex items-center gap-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A2431]"
                  >
                    <RotateCcw className="w-3.5 h-3.5 opacity-80" />
                    <span>Reset default zones</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Best Time Recommendation Banner */}
        {showBestBanner && bestWindow && (
          <div className="px-4 py-3 sm:px-5 border-b border-slate-200/80 dark:border-[#243242] bg-sky-50/40 dark:bg-[#0C1219] flex flex-wrap items-start sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <button
                type="button"
                onClick={handleJumpToBestTime}
                title="Jump slider to this optimal time window"
                className="text-left group focus:outline-none"
              >
                <p className="text-[13.5px] font-semibold text-sky-700 dark:text-[#42D5F5] group-hover:underline underline-offset-2 font-sans tabular-nums">
                  Best time: {bestWindow.homeStartLabel} – {bestWindow.homeEndLabel}
                </p>
              </button>
              <p className="text-[12.5px] text-slate-600 dark:text-[#B4BDC8] mt-0.5">
                {bestWindow.allInWorkHours
                  ? `Inside working hours for all ${zones.length} zones`
                  : bestWindow.notes.join(', ')}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0 ml-auto">
              <div ref={planMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setPlanMenuOpen((v) => !v)}
                  aria-expanded={planMenuOpen}
                  aria-haspopup="menu"
                  className="inline-flex items-center gap-1 text-[13px] font-semibold text-sky-700 dark:text-[#42D5F5] hover:opacity-85 transition-opacity whitespace-nowrap px-2 py-1 rounded-md focus-visible:outline-2 focus-visible:outline-sky-500"
                >
                  <span>Plan a meeting</span>
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                </button>

                {planMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 top-[calc(100%+6px)] z-50 w-56 rounded-lg border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#111821] shadow-xl py-1.5 text-[12.5px]"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleJumpToBestTime}
                      className="w-full px-3.5 py-2 text-left flex items-center gap-2 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1A2431]"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-sky-600 dark:text-[#42D5F5]" />
                      <span>Jump to best time</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleCopyBestInvite}
                      className="w-full px-3.5 py-2 text-left flex items-center gap-2 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1A2431]"
                    >
                      <Copy className="w-3.5 h-3.5 opacity-80" />
                      <span>Copy invite details</span>
                    </button>
                    <a
                      href={googleCalHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setPlanMenuOpen(false)}
                      className="w-full px-3.5 py-2 text-left flex items-center gap-2 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1A2431]"
                    >
                      <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                      <span>Open Google Calendar</span>
                    </a>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowBestBanner(false)}
                aria-label="Hide best time banner"
                className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Stacked Sliding Time Zone Rows */}
        <div className="divide-y divide-slate-200/80 dark:divide-[#243242]">
          {zoneSnapshots.map(({ zone, snap }, index) => {
            const isHome = index === 0;
            const thumbPct = (snap.minutesOfDay / 1440) * 100;
            const dayDelta = snap.dayOrdinal - homeSnapshot.dayOrdinal;
            const dayShiftLabel =
              dayDelta > 0 ? 'Next day' : dayDelta < 0 ? 'Prev day' : null;
            const diffText = isHome
              ? null
              : formatOffsetDiffLabel(snap.offsetMinutes, homeSnapshot.offsetMinutes);

            // Smooth daylight bar matching screenshot aesthetics (soft sunlit window spanning active day)
            const visualDayStart = Math.max(4, zone.workStartHour - 2);
            const visualDayEnd = Math.min(22, zone.workEndHour);
            const trackGradient = buildDayNightTrackGradient(visualDayStart, visualDayEnd);

            return (
              <div key={zone.id} className="px-4 py-4 sm:px-5 sm:py-5 space-y-3.5">
                {/* Zone Header: City / Subtitle Left + Live Big Time / Offset Date Right */}
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <h3 className="text-[20px] sm:text-[22px] font-semibold tracking-tight text-slate-900 dark:text-white leading-tight truncate">
                        {zone.label}
                      </h3>
                      {editMode && isHome && (
                        <span className="text-[11px] font-medium text-sky-600 dark:text-[#42D5F5]">
                          Home
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[13px] text-slate-600 dark:text-[#B4BDC8]">
                      {zone.flag && (
                        <span aria-hidden="true" className="text-[13px] leading-none">
                          {zone.flag}
                        </span>
                      )}
                      {zone.abbrOverride === zone.label ? (
                        <span className="text-sky-600 dark:text-[#42D5F5]">{zone.subtitle}</span>
                      ) : (
                        <>
                          <span>{zone.subtitle}</span>
                          <span aria-hidden="true" className="text-slate-400 dark:text-slate-500">
                            |
                          </span>
                          <span className="text-sky-600 dark:text-[#42D5F5] font-medium">
                            {snap.abbr}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="text-right shrink-0 space-y-0.5">
                    <div className="text-[24px] sm:text-[28px] font-bold font-sans tabular-nums tracking-tight text-slate-900 dark:text-white leading-none">
                      {formatMinutesAsClock(snap.minutesOfDay, use24Hour)}
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-1.5 text-[12px] font-mono tabular-nums text-slate-500 dark:text-[#B4BDC8]">
                      <span>{snap.offsetLabel}</span>
                      {diffText && (
                        <>
                          <span aria-hidden="true" className="opacity-55">
                            |
                          </span>
                          <span>{diffText}</span>
                        </>
                      )}
                      <span aria-hidden="true" className="opacity-55">
                        |
                      </span>
                      <span className={dayShiftLabel ? 'text-amber-600 dark:text-[#F5B942]' : ''}>
                        {snap.dateLabel}
                        {dayShiftLabel ? ` · ${dayShiftLabel}` : ''}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Inline Edit Controls (shown when Edit mode is toggled ON) */}
                {editMode && (
                  <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 pb-0.5 border-t border-slate-200/70 dark:border-[#243242] text-[12px]">
                    <div className="flex items-center gap-2 text-slate-600 dark:text-[#B4BDC8]">
                      <label htmlFor={`ws-${zone.id}`}>Work hours</label>
                      <select
                        id={`ws-${zone.id}`}
                        value={zone.workStartHour}
                        onChange={(e) =>
                          handleUpdateWorkHours(zone.id, 'workStartHour', Number(e.target.value))
                        }
                        className="h-7 px-2 rounded border border-slate-300 dark:border-[#34465A] bg-white dark:bg-[#151E28] font-mono text-[12px]"
                      >
                        {WORK_HOUR_OPTIONS.slice(0, 23).map((h) => (
                          <option key={h} value={h}>
                            {formatCompactHourOption(h, use24Hour)}
                          </option>
                        ))}
                      </select>
                      <span>–</span>
                      <select
                        aria-label={`${zone.label} work end hour`}
                        value={zone.workEndHour}
                        onChange={(e) =>
                          handleUpdateWorkHours(zone.id, 'workEndHour', Number(e.target.value))
                        }
                        className="h-7 px-2 rounded border border-slate-300 dark:border-[#34465A] bg-white dark:bg-[#151E28] font-mono text-[12px]"
                      >
                        {WORK_HOUR_OPTIONS.filter((h) => h > zone.workStartHour).map((h) => (
                          <option key={h} value={h}>
                            {formatCompactHourOption(h, use24Hour)}
                          </option>
                        ))}
                        <option value={24}>
                          {use24Hour ? '24:00' : '12am'}
                        </option>
                      </select>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {!isHome && (
                        <button
                          type="button"
                          onClick={() => handleSetAsHome(zone.id)}
                          className="h-7 px-2.5 rounded border border-slate-300 dark:border-[#34465A] bg-white dark:bg-[#151E28] text-slate-700 dark:text-slate-200 hover:border-sky-500 dark:hover:border-[#42D5F5]/55 inline-flex items-center gap-1"
                        >
                          <Home className="w-3 h-3" />
                          <span>Set home</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => handleMoveZone(index, -1)}
                        aria-label={`Move ${zone.label} up`}
                        className="h-7 w-7 rounded border border-slate-300 dark:border-[#34465A] bg-white dark:bg-[#151E28] text-slate-600 dark:text-slate-200 hover:border-sky-500 dark:hover:border-[#42D5F5]/55 inline-flex items-center justify-center disabled:opacity-35"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={index === zoneSnapshots.length - 1}
                        onClick={() => handleMoveZone(index, 1)}
                        aria-label={`Move ${zone.label} down`}
                        className="h-7 w-7 rounded border border-slate-300 dark:border-[#34465A] bg-white dark:bg-[#151E28] text-slate-600 dark:text-slate-200 hover:border-sky-500 dark:hover:border-[#42D5F5]/55 inline-flex items-center justify-center disabled:opacity-35"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={zones.length <= 1}
                        onClick={() => handleRemoveZone(zone.id)}
                        aria-label={`Remove ${zone.label}`}
                        className="h-7 px-2 rounded border border-rose-300 dark:border-rose-500/40 bg-rose-50/70 dark:bg-rose-500/10 text-rose-600 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/20 inline-flex items-center gap-1 disabled:opacity-35"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Interactive Sliding Day/Night Gradient Track + Hour Ruler */}
                <div className="pt-1 select-none">
                  <div
                    ref={(el) => {
                      if (el) trackRefs.current.set(zone.id, el);
                      else trackRefs.current.delete(zone.id);
                    }}
                    onPointerDown={(e) => handleTrackPointerDown(e, zone)}
                    onPointerMove={(e) => handleTrackPointerMove(e, zone)}
                    onPointerUp={(e) => handleTrackPointerUp(e, zone)}
                    onPointerCancel={(e) => handleTrackPointerUp(e, zone)}
                    className="relative h-7 flex items-center touch-none cursor-grab active:cursor-grabbing"
                  >
                    {/* Gradient Track Bar */}
                    <div
                      className="w-full h-[10px] rounded-full shadow-inner"
                      style={{ background: trackGradient }}
                    />

                    {/* Subtle optimal window indicator on home zone track */}
                    {isHome && bestHomeRange && (
                      <div
                        aria-hidden="true"
                        className="absolute bottom-0.5 h-[2.5px] rounded-full bg-sky-500 dark:bg-[#42D5F5] pointer-events-none opacity-85"
                        style={{
                          left: `${bestHomeRange.leftPct}%`,
                          width: `${bestHomeRange.widthPct}%`,
                        }}
                      />
                    )}

                    {/* Circular Draggable Thumb */}
                    <div
                      role="slider"
                      tabIndex={0}
                      aria-label={`${zone.label} time slider`}
                      aria-valuemin={0}
                      aria-valuemax={1440 - snapMinutes}
                      aria-valuenow={snap.minutesOfDay}
                      aria-valuetext={`${formatMinutesAsClock(snap.minutesOfDay, use24Hour)}, ${snap.dateLabel}`}
                      onKeyDown={(e) => handleSliderKeyDown(e, zone, snap.minutesOfDay)}
                      style={{ left: `${thumbPct}%` }}
                      className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-[26px] h-[26px] rounded-full bg-slate-100 dark:bg-[#DCE2EA] border border-slate-300/90 dark:border-white/70 shadow-md transition-transform duration-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:focus-visible:outline-[#42D5F5] ${
                        draggingZoneId === zone.id
                          ? 'scale-110 ring-4 ring-sky-400/30 dark:ring-[#42D5F5]/30'
                          : 'hover:scale-105'
                      }`}
                    />
                  </div>

                  {/* 24-Hour Tick Ruler */}
                  <div className="relative h-6 mt-0.5 pointer-events-none">
                    {HOURLY_TICKS.map((hour) => {
                      const pct = (hour / 24) * 100;
                      const isMajor = hour % 3 === 0;
                      return (
                        <span
                          key={hour}
                          aria-hidden="true"
                          style={{ left: `${pct}%` }}
                          className={`absolute top-0 w-px -translate-x-1/2 bg-slate-300 dark:bg-[#3A4A5D] ${
                            isMajor ? 'h-2' : 'h-1'
                          }`}
                        />
                      );
                    })}
                    {RULER_HOURS.map((hour) => {
                      const pct = (hour / 24) * 100;
                      const alignClass =
                        hour === 0 ? 'translate-x-0' : '-translate-x-1/2';
                      return (
                        <span
                          key={hour}
                          style={{ left: `${pct}%` }}
                          className={`absolute top-2.5 ${alignClass} text-[11px] font-mono tabular-nums text-slate-500 dark:text-[#B4BDC8] whitespace-nowrap`}
                        >
                          {formatMinutesAsClock(hour * 60, use24Hour, true)}
                        </span>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Subtle Copy Confirmation Toast */}
      {savedLabel && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-12 right-5 z-50 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#111821] shadow-lg text-[12.5px] font-medium text-slate-900 dark:text-slate-100 flex items-center gap-2"
        >
          <Check className="w-3.5 h-3.5 text-emerald-500 dark:text-[#34D399]" />
          <span>{savedLabel}</span>
        </div>
      )}
    </section>
  );
}
