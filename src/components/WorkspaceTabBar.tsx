import { useEffect, useRef } from 'react';
import {
  BarChart3,
  Calculator,
  Clock,
  FolderKanban,
  Globe,
  LayoutDashboard,
  Mail,
  MessageSquareText,
  Mic,
  NotebookPen,
  Settings,
  Sparkles,
  TerminalSquare,
  Timer,
  Wallet,
  Watch,
  X,
} from 'lucide-react';
import type { WorkspaceTab } from '../types/models';

export type OpenTabId = WorkspaceTab | 'inbox_hub';

export const OPEN_TABS_STORAGE_KEY = 'cadence_open_tabs_v1';

export const VALID_OPEN_TAB_IDS: ReadonlyArray<OpenTabId> = [
  'focus',
  'overview',
  'projects',
  'timer',
  'reports',
  'inbox_hub',
  'insights',
  'email',
  'meetings',
  'finance',
  'timezone',
  'chat_refiner',
  'scratchpad',
  'quote_estimator',
  'ai_instructor',
  'settings',
];

const TAB_META: Record<OpenTabId, { label: string; icon: typeof Watch }> = {
  focus: { label: 'Focus', icon: Watch },
  overview: { label: 'Overview', icon: LayoutDashboard },
  projects: { label: 'Projects & Tasks', icon: FolderKanban },
  timer: { label: 'Time Logs', icon: Timer },
  reports: { label: 'Reports', icon: BarChart3 },
  inbox_hub: { label: 'Inbox Hub', icon: Globe },
  insights: { label: 'AI Insights', icon: Sparkles },
  email: { label: 'Email Reply', icon: Mail },
  meetings: { label: 'Meeting Minutes', icon: Mic },
  finance: { label: 'Finance', icon: Wallet },
  timezone: { label: 'Time Zones', icon: Clock },
  chat_refiner: { label: 'Chat Refiner', icon: MessageSquareText },
  scratchpad: { label: 'Scratchpad', icon: NotebookPen },
  quote_estimator: { label: 'Quote Estimator', icon: Calculator },
  ai_instructor: { label: 'AI Instructor', icon: TerminalSquare },
  settings: { label: 'Settings', icon: Settings },
};

export function loadStoredOpenTabs(fallbackTab: OpenTabId): OpenTabId[] {
  try {
    const raw = window.localStorage.getItem(OPEN_TABS_STORAGE_KEY);
    if (!raw) return [fallbackTab];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [fallbackTab];
    const validSet = new Set<string>(VALID_OPEN_TAB_IDS);
    const seen = new Set<OpenTabId>();
    const cleaned: OpenTabId[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && validSet.has(item)) {
        const id = item as OpenTabId;
        if (!seen.has(id)) {
          seen.add(id);
          cleaned.push(id);
        }
      }
    }
    if (!seen.has(fallbackTab)) {
      cleaned.push(fallbackTab);
    }
    return cleaned.length > 0 ? cleaned : [fallbackTab];
  } catch {
    return [fallbackTab];
  }
}

export function saveStoredOpenTabs(tabs: OpenTabId[]): void {
  try {
    window.localStorage.setItem(OPEN_TABS_STORAGE_KEY, JSON.stringify(tabs));
  } catch {
    // Ignore storage quota/privacy errors
  }
}

interface WorkspaceTabBarProps {
  openTabs: OpenTabId[];
  activeTabId: OpenTabId;
  unreadAlertCount: number;
  isMeetingListening: boolean;
  onSelectTab: (tabId: OpenTabId) => void;
  onCloseTab: (tabId: OpenTabId) => void;
  onCloseAllTabs: () => void;
}

export function WorkspaceTabBar({
  openTabs,
  activeTabId,
  unreadAlertCount,
  isMeetingListening,
  onSelectTab,
  onCloseTab,
  onCloseAllTabs,
}: WorkspaceTabBarProps) {
  const activeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [activeTabId]);

  if (openTabs.length === 0) return null;

  return (
    <div
      data-cadence-chrome="tab-bar"
      role="tablist"
      aria-label="Open workspace views"
      className="sticky top-[52px] z-20 min-h-[38px] px-3 py-1.5 border-b border-slate-200/85 dark:border-[#293746] bg-slate-50/85 dark:bg-[#151E28]/75 backdrop-blur-md flex items-start gap-2 shrink-0 no-print"
    >
      <div className="flex-1 flex flex-wrap items-center gap-1 min-w-0">
        {openTabs.map((tabId) => {
          const meta = TAB_META[tabId];
          const Icon = meta.icon;
          const isActive = tabId === activeTabId;
          const showUnread = tabId === 'inbox_hub' && unreadAlertCount > 0;
          const showLive = tabId === 'meetings' && isMeetingListening;

          return (
            <div
              key={tabId}
              ref={isActive ? activeRef : null}
              role="presentation"
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onCloseTab(tabId);
                }
              }}
              className={`group inline-flex items-center h-7 max-w-[220px] rounded-[4px] border transition-colors shrink-0 ${
                isActive
                  ? 'bg-sky-50/70 dark:bg-[#42D5F5]/10 text-sky-700 dark:text-[#42D5F5] border-sky-300/90 dark:border-[#42D5F5]/55 shadow-2xs dark:shadow-[0_0_10px_rgba(66,213,245,0.16)]'
                  : 'bg-white/70 dark:bg-[#0B0F14]/60 text-slate-600 dark:text-[#9BB0C6] border-slate-200/80 dark:border-[#293746] hover:text-slate-900 dark:hover:text-[#F0F5FA] hover:border-slate-300 dark:hover:border-[#42D5F5]/35'
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelectTab(tabId)}
                title={meta.label}
                className="inline-flex items-center gap-1.5 h-full pl-2.5 pr-1.5 text-[11.5px] font-medium whitespace-nowrap min-w-0 cursor-pointer"
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive
                      ? 'text-sky-600 dark:text-[#42D5F5] dark:drop-shadow-[0_0_6px_rgba(66,213,245,0.55)]'
                      : ''
                  }`}
                  aria-hidden="true"
                />
                <span
                  className={`truncate ${
                    isActive ? 'dark:drop-shadow-[0_0_8px_rgba(66,213,245,0.5)]' : ''
                  }`}
                >
                  {meta.label}
                </span>
                {(isActive || showUnread || showLive) && (
                  <span className="inline-flex items-center gap-1 pl-1.5 border-l border-slate-200 dark:border-[#293746] text-[10.5px] font-mono tabular-nums">
                    {showLive ? (
                      <>
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse shrink-0"
                          aria-hidden="true"
                        />
                        <span className="text-red-600 dark:text-red-400">Live</span>
                      </>
                    ) : showUnread ? (
                      <>
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-[#42D5F5] dark:shadow-[0_0_6px_rgba(66,213,245,0.85)] shrink-0"
                          aria-hidden="true"
                        />
                        <span
                          className={
                            isActive
                              ? 'text-sky-700 dark:text-[#42D5F5]'
                              : 'text-slate-700 dark:text-[#E2ECF5]'
                          }
                        >
                          {unreadAlertCount > 99 ? '99+' : unreadAlertCount}
                        </span>
                      </>
                    ) : (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-[#42D5F5] dark:shadow-[0_0_6px_rgba(66,213,245,0.85)] shrink-0"
                        aria-hidden="true"
                      />
                    )}
                  </span>
                )}
              </button>
              <button
                type="button"
                aria-label={`Close ${meta.label} tab`}
                title={`Close ${meta.label} (or middle-click)`}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tabId);
                }}
                className={`inline-flex items-center justify-center w-5 h-5 mr-1 rounded-[3px] transition-colors shrink-0 ${
                  isActive
                    ? 'text-slate-400 hover:text-slate-900 hover:bg-slate-200/70 dark:text-[#9BB0C6] dark:hover:text-[#F0F5FA] dark:hover:bg-[#293746]/80'
                    : 'text-slate-400 opacity-60 group-hover:opacity-100 hover:text-slate-900 hover:bg-slate-200/70 dark:text-[#6E8298] dark:hover:text-[#F0F5FA] dark:hover:bg-[#293746]/80'
                }`}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}
      </div>

      {openTabs.length > 1 && (
        <button
          type="button"
          onClick={onCloseAllTabs}
          title="Close all open tabs and return to Focus"
          className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[4px] border border-slate-200/80 dark:border-[#293746] bg-white/70 dark:bg-[#0B0F14]/60 text-[11.5px] font-medium text-slate-600 dark:text-[#9BB0C6] hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-500/45 hover:bg-rose-50/70 dark:hover:bg-rose-500/10 transition-colors whitespace-nowrap shrink-0"
        >
          <X className="w-3 h-3 shrink-0" />
          <span>Close All</span>
        </button>
      )}
    </div>
  );
}
