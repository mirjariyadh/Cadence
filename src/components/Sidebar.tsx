import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Folder,
  FolderOpen,
  Globe,
  GripVertical,
  Info,
  Layers,
  LayoutDashboard,
  Mail,
  MessageSquareText,
  Mic,
  Moon,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Sparkles,
  Sun,
  TerminalSquare,
  Wallet,
  Watch,
  Wrench,
  X,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatDecimalHours, getDeadlineMeta } from '../lib/formatters';
import { getAllClientReplyHistory } from '../lib/geminiEmailService';
import { getProjectStalenessInfo } from '../lib/productivityUtils';
import type { InspectableEntity, WorkspaceTab } from '../types/models';
import { PWAInstallButton } from './PWAInstallButton';
import type { TaskQuadMenuRequest } from './TaskQuadMenu';

const SIDEBAR_COLLAPSED_KEY = 'cadence:sidebar-collapsed';

function loadSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export const PRIMARY_NAV_ITEMS: ReadonlyArray<{
  index: string;
  id: WorkspaceTab;
  label: string;
  icon: typeof Watch;
}> = [
  { index: '01', id: 'focus', label: 'Focus', icon: Watch },
  { index: '02', id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { index: '03', id: 'reports', label: 'Reports', icon: BarChart3 },
];

export const TOOL_NAV_ITEMS: ReadonlyArray<{
  id: WorkspaceTab;
  label: string;
  icon: typeof Mail;
}> = [
  { id: 'insights', label: 'AI Insights', icon: Sparkles },
  { id: 'email', label: 'Email Reply', icon: Mail },
  { id: 'meetings', label: 'Meeting Minutes', icon: Mic },
  { id: 'finance', label: 'Finance', icon: Wallet },
  { id: 'timezone', label: 'Time Zones', icon: Clock },
  { id: 'chat_refiner', label: 'Chat Refiner', icon: MessageSquareText },
  { id: 'scratchpad', label: 'Scratchpad', icon: NotebookPen },
  { id: 'quote_estimator', label: 'Quote Estimator', icon: Calculator },
  { id: 'ai_instructor', label: 'AI Instructor', icon: TerminalSquare },
];

const SIDEBAR_TOOL_OPTIONS = TOOL_NAV_ITEMS;

interface SidebarProps {
  activeTab: WorkspaceTab;
  hubOpen: boolean;
  unreadAlertCount: number;
  isMeetingListening: boolean;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenInboxHub: () => void;
  selectedProjectId: string | 'all';
  selectedClientId: string | null;
  onSelectClient: (clientId: string | null) => void;
  onSelectProject: (projectId: string | 'all') => void;
  onOpenSettings: () => void;
  onInspectItem?: (item: InspectableEntity) => void;
  onOpenAddClient?: () => void;
  onOpenAddProject?: (clientId: string | null) => void;
  onOpenTaskQuadMenu?: (req: TaskQuadMenuRequest) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export const Sidebar = memo(function Sidebar({
  activeTab,
  hubOpen,
  unreadAlertCount,
  isMeetingListening,
  onSelectTab,
  onOpenInboxHub,
  selectedProjectId,
  selectedClientId,
  onSelectClient,
  onSelectProject,
  onOpenSettings,
  onInspectItem,
  onOpenAddClient,
  onOpenAddProject,
  onOpenTaskQuadMenu,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const { isDark, toggleTheme } = useTheme();
  const {
    clients,
    projects,
    timeEntries,
    activeTimer,
    elapsedSeconds,
    reorderClients,
    reorderProjects,
  } = useWorkspace();

  const [desktopCollapsed, setDesktopCollapsed] = useState<boolean>(() => loadSidebarCollapsed());
  const isToolTabActive =
    hubOpen ||
    activeTab === 'insights' ||
    activeTab === 'email' ||
    activeTab === 'meetings' ||
    activeTab === 'finance' ||
    activeTab === 'timezone' ||
    activeTab === 'chat_refiner' ||
    activeTab === 'scratchpad' ||
    activeTab === 'quote_estimator' ||
    activeTab === 'ai_instructor';
  const [navSectionTab, setNavSectionTab] = useState<'primary' | 'tools'>(() =>
    isToolTabActive ? 'tools' : 'primary'
  );

  useEffect(() => {
    if (isToolTabActive) {
      setNavSectionTab('tools');
    } else if (!hubOpen && PRIMARY_NAV_ITEMS.some((item) => item.id === activeTab)) {
      setNavSectionTab('primary');
    }
  }, [activeTab, hubOpen, isToolTabActive]);

  const toggleDesktopCollapsed = () => {
    setDesktopCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  // Drill-down navigation state synced with App.tsx so header shows live client local time
  const activeClientId = selectedClientId;
  const setActiveClientId = onSelectClient;
  const [viewingArchived, setViewingArchived] = useState(false);
  const [clientArchivedFolderOpen, setClientArchivedFolderOpen] = useState(false);
  const [lastReturnedClientId, setLastReturnedClientId] = useState<string | null>(null);
  const prevActiveClientIdRef = useRef<string | null>(activeClientId);
  const clientRowRefs = useRef<Map<string, HTMLLIElement>>(new Map());

  // Reset client archived folder collapse when switching clients
  useEffect(() => {
    setClientArchivedFolderOpen(false);
  }, [activeClientId]);

  // Refresh stale-project indicators when email replies or storage updates
  const [replyHistoryVersion, setReplyHistoryVersion] = useState(0);
  useEffect(() => {
    const bump = () => setReplyHistoryVersion((v) => v + 1);
    window.addEventListener('cadence:email-settings-updated', bump);
    window.addEventListener('storage', bump);
    return () => {
      window.removeEventListener('cadence:email-settings-updated', bump);
      window.removeEventListener('storage', bump);
    };
  }, []);

  const activeClients = useMemo(
    () => clients.filter((c) => !c.archived),
    [clients]
  );

  const archivedClients = useMemo(
    () => clients.filter((c) => Boolean(c.archived)),
    [clients]
  );

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects]
  );

  const archivedProjects = useMemo(
    () => projects.filter((p) => p.status === 'archived'),
    [projects]
  );

  // Lifetime tracked seconds per project (base map only recalculates when timeEntries change)
  const baseProjectSecondsMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of timeEntries) {
      if (entry.archived) continue;
      map.set(entry.projectId, (map.get(entry.projectId) || 0) + entry.durationSeconds);
    }
    return map;
  }, [timeEntries]);

  // Sidebar displays hours to 1 decimal place (0.1h = 6 min), so quantize live delta to 60s
  const liveElapsedBucket = activeTimer?.projectId
    ? Math.floor(elapsedSeconds / 60) * 60
    : 0;

  const projectSecondsMap = useMemo(() => {
    if (!activeTimer?.projectId || liveElapsedBucket <= 0) {
      return baseProjectSecondsMap;
    }
    const map = new Map(baseProjectSecondsMap);
    map.set(
      activeTimer.projectId,
      (map.get(activeTimer.projectId) || 0) + liveElapsedBucket
    );
    return map;
  }, [baseProjectSecondsMap, activeTimer?.projectId, liveElapsedBucket]);

  // Group active and archived projects under active Clients
  const clientGroups = useMemo(() => {
    const activeByClientId = new Map<string, typeof projects>();
    const archivedByClientId = new Map<string, typeof projects>();
    for (const client of activeClients) {
      activeByClientId.set(client.id, []);
      archivedByClientId.set(client.id, []);
    }

    const unassignedActive: typeof projects = [];
    const unassignedArchived: typeof projects = [];

    for (const proj of projects) {
      const targetMap = proj.status === 'archived' ? archivedByClientId : activeByClientId;
      const unassignedBucket = proj.status === 'archived' ? unassignedArchived : unassignedActive;

      if (proj.clientId && targetMap.has(proj.clientId)) {
        targetMap.get(proj.clientId)!.push(proj);
      } else {
        const matchByName = activeClients.find(
          (c) => c.name.toLowerCase() === (proj.client || '').toLowerCase()
        );
        if (matchByName) {
          targetMap.get(matchByName.id)!.push(proj);
        } else {
          // Skip projects belonging to an archived client from Personal bucket
          const belongsToArchivedClient = archivedClients.some(
            (c) =>
              c.id === proj.clientId ||
              c.name.toLowerCase() === (proj.client || '').toLowerCase()
          );
          if (!belongsToArchivedClient) {
            unassignedBucket.push(proj);
          }
        }
      }
    }

    const sortRunningFirst = (list: typeof projects) =>
      [...list].sort((a, b) => (a.completed ? 1 : 0) - (b.completed ? 1 : 0));

    const groups = activeClients.map((client) => ({
      id: client.id,
      name: client.name,
      timeZone: client.timeZone || '',
      weeklyHourCap: client.weeklyHourCap,
      projects: sortRunningFirst(activeByClientId.get(client.id) || []),
      archivedProjects: archivedByClientId.get(client.id) || [],
    }));

    if (unassignedActive.length > 0 || unassignedArchived.length > 0) {
      groups.push({
        id: '__unassigned__',
        name: 'Personal',
        timeZone: '',
        weeklyHourCap: undefined,
        projects: unassignedActive,
        archivedProjects: unassignedArchived,
      });
    }

    return groups;
  }, [activeClients, archivedClients, projects]);

  // Compute stale active projects (no logged activity or email reply for 3+ days)
  const staleProjectMap = useMemo(() => {
    void replyHistoryVersion;
    const replyHistory = getAllClientReplyHistory();
    const map = new Map<string, number>();
    const nowMs = Date.now();
    for (const proj of activeProjects) {
      const info = getProjectStalenessInfo({
        project: proj,
        timeEntries,
        activeTimer,
        clientReplyHistory: replyHistory,
        nowMs,
      });
      if (info.isStale) {
        map.set(proj.id, info.daysSinceActivity);
      }
    }
    return map;
  }, [activeProjects, timeEntries, activeTimer, replyHistoryVersion]);

  const activeClientGroup = useMemo(
    () => clientGroups.find((g) => g.id === activeClientId) || null,
    [clientGroups, activeClientId]
  );

  // If the drilled-in client no longer exists, cleanly return to Clients list
  useEffect(() => {
    if (activeClientId && !clientGroups.some((g) => g.id === activeClientId)) {
      setActiveClientId(null);
    }
  }, [activeClientId, clientGroups, setActiveClientId]);

  // Remember the last client the user returned from when navigating back to the Clients list
  useEffect(() => {
    const prevClientId = prevActiveClientIdRef.current;
    if (prevClientId && !activeClientId && clientGroups.some((g) => g.id === prevClientId)) {
      setLastReturnedClientId(prevClientId);
    }
    prevActiveClientIdRef.current = activeClientId;
  }, [activeClientId, clientGroups]);

  // Clear remembered client highlight if that client is archived or deleted
  useEffect(() => {
    if (lastReturnedClientId && !clientGroups.some((g) => g.id === lastReturnedClientId)) {
      setLastReturnedClientId(null);
    }
  }, [lastReturnedClientId, clientGroups]);

  // Keep the highlighted last-returned client visible when returning to a long Clients list
  useEffect(() => {
    if (activeClientGroup !== null || viewingArchived || !lastReturnedClientId) return;
    const rafId = window.requestAnimationFrame(() => {
      const rowEl = clientRowRefs.current.get(lastReturnedClientId);
      rowEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeClientGroup, viewingArchived, lastReturnedClientId]);

  // Return to Clients list automatically if all archived items are restored or deleted
  useEffect(() => {
    if (viewingArchived && archivedProjects.length === 0 && archivedClients.length === 0) {
      setViewingArchived(false);
    }
  }, [viewingArchived, archivedProjects.length, archivedClients.length]);

  const managedClientIds = useMemo(
    () => clientGroups.filter((g) => g.id !== '__unassigned__').map((g) => g.id),
    [clientGroups]
  );

  const [draggedClientId, setDraggedClientId] = useState<string | null>(null);
  const [clientDropTarget, setClientDropTarget] = useState<{
    id: string;
    position: 'before' | 'after';
  } | null>(null);
  const [draggedProjectId, setDraggedProjectId] = useState<string | null>(null);
  const [projectDropTarget, setProjectDropTarget] = useState<{
    id: string;
    position: 'before' | 'after';
  } | null>(null);
  const justDraggedRef = useRef(false);

  const markDragFinished = () => {
    justDraggedRef.current = true;
    window.setTimeout(() => {
      justDraggedRef.current = false;
    }, 120);
  };

  const computeReorderedIds = (
    ids: string[],
    sourceId: string,
    targetId: string,
    position: 'before' | 'after'
  ): string[] | null => {
    if (sourceId === targetId) return null;
    const fromIdx = ids.indexOf(sourceId);
    if (fromIdx === -1 || !ids.includes(targetId)) return null;
    const next = [...ids];
    next.splice(fromIdx, 1);
    const updatedTargetIdx = next.indexOf(targetId);
    const insertAt = position === 'before' ? updatedTargetIdx : updatedTargetIdx + 1;
    next.splice(insertAt, 0, sourceId);
    if (next.every((id, idx) => id === ids[idx])) return null;
    return next;
  };

  const handleDropClient = async (targetClientId: string, position: 'before' | 'after') => {
    const sourceId = draggedClientId;
    setDraggedClientId(null);
    setClientDropTarget(null);
    if (!sourceId) return;
    const nextIds = computeReorderedIds(managedClientIds, sourceId, targetClientId, position);
    if (nextIds) {
      await reorderClients(nextIds);
    }
  };

  const handleDropProject = async (
    projectIds: string[],
    targetProjectId: string,
    position: 'before' | 'after'
  ) => {
    const sourceId = draggedProjectId;
    setDraggedProjectId(null);
    setProjectDropTarget(null);
    if (!sourceId) return;
    const nextIds = computeReorderedIds(projectIds, sourceId, targetProjectId, position);
    if (nextIds) {
      await reorderProjects(nextIds);
    }
  };

  const handleSelectNavTab = (tab: WorkspaceTab) => {
    onSelectTab(tab);
    onCloseMobile();
  };

  const handleQuickFilterClient = (clientId: string) => {
    setActiveClientId(clientId);
    // If a project from a different client is currently selected, reset to All so client filter takes effect immediately
    if (selectedProjectId !== 'all') {
      const group = clientGroups.find((g) => g.id === clientId);
      const ownsSelected =
        group &&
        (group.projects.some((p) => p.id === selectedProjectId) ||
          group.archivedProjects.some((p) => p.id === selectedProjectId));
      if (!ownsSelected) {
        onSelectProject('all');
      }
    }
  };

  const renderSidebarContent = (isCollapsed: boolean) => (
    <div
      className={`flex flex-col h-full bg-white/65 dark:bg-cadence-panel backdrop-blur-xl border-r border-slate-200/80 dark:border-cadence-border select-none transition-[width] duration-150 ${
        isCollapsed ? 'w-[68px]' : 'w-[260px]'
      }`}
    >
      {/* Top Brand Bar (aligned with 52px Top Telemetry Bar) */}
      <div
        className={`h-[52px] flex items-center border-b border-slate-200/80 dark:border-cadence-border shrink-0 ${
          isCollapsed ? 'justify-center px-2' : 'justify-between px-4'
        }`}
      >
        {!isCollapsed && (
          <button
            type="button"
            onClick={() => {
              onSelectProject('all');
              setActiveClientId(null);
              setViewingArchived(false);
              handleSelectNavTab('focus');
            }}
            className="inline-flex items-center gap-2 text-[15px] font-semibold tracking-tight text-slate-900 dark:text-cadence-text whitespace-nowrap"
          >
            <span
              className="w-5 h-5 rounded-[5px] border border-sky-500/50 dark:border-cadence-cyan/50 bg-sky-500/10 dark:bg-cadence-cyan/10 inline-flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <span className="w-2 h-2 rounded-[2px] bg-sky-600 dark:bg-cadence-cyan" />
            </span>
            <span>Cadence</span>
          </button>
        )}

        {/* Desktop Collapse Toggle */}
        <button
          type="button"
          onClick={toggleDesktopCollapsed}
          title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden lg:inline-flex items-center justify-center w-7 h-7 rounded-md text-slate-400 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text hover:bg-slate-100 dark:hover:bg-cadence-card transition-colors shrink-0"
        >
          {isCollapsed ? (
            <PanelLeftOpen className="w-4 h-4" />
          ) : (
            <PanelLeftClose className="w-4 h-4" />
          )}
        </button>

        {/* Mobile Drawer Close */}
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 -mr-1 text-slate-400 hover:text-slate-900 dark:hover:text-cadence-text rounded-md transition-colors"
          aria-label="Close navigation menu"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Scrollable Navigation + Client Quick-Filter Shortcuts */}
      <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4">
        {/* PRIMARY & TOOLS — Left / Right Tab Switcher */}
        <nav aria-label="Workspace navigation">
          {!isCollapsed ? (
            <div
              role="tablist"
              aria-label="Primary and Tools navigation"
              className="grid grid-cols-2 gap-1 p-1 mb-2 rounded-lg bg-slate-100/80 dark:bg-cadence-bg/75 border border-slate-200/80 dark:border-cadence-border/80"
            >
              <button
                type="button"
                role="tab"
                aria-selected={navSectionTab === 'primary'}
                onClick={() => setNavSectionTab('primary')}
                className={`h-7 px-2 rounded-md text-[11px] font-mono font-semibold tracking-[0.1em] uppercase transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  navSectionTab === 'primary'
                    ? 'bg-white/95 dark:bg-cadence-card text-slate-950 dark:text-cadence-cyan shadow-xs border border-slate-200/90 dark:border-cadence-border'
                    : 'border border-transparent text-slate-500 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text'
                }`}
              >
                <span>Primary</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={navSectionTab === 'tools'}
                onClick={() => setNavSectionTab('tools')}
                className={`h-7 px-2 rounded-md text-[11px] font-mono font-semibold tracking-[0.1em] uppercase transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  navSectionTab === 'tools'
                    ? 'bg-white/95 dark:bg-cadence-card text-slate-950 dark:text-cadence-cyan shadow-xs border border-slate-200/90 dark:border-cadence-border'
                    : 'border border-transparent text-slate-500 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text'
                }`}
              >
                <span>Tools</span>
                {unreadAlertCount > 0 && !hubOpen && (
                  <span
                    className="px-1 py-0.2 rounded-full text-[9.5px] font-mono font-semibold tabular-nums bg-cadence-action text-white leading-tight shrink-0"
                    title={`${unreadAlertCount} new message${unreadAlertCount === 1 ? '' : 's'} in Inbox Hub`}
                  >
                    {unreadAlertCount}
                  </span>
                )}
                {isMeetingListening && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse shrink-0"
                    title="Live Meeting Minutes recording active"
                    aria-hidden="true"
                  />
                )}
              </button>
            </div>
          ) : (
            <div
              role="tablist"
              aria-label="Primary and Tools navigation"
              className="grid grid-cols-2 gap-0.5 p-0.5 mb-2 rounded-lg bg-slate-100/80 dark:bg-cadence-bg/75 border border-slate-200/80 dark:border-cadence-border/80"
            >
              <button
                type="button"
                role="tab"
                aria-selected={navSectionTab === 'primary'}
                onClick={() => setNavSectionTab('primary')}
                title="Primary"
                aria-label="Primary"
                className={`h-7 rounded-md flex items-center justify-center transition-colors ${
                  navSectionTab === 'primary'
                    ? 'bg-white/95 dark:bg-cadence-card text-sky-600 dark:text-cadence-cyan shadow-xs border border-slate-200/90 dark:border-cadence-border'
                    : 'border border-transparent text-slate-500 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text'
                }`}
              >
                <Watch className="w-3.5 h-3.5 shrink-0" />
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={navSectionTab === 'tools'}
                onClick={() => setNavSectionTab('tools')}
                title={
                  unreadAlertCount > 0
                    ? `Tools (${unreadAlertCount} new message${unreadAlertCount === 1 ? '' : 's'})`
                    : 'Tools'
                }
                aria-label="Tools"
                className={`relative h-7 rounded-md flex items-center justify-center transition-colors ${
                  navSectionTab === 'tools'
                    ? 'bg-white/95 dark:bg-cadence-card text-sky-600 dark:text-cadence-cyan shadow-xs border border-slate-200/90 dark:border-cadence-border'
                    : 'border border-transparent text-slate-500 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text'
                }`}
              >
                <Wrench className="w-3.5 h-3.5 shrink-0" />
                {isMeetingListening ? (
                  <span
                    className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse"
                    aria-hidden="true"
                  />
                ) : unreadAlertCount > 0 && !hubOpen ? (
                  <span
                    className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-cadence-cyan animate-pulse"
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            </div>
          )}

          {navSectionTab === 'primary' ? (
            <ul role="tabpanel" aria-label="Primary navigation" className="space-y-0.5">
              {PRIMARY_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = !hubOpen && activeTab === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectNavTab(item.id)}
                      aria-current={isActive ? 'page' : undefined}
                      title={isCollapsed ? `${item.index} ${item.label}` : undefined}
                      className={`w-full h-9 flex items-center rounded-lg border transition-colors whitespace-nowrap ${
                        isCollapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'
                      } ${
                        isActive
                          ? 'bg-sky-50/90 dark:bg-cadence-card text-slate-950 dark:text-cadence-text border-sky-200/90 dark:border-cadence-border'
                          : 'border-transparent text-slate-600 dark:text-cadence-muted hover:bg-slate-100/80 dark:hover:bg-cadence-card/60 hover:text-slate-900 dark:hover:text-cadence-text'
                      }`}
                    >
                      {!isCollapsed && (
                        <span
                          className={`text-[11px] font-mono tabular-nums font-medium shrink-0 ${
                            isActive
                              ? 'text-sky-600 dark:text-cadence-cyan'
                              : 'text-slate-400 dark:text-cadence-muted/65'
                          }`}
                        >
                          {item.index}
                        </span>
                      )}
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive
                            ? 'text-sky-600 dark:text-cadence-cyan'
                            : 'text-slate-400 dark:text-cadence-muted'
                        }`}
                      />
                      {!isCollapsed && (
                        <span className="text-[13.5px] font-medium truncate">{item.label}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <ul role="tabpanel" aria-label="Tools navigation" className="space-y-0.5">
              <li>
                <button
                  type="button"
                  onClick={() => {
                    onOpenInboxHub();
                    onCloseMobile();
                  }}
                  aria-current={hubOpen ? 'page' : undefined}
                  title={
                    isCollapsed
                      ? unreadAlertCount > 0
                        ? `01 Inbox Hub (${unreadAlertCount} new)`
                        : '01 Inbox Hub'
                      : unreadAlertCount > 0
                        ? `${unreadAlertCount} new message${unreadAlertCount === 1 ? '' : 's'} — click to open Inbox Hub`
                        : 'Open Inbox Browser Hub (Gmail, Zoho Mail, Fiverr, Upwork)'
                  }
                  className={`relative w-full h-9 flex items-center rounded-lg border transition-colors whitespace-nowrap ${
                    isCollapsed ? 'justify-center px-0' : 'justify-between gap-2 px-2.5'
                  } ${
                    hubOpen
                      ? 'bg-sky-50/90 dark:bg-cadence-card text-slate-950 dark:text-cadence-text border-sky-200/90 dark:border-cadence-border'
                      : unreadAlertCount > 0
                        ? 'border-sky-300/70 dark:border-cadence-cyan/45 bg-sky-500/8 dark:bg-cadence-cyan/10 text-sky-700 dark:text-cadence-cyan hover:bg-sky-500/15'
                        : 'border-transparent text-slate-600 dark:text-cadence-muted hover:bg-slate-100/80 dark:hover:bg-cadence-card/60 hover:text-slate-900 dark:hover:text-cadence-text'
                  }`}
                >
                  <span
                    className={`flex items-center min-w-0 ${
                      isCollapsed ? 'justify-center' : 'gap-2.5'
                    }`}
                  >
                    {!isCollapsed && (
                      <span
                        className={`text-[11px] font-mono tabular-nums font-medium shrink-0 ${
                          hubOpen || unreadAlertCount > 0
                            ? 'text-sky-600 dark:text-cadence-cyan'
                            : 'text-slate-400 dark:text-cadence-muted/65'
                        }`}
                      >
                        01
                      </span>
                    )}
                    <Globe
                      className={`w-4 h-4 shrink-0 ${
                        hubOpen || unreadAlertCount > 0
                          ? 'text-sky-600 dark:text-cadence-cyan'
                          : 'text-slate-400 dark:text-cadence-muted'
                      }`}
                    />
                    {!isCollapsed && (
                      <span className="text-[13.5px] font-medium truncate">Inbox Hub</span>
                    )}
                  </span>
                  {unreadAlertCount > 0 && (
                    isCollapsed ? (
                      <span
                        className="absolute top-1.5 right-2 w-1.5 h-1.5 rounded-full bg-cadence-cyan animate-pulse"
                        aria-hidden="true"
                      />
                    ) : (
                      <span className="inline-flex items-center gap-1 shrink-0">
                        {!hubOpen && (
                          <span className="relative flex h-1.5 w-1.5 shrink-0" aria-hidden="true">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cadence-cyan opacity-85" />
                            <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-cadence-cyan" />
                          </span>
                        )}
                        <span className="px-1.5 py-0.2 rounded-full text-[10.5px] font-mono font-semibold tabular-nums bg-cadence-action text-white">
                          {unreadAlertCount}
                        </span>
                      </span>
                    )
                  )}
                </button>
              </li>
              {SIDEBAR_TOOL_OPTIONS.map((tool, idx) => {
                const ToolIcon = tool.icon;
                const isActive = !hubOpen && activeTab === tool.id;
                const indexLabel = String(idx + 2).padStart(2, '0');
                return (
                  <li key={tool.id}>
                    <button
                      type="button"
                      onClick={() => handleSelectNavTab(tool.id)}
                      aria-current={isActive ? 'page' : undefined}
                      title={isCollapsed ? `${indexLabel} ${tool.label}` : undefined}
                      className={`relative w-full h-9 flex items-center rounded-lg border transition-colors whitespace-nowrap ${
                        isCollapsed ? 'justify-center px-0' : 'justify-between gap-2 px-2.5'
                      } ${
                        isActive
                          ? 'bg-sky-50/90 dark:bg-cadence-card text-slate-950 dark:text-cadence-text border-sky-200/90 dark:border-cadence-border'
                          : 'border-transparent text-slate-600 dark:text-cadence-muted hover:bg-slate-100/80 dark:hover:bg-cadence-card/60 hover:text-slate-900 dark:hover:text-cadence-text'
                      }`}
                    >
                      <span
                        className={`flex items-center min-w-0 ${
                          isCollapsed ? 'justify-center' : 'gap-2.5'
                        }`}
                      >
                        {!isCollapsed && (
                          <span
                            className={`text-[11px] font-mono tabular-nums font-medium shrink-0 ${
                              isActive
                                ? 'text-sky-600 dark:text-cadence-cyan'
                                : 'text-slate-400 dark:text-cadence-muted/65'
                            }`}
                          >
                            {indexLabel}
                          </span>
                        )}
                        <ToolIcon
                          className={`w-4 h-4 shrink-0 ${
                            isActive
                              ? 'text-sky-600 dark:text-cadence-cyan'
                              : 'text-slate-400 dark:text-cadence-muted'
                          }`}
                        />
                        {!isCollapsed && (
                          <span className="text-[13.5px] font-medium truncate">{tool.label}</span>
                        )}
                      </span>
                      {tool.id === 'meetings' && isMeetingListening && (
                        <span
                          className={`${
                            isCollapsed ? 'absolute top-1.5 right-2' : 'shrink-0'
                          } w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse`}
                          title="Live Meeting Minutes recording active"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </nav>

        {/* Divider before Projects & Clients */}
        <div className="mx-1 border-t border-slate-200/80 dark:border-cadence-border/75" />

        {/* PROJECTS & CLIENTS */}
        <section aria-label="Projects and clients navigation">
          {!isCollapsed && (
            <div className="px-2 mb-1.5 flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-mono font-semibold tracking-[0.12em] uppercase text-slate-400 dark:text-cadence-muted/80 truncate">
                Projects &amp; Clients
              </span>
              {!viewingArchived && activeClientGroup === null && (
                <button
                  type="button"
                  onClick={() => onOpenAddClient?.()}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11.5px] font-medium text-slate-500 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-cyan hover:bg-slate-100/80 dark:hover:bg-cadence-card/60 transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add</span>
                </button>
              )}
              {!viewingArchived && activeClientGroup !== null && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenAddProject?.(
                      activeClientGroup.id === '__unassigned__' ? null : activeClientGroup.id
                    )
                  }
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11.5px] font-medium text-slate-500 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-cyan hover:bg-slate-100/80 dark:hover:bg-cadence-card/60 transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3 h-3" />
                  <span>Project</span>
                </button>
              )}
            </div>
          )}

          {isCollapsed ? (
            <div className="space-y-1 flex flex-col items-center">
              <button
                type="button"
                onClick={() => {
                  if (activeClientGroup) {
                    setLastReturnedClientId(activeClientGroup.id);
                  }
                  onSelectProject('all');
                  setActiveClientId(null);
                  setViewingArchived(false);
                }}
                title={
                  activeClientGroup
                    ? `${activeClientGroup.name} — Click for All Clients`
                    : `All Clients (${clientGroups.length})`
                }
                aria-label={activeClientGroup ? activeClientGroup.name : 'All Clients'}
                className={`w-full h-9 flex items-center justify-center rounded-lg border transition-colors ${
                  selectedProjectId === 'all' && !activeClientId && !viewingArchived
                    ? 'bg-sky-50/90 dark:bg-cadence-card text-sky-600 dark:text-cadence-cyan border-sky-200/90 dark:border-cadence-border'
                    : 'border-transparent text-slate-500 dark:text-cadence-muted hover:bg-slate-100/80 dark:hover:bg-cadence-card/60'
                }`}
              >
                <Layers className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={toggleDesktopCollapsed}
                title="Expand sidebar to browse clients and projects"
                aria-label="Expand sidebar for client filters"
                className="w-full h-9 flex items-center justify-center rounded-lg text-slate-400 dark:text-cadence-muted hover:bg-slate-100/80 dark:hover:bg-cadence-card/60 hover:text-slate-900 dark:hover:text-cadence-text transition-colors"
              >
                <Folder className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {/* All Clients tab (default selected) — transforms into Selected Client Name when a client is clicked */}
              {!viewingArchived && activeClientGroup !== null ? (
                <div
                  onContextMenu={(e) => {
                    if (!onOpenTaskQuadMenu || activeClientGroup.id === '__unassigned__') return;
                    e.preventDefault();
                    e.stopPropagation();
                    onOpenTaskQuadMenu({
                      kind: 'client',
                      x: e.clientX,
                      y: e.clientY,
                      clientId: activeClientGroup.id,
                    });
                  }}
                  className={`group w-full h-9 flex items-center gap-0.5 rounded-lg border transition-colors ${
                    selectedProjectId === 'all'
                      ? 'bg-sky-50/90 dark:bg-cadence-card text-slate-950 dark:text-cadence-text border-sky-200/90 dark:border-cadence-border'
                      : 'bg-sky-50/50 dark:bg-cadence-card/70 text-slate-900 dark:text-cadence-text border-sky-200/60 dark:border-cadence-border/80'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setLastReturnedClientId(activeClientGroup.id);
                      setActiveClientId(null);
                      onSelectProject('all');
                      setViewingArchived(false);
                    }}
                    title="Back to All Clients"
                    aria-label={`${activeClientGroup.name} — Back to All Clients`}
                    className="flex-1 min-w-0 h-full flex items-center justify-between gap-2 px-2.5 text-[13.5px] font-medium whitespace-nowrap text-left"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <ArrowLeft className="w-3.5 h-3.5 shrink-0 text-sky-600 dark:text-cadence-cyan" />
                      <span className="truncate">{activeClientGroup.name}</span>
                    </span>
                    <span className="text-[11.5px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted shrink-0">
                      {activeClientGroup.projects.length}
                    </span>
                  </button>
                  {activeClientGroup.id !== '__unassigned__' && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInspectItem?.({ kind: 'client', id: activeClientGroup.id });
                      }}
                      aria-label={`Inspect client ${activeClientGroup.name}`}
                      title={`Inspect ${activeClientGroup.name} details`}
                      className="mr-1.5 w-6 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-cadence-muted hover:text-sky-600 dark:hover:text-cadence-cyan hover:bg-slate-200/60 dark:hover:bg-cadence-panel transition-colors shrink-0"
                    >
                      <Info className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedProjectId !== 'all') {
                      const owningGroup = clientGroups.find(
                        (g) =>
                          g.projects.some((p) => p.id === selectedProjectId) ||
                          g.archivedProjects.some((p) => p.id === selectedProjectId)
                      );
                      setLastReturnedClientId(owningGroup ? owningGroup.id : null);
                    } else if (!viewingArchived) {
                      setLastReturnedClientId(null);
                    }
                    onSelectProject('all');
                    setActiveClientId(null);
                    setViewingArchived(false);
                    onCloseMobile();
                  }}
                  aria-current={
                    selectedProjectId === 'all' && !activeClientId && !viewingArchived
                      ? 'true'
                      : undefined
                  }
                  className={`w-full h-9 flex items-center justify-between gap-2 px-2.5 rounded-lg border text-[13.5px] font-medium transition-colors whitespace-nowrap ${
                    selectedProjectId === 'all' && !activeClientId && !viewingArchived
                      ? 'bg-sky-50/90 dark:bg-cadence-card text-slate-950 dark:text-cadence-text border-sky-200/90 dark:border-cadence-border'
                      : 'border-transparent text-slate-600 dark:text-cadence-muted hover:bg-slate-100/80 dark:hover:bg-cadence-card/60 hover:text-slate-900 dark:hover:text-cadence-text'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Layers
                      className={`w-4 h-4 shrink-0 ${
                        selectedProjectId === 'all' && !activeClientId && !viewingArchived
                          ? 'text-sky-600 dark:text-cadence-cyan'
                          : 'text-slate-400 dark:text-cadence-muted'
                      }`}
                    />
                    <span className="truncate">All Clients</span>
                  </span>
                  <span className="text-[11.5px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted shrink-0">
                    {clientGroups.length}
                  </span>
                </button>
              )}

            {viewingArchived ? (
              /* GLOBAL ARCHIVED CLIENTS & PROJECTS DRILL-DOWN VIEW */
              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => setViewingArchived(false)}
                  className="w-full flex items-center gap-1.5 px-2 py-1 text-[13px] font-medium text-slate-500 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text rounded-md hover:bg-slate-100/80 dark:hover:bg-cadence-card/60 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                  <span>Back to Clients</span>
                </button>

                {archivedClients.length > 0 && (
                  <div>
                    <div className="px-2 mb-1.5 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-slate-800 dark:text-cadence-text truncate">
                        <FolderOpen className="w-3.5 h-3.5 shrink-0 text-amber-500 dark:text-cadence-warning" />
                        <span className="truncate">Archived Clients</span>
                      </span>
                      <span className="text-[11.5px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted">
                        {archivedClients.length}
                      </span>
                    </div>
                    <ul className="space-y-0.5">
                      {archivedClients.map((client) => (
                        <li
                          key={client.id}
                          onContextMenu={(e) => {
                            if (!onOpenTaskQuadMenu) return;
                            e.preventDefault();
                            e.stopPropagation();
                            onOpenTaskQuadMenu({
                              kind: 'client',
                              x: e.clientX,
                              y: e.clientY,
                              clientId: client.id,
                            });
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => onInspectItem?.({ kind: 'client', id: client.id })}
                            title="Click to inspect · Right-click for options"
                            className="w-full h-9 px-2.5 flex items-center justify-between gap-2 rounded-lg text-left text-slate-500 dark:text-cadence-muted hover:bg-slate-100/80 dark:hover:bg-cadence-card/60 hover:text-slate-900 dark:hover:text-cadence-text transition-colors"
                          >
                            <span className="text-[13.5px] font-medium truncate">{client.name}</span>
                            <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {archivedProjects.length > 0 && (
                  <div>
                    <div className="px-2 mb-1.5 flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-slate-800 dark:text-cadence-text truncate">
                        <FolderOpen className="w-3.5 h-3.5 shrink-0 text-amber-500 dark:text-cadence-warning" />
                        <span className="truncate">Archived Projects</span>
                      </span>
                      <span className="text-[11.5px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted">
                        {archivedProjects.length}
                      </span>
                    </div>

                    <ul className="space-y-0.5">
                      {archivedProjects.map((project) => {
                        const isSelected = selectedProjectId === project.id;
                        const totalSecs = projectSecondsMap.get(project.id) || 0;

                        return (
                          <li
                            key={project.id}
                            onContextMenu={(e) => {
                              if (!onOpenTaskQuadMenu) return;
                              e.preventDefault();
                              e.stopPropagation();
                              onOpenTaskQuadMenu({
                                kind: 'project',
                                x: e.clientX,
                                y: e.clientY,
                                projectId: project.id,
                              });
                            }}
                          >
                            <div
                              title="Click to inspect · Right-click for options"
                              className={`group flex items-center gap-0.5 rounded-md transition-colors ${
                                isSelected
                                  ? 'bg-sky-50/90 dark:bg-cadence-card text-slate-900 dark:text-cadence-text'
                                  : 'text-slate-500 dark:text-cadence-muted hover:bg-slate-100/80 dark:hover:bg-cadence-card/60 hover:text-slate-900 dark:hover:text-cadence-text'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectProject(project.id);
                                  onInspectItem?.({ kind: 'project', id: project.id });
                                  onCloseMobile();
                                }}
                                className="flex-1 min-w-0 py-1.5 flex items-center justify-between gap-2 pl-2 pr-2 text-left"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  {project.completed ? (
                                    <CheckCircle2
                                      className="w-3.5 h-3.5 text-emerald-500 dark:text-cadence-success shrink-0"
                                      aria-label="Completed"
                                    />
                                  ) : (
                                    <span
                                      className="w-2 h-2 rounded-full shrink-0 opacity-50"
                                      style={{ backgroundColor: project.color }}
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span className="min-w-0">
                                    <span className="block text-[13px] font-medium truncate">
                                      {project.name}
                                    </span>
                                    <span className="block text-[11.5px] text-slate-400 dark:text-cadence-muted truncate">
                                      {project.client || 'Personal'} ·{' '}
                                      {project.completed ? 'Completed' : 'Incomplete'}
                                    </span>
                                  </span>
                                </span>
                                <span className="text-[11.5px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted shrink-0">
                                  {formatDecimalHours(totalSecs, 1)}
                                </span>
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            ) : activeClientGroup === null ? (
              /* DEFAULT VIEW: Compact Client Quick-Filter List */
              <div>
                {clientGroups.length === 0 ? (
                  <p className="px-2 py-2 text-[12px] text-slate-400 dark:text-cadence-muted leading-[1.55]">
                    No clients yet. Click + Add to organize projects.
                  </p>
                ) : (
                  <ul className="space-y-0.5">
                    {clientGroups.map((group) => {
                      const hasSelectedProject =
                        group.projects.some((p) => p.id === selectedProjectId) ||
                        group.archivedProjects.some((p) => p.id === selectedProjectId);
                      const isLastReturnedClient = lastReturnedClientId === group.id;
                      const hasActiveTimer = group.projects.some(
                        (p) => activeTimer?.projectId === p.id && !activeTimer.isPaused
                      );
                      const hasStaleProject = group.projects.some((p) =>
                        staleProjectMap.has(p.id)
                      );
                      const canManageClient = group.id !== '__unassigned__';
                      const canReorderClients = canManageClient && managedClientIds.length > 1;
                      const isDraggingThis = draggedClientId === group.id;
                      const dropPos =
                        clientDropTarget?.id === group.id ? clientDropTarget.position : null;

                      return (
                        <li
                          key={group.id}
                          ref={(el) => {
                            if (el) {
                              clientRowRefs.current.set(group.id, el);
                            } else {
                              clientRowRefs.current.delete(group.id);
                            }
                          }}
                          data-last-client={isLastReturnedClient ? 'true' : undefined}
                          draggable={canReorderClients}
                          onDragStart={(e) => {
                            if (!canReorderClients) return;
                            setDraggedClientId(group.id);
                            setClientDropTarget(null);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', group.id);
                          }}
                          onDragOver={(e) => {
                            if (
                              !canReorderClients ||
                              !draggedClientId ||
                              draggedClientId === group.id
                            ) {
                              return;
                            }
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            const rect = e.currentTarget.getBoundingClientRect();
                            const position: 'before' | 'after' =
                              e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                            setClientDropTarget((prev) =>
                              prev?.id === group.id && prev.position === position
                                ? prev
                                : { id: group.id, position }
                            );
                          }}
                          onDragLeave={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                              setClientDropTarget((prev) => (prev?.id === group.id ? null : prev));
                            }
                          }}
                          onDrop={(e) => {
                            if (!canReorderClients || !draggedClientId) return;
                            e.preventDefault();
                            const rect = e.currentTarget.getBoundingClientRect();
                            const position: 'before' | 'after' =
                              e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                            markDragFinished();
                            void handleDropClient(group.id, position);
                          }}
                          onDragEnd={() => {
                            setDraggedClientId(null);
                            setClientDropTarget(null);
                            markDragFinished();
                          }}
                          onContextMenu={(e) => {
                            if (!onOpenTaskQuadMenu || !canManageClient) return;
                            e.preventDefault();
                            e.stopPropagation();
                            onOpenTaskQuadMenu({
                              kind: 'client',
                              x: e.clientX,
                              y: e.clientY,
                              clientId: group.id,
                            });
                          }}
                          className={`relative rounded-md transition-opacity ${
                            isDraggingThis ? 'opacity-40' : ''
                          }`}
                        >
                          {dropPos === 'before' && (
                            <div
                              className="pointer-events-none absolute -top-0.5 left-2 right-2 h-0.5 rounded-full bg-cadence-cyan z-10"
                              aria-hidden="true"
                            />
                          )}
                          {dropPos === 'after' && (
                            <div
                              className="pointer-events-none absolute -bottom-0.5 left-2 right-2 h-0.5 rounded-full bg-cadence-cyan z-10"
                              aria-hidden="true"
                            />
                          )}
                          <div
                            className={`group flex items-center gap-0.5 rounded-lg border transition-colors ${
                              hasSelectedProject
                                ? 'bg-sky-50/90 dark:bg-cadence-card text-slate-950 dark:text-cadence-text border-sky-200/90 dark:border-cadence-border'
                                : isLastReturnedClient
                                  ? 'bg-slate-200/45 dark:bg-cadence-card/45 text-slate-700/90 dark:text-cadence-text/75 border-slate-200/70 dark:border-cadence-border/40 hover:bg-slate-200/65 dark:hover:bg-cadence-card/70 hover:text-slate-900 dark:hover:text-cadence-text'
                                  : 'border-transparent text-slate-600 dark:text-cadence-muted hover:bg-slate-100/80 dark:hover:bg-cadence-card/60 hover:text-slate-900 dark:hover:text-cadence-text'
                            }`}
                          >
                            <div
                              role="button"
                              tabIndex={0}
                              onClick={() => {
                                if (justDraggedRef.current) return;
                                handleQuickFilterClient(group.id);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  handleQuickFilterClient(group.id);
                                }
                              }}
                              title={
                                canManageClient
                                  ? canReorderClients
                                    ? 'Click to open projects · Drag to reorder · Right-click for options'
                                    : 'Click to open projects · Right-click for options'
                                  : 'Click to filter & open projects'
                              }
                              className={`flex-1 min-w-0 h-9 flex items-center justify-between gap-2 pr-1.5 text-left ${
                                canReorderClients
                                  ? 'pl-2 cursor-grab active:cursor-grabbing'
                                  : 'pl-2.5 cursor-pointer'
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                {canReorderClients && (
                                  <GripVertical
                                    className="w-3 h-3 text-slate-300 dark:text-cadence-border group-hover:text-slate-500 dark:group-hover:text-cadence-muted shrink-0 transition-colors"
                                    aria-hidden="true"
                                  />
                                )}
                                <span
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                    hasActiveTimer
                                      ? 'bg-sky-500 dark:bg-cadence-cyan shadow-[0_0_6px_rgba(66,213,245,0.75)]'
                                      : hasStaleProject
                                        ? 'bg-amber-400 dark:bg-cadence-warning'
                                        : hasSelectedProject
                                          ? 'bg-slate-500 dark:bg-cadence-muted'
                                          : isLastReturnedClient
                                            ? 'bg-slate-400/70 dark:bg-cadence-muted/65'
                                            : 'bg-slate-300 dark:bg-cadence-border'
                                  }`}
                                  title={
                                    hasStaleProject && !hasActiveTimer
                                      ? 'Has an active project with 3+ days no activity'
                                      : undefined
                                  }
                                  aria-hidden="true"
                                />
                                <span className="text-[13.5px] font-medium truncate">
                                  {group.name}
                                </span>
                              </span>
                              <span className="flex items-center gap-1 text-[11.5px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted shrink-0 sm:group-hover:hidden">
                                <span>{group.projects.length}</span>
                                <ChevronRight className="w-3 h-3 opacity-60" />
                              </span>
                            </div>

                            {canManageClient && (
                              <div className="mr-1 flex items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onInspectItem?.({ kind: 'client', id: group.id });
                                  }}
                                  aria-label={`Inspect client ${group.name}`}
                                  title={`Inspect ${group.name} details`}
                                  className="w-6 h-6 inline-flex sm:hidden sm:group-hover:inline-flex items-center justify-center rounded text-slate-400 dark:text-cadence-muted hover:text-sky-600 dark:hover:text-cadence-cyan hover:bg-slate-200/60 dark:hover:bg-cadence-card transition-colors"
                                >
                                  <Info className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {(archivedProjects.length > 0 || archivedClients.length > 0) && (
                  <div className="mt-3 pt-2.5 border-t border-slate-200/70 dark:border-cadence-border/70">
                    <button
                      type="button"
                      onClick={() => {
                        setViewingArchived(true);
                        setActiveClientId(null);
                      }}
                      className="group w-full h-8 flex items-center justify-between gap-2 px-2 rounded-md border border-slate-200/70 dark:border-cadence-border/80 bg-slate-50/80 dark:bg-cadence-card/50 text-slate-600 dark:text-cadence-muted hover:bg-slate-100 dark:hover:bg-cadence-card hover:text-slate-900 dark:hover:text-cadence-text transition-colors text-left"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Folder className="w-3.5 h-3.5 shrink-0 text-amber-500 dark:text-cadence-warning" />
                        <span className="text-[12.5px] font-medium truncate">Archived</span>
                      </span>
                      <span className="flex items-center gap-1 text-[11.5px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted shrink-0">
                        <span>{archivedProjects.length + archivedClients.length}</span>
                        <ChevronRight className="w-3 h-3 opacity-80 group-hover:translate-x-0.5 transition-all" />
                      </span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              /* ACTIVE CLIENT DRILL-DOWN VIEW: Client Projects */
              <div>
                {activeClientGroup.projects.length === 0 &&
                activeClientGroup.archivedProjects.length === 0 ? (
                  <p className="px-2 py-2 text-[12px] text-slate-400 dark:text-cadence-muted leading-[1.55]">
                    No projects under {activeClientGroup.name} yet. Click + Project above.
                  </p>
                ) : (
                  <>
                    {activeClientGroup.projects.length === 0 ? (
                      <p className="px-2 py-1.5 text-[12px] text-slate-400 dark:text-cadence-muted">
                        No active projects.
                      </p>
                    ) : (
                      <ul className="space-y-0.5">
                        {activeClientGroup.projects.map((project) => {
                          const isSelected = selectedProjectId === project.id;
                          const totalSecs = projectSecondsMap.get(project.id) || 0;
                          const isTrackingThis =
                            activeTimer?.projectId === project.id && !activeTimer.isPaused;
                          const isCompleted = Boolean(project.completed);
                          const deadlineMeta = getDeadlineMeta(project.deadline, isCompleted);
                          const staleDays = staleProjectMap.get(project.id) || 0;
                          const clientActiveProjectIds = activeClientGroup.projects.map(
                            (p) => p.id
                          );
                          const canReorderProjects = clientActiveProjectIds.length > 1;
                          const isDraggingThis = draggedProjectId === project.id;
                          const dropPos =
                            projectDropTarget?.id === project.id
                              ? projectDropTarget.position
                              : null;

                          return (
                            <li
                              key={project.id}
                              draggable={canReorderProjects}
                              onDragStart={(e) => {
                                if (!canReorderProjects) return;
                                setDraggedProjectId(project.id);
                                setProjectDropTarget(null);
                                e.dataTransfer.effectAllowed = 'move';
                                e.dataTransfer.setData('text/plain', project.id);
                              }}
                              onDragOver={(e) => {
                                if (
                                  !canReorderProjects ||
                                  !draggedProjectId ||
                                  draggedProjectId === project.id
                                ) {
                                  return;
                                }
                                e.preventDefault();
                                e.dataTransfer.dropEffect = 'move';
                                const rect = e.currentTarget.getBoundingClientRect();
                                const position: 'before' | 'after' =
                                  e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                                setProjectDropTarget((prev) =>
                                  prev?.id === project.id && prev.position === position
                                    ? prev
                                    : { id: project.id, position }
                                );
                              }}
                              onDragLeave={(e) => {
                                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                                  setProjectDropTarget((prev) =>
                                    prev?.id === project.id ? null : prev
                                  );
                                }
                              }}
                              onDrop={(e) => {
                                if (!canReorderProjects || !draggedProjectId) return;
                                e.preventDefault();
                                const rect = e.currentTarget.getBoundingClientRect();
                                const position: 'before' | 'after' =
                                  e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                                markDragFinished();
                                void handleDropProject(
                                  clientActiveProjectIds,
                                  project.id,
                                  position
                                );
                              }}
                              onDragEnd={() => {
                                setDraggedProjectId(null);
                                setProjectDropTarget(null);
                                markDragFinished();
                              }}
                              onContextMenu={(e) => {
                                if (!onOpenTaskQuadMenu) return;
                                e.preventDefault();
                                e.stopPropagation();
                                onOpenTaskQuadMenu({
                                  kind: 'project',
                                  x: e.clientX,
                                  y: e.clientY,
                                  projectId: project.id,
                                });
                              }}
                              className={`relative rounded-md transition-opacity ${
                                isDraggingThis ? 'opacity-40' : ''
                              }`}
                            >
                              {dropPos === 'before' && (
                                <div
                                  className="pointer-events-none absolute -top-0.5 left-2 right-2 h-0.5 rounded-full bg-cadence-cyan z-10"
                                  aria-hidden="true"
                                />
                              )}
                              {dropPos === 'after' && (
                                <div
                                  className="pointer-events-none absolute -bottom-0.5 left-2 right-2 h-0.5 rounded-full bg-cadence-cyan z-10"
                                  aria-hidden="true"
                                />
                              )}
                              <div
                                className={`group flex items-center gap-0.5 rounded-md border transition-colors ${
                                  isSelected
                                    ? 'bg-sky-50/90 dark:bg-cadence-card text-slate-950 dark:text-cadence-text border-sky-200/90 dark:border-cadence-border'
                                    : 'border-transparent text-slate-600 dark:text-cadence-muted hover:bg-slate-100/80 dark:hover:bg-cadence-card/60 hover:text-slate-900 dark:hover:text-cadence-text'
                                }`}
                              >
                                <div
                                  role="button"
                                  tabIndex={0}
                                  onClick={() => {
                                    if (justDraggedRef.current) return;
                                    onSelectProject(project.id);
                                    onCloseMobile();
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      onSelectProject(project.id);
                                      onCloseMobile();
                                    }
                                  }}
                                  title={
                                    canReorderProjects
                                      ? 'Click to select · Drag to reorder · Right-click for options'
                                      : 'Click to select · Right-click for options'
                                  }
                                  className={`flex-1 min-w-0 flex items-center justify-between gap-2 pr-1.5 text-left ${
                                    canReorderProjects
                                      ? 'pl-2 cursor-grab active:cursor-grabbing'
                                      : 'pl-2.5 cursor-pointer'
                                  } ${deadlineMeta || isCompleted ? 'py-1.5' : 'h-9'}`}
                                >
                                  <span className="flex items-center gap-2 min-w-0">
                                    {canReorderProjects && (
                                      <GripVertical
                                        className="w-3 h-3 text-slate-300 dark:text-cadence-border group-hover:text-slate-500 dark:group-hover:text-cadence-muted shrink-0 transition-colors"
                                        aria-hidden="true"
                                      />
                                    )}
                                    {isCompleted ? (
                                      <CheckCircle2
                                        className="w-3.5 h-3.5 text-emerald-500 dark:text-cadence-success shrink-0"
                                        aria-label="Completed project"
                                      />
                                    ) : (
                                      <span
                                        className="w-2 h-2 rounded-full shrink-0"
                                        style={{ backgroundColor: project.color }}
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span className="min-w-0">
                                      <span className="flex items-center gap-1.5 min-w-0">
                                        <span
                                          className={`text-[13.5px] font-medium truncate ${
                                            isCompleted
                                              ? 'text-slate-400 dark:text-cadence-muted'
                                              : ''
                                          }`}
                                        >
                                          {project.name}
                                        </span>
                                        {staleDays > 0 && !isCompleted && (
                                          <span
                                            className="w-1.5 h-1.5 rounded-full bg-amber-400 dark:bg-cadence-warning shrink-0"
                                            title={`No activity or reply for ${staleDays} days`}
                                            aria-label={`No activity or reply for ${staleDays} days`}
                                          />
                                        )}
                                      </span>
                                      {isCompleted ? (
                                        <span className="block text-[11px] text-emerald-600 dark:text-cadence-success truncate">
                                          Completed
                                        </span>
                                      ) : (
                                        deadlineMeta && (
                                          <span
                                            className={`block text-[11px] font-mono tabular-nums truncate ${
                                              deadlineMeta.tone === 'overdue'
                                                ? 'text-red-600 dark:text-red-400'
                                                : deadlineMeta.tone === 'soon'
                                                  ? 'text-amber-600 dark:text-cadence-warning'
                                                  : 'text-slate-400 dark:text-cadence-muted'
                                            }`}
                                          >
                                            {deadlineMeta.tone === 'overdue'
                                              ? `${deadlineMeta.relativeLabel} · ${deadlineMeta.formattedDate}`
                                              : `Due ${deadlineMeta.formattedDate}`}
                                          </span>
                                        )
                                      )}
                                    </span>
                                  </span>
                                  <span
                                    className={`text-[11.5px] font-mono tabular-nums shrink-0 sm:group-hover:hidden ${
                                      isTrackingThis
                                        ? 'text-sky-600 dark:text-cadence-cyan font-semibold'
                                        : 'text-slate-400 dark:text-cadence-muted'
                                    }`}
                                  >
                                    {formatDecimalHours(totalSecs, 1)}
                                  </span>
                                </div>

                                <div className="mr-1 flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onInspectItem?.({ kind: 'project', id: project.id });
                                    }}
                                    aria-label={`Inspect project ${project.name}`}
                                    title={`Inspect ${project.name} details`}
                                    className="w-6 h-6 inline-flex sm:hidden sm:group-hover:inline-flex items-center justify-center rounded text-slate-400 dark:text-cadence-muted hover:text-sky-600 dark:hover:text-cadence-cyan hover:bg-slate-200/60 dark:hover:bg-cadence-card transition-colors"
                                  >
                                    <Info className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    {activeClientGroup.archivedProjects.length > 0 && (
                      <div className="mt-3 pt-2.5 border-t border-slate-200/70 dark:border-cadence-border/70">
                        <button
                          type="button"
                          onClick={() => setClientArchivedFolderOpen((open) => !open)}
                          aria-expanded={clientArchivedFolderOpen}
                          className="w-full h-8 flex items-center justify-between gap-2 px-2 rounded-md border border-slate-200/70 dark:border-cadence-border/80 bg-slate-50/80 dark:bg-cadence-card/50 text-slate-600 dark:text-cadence-muted hover:bg-slate-100 dark:hover:bg-cadence-card hover:text-slate-900 dark:hover:text-cadence-text transition-colors text-left"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            {clientArchivedFolderOpen ? (
                              <FolderOpen className="w-3.5 h-3.5 shrink-0 text-amber-500 dark:text-cadence-warning" />
                            ) : (
                              <Folder className="w-3.5 h-3.5 shrink-0 text-amber-500 dark:text-cadence-warning" />
                            )}
                            <span className="text-[12.5px] font-medium truncate">Archived</span>
                          </span>
                          <span className="flex items-center gap-1 text-[11.5px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted shrink-0">
                            <span>{activeClientGroup.archivedProjects.length}</span>
                            {clientArchivedFolderOpen ? (
                              <ChevronDown className="w-3 h-3" />
                            ) : (
                              <ChevronRight className="w-3 h-3" />
                            )}
                          </span>
                        </button>

                        {clientArchivedFolderOpen && (
                          <ul className="mt-1 space-y-0.5 pl-1">
                            {activeClientGroup.archivedProjects.map((project) => {
                              const isSelected = selectedProjectId === project.id;
                              const totalSecs = projectSecondsMap.get(project.id) || 0;

                              return (
                                <li
                                  key={project.id}
                                  onContextMenu={(e) => {
                                    if (!onOpenTaskQuadMenu) return;
                                    e.preventDefault();
                                    e.stopPropagation();
                                    onOpenTaskQuadMenu({
                                      kind: 'project',
                                      x: e.clientX,
                                      y: e.clientY,
                                      projectId: project.id,
                                    });
                                  }}
                                >
                                  <div
                                    title="Click to inspect · Right-click for options"
                                    className={`group flex items-center gap-0.5 rounded-md transition-colors ${
                                      isSelected
                                        ? 'bg-sky-50/90 dark:bg-cadence-card text-slate-900 dark:text-cadence-text'
                                        : 'text-slate-400 dark:text-cadence-muted hover:bg-slate-100/80 dark:hover:bg-cadence-card/60 hover:text-slate-700 dark:hover:text-cadence-text'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onSelectProject(project.id);
                                        onInspectItem?.({ kind: 'project', id: project.id });
                                        onCloseMobile();
                                      }}
                                      className="flex-1 min-w-0 h-8 flex items-center justify-between gap-2 pl-2 pr-2 text-left"
                                    >
                                      <span className="flex items-center gap-2 min-w-0">
                                        {project.completed ? (
                                          <CheckCircle2
                                            className="w-3.5 h-3.5 text-emerald-500 dark:text-cadence-success shrink-0"
                                            aria-label="Completed"
                                          />
                                        ) : (
                                          <span
                                            className="w-2 h-2 rounded-full shrink-0 opacity-45"
                                            style={{ backgroundColor: project.color }}
                                            aria-hidden="true"
                                          />
                                        )}
                                        <span className="text-[12px] font-medium truncate">
                                          {project.name}
                                        </span>
                                      </span>
                                      <span className="text-[11.5px] font-mono tabular-nums shrink-0 opacity-75">
                                        {formatDecimalHours(totalSecs, 1)}
                                      </span>
                                    </button>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
        </section>
      </div>

      {/* Bottom-Pinned System Controls: Settings & Backup + Light/Dark Toggle */}
      <div className="p-2.5 border-t border-slate-200/80 dark:border-cadence-border space-y-1 shrink-0">
        {!isCollapsed && <PWAInstallButton onActionComplete={onCloseMobile} />}

        <button
          type="button"
          onClick={() => {
            onOpenSettings();
            onCloseMobile();
          }}
          title={isCollapsed ? 'Settings & Backup' : undefined}
          aria-label="Settings and Backup"
          aria-current={!hubOpen && activeTab === 'settings' ? 'page' : undefined}
          className={`w-full h-8 flex items-center rounded-md text-[13px] font-medium transition-colors whitespace-nowrap border ${
            !hubOpen && activeTab === 'settings'
              ? 'bg-sky-50/90 dark:bg-cadence-card text-sky-700 dark:text-cadence-cyan border-sky-200/90 dark:border-cadence-cyan/40'
              : 'border-transparent text-slate-600 dark:text-cadence-muted hover:bg-slate-100/80 dark:hover:bg-cadence-card hover:text-slate-900 dark:hover:text-cadence-text'
          } ${isCollapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'}`}
        >
          <Settings className="w-4 h-4 shrink-0" />
          {!isCollapsed && <span>Settings &amp; Backup</span>}
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
          className={`w-full h-8 flex items-center rounded-md text-[13px] font-medium text-slate-600 dark:text-cadence-muted hover:bg-slate-100/80 dark:hover:bg-cadence-card hover:text-slate-900 dark:hover:text-cadence-text transition-colors whitespace-nowrap ${
            isCollapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'
          }`}
        >
          {isDark ? (
            <Sun className="w-4 h-4 shrink-0 text-cadence-warning" />
          ) : (
            <Moon className="w-4 h-4 shrink-0 text-slate-500" />
          )}
          {!isCollapsed && <span>{isDark ? 'Light Mode' : 'Dark Mode'}</span>}
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside
        data-cadence-sidebar="left"
        className="hidden lg:block shrink-0 h-[calc(100vh-var(--cadence-bottom-offset,32px))] sticky top-0 no-print"
      >
        {renderSidebarContent(desktopCollapsed)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-900/40 dark:bg-black/75 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 flex h-full">{renderSidebarContent(false)}</div>
        </div>
      )}
    </>
  );
});
