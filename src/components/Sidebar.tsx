import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  Layers,
  Minus,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatDecimalHours, getDeadlineMeta } from '../lib/formatters';
import { getAllClientReplyHistory } from '../lib/geminiEmailService';
import { resolveBackupFileName } from '../lib/localStorageService';
import {
  CLIENT_TIME_ZONE_OPTIONS,
  getClientLocalTimeInfo,
  getProjectStalenessInfo,
  stepTimeZoneByHours,
} from '../lib/productivityUtils';
import {
  FIELD_LIMITS,
  PROJECT_PALETTE,
  type BillingType,
  type WorkspaceTab,
} from '../types/models';
import { PWAInstallButton } from './PWAInstallButton';

interface SidebarProps {
  selectedProjectId: string | 'all';
  selectedClientId: string | null;
  onSelectClient: (clientId: string | null) => void;
  onSelectTab: (tab: WorkspaceTab) => void;
  onSelectProject: (projectId: string | 'all') => void;
  onOpenSettings: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  selectedProjectId,
  selectedClientId,
  onSelectClient,
  onSelectTab,
  onSelectProject,
  onOpenSettings,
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
    createClient,
    updateClient,
    reorderClients,
    deleteClient,
    createProject,
    updateProject,
    toggleProjectStatus,
    reorderProjects,
    deleteProject,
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

  // Inline delete confirmation state (no browser confirm popups)
  const [confirmDeleteClientId, setConfirmDeleteClientId] = useState<string | null>(null);
  const [confirmDeleteProjectId, setConfirmDeleteProjectId] = useState<string | null>(null);

  // Inline edit state for clients (name + timeZone + weeklyHourCap) & projects
  const [editingClientId, setEditingClientId] = useState<string | null>(null);
  const [editingClientName, setEditingClientName] = useState('');
  const [editingClientTimeZone, setEditingClientTimeZone] = useState('');
  const [editingClientWeeklyCap, setEditingClientWeeklyCap] = useState('');
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [editingProjectName, setEditingProjectName] = useState('');

  // Inline client creation state
  const [addingClient, setAddingClient] = useState(false);
  const [newClientName, setNewClientName] = useState('');
  const [newClientTimeZone, setNewClientTimeZone] = useState('');
  const [newClientWeeklyCap, setNewClientWeeklyCap] = useState('');

  // Inline project creation state (inside Active Client view)
  const [addingProject, setAddingProject] = useState(false);
  const [newProjName, setNewProjName] = useState('');
  const [newProjColorIndex, setNewProjColorIndex] = useState(0);
  const [newProjBillingType, setNewProjBillingType] = useState<BillingType>('fixed');
  const [newProjAmount, setNewProjAmount] = useState('1500');
  const [newProjDeadline, setNewProjDeadline] = useState('');
  const [newProjWeeklyCap, setNewProjWeeklyCap] = useState('');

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

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects]
  );

  const archivedProjects = useMemo(
    () => projects.filter((p) => p.status === 'archived'),
    [projects]
  );

  // Lifetime tracked seconds per project (including active timer)
  const projectSecondsMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of timeEntries) {
      map.set(entry.projectId, (map.get(entry.projectId) || 0) + entry.durationSeconds);
    }
    if (activeTimer?.projectId) {
      map.set(
        activeTimer.projectId,
        (map.get(activeTimer.projectId) || 0) + elapsedSeconds
      );
    }
    return map;
  }, [timeEntries, activeTimer, elapsedSeconds]);

  // Group active and archived projects under Clients
  const clientGroups = useMemo(() => {
    const activeByClientId = new Map<string, typeof projects>();
    const archivedByClientId = new Map<string, typeof projects>();
    for (const client of clients) {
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
        const matchByName = clients.find(
          (c) => c.name.toLowerCase() === (proj.client || '').toLowerCase()
        );
        if (matchByName) {
          targetMap.get(matchByName.id)!.push(proj);
        } else {
          unassignedBucket.push(proj);
        }
      }
    }

    const groups = clients.map((client) => ({
      id: client.id,
      name: client.name,
      timeZone: client.timeZone || '',
      weeklyHourCap: client.weeklyHourCap,
      projects: activeByClientId.get(client.id) || [],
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
  }, [clients, projects]);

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
      setAddingProject(false);
    }
  }, [activeClientId, clientGroups, setActiveClientId]);

  // Return to Clients list automatically if all archived projects are restored or deleted
  useEffect(() => {
    if (viewingArchived && archivedProjects.length === 0) {
      setViewingArchived(false);
    }
  }, [viewingArchived, archivedProjects.length]);

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newClientName.trim();
    if (!cleaned) return;
    const parsedCap = parseFloat(newClientWeeklyCap);
    const weeklyHourCap =
      Number.isFinite(parsedCap) && parsedCap > 0 ? Math.min(168, parsedCap) : undefined;
    const clientId = await createClient(cleaned, {
      timeZone: newClientTimeZone || undefined,
      weeklyHourCap,
    });
    setNewClientName('');
    setNewClientTimeZone('');
    setNewClientWeeklyCap('');
    setAddingClient(false);
    // Drill straight into the new client so the user can add its first project immediately
    setActiveClientId(clientId);
    setAddingProject(true);
    setNewProjName('');
    setNewProjBillingType('fixed');
    setNewProjAmount('1500');
    setNewProjDeadline('');
    setNewProjWeeklyCap('');
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClientGroup) return;
    const cleaned = newProjName.trim();
    if (!cleaned) return;

    const color = PROJECT_PALETTE[newProjColorIndex % PROJECT_PALETTE.length];
    const parsedAmount = Math.max(0, parseFloat(newProjAmount) || 0);
    const parsedCap = parseFloat(newProjWeeklyCap);
    const weeklyHourCap =
      Number.isFinite(parsedCap) && parsedCap > 0 ? Math.min(168, parsedCap) : undefined;

    const id = await createProject({
      name: cleaned,
      client: activeClientGroup.name,
      clientId: activeClientGroup.id === '__unassigned__' ? undefined : activeClientGroup.id,
      color,
      billingType: newProjBillingType,
      hourlyRate: newProjBillingType === 'hourly' ? parsedAmount : 0,
      fixedAmount: newProjBillingType === 'fixed' ? parsedAmount : 0,
      budgetHours: 0,
      weeklyHourCap,
      deadline: newProjDeadline,
    });

    setNewProjName('');
    setNewProjDeadline('');
    setNewProjWeeklyCap('');
    setNewProjColorIndex((i) => (i + 1) % PROJECT_PALETTE.length);
    setAddingProject(false);
    onSelectProject(id);
    onSelectTab('focus');
    onCloseMobile();
  };

  const handleSaveClientRename = async (e: React.FormEvent, clientId: string) => {
    e.preventDefault();
    const cleaned = editingClientName.trim();
    if (!cleaned) return;
    const parsedCap = parseFloat(editingClientWeeklyCap);
    const weeklyHourCap =
      editingClientWeeklyCap.trim() === ''
        ? null
        : Number.isFinite(parsedCap) && parsedCap > 0
          ? Math.min(168, parsedCap)
          : null;
    await updateClient(clientId, {
      name: cleaned,
      timeZone: editingClientTimeZone,
      weeklyHourCap,
    });
    setEditingClientId(null);
    setEditingClientName('');
    setEditingClientTimeZone('');
    setEditingClientWeeklyCap('');
  };

  const managedClientIds = useMemo(
    () => clientGroups.filter((g) => g.id !== '__unassigned__').map((g) => g.id),
    [clientGroups]
  );

  const handleMoveClient = async (clientId: string, direction: 'up' | 'down') => {
    const idx = managedClientIds.indexOf(clientId);
    if (idx === -1) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= managedClientIds.length) return;
    const nextIds = [...managedClientIds];
    [nextIds[idx], nextIds[targetIdx]] = [nextIds[targetIdx], nextIds[idx]];
    await reorderClients(nextIds);
  };

  const handleMoveProject = async (
    projectIds: string[],
    projectId: string,
    direction: 'up' | 'down'
  ) => {
    const idx = projectIds.indexOf(projectId);
    if (idx === -1) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= projectIds.length) return;
    const nextIds = [...projectIds];
    [nextIds[idx], nextIds[targetIdx]] = [nextIds[targetIdx], nextIds[idx]];
    await reorderProjects(nextIds);
  };

  const handleSaveProjectRename = async (
    e: React.FormEvent,
    project: (typeof activeProjects)[number]
  ) => {
    e.preventDefault();
    const cleaned = editingProjectName.trim();
    if (!cleaned) return;
    await updateProject(project.id, {
      name: cleaned,
      client: project.client,
      clientId: project.clientId,
      color: project.color,
      billingType: project.billingType,
      hourlyRate: project.hourlyRate,
      fixedAmount: project.fixedAmount,
      budgetHours: project.budgetHours,
    });
    setEditingProjectId(null);
    setEditingProjectName('');
  };

  const renderTimeZonePicker = (
    value: string,
    onChange: (next: string) => void,
    ariaLabel: string
  ) => {
    const hasCustomLegacyValue =
      Boolean(value) && !CLIENT_TIME_ZONE_OPTIONS.some((tz) => tz.value === value);
    const preview = value ? getClientLocalTimeInfo(value) : null;

    return (
      <div className="space-y-1">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChange(stepTimeZoneByHours(value, -1))}
            title="Decrease by 1 hour"
            aria-label="Decrease time zone by 1 hour"
            className="w-7 h-7 inline-flex items-center justify-center rounded-md bg-slate-50 dark:bg-[#0B0D12] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.08] transition-colors shrink-0"
          >
            <Minus className="w-3 h-3" />
          </button>
          <select
            aria-label={ariaLabel}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="flex-1 min-w-0 h-7 px-1.5 text-sm font-mono bg-slate-50 dark:bg-[#0B0D12] text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-white/[0.08] rounded-md focus:outline-none focus:border-blue-500"
          >
            <option value="">Time Zone (UTC ±h)</option>
            {hasCustomLegacyValue && <option value={value}>{value}</option>}
            {CLIENT_TIME_ZONE_OPTIONS.map((tz) => (
              <option key={tz.value} value={tz.value}>
                {tz.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => onChange(stepTimeZoneByHours(value, 1))}
            title="Increase by 1 hour"
            aria-label="Increase time zone by 1 hour"
            className="w-7 h-7 inline-flex items-center justify-center rounded-md bg-slate-50 dark:bg-[#0B0D12] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.08] transition-colors shrink-0"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>
        {preview && (
          <div className="flex items-center justify-between px-1 text-[12.5px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  preview.isBusinessHours ? 'bg-emerald-500' : 'bg-amber-400'
                }`}
                aria-hidden="true"
              />
              <span>{preview.formattedTime}</span>
            </span>
            <button
              type="button"
              onClick={() => onChange('')}
              className="font-sans text-sm text-slate-400 hover:text-slate-700 dark:hover:text-slate-100"
            >
              Clear
            </button>
          </div>
        )}
      </div>
    );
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
            setAddingProject(false);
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
          /* GLOBAL ARCHIVED PROJECTS DRILL-DOWN VIEW */
          <div>
            <button
              type="button"
              onClick={() => {
                setViewingArchived(false);
                setConfirmDeleteProjectId(null);
              }}
              className="w-full mb-3 flex items-center gap-1.5 px-2 py-1 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md hover:bg-slate-200/40 dark:hover:bg-white/[0.04] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span>Back to Clients</span>
            </button>

            <div className="px-2.5 mb-2.5 flex items-center justify-between gap-2">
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
                const isConfirmingProjDelete = confirmDeleteProjectId === project.id;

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
                          onCloseMobile();
                        }}
                        className="flex-1 min-w-0 py-1.5 flex items-center justify-between gap-2 pl-2.5 pr-1 text-left"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0 opacity-50"
                            style={{ backgroundColor: project.color }}
                            aria-hidden="true"
                          />
                          <span className="min-w-0">
                            <span className="block text-sm font-medium truncate">
                              {project.name}
                            </span>
                            <span className="block text-[12.5px] text-slate-400 dark:text-slate-400 truncate">
                              {project.client || 'Personal'}
                            </span>
                          </span>
                        </span>
                        <span className="text-[12.5px] font-mono tabular-nums text-slate-400 dark:text-slate-400 shrink-0">
                          {formatDecimalHours(totalSecs, 1)}
                        </span>
                      </button>

                      <div className="mr-1 flex items-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteProjectId(null);
                            void toggleProjectStatus(project.id, 'active');
                            onSelectProject(project.id);
                            onSelectTab('focus');
                          }}
                          aria-label={`Restore project ${project.name}`}
                          title="Restore to active"
                          className="w-6 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 transition-colors"
                        >
                          <ArchiveRestore className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteProjectId(
                              isConfirmingProjDelete ? null : project.id
                            );
                          }}
                          aria-label={`Delete project ${project.name}`}
                          title={`Delete ${project.name}`}
                          className="w-6 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {isConfirmingProjDelete && (
                      <div className="mt-1 mb-1.5 mx-1 p-2 rounded-md bg-white dark:bg-[#141720] border border-red-200 dark:border-red-500/30 flex items-center justify-between gap-2">
                        <span className="text-[12.5px] text-slate-600 dark:text-slate-300 truncate">
                          Delete project?
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteProjectId(null)}
                            className="px-2 py-0.5 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void deleteProject(project.id);
                              setConfirmDeleteProjectId(null);
                            }}
                            className="px-2 py-0.5 text-sm font-medium text-white bg-red-600 hover:bg-red-500 rounded transition-colors"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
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
                onClick={() => {
                  setAddingClient((v) => !v);
                  setNewClientName('');
                }}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap"
              >
                <Plus className="w-3 h-3" />
                <span>Add Client</span>
              </button>
            </div>

            {addingClient && (
              <form
                onSubmit={(e) => void handleCreateClient(e)}
                className="mb-3 p-2.5 rounded-lg bg-white dark:bg-[#141720] border border-slate-200 dark:border-white/[0.08] space-y-2"
              >
                <input
                  type="text"
                  autoFocus
                  maxLength={FIELD_LIMITS.PROJECT_CLIENT_MAX}
                  value={newClientName}
                  onChange={(e) => setNewClientName(e.target.value)}
                  placeholder="Client name..."
                  className="w-full text-sm bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:outline-none"
                />
                {renderTimeZonePicker(
                  newClientTimeZone,
                  setNewClientTimeZone,
                  'Client time zone (UTC +/- hour)'
                )}
                <div className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/[0.08] rounded-md px-2 py-1">
                  <label
                    htmlFor="sidebar-new-client-cap"
                    className="text-[12.5px] text-slate-500 dark:text-slate-400 whitespace-nowrap"
                  >
                    Weekly Cap <span className="opacity-65">(opt)</span>
                  </label>
                  <div className="inline-flex items-center gap-0.5">
                    <input
                      id="sidebar-new-client-cap"
                      type="number"
                      min="0"
                      max="168"
                      step="0.5"
                      value={newClientWeeklyCap}
                      onChange={(e) => setNewClientWeeklyCap(e.target.value)}
                      placeholder="—"
                      className="w-12 text-right font-mono tabular-nums text-sm bg-transparent text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    />
                    <span className="text-[12.5px] text-slate-400">h/w</span>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setAddingClient(false);
                      setNewClientName('');
                      setNewClientTimeZone('');
                      setNewClientWeeklyCap('');
                    }}
                    className="px-2 py-1 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!newClientName.trim()}
                    className="px-2.5 py-1 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 rounded transition-colors"
                  >
                    Add
                  </button>
                </div>
              </form>
            )}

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
                  const isConfirmingDelete = confirmDeleteClientId === group.id;
                  const isEditingThisClient = editingClientId === group.id;
                  const canManageClient = group.id !== '__unassigned__';
                  const managedIdx = canManageClient ? managedClientIds.indexOf(group.id) : -1;
                  const canReorderClients = canManageClient && managedClientIds.length > 1;
                  const isFirstClient = managedIdx === 0;
                  const isLastClient = managedIdx === managedClientIds.length - 1;

                  return (
                    <li key={group.id}>
                      {isEditingThisClient ? (
                        <form
                          onSubmit={(e) => void handleSaveClientRename(e, group.id)}
                          className="p-2 rounded-md bg-white dark:bg-[#141720] border border-slate-200 dark:border-white/[0.1] space-y-1.5"
                        >
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              autoFocus
                              maxLength={FIELD_LIMITS.PROJECT_CLIENT_MAX}
                              value={editingClientName}
                              onChange={(e) => setEditingClientName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  setEditingClientId(null);
                                  setEditingClientName('');
                                }
                              }}
                              aria-label="Edit client name"
                              className="flex-1 min-w-0 px-1.5 py-0.5 text-sm bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={!editingClientName.trim()}
                              aria-label="Save client settings"
                              className="w-6 h-6 inline-flex items-center justify-center rounded text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 disabled:opacity-40 shrink-0"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingClientId(null);
                                setEditingClientName('');
                              }}
                              aria-label="Cancel client edit"
                              className="w-6 h-6 inline-flex items-center justify-center rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          {renderTimeZonePicker(
                            editingClientTimeZone,
                            setEditingClientTimeZone,
                            'Edit client time zone (UTC +/- hour)'
                          )}
                          <div className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/[0.08] rounded px-1.5 py-0.5">
                            <span className="text-[12.5px] text-slate-500 dark:text-slate-400">
                              Weekly Cap (h)
                            </span>
                            <input
                              type="number"
                              min="0"
                              max="168"
                              step="0.5"
                              value={editingClientWeeklyCap}
                              onChange={(e) => setEditingClientWeeklyCap(e.target.value)}
                              placeholder="None"
                              aria-label="Edit client weekly hour cap"
                              className="w-14 text-right font-mono tabular-nums text-sm bg-transparent text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                            />
                          </div>
                        </form>
                      ) : (
                        <div
                          className={`group flex items-center gap-0.5 rounded-md transition-colors ${
                            hasSelectedProject
                              ? 'text-slate-900 dark:text-slate-100 bg-slate-200/50 dark:bg-white/[0.05]'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/40 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setActiveClientId(group.id);
                              setAddingProject(false);
                              setConfirmDeleteClientId(null);
                              setConfirmDeleteProjectId(null);
                              setEditingClientId(null);
                              setEditingProjectId(null);
                            }}
                            className="flex-1 min-w-0 h-9 flex items-center justify-between gap-1.5 pl-2.5 pr-1 text-left"
                          >
                            <span className="flex items-center gap-2 min-w-0">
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
                          </button>

                          {canManageClient && (
                            <div className="mr-1 flex items-center gap-0.5 shrink-0">
                              {canReorderClients && (
                                <div className="inline-flex items-center">
                                  <button
                                    type="button"
                                    disabled={isFirstClient}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleMoveClient(group.id, 'up');
                                    }}
                                    aria-label={`Move client ${group.name} up`}
                                    title="Move up"
                                    className="w-5 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-white/[0.06] disabled:opacity-25 disabled:pointer-events-none transition-colors"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isLastClient}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleMoveClient(group.id, 'down');
                                    }}
                                    aria-label={`Move client ${group.name} down`}
                                    title="Move down"
                                    className="w-5 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-white/[0.06] disabled:opacity-25 disabled:pointer-events-none transition-colors"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                              <div className="inline-flex sm:hidden sm:group-hover:inline-flex items-center">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setConfirmDeleteClientId(null);
                                    setEditingClientId(group.id);
                                    setEditingClientName(group.name);
                                    setEditingClientTimeZone(group.timeZone || '');
                                    setEditingClientWeeklyCap(
                                      group.weeklyHourCap ? String(group.weeklyHourCap) : ''
                                    );
                                  }}
                                  aria-label={`Edit client ${group.name}`}
                                  title={`Edit ${group.name} (Name, Time Zone, Cap)`}
                                  className="w-5 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-white/[0.06] transition-colors"
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingClientId(null);
                                    setConfirmDeleteClientId(
                                      isConfirmingDelete ? null : group.id
                                    );
                                  }}
                                  aria-label={`Delete client ${group.name}`}
                                  title={`Delete ${group.name}`}
                                  className="w-5 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {isConfirmingDelete && (
                        <div className="mt-1 mb-1.5 mx-1 p-2 rounded-md bg-white dark:bg-[#141720] border border-red-200 dark:border-red-500/30 flex items-center justify-between gap-2">
                          <span className="text-[12.5px] text-slate-600 dark:text-slate-300 truncate">
                            Delete client?
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteClientId(null)}
                              className="px-2 py-0.5 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                void deleteClient(group.id);
                                setConfirmDeleteClientId(null);
                              }}
                              className="px-2 py-0.5 text-sm font-medium text-white bg-red-600 hover:bg-red-500 rounded transition-colors"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {archivedProjects.length > 0 && (
              <div className="mt-4 pt-3 border-t border-slate-200/70 dark:border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => {
                    setViewingArchived(true);
                    setActiveClientId(null);
                    setConfirmDeleteClientId(null);
                    setConfirmDeleteProjectId(null);
                    setEditingClientId(null);
                    setEditingProjectId(null);
                  }}
                  className="group w-full h-10 flex items-center justify-between gap-2 px-2.5 rounded-lg border border-slate-200/70 dark:border-white/[0.08] bg-slate-100/60 dark:bg-white/[0.03] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-200/60 dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-[#F1F5F9] transition-colors text-left"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Folder className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span className="text-[14px] font-medium truncate">Archived</span>
                  </span>
                  <span className="flex items-center gap-1 text-[12.5px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8] shrink-0">
                    <span>{archivedProjects.length}</span>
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
                setAddingProject(false);
                setConfirmDeleteClientId(null);
                setConfirmDeleteProjectId(null);
                setEditingClientId(null);
                setEditingProjectId(null);
              }}
              className="w-full mb-3 flex items-center gap-1.5 px-2 py-1 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-md hover:bg-slate-200/40 dark:hover:bg-white/[0.04] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span>Back to Clients</span>
            </button>

            {editingClientId === activeClientGroup.id ? (
              <form
                onSubmit={(e) => void handleSaveClientRename(e, activeClientGroup.id)}
                className="mb-3 p-2 rounded-md bg-white dark:bg-[#141720] border border-slate-200 dark:border-white/[0.1] space-y-1.5"
              >
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    autoFocus
                    maxLength={FIELD_LIMITS.PROJECT_CLIENT_MAX}
                    value={editingClientName}
                    onChange={(e) => setEditingClientName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setEditingClientId(null);
                        setEditingClientName('');
                      }
                    }}
                    aria-label="Edit client name"
                    className="flex-1 min-w-0 px-1.5 py-0.5 text-sm font-medium bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!editingClientName.trim()}
                    aria-label="Save client settings"
                    className="w-6 h-6 inline-flex items-center justify-center rounded text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 disabled:opacity-40 shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingClientId(null);
                      setEditingClientName('');
                    }}
                    aria-label="Cancel client edit"
                    className="w-6 h-6 inline-flex items-center justify-center rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {renderTimeZonePicker(
                  editingClientTimeZone,
                  setEditingClientTimeZone,
                  'Edit client time zone (UTC +/- hour)'
                )}
                <div className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/[0.08] rounded px-1.5 py-0.5">
                  <span className="text-[12.5px] text-slate-500 dark:text-slate-400">
                    Weekly Cap (h)
                  </span>
                  <input
                    type="number"
                    min="0"
                    max="168"
                    step="0.5"
                    value={editingClientWeeklyCap}
                    onChange={(e) => setEditingClientWeeklyCap(e.target.value)}
                    placeholder="None"
                    aria-label="Edit client weekly hour cap"
                    className="w-14 text-right font-mono tabular-nums text-sm bg-transparent text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                </div>
              </form>
            ) : (
              <div className="px-2.5 mb-2.5 flex items-center justify-between gap-1">
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeClientGroup.name}
                </span>
                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setAddingProject((v) => !v);
                      setNewProjName('');
                      setNewProjBillingType('fixed');
                      setNewProjAmount('1500');
                      setNewProjDeadline('');
                      setNewProjWeeklyCap('');
                    }}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-200/50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Project</span>
                  </button>
                  {activeClientGroup.id !== '__unassigned__' && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteClientId(null);
                          setEditingClientId(activeClientGroup.id);
                          setEditingClientName(activeClientGroup.name);
                          setEditingClientTimeZone(activeClientGroup.timeZone || '');
                          setEditingClientWeeklyCap(
                            activeClientGroup.weeklyHourCap
                              ? String(activeClientGroup.weeklyHourCap)
                              : ''
                          );
                        }}
                        aria-label={`Edit client ${activeClientGroup.name}`}
                        title={`Edit ${activeClientGroup.name} (Name, Time Zone, Cap)`}
                        className="w-6 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/50 dark:hover:bg-white/[0.05] transition-colors"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingClientId(null);
                          setConfirmDeleteClientId(
                            confirmDeleteClientId === activeClientGroup.id
                              ? null
                              : activeClientGroup.id
                          );
                        }}
                        aria-label={`Delete client ${activeClientGroup.name}`}
                        title={`Delete ${activeClientGroup.name}`}
                        className="w-6 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {confirmDeleteClientId === activeClientGroup.id && (
              <div className="mb-3 mx-1 p-2 rounded-md bg-white dark:bg-[#141720] border border-red-200 dark:border-red-500/30 flex items-center justify-between gap-2">
                <span className="text-[12.5px] text-slate-600 dark:text-slate-300 truncate">
                  Delete {activeClientGroup.name}?
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteClientId(null)}
                    className="px-2 py-0.5 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void deleteClient(activeClientGroup.id);
                      setConfirmDeleteClientId(null);
                      setActiveClientId(null);
                    }}
                    className="px-2 py-0.5 text-sm font-medium text-white bg-red-600 hover:bg-red-500 rounded transition-colors"
                  >
                    Delete
                  </button>
                </div>
              </div>
            )}

            {addingProject && (
              <form
                onSubmit={(e) => void handleCreateProject(e)}
                className="mb-3 p-2.5 rounded-lg bg-white dark:bg-[#141720] border border-slate-200 dark:border-white/[0.08] space-y-2.5"
              >
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setNewProjColorIndex((i) => (i + 1) % PROJECT_PALETTE.length)
                    }
                    className="w-3.5 h-3.5 rounded-full shrink-0 ring-2 ring-slate-200 dark:ring-white/15"
                    style={{
                      backgroundColor:
                        PROJECT_PALETTE[newProjColorIndex % PROJECT_PALETTE.length],
                    }}
                    aria-label="Cycle project color"
                    title="Change color"
                  />
                  <input
                    type="text"
                    autoFocus
                    maxLength={FIELD_LIMITS.PROJECT_NAME_MAX}
                    value={newProjName}
                    onChange={(e) => setNewProjName(e.target.value)}
                    placeholder="Project name..."
                    className="flex-1 min-w-0 text-sm bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-100 dark:bg-white/[0.05] rounded-md">
                  <button
                    type="button"
                    onClick={() => {
                      setNewProjBillingType('fixed');
                      if (
                        !newProjAmount ||
                        newProjAmount === String(settings.defaultHourlyRate)
                      ) {
                        setNewProjAmount('1500');
                      }
                    }}
                    className={`py-1 text-sm font-medium rounded transition-colors ${
                      newProjBillingType === 'fixed'
                        ? 'bg-white dark:bg-white/[0.12] text-slate-900 dark:text-slate-100'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Fixed
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setNewProjBillingType('hourly');
                      if (!newProjAmount || newProjAmount === '1500') {
                        setNewProjAmount(String(settings.defaultHourlyRate));
                      }
                    }}
                    className={`py-1 text-sm font-medium rounded transition-colors ${
                      newProjBillingType === 'hourly'
                        ? 'bg-white dark:bg-white/[0.12] text-slate-900 dark:text-slate-100'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Hourly
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/[0.08] rounded-md px-2 py-1">
                  <span className="text-[12.5px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {newProjBillingType === 'fixed' ? 'Value ($)' : 'Rate ($/h)'}
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={newProjAmount}
                    onChange={(e) => setNewProjAmount(e.target.value)}
                    className="w-20 text-right font-mono tabular-nums text-sm font-medium bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/[0.08] rounded-md px-2 py-1">
                  <label
                    htmlFor="sidebar-new-proj-deadline"
                    className="text-[12.5px] text-slate-500 dark:text-slate-400 whitespace-nowrap"
                  >
                    Deadline <span className="opacity-65">(opt)</span>
                  </label>
                  <input
                    id="sidebar-new-proj-deadline"
                    type="date"
                    value={newProjDeadline}
                    onChange={(e) => setNewProjDeadline(e.target.value)}
                    className="w-[112px] text-right font-mono tabular-nums text-sm bg-transparent text-slate-800 dark:text-slate-100 focus:outline-none"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/[0.08] rounded-md px-2 py-1">
                  <label
                    htmlFor="sidebar-new-proj-cap"
                    className="text-[12.5px] text-slate-500 dark:text-slate-400 whitespace-nowrap"
                  >
                    Weekly Cap <span className="opacity-65">(opt)</span>
                  </label>
                  <div className="inline-flex items-center gap-0.5">
                    <input
                      id="sidebar-new-proj-cap"
                      type="number"
                      min="0"
                      max="168"
                      step="0.5"
                      value={newProjWeeklyCap}
                      onChange={(e) => setNewProjWeeklyCap(e.target.value)}
                      placeholder="—"
                      className="w-12 text-right font-mono tabular-nums text-sm bg-transparent text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    />
                    <span className="text-[12.5px] text-slate-400">h/w</span>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAddingProject(false)}
                    className="px-2 py-1 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!newProjName.trim()}
                    className="px-2.5 py-1 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 rounded transition-colors"
                  >
                    Create
                  </button>
                </div>
              </form>
            )}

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
                {activeClientGroup.projects.map((project, projIdx) => {
                  const isSelected = selectedProjectId === project.id;
                  const totalSecs = projectSecondsMap.get(project.id) || 0;
                  const isTrackingThis =
                    activeTimer?.projectId === project.id && !activeTimer.isPaused;
                  const isConfirmingProjDelete = confirmDeleteProjectId === project.id;
                  const isEditingThisProject = editingProjectId === project.id;
                  const deadlineMeta = getDeadlineMeta(project.deadline, false);
                  const staleDays = staleProjectMap.get(project.id) || 0;
                  const clientActiveProjectIds = activeClientGroup.projects.map((p) => p.id);
                  const canReorderProjects = clientActiveProjectIds.length > 1;
                  const isFirstProject = projIdx === 0;
                  const isLastProject = projIdx === clientActiveProjectIds.length - 1;

                  return (
                    <li key={project.id}>
                      {isEditingThisProject ? (
                        <form
                          onSubmit={(e) => void handleSaveProjectRename(e, project)}
                          className="p-1.5 rounded-md bg-white dark:bg-[#141720] border border-slate-200 dark:border-white/[0.1] flex items-center gap-1"
                        >
                          <input
                            type="text"
                            autoFocus
                            maxLength={FIELD_LIMITS.PROJECT_NAME_MAX}
                            value={editingProjectName}
                            onChange={(e) => setEditingProjectName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                setEditingProjectId(null);
                                setEditingProjectName('');
                              }
                            }}
                            aria-label="Edit project name"
                            className="flex-1 min-w-0 px-1.5 py-0.5 text-sm bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={!editingProjectName.trim()}
                            aria-label="Save project name"
                            className="w-6 h-6 inline-flex items-center justify-center rounded text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 disabled:opacity-40 shrink-0"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingProjectId(null);
                              setEditingProjectName('');
                            }}
                            aria-label="Cancel project rename"
                            className="w-6 h-6 inline-flex items-center justify-center rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </form>
                      ) : (
                        <div
                          className={`group flex items-center gap-0.5 rounded-md transition-colors ${
                            isSelected
                              ? 'bg-slate-200/75 dark:bg-white/[0.08] text-slate-900 dark:text-slate-100'
                              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/40 dark:hover:bg-white/[0.04] hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectProject(project.id);
                              onCloseMobile();
                            }}
                            className={`flex-1 min-w-0 flex items-center justify-between gap-2 pl-2.5 pr-1 text-left ${
                              deadlineMeta ? 'py-1.5' : 'h-9'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: project.color }}
                                aria-hidden="true"
                              />
                              <span className="min-w-0">
                                <span className="flex items-center gap-1.5 min-w-0">
                                  <span className="text-sm font-medium truncate">
                                    {project.name}
                                  </span>
                                  {staleDays > 0 && (
                                    <span
                                      className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                                      title={`No activity or reply for ${staleDays} days`}
                                      aria-label={`No activity or reply for ${staleDays} days`}
                                    />
                                  )}
                                </span>
                                {deadlineMeta && (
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
                          </button>

                          <div className="mr-1 flex items-center gap-0.5 shrink-0">
                            {canReorderProjects && (
                              <div className="inline-flex items-center">
                                <button
                                  type="button"
                                  disabled={isFirstProject}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleMoveProject(
                                      clientActiveProjectIds,
                                      project.id,
                                      'up'
                                    );
                                  }}
                                  aria-label={`Move project ${project.name} up`}
                                  title="Move up"
                                  className="w-5 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-white/[0.06] disabled:opacity-25 disabled:pointer-events-none transition-colors"
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={isLastProject}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleMoveProject(
                                      clientActiveProjectIds,
                                      project.id,
                                      'down'
                                    );
                                  }}
                                  aria-label={`Move project ${project.name} down`}
                                  title="Move down"
                                  className="w-5 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-white/[0.06] disabled:opacity-25 disabled:pointer-events-none transition-colors"
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>
                              </div>
                            )}
                            <div className="inline-flex sm:hidden sm:group-hover:inline-flex items-center">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmDeleteProjectId(null);
                                  setEditingProjectId(project.id);
                                  setEditingProjectName(project.name);
                                }}
                                aria-label={`Rename project ${project.name}`}
                                title={`Rename ${project.name}`}
                                className="w-5 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-white/[0.06] transition-colors"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditingProjectId(null);
                                  setConfirmDeleteProjectId(null);
                                  void toggleProjectStatus(project.id, 'archived');
                                }}
                                aria-label={`Archive project ${project.name}`}
                                title={`Archive ${project.name}`}
                                className="w-5 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10 transition-colors"
                              >
                                <Archive className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditingProjectId(null);
                                  setConfirmDeleteProjectId(
                                    isConfirmingProjDelete ? null : project.id
                                  );
                                }}
                                aria-label={`Delete project ${project.name}`}
                                title={`Delete ${project.name}`}
                                className="w-5 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      )}

                      {isConfirmingProjDelete && (
                        <div className="mt-1 mb-1.5 mx-1 p-2 rounded-md bg-white dark:bg-[#141720] border border-red-200 dark:border-red-500/30 flex items-center justify-between gap-2">
                          <span className="text-[12.5px] text-slate-600 dark:text-slate-300 truncate">
                            Delete project?
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteProjectId(null)}
                              className="px-2 py-0.5 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                void deleteProject(project.id);
                                setConfirmDeleteProjectId(null);
                              }}
                              className="px-2 py-0.5 text-sm font-medium text-white bg-red-600 hover:bg-red-500 rounded transition-colors"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      )}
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
                        const isConfirmingProjDelete = confirmDeleteProjectId === project.id;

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
                                  onCloseMobile();
                                }}
                                className="flex-1 min-w-0 h-8 flex items-center justify-between gap-2 pl-2.5 pr-1 text-left"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0 opacity-45"
                                    style={{ backgroundColor: project.color }}
                                    aria-hidden="true"
                                  />
                                  <span className="text-[12.5px] font-medium truncate">
                                    {project.name}
                                  </span>
                                </span>
                                <span className="text-[12.5px] font-mono tabular-nums shrink-0 opacity-75">
                                  {formatDecimalHours(totalSecs, 1)}
                                </span>
                              </button>

                              <div className="mr-1 flex items-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setConfirmDeleteProjectId(null);
                                    void toggleProjectStatus(project.id, 'active');
                                    onSelectProject(project.id);
                                    onSelectTab('focus');
                                  }}
                                  aria-label={`Restore project ${project.name}`}
                                  title="Restore to active"
                                  className="w-6 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 transition-colors"
                                >
                                  <ArchiveRestore className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setConfirmDeleteProjectId(
                                      isConfirmingProjDelete ? null : project.id
                                    );
                                  }}
                                  aria-label={`Delete project ${project.name}`}
                                  title={`Delete ${project.name}`}
                                  className="w-6 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            {isConfirmingProjDelete && (
                              <div className="mt-1 mb-1.5 mx-1 p-2 rounded-md bg-white dark:bg-[#141720] border border-red-200 dark:border-red-500/30 flex items-center justify-between gap-2">
                                <span className="text-[12.5px] text-slate-600 dark:text-slate-300 truncate">
                                  Delete project?
                                </span>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteProjectId(null)}
                                    className="px-2 py-0.5 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void deleteProject(project.id);
                                      setConfirmDeleteProjectId(null);
                                    }}
                                    className="px-2 py-0.5 text-sm font-medium text-white bg-red-600 hover:bg-red-500 rounded transition-colors"
                                  >
                                    Delete
                                  </button>
                                </div>
                              </div>
                            )}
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
}
