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

  if (openTabs.length <= 1) return null;

  return (
    <div
      data-cadence-chrome="tab-bar"
      role="tablist"
      aria-label="Open workspace views"
      className="sticky top-[46px] z-20 min-h-[38px] px-4 sm:px-7 py-1.5 border-b border-[#2B1B1E]/[0.06] dark:border-white/[0.08] bg-[#FFFAF8]/18 dark:bg-[#2A181E]/22 backdrop-blur-md flex items-start gap-2 shrink-0 no-print"
    >
      <div className="flex-1 flex flex-wrap items-center gap-1.5 min-w-0">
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
              data-cadence-keep-bg={isActive ? 'true' : undefined}
              data-cadence-keep-radius="true"
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onCloseTab(tabId);
                }
              }}
              className={`group inline-flex items-center h-7 max-w-[220px] rounded-full border transition-all shrink-0 ${
                isActive
                  ? 'bg-[#8A2C46] text-white border-[#8A2C46]/80 shadow-[0_4px_14px_-4px_rgba(138,44,70,0.55)]'
                  : 'bg-white/60 dark:bg-white/[0.06] text-[#5C454A] dark:text-[#D9C7C2] border-white/60 dark:border-white/10 hover:text-[#2B1B1E] dark:hover:text-white hover:bg-white/85 dark:hover:bg-white/[0.12]'
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelectTab(tabId)}
                title={meta.label}
                className="inline-flex items-center gap-1.5 h-full pl-3 pr-1.5 text-[11.5px] font-medium whitespace-nowrap min-w-0 cursor-pointer"
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive ? 'text-white' : 'text-[#8A2C46]/80 dark:text-[#F09AB0]'
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate">{meta.label}</span>
                {(showUnread || showLive) && (
                  <span
                    className={`inline-flex items-center gap-1 pl-1.5 border-l text-[10.5px] font-mono tabular-nums ${
                      isActive
                        ? 'border-white/25 text-white'
                        : 'border-[#2B1B1E]/15 dark:border-white/15'
                    }`}
                  >
                    {showLive ? (
                      <>
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse shrink-0"
                          aria-hidden="true"
                        />
                        <span className={isActive ? 'text-white' : 'text-rose-600 dark:text-rose-300'}>
                          Live
                        </span>
                      </>
                    ) : (
                      <>
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            isActive ? 'bg-white' : 'bg-[#8A2C46] dark:bg-[#F09AB0]'
                          }`}
                          aria-hidden="true"
                        />
                        <span
                          className={
                            isActive
                              ? 'text-white'
                              : 'text-[#6A2336] dark:text-[#F6C4D1]'
                          }
                        >
                          {unreadAlertCount > 99 ? '99+' : unreadAlertCount}
                        </span>
                      </>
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
                className={`inline-flex items-center justify-center w-5 h-5 mr-1 rounded-full transition-colors shrink-0 ${
                  isActive
                    ? 'text-white/75 hover:text-white hover:bg-white/20'
                    : 'text-[#7A6166] opacity-60 group-hover:opacity-100 hover:text-[#2B1B1E] hover:bg-[#2B1B1E]/10 dark:text-[#BFA9A4] dark:hover:text-white dark:hover:bg-white/15'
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
          className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full border border-white/60 dark:border-white/10 bg-white/55 dark:bg-white/[0.06] text-[11.5px] font-medium text-[#5C454A] dark:text-[#D9C7C2] hover:text-[#8A2C46] dark:hover:text-[#F6C4D1] hover:border-[#8A2C46]/35 hover:bg-[#8A2C46]/[0.08] transition-colors whitespace-nowrap shrink-0"
        >
          <X className="w-3 h-3 shrink-0" />
          <span>Close All</span>
        </button>
      )}
    </div>
  );
}
