import { type ReactNode, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  DollarSign,
  Flag,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import {
  CADENCE_DATE_PRESETS,
  CADENCE_STATUS_GROUPS,
  FILTER_BAR_STYLES,
  getBillingBadgeLabel,
  getDateBadgeLabel,
  getLoggedBadgeLabel,
  getPriorityBadgeLabel,
  getStatusBadgeLabel,
  shiftFilterDateKey,
  type CadenceDatePreset,
  type CadenceFilterState,
} from '../lib/filterSystem';
import type { TaskPriority } from '../types/models';
import { PriorityFilterBar } from './PriorityFlag';

export type StandardFilterTabId = 'date' | 'logged' | 'billing' | 'status' | 'priority';

export interface ExtraFilterTab {
  id: string;
  label: string;
  icon: typeof Calendar;
  activeBadge: string | null;
  dotClass?: string;
  panel: ReactNode;
}

export interface UnifiedFilterCounts {
  logged?: { all: number; yes: number; no: number };
  billing?: { all: number; billable: number; nonBillable: number };
  status?: {
    all: number;
    in_progress: number;
    review: number;
    todo: number;
    done: number;
  };
  priority?: Record<TaskPriority, number>;
}

interface UnifiedFilterBarProps {
  title?: string;
  ariaLabel?: string;
  tabs?: StandardFilterTabId[];
  filter?: CadenceFilterState;
  onFilterChange?: (patch: Partial<CadenceFilterState>) => void;
  todayKey: string;
  counts?: UnifiedFilterCounts;
  extraTabs?: ExtraFilterTab[];
  activeTab?: string | null;
  onActiveTabChange?: (tab: string | null) => void;
  defaultOpenTab?: string | null;
  storageKey?: string;
  summary?: ReactNode;
  rightSlot?: ReactNode;
  hasChanges: boolean;
  onReset: () => void;
  dateNavSlot?: ReactNode;
  dateHint?: string;
  loggedHint?: string;
  billingHint?: string;
  billingExtraSlot?: ReactNode;
  statusHint?: string;
  priorityHint?: string;
  hideDatePresetAll?: boolean;
  onPresetClick?: (preset: CadenceDatePreset) => void;
  className?: string;
  noPrint?: boolean;
  itemNoun?: string;
}

const DEFAULT_STANDARD_TABS: StandardFilterTabId[] = [
  'date',
  'logged',
  'billing',
  'status',
  'priority',
];

export function UnifiedFilterBar({
  title = 'Filter & Customization',
  ariaLabel = 'Filter customization sections',
  tabs = DEFAULT_STANDARD_TABS,
  filter,
  onFilterChange,
  todayKey,
  counts,
  extraTabs = [],
  activeTab: controlledActiveTab,
  onActiveTabChange,
  defaultOpenTab = null,
  storageKey,
  summary,
  rightSlot,
  hasChanges,
  onReset,
  dateNavSlot,
  dateHint,
  loggedHint = 'Logged hour: Yes (has logged time) or No (0h logged)',
  billingHint = 'Applies across matching items and totals',
  billingExtraSlot,
  statusHint,
  priorityHint = 'Filter by urgency level across all groups',
  hideDatePresetAll = false,
  onPresetClick,
  className = '',
  noPrint = true,
  itemNoun = 'Tasks',
}: UnifiedFilterBarProps) {
  const [internalTab, setInternalTab] = useState<string | null>(() => {
    if (!storageKey) return defaultOpenTab;
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved === null) return defaultOpenTab;
      return saved === '__none__' ? null : saved;
    } catch {
      return defaultOpenTab;
    }
  });
  const isControlled = controlledActiveTab !== undefined;
  const openTab = isControlled ? controlledActiveTab : internalTab;

  const setOpenTab = (next: string | null) => {
    if (isControlled) {
      onActiveTabChange?.(next);
    } else {
      setInternalTab(next);
      if (storageKey) {
        try {
          window.localStorage.setItem(storageKey, next ?? '__none__');
        } catch {
          // Ignore storage quota errors
        }
      }
    }
  };

  const tabDefinitions: Array<{
    id: string;
    label: string;
    icon: typeof Calendar;
    activeBadge: string | null;
    dotClass: string;
  }> = [];

  if (filter && onFilterChange) {
    for (const id of tabs) {
      if (id === 'date') {
        tabDefinitions.push({
          id: 'date',
          label: 'Date',
          icon: Calendar,
          activeBadge: getDateBadgeLabel(filter, todayKey),
          dotClass: 'bg-sky-500 dark:bg-[#42D5F5]',
        });
      } else if (id === 'logged') {
        tabDefinitions.push({
          id: 'logged',
          label: 'Logged Hour',
          icon: Clock,
          activeBadge: getLoggedBadgeLabel(filter.loggedHours),
          dotClass:
            filter.loggedHours === 'no'
              ? 'bg-amber-500 dark:bg-[#F5B942]'
              : 'bg-emerald-500 dark:bg-[#34D399]',
        });
      } else if (id === 'billing') {
        tabDefinitions.push({
          id: 'billing',
          label: 'Billing',
          icon: DollarSign,
          activeBadge: getBillingBadgeLabel(filter.billing),
          dotClass:
            filter.billing === 'non_billable'
              ? 'bg-amber-500 dark:bg-[#F5B942]'
              : 'bg-emerald-500 dark:bg-[#34D399]',
        });
      } else if (id === 'status') {
        tabDefinitions.push({
          id: 'status',
          label: 'Status',
          icon: CheckCircle2,
          activeBadge: getStatusBadgeLabel(filter.status),
          dotClass:
            filter.status === 'done'
              ? 'bg-emerald-500 dark:bg-[#34D399]'
              : filter.status === 'review'
                ? 'bg-amber-500 dark:bg-[#F5B942]'
                : 'bg-sky-500 dark:bg-[#42D5F5]',
        });
      } else if (id === 'priority') {
        tabDefinitions.push({
          id: 'priority',
          label: 'Priority',
          icon: Flag,
          activeBadge: getPriorityBadgeLabel(filter.priority),
          dotClass:
            filter.priority === 'high'
              ? 'bg-red-500'
              : filter.priority === 'medium'
                ? 'bg-amber-500 dark:bg-[#F5B942]'
                : 'bg-sky-500 dark:bg-[#42D5F5]',
        });
      }
    }
  }

  for (const extra of extraTabs) {
    tabDefinitions.push({
      id: extra.id,
      label: extra.label,
      icon: extra.icon,
      activeBadge: extra.activeBadge,
      dotClass: extra.dotClass ?? 'bg-sky-500 dark:bg-[#42D5F5]',
    });
  }

  const firstTabId = tabDefinitions[0]?.id ?? null;
  const activeExtraTab = extraTabs.find((t) => t.id === openTab) ?? null;
  const visibleDatePresets = hideDatePresetAll
    ? CADENCE_DATE_PRESETS.filter((p) => p.value !== 'all')
    : CADENCE_DATE_PRESETS;

  return (
    <div className={`${FILTER_BAR_STYLES.container} ${noPrint ? 'no-print' : ''} ${className}`}>
      {/* Header Bar */}
      <div className={FILTER_BAR_STYLES.header}>
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className={FILTER_BAR_STYLES.title}>
            <SlidersHorizontal
              className="w-3.5 h-3.5 text-sky-600 dark:text-[#42D5F5] shrink-0"
              aria-hidden="true"
            />
            <span>{title}</span>
          </span>

          <span aria-hidden="true" className={FILTER_BAR_STYLES.divider} />

          <div
            role="tablist"
            aria-label={ariaLabel}
            className="inline-flex flex-wrap items-center gap-1"
          >
            {tabDefinitions.map((tab) => {
              const Icon = tab.icon;
              const isSelected = openTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setOpenTab(isSelected ? null : tab.id)}
                  className={`${FILTER_BAR_STYLES.tabButtonBase} ${
                    isSelected
                      ? FILTER_BAR_STYLES.tabButtonActive
                      : FILTER_BAR_STYLES.tabButtonIdle
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{tab.label}</span>
                  {tab.activeBadge && (
                    <span className="inline-flex items-center gap-1 pl-1 border-l border-current/20 text-[10.5px] font-mono tabular-nums opacity-90">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${tab.dotClass}`}
                        aria-hidden="true"
                      />
                      <span>{tab.activeBadge}</span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {rightSlot}
          {summary}
          <button
            type="button"
            onClick={onReset}
            disabled={!hasChanges}
            title={
              hasChanges
                ? 'Reset all filters and customization settings to default'
                : 'Filters are at default'
            }
            className={hasChanges ? FILTER_BAR_STYLES.resetActive : FILTER_BAR_STYLES.resetDisabled}
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            <span>Reset</span>
          </button>
          {firstTabId && (
            <button
              type="button"
              onClick={() => setOpenTab(openTab ? null : firstTabId)}
              title={openTab ? 'Collapse filter bar' : 'Expand filter bar'}
              aria-label={openTab ? 'Collapse filter bar' : 'Expand filter bar'}
              className={FILTER_BAR_STYLES.collapseButton}
            >
              {openTab ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Standard Tab Panels */}
      {filter && onFilterChange && openTab === 'date' && tabs.includes('date') && (
        <div role="tabpanel" aria-label="Date customization" className={FILTER_BAR_STYLES.panel}>
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Filter by date preset"
              className={FILTER_BAR_STYLES.segmentedGroup}
            >
              {visibleDatePresets.map((opt) => {
                const active = filter.datePreset === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      if (onPresetClick) {
                        onPresetClick(opt.value);
                      } else {
                        onFilterChange({ datePreset: opt.value });
                      }
                    }}
                    className={`${FILTER_BAR_STYLES.segmentedBtnBase} ${
                      active
                        ? FILTER_BAR_STYLES.segmentedBtnActiveCyan
                        : FILTER_BAR_STYLES.segmentedBtnIdle
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {dateNavSlot}

            {filter.datePreset === 'single' && (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    onFilterChange({
                      singleDate: shiftFilterDateKey(filter.singleDate || todayKey, -1),
                    })
                  }
                  title="Previous day"
                  aria-label="Previous day"
                  className={FILTER_BAR_STYLES.iconButton}
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <input
                  type="date"
                  aria-label="Selected date"
                  value={filter.singleDate}
                  onChange={(e) => onFilterChange({ singleDate: e.target.value })}
                  className={FILTER_BAR_STYLES.input}
                />
                <button
                  type="button"
                  onClick={() =>
                    onFilterChange({
                      singleDate: shiftFilterDateKey(filter.singleDate || todayKey, 1),
                    })
                  }
                  title="Next day"
                  aria-label="Next day"
                  className={FILTER_BAR_STYLES.iconButton}
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                {filter.singleDate !== todayKey && (
                  <button
                    type="button"
                    onClick={() => onFilterChange({ singleDate: todayKey })}
                    className="h-7 px-2 text-[11px] font-mono font-medium rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-[#9BB0C6] hover:text-sky-600 dark:hover:text-[#42D5F5] hover:border-sky-300 dark:hover:border-[#42D5F5]/55 transition-colors"
                  >
                    Today
                  </button>
                )}
              </div>
            )}

            {filter.datePreset === 'custom' && (
              <div className="inline-flex flex-wrap items-center gap-1.5">
                <input
                  type="date"
                  aria-label="Filter start date"
                  value={filter.dateFrom}
                  onChange={(e) => onFilterChange({ dateFrom: e.target.value })}
                  className={FILTER_BAR_STYLES.input}
                />
                <span className="text-[11.5px] font-mono text-slate-400 dark:text-[#64748B]">
                  to
                </span>
                <input
                  type="date"
                  aria-label="Filter end date"
                  value={filter.dateTo}
                  onChange={(e) => onFilterChange({ dateTo: e.target.value })}
                  className={FILTER_BAR_STYLES.input}
                />
              </div>
            )}
          </div>
          {dateHint && <span className={FILTER_BAR_STYLES.hintText}>{dateHint}</span>}
        </div>
      )}

      {filter && onFilterChange && openTab === 'logged' && tabs.includes('logged') && (
        <div
          role="tabpanel"
          aria-label="Logged hour customization"
          className={FILTER_BAR_STYLES.panel}
        >
          <div
            role="group"
            aria-label="Filter by logged hour"
            className={FILTER_BAR_STYLES.segmentedGroup}
          >
            {(
              [
                {
                  value: 'all',
                  label: `All ${itemNoun}`,
                  count: counts?.logged?.all,
                  activeClass: FILTER_BAR_STYLES.segmentedBtnActiveNeutral,
                },
                {
                  value: 'yes',
                  label: 'Yes',
                  count: counts?.logged?.yes,
                  activeClass: FILTER_BAR_STYLES.segmentedBtnActiveEmerald,
                },
                {
                  value: 'no',
                  label: 'No',
                  count: counts?.logged?.no,
                  activeClass: FILTER_BAR_STYLES.segmentedBtnActiveAmber,
                },
              ] as const
            ).map((opt) => {
              const active = filter.loggedHours === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onFilterChange({ loggedHours: opt.value })}
                  className={`${FILTER_BAR_STYLES.segmentedBtnBase} ${
                    active ? opt.activeClass : FILTER_BAR_STYLES.segmentedBtnIdle
                  }`}
                >
                  <span>{opt.label}</span>
                  {typeof opt.count === 'number' && (
                    <span className="font-mono tabular-nums text-[10.5px] opacity-80">
                      ({opt.count})
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {loggedHint && <span className={FILTER_BAR_STYLES.hintText}>{loggedHint}</span>}
        </div>
      )}

      {filter && onFilterChange && openTab === 'billing' && tabs.includes('billing') && (
        <div
          role="tabpanel"
          aria-label="Billing customization"
          className={FILTER_BAR_STYLES.panel}
        >
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Filter by billable status"
              className={FILTER_BAR_STYLES.segmentedGroup}
            >
              {(
                [
                  {
                    value: 'all',
                    label: `All ${itemNoun}`,
                    count: counts?.billing?.all,
                    activeClass: FILTER_BAR_STYLES.segmentedBtnActiveNeutral,
                  },
                  {
                    value: 'billable',
                    label: 'Billable',
                    count: counts?.billing?.billable,
                    activeClass: FILTER_BAR_STYLES.segmentedBtnActiveEmerald,
                  },
                  {
                    value: 'non_billable',
                    label: 'Non-Billable',
                    count: counts?.billing?.nonBillable,
                    activeClass: FILTER_BAR_STYLES.segmentedBtnActiveAmber,
                  },
                ] as const
              ).map((opt) => {
                const active = filter.billing === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onFilterChange({ billing: opt.value })}
                    className={`${FILTER_BAR_STYLES.segmentedBtnBase} ${
                      active ? opt.activeClass : FILTER_BAR_STYLES.segmentedBtnIdle
                    }`}
                  >
                    <span>{opt.label}</span>
                    {typeof opt.count === 'number' && (
                      <span className="font-mono tabular-nums text-[10.5px] opacity-80">
                        ({opt.count})
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            {billingExtraSlot}
          </div>
          {billingHint && <span className={FILTER_BAR_STYLES.hintText}>{billingHint}</span>}
        </div>
      )}

      {filter && onFilterChange && openTab === 'status' && tabs.includes('status') && (
        <div
          role="tabpanel"
          aria-label="Status customization"
          className={FILTER_BAR_STYLES.panel}
        >
          <div
            role="tablist"
            aria-label="Filter by status"
            className={FILTER_BAR_STYLES.segmentedGroup}
          >
            <button
              type="button"
              role="tab"
              aria-selected={filter.status === 'all'}
              onClick={() => onFilterChange({ status: 'all' })}
              className={`${FILTER_BAR_STYLES.segmentedBtnBase} ${
                filter.status === 'all'
                  ? FILTER_BAR_STYLES.segmentedBtnActiveNeutral
                  : FILTER_BAR_STYLES.segmentedBtnIdle
              }`}
            >
              <span>All</span>
              {typeof counts?.status?.all === 'number' && (
                <span className="font-mono tabular-nums text-[10.5px] opacity-80">
                  ({counts.status.all})
                </span>
              )}
            </button>
            {CADENCE_STATUS_GROUPS.map((g) => {
              const count = counts?.status?.[g.status];
              const active = filter.status === g.status;
              return (
                <button
                  key={g.status}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onFilterChange({ status: g.status })}
                  className={`${FILTER_BAR_STYLES.segmentedBtnBase} ${
                    active
                      ? FILTER_BAR_STYLES.segmentedBtnActiveNeutral
                      : FILTER_BAR_STYLES.segmentedBtnIdle
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${g.dotClass}`} aria-hidden="true" />
                  <span>{g.label}</span>
                  {typeof count === 'number' && (
                    <span className="font-mono tabular-nums text-[10.5px] opacity-80">
                      ({count})
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              role="tab"
              aria-selected={filter.status === 'done'}
              onClick={() => onFilterChange({ status: 'done' })}
              className={`${FILTER_BAR_STYLES.segmentedBtnBase} ${
                filter.status === 'done'
                  ? FILTER_BAR_STYLES.segmentedBtnActiveEmerald
                  : FILTER_BAR_STYLES.segmentedBtnIdle
              }`}
            >
              <span
                className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-[#34D399]"
                aria-hidden="true"
              />
              <span>Done</span>
              {typeof counts?.status?.done === 'number' && (
                <span className="font-mono tabular-nums text-[10.5px] opacity-80">
                  ({counts.status.done})
                </span>
              )}
            </button>
          </div>
          {statusHint && <span className={FILTER_BAR_STYLES.hintText}>{statusHint}</span>}
        </div>
      )}

      {filter && onFilterChange && openTab === 'priority' && tabs.includes('priority') && (
        <div
          role="tabpanel"
          aria-label="Priority customization"
          className={FILTER_BAR_STYLES.panel}
        >
          <PriorityFilterBar
            value={filter.priority}
            onChange={(next) => onFilterChange({ priority: next })}
            counts={counts?.priority}
          />
          {priorityHint && <span className={FILTER_BAR_STYLES.hintText}>{priorityHint}</span>}
        </div>
      )}

      {/* Custom View-Specific Extra Tab Panels */}
      {activeExtraTab && activeExtraTab.panel}
    </div>
  );
}
