import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  GripVertical,
  Info,
  Layers,
  Moon,
  Plus,
  RefreshCw,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatDecimalHours, getDeadlineMeta } from '../lib/formatters';
import { getAllClientReplyHistory } from '../lib/geminiEmailService';
import { resolveBackupFileName } from '../lib/localStorageService';
import { getProjectStalenessInfo } from '../lib/productivityUtils';
import type { InspectableEntity } from '../types/models';
import { PWAInstallButton } from './PWAInstallButton';

interface SidebarProps {
  selectedProjectId: string | 'all';
  selectedClientId: string | null;
  onSelectClient: (clientId: string | null) => void;
  onSelectProject: (projectId: string | 'all') => void;
  onOpenSettings: () => void;
  onInspectItem?: (item: InspectableEntity) => void;
  onOpenAddClient?: () => void;
  onOpenAddProject?: (clientId: string | null) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export const Sidebar = memo(function Sidebar({
  selectedProjectId,
  selectedClientId,
  onSelectClient,
  onSelectProject,
  onOpenSettings,
  onInspectItem,
  onOpenAddClient,
  onOpenAddProject,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const { isDark, toggleTheme } = useTheme();
  const {
    settings,
    clients,
    projects,
    timeEntries,
    activeTimer,
    elapsedSeconds,
    syncingJson,
    reorderClients,
    reorderProjects,
    syncJsonBackup,
  } = useWorkspace();

  const [syncFeedback, setSyncFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  useEffect(() => {
    if (!syncFeedback) return;
    const timeout = window.setTimeout(() => setSyncFeedback(null), 3500);
    return () => window.clearTimeout(timeout);
  }, [syncFeedback]);

  const syncTooltip = useMemo(() => {
    const fileName = resolveBackupFileName(settings.jsonBackupFileName);
    const dir = (settings.jsonBackupPath || '').trim().replace(/[\\/]+$/, '');
    return dir ? `Sync JSON (${dir}/${fileName})` : `Sync JSON (${fileName})`;
  }, [settings.jsonBackupPath, settings.jsonBackupFileName]);

  const handleQuickSync = async () => {
    setSyncFeedback(null);
    const res = await syncJsonBackup({ silent: false, promptFolderIfMissing: true });
    if (res.mode === 'canceled' && !res.message) return;
    setSyncFeedback({
      type: res.ok ? 'ok' : 'err',
      text: res.message || (res.ok ? 'Synced' : 'Sync failed'),
    });
  };

  // Drill-down navigation state synced with App.tsx so header shows live client local time
  const activeClientId = selectedClientId;
  const setActiveClientId = onSelectClient;
  const [viewingArchived, setViewingArchived] = useState(false);
  const [clientArchivedFolderOpen, setClientArchivedFolderOpen] = useState(false);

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

  const content = (
    <div className="flex flex-col h-full w-[252px] bg-slate-50/80 dark:bg-[#0F1117] border-r border-slate-200/80 dark:border-white/[0.07] select-none">
      {/* Brand Wordmark (Aligned with Main Window top tab bar height) */}
      <div className="h-[52px] px-5 flex items-center justify-between border-b border-slate-200/80 dark:border-white/[0.07] shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelectProject('all');
            setActiveClientId(null);
            setViewingArchived(false);
            onCloseMobile();
          }}
          className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap"
        >
          Cadence
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 -mr-1.5 text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md transition-colors"
          aria-label="Close navigation menu"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Top Scope Selector: All Projects */}
      <div className="px-3 pt-3 pb-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            onSelectProject('all');
            setActiveClientId(null);
            setViewingArchived(false);
            onCloseMobile();
          }}
          className={`w-full h-9 flex items-center justify-between gap-2 px-2.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
            selectedProjectId === 'all'
              ? 'bg-slate-200/80 dark:bg-white/[0.09] text-slate-900 dark:text-slate-100'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/40 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <span className="flex items-center gap-2 min-w-0">
            <Layers
              className={`w-4 h-4 shrink-0 ${
                selectedProjectId === 'all'
                  ? 'text-blue-600 dark:text-blue-400'
                  : 'text-slate-400 dark:text-slate-400'
              }`}
            />
            <span className="truncate">All Projects</span>
          </span>
          <span className="text-[12.5px] font-mono tabular-nums text-slate-400 dark:text-slate-400 shrink-0">
            {activeProjects.length}
          </span>
        </button>
      </div>

      <div className="mx-4 border-t border-slate-200/80 dark:border-white/[0.06]" />

      {/* Middle Section: Clients Drill-Down View (NO Dropdowns / Accordions) */}
      <div className="flex-1 overflow-y-auto px-3 py-3.5">
        {viewingArchived ? (
          /* GLOBAL ARCHIVED CLIENTS & PROJECTS DRILL-DOWN VIEW */
          <div className="space-y-4">
            <button
              type="button"
              onClick={() => setViewingArchived(false)}
              className="w-full flex items-center gap-1.5 px-2 py-1 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md hover:bg-slate-200/40 dark:hover:bg-white/[0.04] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span>Back to Clients</span>
            </button>

            {archivedClients.length > 0 && (
              <div>
                <div className="px-2.5 mb-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-slate-900 dark:text-[#F1F5F9] truncate">
                    <FolderOpen className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span className="truncate">Archived Clients</span>
                  </span>
                  <span className="text-[12.5px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8]">
                    {archivedClients.length}
                  </span>
                </div>
                <ul className="space-y-0.5">
                  {archivedClients.map((client) => (
                    <li key={client.id}>
                      <button
                        type="button"
                        onClick={() => onInspectItem?.({ kind: 'client', id: client.id })}
                        className="w-full py-2 px-2.5 flex items-center justify-between gap-2 rounded-md text-left text-slate-500 dark:text-slate-300 hover:bg-slate-200/40 dark:hover:bg-white/[0.05] hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                      >
                        <span className="text-sm font-medium truncate">{client.name}</span>
                        <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {archivedProjects.length > 0 && (
              <div>
                <div className="px-2.5 mb-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-[14px] font-semibold text-slate-900 dark:text-[#F1F5F9] truncate">
                    <FolderOpen className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span className="truncate">Archived Projects</span>
                  </span>
                  <span className="text-[12.5px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8]">
                    {archivedProjects.length}
                  </span>
                </div>

                <ul className="space-y-0.5">
                  {archivedProjects.map((project) => {
                    const isSelected = selectedProjectId === project.id;
                    const totalSecs = projectSecondsMap.get(project.id) || 0;

                    return (
                      <li key={project.id}>
                        <div
                          className={`group flex items-center gap-0.5 rounded-md transition-colors ${
                            isSelected
                              ? 'bg-slate-200/75 dark:bg-white/[0.08] text-slate-900 dark:text-slate-100'
                              : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200/40 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectProject(project.id);
                              onInspectItem?.({ kind: 'project', id: project.id });
                              onCloseMobile();
                            }}
                            className="flex-1 min-w-0 py-1.5 flex items-center justify-between gap-2 pl-2.5 pr-2 text-left"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              {project.completed ? (
                                <CheckCircle2
                                  className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400 shrink-0"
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
                                <span className="block text-sm font-medium truncate">
                                  {project.name}
                                </span>
                                <span className="block text-[12px] text-slate-400 dark:text-slate-400 truncate">
                                  {project.client || 'Personal'} ·{' '}
                                  {project.completed ? 'Completed' : 'Incomplete'}
                                </span>
                              </span>
                            </span>
                            <span className="text-[12.5px] font-mono tabular-nums text-slate-400 dark:text-slate-400 shrink-0">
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
          /* DEFAULT VIEW: Clean list of Clients */
          <div>
            <div className="px-2.5 mb-2 flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-medium tracking-wide uppercase text-slate-400 dark:text-slate-400">
                Clients
              </span>
              <button
                type="button"
                onClick={() => onOpenAddClient?.()}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap"
              >
                <Plus className="w-3 h-3" />
                <span>Add Client</span>
              </button>
            </div>

            {clientGroups.length === 0 ? (
              <p className="px-2.5 py-3 text-[12.5px] text-slate-400 dark:text-slate-400 leading-[1.55]">
                No clients yet. Click + Add Client to organize your projects.
              </p>
            ) : (
              <ul className="space-y-0.5">
                {clientGroups.map((group) => {
                  const hasSelectedProject =
                    group.projects.some((p) => p.id === selectedProjectId) ||
                    group.archivedProjects.some((p) => p.id === selectedProjectId);
                  const hasActiveTimer = group.projects.some(
                    (p) => activeTimer?.projectId === p.id && !activeTimer.isPaused
                  );
                  const hasStaleProject = group.projects.some((p) => staleProjectMap.has(p.id));
                  const canManageClient = group.id !== '__unassigned__';
                  const canReorderClients = canManageClient && managedClientIds.length > 1;
                  const isDraggingThis = draggedClientId === group.id;
                  const dropPos =
                    clientDropTarget?.id === group.id ? clientDropTarget.position : null;

                  return (
                    <li
                      key={group.id}
                      draggable={canReorderClients}
                      onDragStart={(e) => {
                        if (!canReorderClients) return;
                        setDraggedClientId(group.id);
                        setClientDropTarget(null);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', group.id);
                      }}
                      onDragOver={(e) => {
                        if (!canReorderClients || !draggedClientId || draggedClientId === group.id) {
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
                      className={`relative rounded-md transition-opacity ${
                        isDraggingThis ? 'opacity-40' : ''
                      }`}
                    >
                      {dropPos === 'before' && (
                        <div
                          className="pointer-events-none absolute -top-0.5 left-2 right-2 h-0.5 rounded-full bg-blue-500 z-10"
                          aria-hidden="true"
                        />
                      )}
                      {dropPos === 'after' && (
                        <div
                          className="pointer-events-none absolute -bottom-0.5 left-2 right-2 h-0.5 rounded-full bg-blue-500 z-10"
                          aria-hidden="true"
                        />
                      )}
                      <div
                        className={`group flex items-center gap-0.5 rounded-md transition-colors ${
                          hasSelectedProject
                            ? 'text-slate-900 dark:text-slate-100 bg-slate-200/50 dark:bg-white/[0.05]'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/40 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            if (justDraggedRef.current) return;
                            setActiveClientId(group.id);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setActiveClientId(group.id);
                            }
                          }}
                          title={canReorderClients ? 'Click to open · Drag to reorder' : undefined}
                          className={`flex-1 min-w-0 h-9 flex items-center justify-between gap-1.5 pr-1 text-left ${
                            canReorderClients ? 'pl-1.5 cursor-grab active:cursor-grabbing' : 'pl-2.5 cursor-pointer'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            {canReorderClients && (
                              <GripVertical
                                className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 group-hover:text-slate-500 dark:group-hover:text-slate-400 shrink-0 transition-colors"
                                aria-hidden="true"
                              />
                            )}
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                hasActiveTimer
                                  ? 'bg-blue-500'
                                  : hasStaleProject
                                    ? 'bg-amber-400'
                                    : hasSelectedProject
                                      ? 'bg-slate-400 dark:bg-slate-400'
                                      : 'bg-slate-300 dark:bg-slate-700'
                              }`}
                              title={
                                hasStaleProject && !hasActiveTimer
                                  ? 'Has an active project with 3+ days no activity'
                                  : undefined
                              }
                              aria-hidden="true"
                            />
                            <span className="text-sm font-medium truncate">
                              {group.name}
                            </span>
                          </span>
                          <span className="flex items-center gap-1 text-[12.5px] font-mono tabular-nums text-slate-400 dark:text-slate-400 shrink-0 sm:group-hover:hidden">
                            <span>{group.projects.length}</span>
                            <ChevronRight className="w-3.5 h-3.5 opacity-60" />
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
                              className="w-6 h-6 inline-flex sm:hidden sm:group-hover:inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-blue-400 hover:bg-slate-200/60 dark:hover:bg-white/[0.06] transition-colors"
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
              <div className="mt-4 pt-3 border-t border-slate-200/70 dark:border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => {
                    setViewingArchived(true);
                    setActiveClientId(null);
                  }}
                  className="group w-full h-10 flex items-center justify-between gap-2 px-2.5 rounded-lg border border-slate-200/70 dark:border-white/[0.08] bg-slate-100/60 dark:bg-white/[0.03] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200/60 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-[#F1F5F9] transition-colors text-left"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Folder className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span className="text-[14px] font-medium truncate">Archived</span>
                  </span>
                  <span className="flex items-center gap-1 text-[12.5px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8] shrink-0">
                    <span>{archivedProjects.length + archivedClients.length}</span>
                    <ChevronRight className="w-3.5 h-3.5 opacity-80 group-hover:translate-x-0.5 transition-all" />
                  </span>
                </button>
              </div>
            )}
          </div>
        ) : (
          /* ACTIVE CLIENT DRILL-DOWN VIEW: Replaces client list with full project list */
          <div>
            <button
              type="button"
              onClick={() => {
                setActiveClientId(null);
              }}
              className="w-full mb-3 flex items-center gap-1.5 px-2 py-1 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md hover:bg-slate-200/40 dark:hover:bg-white/[0.04] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span>Back to Clients</span>
            </button>

            <div className="px-2.5 mb-2.5 flex items-center justify-between gap-1">
              <button
                type="button"
                disabled={activeClientGroup.id === '__unassigned__'}
                onClick={() => {
                  if (activeClientGroup.id !== '__unassigned__') {
                    onInspectItem?.({ kind: 'client', id: activeClientGroup.id });
                  }
                }}
                title={
                  activeClientGroup.id !== '__unassigned__'
                    ? `Click to inspect ${activeClientGroup.name} details`
                    : undefined
                }
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-400 truncate disabled:hover:text-slate-100 transition-colors"
              >
                <span className="truncate">{activeClientGroup.name}</span>
                {activeClientGroup.id !== '__unassigned__' && (
                  <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
              </button>
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    onOpenAddProject?.(
                      activeClientGroup.id === '__unassigned__' ? null : activeClientGroup.id
                    )
                  }
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Project</span>
                </button>
              </div>
            </div>

            {activeClientGroup.projects.length === 0 &&
            activeClientGroup.archivedProjects.length === 0 ? (
              <p className="px-2.5 py-3 text-[12.5px] text-slate-400 dark:text-slate-400 leading-[1.55]">
                No projects under {activeClientGroup.name} yet. Click + Add Project above.
              </p>
            ) : (
              <>
                {activeClientGroup.projects.length === 0 ? (
                  <p className="px-2.5 py-2 text-[12.5px] text-slate-400 dark:text-slate-400">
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
                  const clientActiveProjectIds = activeClientGroup.projects.map((p) => p.id);
                  const canReorderProjects = clientActiveProjectIds.length > 1;
                  const isDraggingThis = draggedProjectId === project.id;
                  const dropPos =
                    projectDropTarget?.id === project.id ? projectDropTarget.position : null;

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
                          setProjectDropTarget((prev) => (prev?.id === project.id ? null : prev));
                        }
                      }}
                      onDrop={(e) => {
                        if (!canReorderProjects || !draggedProjectId) return;
                        e.preventDefault();
                        const rect = e.currentTarget.getBoundingClientRect();
                        const position: 'before' | 'after' =
                          e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                        markDragFinished();
                        void handleDropProject(clientActiveProjectIds, project.id, position);
                      }}
                      onDragEnd={() => {
                        setDraggedProjectId(null);
                        setProjectDropTarget(null);
                        markDragFinished();
                      }}
                      className={`relative rounded-md transition-opacity ${
                        isDraggingThis ? 'opacity-40' : ''
                      }`}
                    >
                      {dropPos === 'before' && (
                        <div
                          className="pointer-events-none absolute -top-0.5 left-2 right-2 h-0.5 rounded-full bg-blue-500 z-10"
                          aria-hidden="true"
                        />
                      )}
                      {dropPos === 'after' && (
                        <div
                          className="pointer-events-none absolute -bottom-0.5 left-2 right-2 h-0.5 rounded-full bg-blue-500 z-10"
                          aria-hidden="true"
                        />
                      )}
                      <div
                        className={`group flex items-center gap-0.5 rounded-md transition-colors ${
                          isSelected
                            ? 'bg-slate-200/75 dark:bg-white/[0.08] text-slate-900 dark:text-slate-100'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/40 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-slate-100'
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
                          title={canReorderProjects ? 'Click to select · Drag to reorder' : undefined}
                          className={`flex-1 min-w-0 flex items-center justify-between gap-2 pr-1 text-left ${
                            canReorderProjects
                              ? 'pl-1.5 cursor-grab active:cursor-grabbing'
                              : 'pl-2.5 cursor-pointer'
                          } ${deadlineMeta || isCompleted ? 'py-1.5' : 'h-9'}`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            {canReorderProjects && (
                              <GripVertical
                                className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 group-hover:text-slate-500 dark:group-hover:text-slate-400 shrink-0 transition-colors"
                                aria-hidden="true"
                              />
                            )}
                            {isCompleted ? (
                              <CheckCircle2
                                className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400 shrink-0"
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
                                  className={`text-sm font-medium truncate ${
                                    isCompleted ? 'text-slate-400 dark:text-slate-400' : ''
                                  }`}
                                >
                                  {project.name}
                                </span>
                                {staleDays > 0 && !isCompleted && (
                                  <span
                                    className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                                    title={`No activity or reply for ${staleDays} days`}
                                    aria-label={`No activity or reply for ${staleDays} days`}
                                  />
                                )}
                              </span>
                              {isCompleted ? (
                                <span className="block text-[12px] text-emerald-600 dark:text-emerald-400 truncate">
                                  Completed
                                </span>
                              ) : (
                                deadlineMeta && (
                                  <span
                                    className={`block text-[12.5px] font-mono tabular-nums truncate ${
                                      deadlineMeta.tone === 'overdue'
                                        ? 'text-red-600 dark:text-red-400'
                                        : deadlineMeta.tone === 'soon'
                                          ? 'text-amber-600 dark:text-amber-400'
                                          : 'text-slate-400 dark:text-slate-400'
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
                            className={`text-[12.5px] font-mono tabular-nums shrink-0 sm:group-hover:hidden ${
                              isTrackingThis
                                ? 'text-blue-600 dark:text-blue-400 font-medium'
                                : 'text-slate-400 dark:text-slate-400'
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
                            className="w-6 h-6 inline-flex sm:hidden sm:group-hover:inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-blue-400 hover:bg-slate-200/60 dark:hover:bg-white/[0.06] transition-colors"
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
                  <div className="mt-4 pt-3 border-t border-slate-200/70 dark:border-white/[0.08]">
                    <button
                      type="button"
                      onClick={() => setClientArchivedFolderOpen((open) => !open)}
                      aria-expanded={clientArchivedFolderOpen}
                      className="w-full h-9 flex items-center justify-between gap-2 px-2.5 rounded-lg border border-slate-200/70 dark:border-white/[0.08] bg-slate-100/60 dark:bg-white/[0.03] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200/60 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-[#F1F5F9] transition-colors text-left"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        {clientArchivedFolderOpen ? (
                          <FolderOpen className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                        ) : (
                          <Folder className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                        )}
                        <span className="text-[14px] font-medium truncate">Archived</span>
                      </span>
                      <span className="flex items-center gap-1 text-[12.5px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8] shrink-0">
                        <span>{activeClientGroup.archivedProjects.length}</span>
                        {clientArchivedFolderOpen ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                      </span>
                    </button>

                    {clientArchivedFolderOpen && (
                      <ul className="mt-1.5 space-y-0.5 pl-1">
                        {activeClientGroup.archivedProjects.map((project) => {
                          const isSelected = selectedProjectId === project.id;
                          const totalSecs = projectSecondsMap.get(project.id) || 0;

                          return (
                            <li key={project.id}>
                              <div
                                className={`group flex items-center gap-0.5 rounded-md transition-colors ${
                                  isSelected
                                    ? 'bg-slate-200/75 dark:bg-white/[0.08] text-slate-900 dark:text-slate-100'
                                    : 'text-slate-400 dark:text-slate-400 hover:bg-slate-200/40 dark:hover:bg-white/[0.04] hover:text-slate-700 dark:hover:text-slate-300'
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    onSelectProject(project.id);
                                    onInspectItem?.({ kind: 'project', id: project.id });
                                    onCloseMobile();
                                  }}
                                  className="flex-1 min-w-0 h-8 flex items-center justify-between gap-2 pl-2.5 pr-2 text-left"
                                >
                                  <span className="flex items-center gap-2 min-w-0">
                                    {project.completed ? (
                                      <CheckCircle2
                                        className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400 shrink-0"
                                        aria-label="Completed"
                                      />
                                    ) : (
                                      <span
                                        className="w-2 h-2 rounded-full shrink-0 opacity-45"
                                        style={{ backgroundColor: project.color }}
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span className="text-[12.5px] font-medium truncate">
                                      {project.name}
                                    </span>
                                  </span>
                                  <span className="text-[12.5px] font-mono tabular-nums shrink-0 opacity-75">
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

      {/* Bottom Section: Minimal Theme Toggle & Settings/Backup */}
      <div className="p-3 border-t border-slate-200/80 dark:border-white/[0.06] space-y-0.5 shrink-0">
        <PWAInstallButton onActionComplete={onCloseMobile} />

        <button
          type="button"
          onClick={toggleTheme}
          className="w-full h-8 flex items-center gap-2.5 px-2.5 text-sm font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-200/40 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-slate-100 rounded-md transition-colors whitespace-nowrap"
          aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {isDark ? (
            <Sun className="w-4 h-4 text-slate-400 shrink-0" />
          ) : (
            <Moon className="w-4 h-4 text-slate-400 shrink-0" />
          )}
          <span>{isDark ? 'Light Mode' : 'Dark Mode'}</span>
        </button>

        <button
          type="button"
          disabled={syncingJson}
          onClick={() => void handleQuickSync()}
          title={syncTooltip}
          aria-label="Sync JSON backup"
          className="w-full h-8 flex items-center gap-2.5 px-2.5 text-sm font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-200/40 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap"
        >
          <RefreshCw
            className={`w-4 h-4 shrink-0 ${
              syncingJson
                ? 'animate-spin text-blue-500'
                : syncFeedback?.type === 'ok'
                  ? 'text-emerald-500'
                  : syncFeedback?.type === 'err'
                    ? 'text-red-500'
                    : 'text-slate-400'
            }`}
          />
          <span
            className={`truncate ${
              syncFeedback?.type === 'ok'
                ? 'text-emerald-600 dark:text-emerald-400'
                : syncFeedback?.type === 'err'
                  ? 'text-red-600 dark:text-red-400'
                  : ''
            }`}
          >
            {syncingJson ? 'Syncing...' : syncFeedback ? syncFeedback.text : 'Sync JSON'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenSettings();
            onCloseMobile();
          }}
          className="w-full h-8 flex items-center gap-2.5 px-2.5 text-sm font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-200/40 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-slate-100 rounded-md transition-colors whitespace-nowrap"
        >
          <Settings className="w-4 h-4 text-slate-400 shrink-0" />
          <span>Settings &amp; Backup</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0 h-screen sticky top-0 no-print">
        {content}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-900/40 dark:bg-black/70 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 flex h-full">{content}</div>
        </div>
      )}
    </>
  );
});
