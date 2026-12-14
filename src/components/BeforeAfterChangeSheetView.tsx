import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronDown,
  Clock,
  FileDown,
  FolderOpen,
  GripVertical,
  ImageOff,
  Loader2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { projectMatchesClient } from '../lib/analytics';
import { formatHoursMinutes } from '../lib/formatters';
import {
  CAPTURE_IMAGE_UPDATED_EVENT,
  CHANGE_SHEET_ACCENT_THEMES,
  exportBeforeAfterChangeSheetPdf,
  formatCaptureTimestamp,
  loadChangeSheetDesignConfig,
  loadTaskCaptureDataUrl,
  saveChangeSheetDesignConfig,
  type ChangeSheetDesignConfig,
} from '../lib/captureService';
import type { CaptureSlot, Task } from '../types/models';
import {
  ChangeSheetCustomizeMenu,
  countHiddenSheetElements,
} from './ChangeSheetCustomizeMenu';
import { ScreenCaptureModal } from './ScreenCaptureModal';

interface BeforeAfterChangeSheetViewProps {
  selectedProjectId: string | 'all';
}

function getTaskCaptureRank(task: Task): number {
  const hasBefore = Boolean(task.beforeImagePath);
  const hasAfter = Boolean(task.afterImagePath);
  if (hasBefore && hasAfter) return 2;
  if (hasBefore || hasAfter) return 1;
  return 0;
}

function getTaskCaptureStatusLabel(task: Task): string {
  const hasBefore = Boolean(task.beforeImagePath);
  const hasAfter = Boolean(task.afterImagePath);
  if (hasBefore && hasAfter) return 'Before + After';
  if (hasBefore) return 'Before only';
  if (hasAfter) return 'After only';
  return 'No captures';
}

const CHANGE_SHEET_TASK_ORDER_KEY = 'cadence_change_sheet_task_order_v1';
const CHANGE_SHEET_CUSTOM_TIME_KEY = 'cadence_change_sheet_custom_time_v1';

function readSavedTaskOrderMap(): Record<string, string[]> {
  try {
    const raw = window.localStorage.getItem(CHANGE_SHEET_TASK_ORDER_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

function readSavedCustomTimeMap(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(CHANGE_SHEET_CUSTOM_TIME_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function formatTaskLoggedTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  if (safe <= 0) return '';
  if (safe < 60) return '< 1m';
  return formatHoursMinutes(safe);
}

export function BeforeAfterChangeSheetView({
  selectedProjectId,
}: BeforeAfterChangeSheetViewProps) {
  const { clients, projects, tasks, timeEntries, settings } = useWorkspace();
  const backupDir = settings?.jsonBackupPath || '';

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  // Pick smart defaults: prefer scoped project, otherwise first project with captured To-Dos
  const initialSelection = useMemo(() => {
    if (selectedProjectId !== 'all') {
      const scoped = projectMap.get(selectedProjectId);
      if (scoped) {
        return {
          clientId: scoped.clientId || 'all',
          projectId: scoped.id,
        };
      }
    }
    const capturedTask = tasks.find((t) => t.beforeImagePath || t.afterImagePath);
    if (capturedTask) {
      const proj = projectMap.get(capturedTask.projectId);
      if (proj) {
        return {
          clientId: proj.clientId || 'all',
          projectId: proj.id,
        };
      }
    }
    const firstProj = projects.find((p) => p.status === 'active' && !p.isSystemMisc) || projects[0];
    return {
      clientId: firstProj?.clientId || clients[0]?.id || 'all',
      projectId: firstProj?.id || '',
    };
  }, [selectedProjectId, projectMap, tasks, projects, clients]);

  const [selectedClientId, setSelectedClientId] = useState<string>(initialSelection.clientId);
  const [selectedProjId, setSelectedProjId] = useState<string>(initialSelection.projectId);
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [taskDropdownOpen, setTaskDropdownOpen] = useState(false);
  const taskDropdownRef = useRef<HTMLDivElement | null>(null);
  const [taskSearch, setTaskSearch] = useState<string>('');
  const [taskOrderByProject, setTaskOrderByProject] = useState<Record<string, string[]>>(() =>
    readSavedTaskOrderMap()
  );
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverInfo, setDragOverInfo] = useState<{ id: string; position: 'above' | 'below' } | null>(
    null
  );
  const lastClickedIdxRef = useRef<number | null>(null);
  const lastProjectRef = useRef<string>('');

  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [preparedBy, setPreparedBy] = useState<string>('Riyadh');
  const [customNotes, setCustomNotes] = useState<string>('');
  const [customTimeByTask, setCustomTimeByTask] = useState<Record<string, string>>(() =>
    readSavedCustomTimeMap()
  );
  const [sheetDesign, setSheetDesign] = useState<ChangeSheetDesignConfig>(() =>
    loadChangeSheetDesignConfig()
  );

  const handleUpdateSheetDesign = (next: ChangeSheetDesignConfig) => {
    setSheetDesign(next);
    saveChangeSheetDesignConfig(next);
  };

  const handleUpdateTaskCustomTime = (taskId: string, value: string) => {
    setCustomTimeByTask((prev) => {
      const next = { ...prev };
      if (!value) {
        delete next[taskId];
      } else {
        next[taskId] = value.slice(0, 60);
      }
      try {
        window.localStorage.setItem(CHANGE_SHEET_CUSTOM_TIME_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const loggedSecondsByTask = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of timeEntries) {
      if (entry.archived || !entry.taskId) continue;
      map.set(entry.taskId, (map.get(entry.taskId) ?? 0) + entry.durationSeconds);
    }
    return map;
  }, [timeEntries]);

  const getAutoTimeLabel = (taskId: string): string =>
    formatTaskLoggedTime(loggedSecondsByTask.get(taskId) ?? 0);

  const getResolvedTimeSpent = (taskId: string): string => {
    const custom = (customTimeByTask[taskId] || '').trim();
    if (custom) return custom;
    return getAutoTimeLabel(taskId);
  };

  const activeTheme = CHANGE_SHEET_ACCENT_THEMES[sheetDesign.accentTheme];
  const hiddenElementsCount = countHiddenSheetElements(sheetDesign);
  const isCompactSheet = sheetDesign.density === 'compact';
  const visibleFrameCount =
    (sheetDesign.showBeforeFrame ? 1 : 0) + (sheetDesign.showAfterFrame ? 1 : 0);

  const [imageMap, setImageMap] = useState<
    Record<string, { before: string | null; after: string | null }>
  >({});
  const [loadingImages, setLoadingImages] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState<{
    type: 'ok' | 'err';
    message: string;
    savedPath?: string;
  } | null>(null);
  const [captureTarget, setCaptureTarget] = useState<{ task: Task; slot: CaptureSlot } | null>(null);

  // Sync when sidebar project selection changes explicitly
  useEffect(() => {
    if (selectedProjectId !== 'all') {
      const proj = projectMap.get(selectedProjectId);
      if (proj) {
        setSelectedClientId(proj.clientId || 'all');
        setSelectedProjId(proj.id);
      }
    }
  }, [selectedProjectId, projectMap]);

  // Listen for freshly captured images
  useEffect(() => {
    const onUpdated = () => setReloadNonce((n) => n + 1);
    window.addEventListener(CAPTURE_IMAGE_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(CAPTURE_IMAGE_UPDATED_EVENT, onUpdated);
  }, []);

  // Filtered projects for chosen Client
  const clientProjects = useMemo(() => {
    if (selectedClientId === 'all') return projects;
    return projects.filter((p) => projectMatchesClient(p, selectedClientId, clients));
  }, [projects, selectedClientId, clients]);

  // Keep selectedProjId valid when Client changes
  useEffect(() => {
    if (clientProjects.length === 0) {
      setSelectedProjId('');
      return;
    }
    if (!clientProjects.some((p) => p.id === selectedProjId)) {
      const withCaptures = clientProjects.find((p) =>
        tasks.some((t) => t.projectId === p.id && (t.beforeImagePath || t.afterImagePath))
      );
      setSelectedProjId((withCaptures || clientProjects[0]).id);
    }
  }, [clientProjects, selectedProjId, tasks]);

  // Filtered To-Dos for chosen Project — respect custom dragged order, falling back to captured-first
  const projectTasks = useMemo(() => {
    if (!selectedProjId) return [];
    const customOrder = taskOrderByProject[selectedProjId] || [];
    const orderIndexMap = new Map(customOrder.map((id, idx) => [id, idx]));

    return tasks
      .filter((t) => t.projectId === selectedProjId)
      .sort((a, b) => {
        const idxA = orderIndexMap.get(a.id);
        const idxB = orderIndexMap.get(b.id);
        if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
        if (idxA !== undefined) return -1;
        if (idxB !== undefined) return 1;
        const diff = getTaskCaptureRank(b) - getTaskCaptureRank(a);
        if (diff !== 0) return diff;
        return (b.updatedAt || '').localeCompare(a.updatedAt || '');
      });
  }, [tasks, selectedProjId, taskOrderByProject]);

  const handleReorderProjectTask = (
    sourceId: string,
    targetId: string,
    position: 'above' | 'below'
  ) => {
    if (!selectedProjId || !sourceId || !targetId || sourceId === targetId) return;
    const currentOrder = projectTasks.map((t) => t.id);
    const fromIdx = currentOrder.indexOf(sourceId);
    const toIdx = currentOrder.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;

    const nextOrder = [...currentOrder];
    nextOrder.splice(fromIdx, 1);
    const updatedTargetIdx = nextOrder.indexOf(targetId);
    const insertIdx = position === 'below' ? updatedTargetIdx + 1 : updatedTargetIdx;
    nextOrder.splice(insertIdx, 0, sourceId);

    setTaskOrderByProject((prev) => {
      const updated = { ...prev, [selectedProjId]: nextOrder };
      try {
        window.localStorage.setItem(CHANGE_SHEET_TASK_ORDER_KEY, JSON.stringify(updated));
      } catch {
        // Ignore storage quota errors
      }
      return updated;
    });
    lastClickedIdxRef.current = null;
  };

  const visibleProjectTasks = useMemo(() => {
    const q = taskSearch.trim().toLowerCase();
    if (!q) return projectTasks;
    return projectTasks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        (t.beforeCaption || '').toLowerCase().includes(q) ||
        (t.afterCaption || '').toLowerCase().includes(q)
    );
  }, [projectTasks, taskSearch]);

  const capturedTasksInProject = useMemo(
    () => projectTasks.filter((t) => t.beforeImagePath || t.afterImagePath),
    [projectTasks]
  );

  // Close Select Tasks dropdown on outside click or Escape
  useEffect(() => {
    if (!taskDropdownOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (taskDropdownRef.current && !taskDropdownRef.current.contains(e.target as Node)) {
        setTaskDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTaskDropdownOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [taskDropdownOpen]);

  // Whenever a project is selected, select ALL tasks in that project by default
  useEffect(() => {
    if (selectedProjId !== lastProjectRef.current) {
      lastProjectRef.current = selectedProjId;
      lastClickedIdxRef.current = null;
      setTaskSearch('');
      setTaskDropdownOpen(false);
      setSelectedTaskIds(projectTasks.map((t) => t.id));
      return;
    }

    // Prune deleted task IDs without resetting user's manual selections
    const validIds = new Set(projectTasks.map((t) => t.id));
    setSelectedTaskIds((prev) => {
      const filtered = prev.filter((id) => validIds.has(id));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [selectedProjId, projectTasks]);

  const selectedTaskIdSet = useMemo(() => new Set(selectedTaskIds), [selectedTaskIds]);

  const selectedTasks = useMemo(
    () => projectTasks.filter((t) => selectedTaskIdSet.has(t.id)),
    [projectTasks, selectedTaskIdSet]
  );

  const selectedTrackedSecondsTotal = useMemo(
    () =>
      selectedTasks.reduce((sum, task) => sum + (loggedSecondsByTask.get(task.id) ?? 0), 0),
    [selectedTasks, loggedSecondsByTask]
  );

  const activeProject = selectedProjId ? projectMap.get(selectedProjId) || null : null;
  const activeClientName = useMemo(() => {
    if (activeProject?.clientId) {
      const c = clients.find((item) => item.id === activeProject.clientId);
      if (c) return c.name;
    }
    return activeProject?.client || 'Unassigned Client';
  }, [activeProject, clients]);

  // Load Before & After high-res image previews for all checked To-Dos
  const selectedTasksImageSignature = useMemo(
    () =>
      selectedTasks
        .map((t) => `${t.id}:${t.beforeImagePath || ''}:${t.afterImagePath || ''}`)
        .join('|'),
    [selectedTasks]
  );

  useEffect(() => {
    let mounted = true;
    if (selectedTasks.length === 0) {
      setImageMap({});
      setLoadingImages(false);
      return;
    }
    setLoadingImages(true);
    void Promise.all(
      selectedTasks.map(async (t) => {
        const [before, after] = await Promise.all([
          loadTaskCaptureDataUrl(t.beforeImagePath, backupDir),
          loadTaskCaptureDataUrl(t.afterImagePath, backupDir),
        ]);
        return [t.id, { before, after }] as const;
      })
    ).then((entries) => {
      if (!mounted) return;
      const next: Record<string, { before: string | null; after: string | null }> = {};
      for (const [id, pair] of entries) {
        next[id] = pair;
      }
      setImageMap(next);
      setLoadingImages(false);
    });
    return () => {
      mounted = false;
    };
  }, [selectedTasksImageSignature, backupDir, reloadNonce]);

  const handleToggleTaskCheckbox = (taskId: string, visibleIdx: number, shiftKey: boolean) => {
    const currentlyChecked = selectedTaskIdSet.has(taskId);
    const nextChecked = !currentlyChecked;

    if (shiftKey && lastClickedIdxRef.current !== null) {
      const start = Math.min(lastClickedIdxRef.current, visibleIdx);
      const end = Math.max(lastClickedIdxRef.current, visibleIdx);
      const rangeIds = visibleProjectTasks.slice(start, end + 1).map((t) => t.id);
      setSelectedTaskIds((prev) => {
        const nextSet = new Set(prev);
        for (const id of rangeIds) {
          if (nextChecked) {
            nextSet.add(id);
          } else {
            nextSet.delete(id);
          }
        }
        return Array.from(nextSet);
      });
    } else {
      setSelectedTaskIds((prev) =>
        nextChecked ? [...prev, taskId] : prev.filter((id) => id !== taskId)
      );
    }

    lastClickedIdxRef.current = visibleIdx;
  };

  const exportDateLabel = useMemo(
    () =>
      new Date().toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }),
    []
  );

  const handleExportPdf = async () => {
    if (selectedTasks.length === 0 || !activeProject) return;
    setExporting(true);
    setExportResult(null);
    try {
      const primaryTask = selectedTasks[0];
      const safeSlug =
        selectedTasks.length === 1
          ? `${activeProject.name}-${primaryTask.title}`
          : `${activeProject.name}-${selectedTasks.length}-Tasks`;
      const cleanSlug = safeSlug
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 72);
      const dateStr = new Date().toISOString().slice(0, 10);

      const items = selectedTasks.map((t) => {
        const pair = imageMap[t.id];
        return {
          taskTitle: t.title,
          timeSpent: getResolvedTimeSpent(t.id),
          beforeImagePath: t.beforeImagePath,
          beforeCaption: t.beforeCaption,
          beforeCapturedAt: formatCaptureTimestamp(t.beforeCapturedAt),
          afterImagePath: t.afterImagePath,
          afterCaption: t.afterCaption,
          afterCapturedAt: formatCaptureTimestamp(t.afterCapturedAt),
          beforeDataUrl: pair?.before ?? null,
          afterDataUrl: pair?.after ?? null,
        };
      });

      const res = await exportBeforeAfterChangeSheetPdf({
        projectName: activeProject.name,
        clientName: activeClientName,
        taskTitle: primaryTask.title,
        timeSpent: getResolvedTimeSpent(primaryTask.id),
        exportDate: exportDateLabel,
        orientation,
        preparedBy: preparedBy.trim() || 'Riyadh',
        customNotes: customNotes.trim(),
        backupDir,
        fileName: `Change-Sheet-${cleanSlug || 'Tasks'}-${dateStr}.pdf`,
        beforeImagePath: primaryTask.beforeImagePath,
        beforeCaption: primaryTask.beforeCaption,
        beforeCapturedAt: formatCaptureTimestamp(primaryTask.beforeCapturedAt),
        afterImagePath: primaryTask.afterImagePath,
        afterCaption: primaryTask.afterCaption,
        afterCapturedAt: formatCaptureTimestamp(primaryTask.afterCapturedAt),
        beforeDataUrl: imageMap[primaryTask.id]?.before ?? null,
        afterDataUrl: imageMap[primaryTask.id]?.after ?? null,
        design: sheetDesign,
        items,
      });

      if (res.canceled) {
        return;
      }
      if (!res.ok) {
        setExportResult({
          type: 'err',
          message: res.error || 'Failed to generate Change Sheet PDF.',
        });
        return;
      }
      setExportResult({
        type: 'ok',
        message: res.usedBrowserPrint
          ? `Opened print preview for ${selectedTasks.length} ${selectedTasks.length === 1 ? 'task' : 'tasks'} — choose "Save as PDF" to export.`
          : `Change Sheet PDF exported (${selectedTasks.length} ${selectedTasks.length === 1 ? 'page' : 'pages'}).`,
        savedPath: res.savedPath,
      });
    } catch (err) {
      setExportResult({
        type: 'err',
        message: err instanceof Error ? err.message : 'PDF export failed.',
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Selector & Export Controls Card */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Before &amp; After Change Sheet
            </h2>
            <p className="mt-1 text-[13px] text-slate-500 dark:text-slate-400">
              Select a Client, Project, and one or more To-Dos to generate a client-ready A4 PDF comparing Before and After screen captures.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div
              role="group"
              aria-label="PDF page orientation"
              className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
            >
              <button
                type="button"
                onClick={() => setOrientation('landscape')}
                aria-pressed={orientation === 'landscape'}
                className={`h-8 px-3 text-[12.5px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  orientation === 'landscape'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                A4 Landscape
              </button>
              <button
                type="button"
                onClick={() => setOrientation('portrait')}
                aria-pressed={orientation === 'portrait'}
                className={`h-8 px-3 text-[12.5px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  orientation === 'portrait'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                A4 Portrait
              </button>
            </div>

            <ChangeSheetCustomizeMenu design={sheetDesign} onChange={handleUpdateSheetDesign} />

            <button
              type="button"
              disabled={selectedTasks.length === 0 || exporting}
              onClick={() => void handleExportPdf()}
              className="h-9 px-4 inline-flex items-center gap-2 rounded-lg text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-45 transition-colors whitespace-nowrap shadow-xs"
            >
              {exporting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <FileDown className="w-4 h-4" />
              )}
              <span>
                {exporting
                  ? 'Generating PDF...'
                  : selectedTasks.length > 1
                    ? `Export PDF (${selectedTasks.length} Tasks)`
                    : 'Export as PDF'}
              </span>
            </button>
          </div>
        </div>

        {/* 1. Client, 2. Project & 3. Select Tasks Dropdown Row */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          <div>
            <label
              htmlFor="change-sheet-client"
              className="block text-[12.5px] font-medium text-slate-600 dark:text-slate-400 mb-1.5"
            >
              1. Client
            </label>
            <select
              id="change-sheet-client"
              value={selectedClientId}
              onChange={(e) => setSelectedClientId(e.target.value)}
              className="w-full h-9 px-3 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
            >
              <option value="all">All Clients ({clients.length})</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.archived ? ' (Archived)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="change-sheet-project"
              className="block text-[12.5px] font-medium text-slate-600 dark:text-slate-400 mb-1.5"
            >
              2. Project
            </label>
            <select
              id="change-sheet-project"
              value={selectedProjId}
              onChange={(e) => setSelectedProjId(e.target.value)}
              disabled={clientProjects.length === 0}
              className="w-full h-9 px-3 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500 disabled:opacity-50"
            >
              {clientProjects.length === 0 ? (
                <option value="">No projects for this client</option>
              ) : (
                clientProjects.map((p) => {
                  const hasAnyCap = tasks.some(
                    (t) => t.projectId === p.id && (t.beforeImagePath || t.afterImagePath)
                  );
                  return (
                    <option key={p.id} value={p.id}>
                      {selectedClientId === 'all' && p.client ? `${p.client} · ` : ''}
                      {p.name}
                      {hasAnyCap ? ' ★' : ''}
                    </option>
                  );
                })
              )}
            </select>
          </div>

          {/* 3. Select Tasks Dropdown Trigger + Popover */}
          <div ref={taskDropdownRef} className="relative">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[12.5px] font-medium text-slate-600 dark:text-slate-400">
                3. Select Tasks
              </span>
              <span className="text-[11.5px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                {capturedTasksInProject.length}/{projectTasks.length} captured
              </span>
            </div>

            <button
              type="button"
              disabled={projectTasks.length === 0}
              aria-expanded={taskDropdownOpen}
              aria-haspopup="listbox"
              onClick={() => setTaskDropdownOpen((v) => !v)}
              className="w-full h-9 px-3 flex items-center justify-between gap-2 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600 rounded-lg focus:outline-none focus:border-blue-500 disabled:opacity-50 transition-colors text-left"
            >
              <span className="truncate">
                {projectTasks.length === 0
                  ? 'No To-Dos in this project'
                  : selectedTasks.length === projectTasks.length
                    ? `All Tasks (${projectTasks.length})`
                    : selectedTasks.length === 0
                      ? 'No Tasks Selected'
                      : selectedTasks.length === 1
                        ? selectedTasks[0].title
                        : `${selectedTasks.length} of ${projectTasks.length} Tasks Selected`}
              </span>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                  taskDropdownOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {taskDropdownOpen && projectTasks.length > 0 && (
              <div className="absolute right-0 mt-1.5 z-40 w-full sm:w-[440px] max-w-[calc(100vw-2rem)] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl shadow-slate-950/25 dark:shadow-black/60 overflow-hidden">
                {/* Dropdown Header Controls */}
                <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {selectedTasks.length}/{projectTasks.length} checked
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setSelectedTaskIds(projectTasks.map((t) => t.id))}
                        className="font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                      >
                        Select All
                      </button>
                      {capturedTasksInProject.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedTaskIds(capturedTasksInProject.map((t) => t.id))}
                          className="font-medium text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap"
                        >
                          Captured ({capturedTasksInProject.length})
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={selectedTaskIds.length === 0}
                        onClick={() => setSelectedTaskIds([])}
                        className="font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-40 whitespace-nowrap"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  {projectTasks.length > 5 && (
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={taskSearch}
                        onChange={(e) => setTaskSearch(e.target.value)}
                        placeholder="Search tasks..."
                        aria-label="Filter project tasks"
                        className="w-full h-8 pl-8 pr-2.5 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  )}
                </div>

                {/* Draggable Checkbox List */}
                {visibleProjectTasks.length === 0 ? (
                  <div className="px-4 py-5 text-center text-[13px] text-slate-500 dark:text-slate-400">
                    No To-Dos match "{taskSearch.trim()}".
                  </div>
                ) : (
                  <div className="max-h-64 overflow-y-auto divide-y divide-slate-200/70 dark:divide-slate-800/80">
                    {visibleProjectTasks.map((t, idx) => {
                      const checked = selectedTaskIdSet.has(t.id);
                      const statusLabel = getTaskCaptureStatusLabel(t);
                      const rank = getTaskCaptureRank(t);
                      const isDragging = draggedTaskId === t.id;
                      const dropIndicatorClass =
                        dragOverInfo?.id === t.id && draggedTaskId && draggedTaskId !== t.id
                          ? dragOverInfo.position === 'above'
                            ? 'border-t-2 border-t-blue-500'
                            : 'border-b-2 border-b-blue-500'
                          : '';

                      return (
                        <div
                          key={t.id}
                          draggable
                          onDragStart={(e) => {
                            setDraggedTaskId(t.id);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', t.id);
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            if (!draggedTaskId || draggedTaskId === t.id) return;
                            const rect = e.currentTarget.getBoundingClientRect();
                            const pos = e.clientY - rect.top > rect.height / 2 ? 'below' : 'above';
                            if (dragOverInfo?.id !== t.id || dragOverInfo.position !== pos) {
                              setDragOverInfo({ id: t.id, position: pos });
                            }
                          }}
                          onDragLeave={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                              setDragOverInfo((prev) => (prev?.id === t.id ? null : prev));
                            }
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            const sourceId = draggedTaskId || e.dataTransfer.getData('text/plain');
                            const pos = dragOverInfo?.id === t.id ? dragOverInfo.position : 'above';
                            setDraggedTaskId(null);
                            setDragOverInfo(null);
                            if (sourceId && sourceId !== t.id) {
                              handleReorderProjectTask(sourceId, t.id, pos);
                            }
                          }}
                          onDragEnd={() => {
                            setDraggedTaskId(null);
                            setDragOverInfo(null);
                          }}
                          onClick={(e) => {
                            e.preventDefault();
                            handleToggleTaskCheckbox(t.id, idx, e.shiftKey);
                          }}
                          className={`flex items-center justify-between gap-2.5 px-3 py-2 text-[13px] cursor-pointer select-none transition-colors ${dropIndicatorClass} ${
                            isDragging
                              ? 'opacity-45 bg-blue-50 dark:bg-blue-950/40'
                              : checked
                                ? 'bg-blue-50/70 dark:bg-blue-950/30 text-slate-900 dark:text-slate-100'
                                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              title="Drag up or down to reorder"
                              className="text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300 cursor-grab active:cursor-grabbing shrink-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <GripVertical className="w-3.5 h-3.5" />
                            </span>
                            <input
                              type="checkbox"
                              checked={checked}
                              readOnly
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === ' ' || e.key === 'Enter') {
                                  e.preventDefault();
                                  handleToggleTaskCheckbox(t.id, idx, e.shiftKey);
                                }
                              }}
                              className="h-3.5 w-3.5 rounded border-slate-400 dark:border-slate-600 bg-white dark:bg-slate-900 text-blue-600 focus:ring-blue-500 shrink-0 pointer-events-none"
                            />
                            <span className="truncate font-medium">{t.title}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {getResolvedTimeSpent(t.id) && (
                              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {getResolvedTimeSpent(t.id)}
                              </span>
                            )}
                            <span
                              className={`text-[11.5px] font-mono tabular-nums whitespace-nowrap ${
                                rank === 2
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : rank === 1
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              {statusLabel}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Dropdown Footer */}
                <div className="px-3.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 flex items-center justify-between gap-2 text-[11.5px] text-slate-400 dark:text-slate-500">
                  <span>Drag to reorder · Shift+click for range</span>
                  <button
                    type="button"
                    onClick={() => setTaskDropdownOpen(false)}
                    className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium text-xs transition-colors"
                  >
                    Done
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer Author & Optional Custom Notes */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className={!sheetDesign.showFooter || !sheetDesign.showPreparedBy ? 'opacity-55' : ''}>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="change-sheet-prepared-by"
                className="text-[12.5px] font-medium text-slate-600 dark:text-slate-400"
              >
                Prepared By (Footer)
              </label>
              {(!sheetDesign.showFooter || !sheetDesign.showPreparedBy) && (
                <span className="text-[11px] text-slate-400 dark:text-slate-500">Hidden on sheet</span>
              )}
            </div>
            <input
              id="change-sheet-prepared-by"
              type="text"
              maxLength={80}
              value={preparedBy}
              onChange={(e) => setPreparedBy(e.target.value)}
              placeholder="Riyadh"
              className="w-full h-9 px-3 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className={`md:col-span-2 ${!sheetDesign.showNotes ? 'opacity-55' : ''}`}>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="change-sheet-notes"
                className="text-[12.5px] font-medium text-slate-600 dark:text-slate-400"
              >
                Optional Revision / Coordination Notes
              </label>
              {!sheetDesign.showNotes && (
                <span className="text-[11px] text-slate-400 dark:text-slate-500">Hidden on sheet</span>
              )}
            </div>
            <input
              id="change-sheet-notes"
              type="text"
              maxLength={400}
              value={customNotes}
              onChange={(e) => setCustomNotes(e.target.value)}
              placeholder="e.g., Coordinated with structural model Rev 04; zero remaining clashes in Navisworks."
              className="w-full h-9 px-3 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>

        {exportResult && (
          <div
            role="status"
            className={`px-4 py-2.5 rounded-lg border text-[13px] flex flex-wrap items-center justify-between gap-2 ${
              exportResult.type === 'ok'
                ? 'border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                : 'border-red-500/35 bg-red-50 dark:bg-red-500/10 text-red-800 dark:text-red-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {exportResult.type === 'ok' && <Check className="w-4 h-4 shrink-0" />}
              <span className="truncate">
                {exportResult.message}
                {exportResult.savedPath ? ` (${exportResult.savedPath})` : ''}
              </span>
            </div>
            {exportResult.savedPath && window.cadenceDesktop?.revealFile && (
              <button
                type="button"
                onClick={() => void window.cadenceDesktop?.revealFile?.(exportResult.savedPath!)}
                className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold underline hover:no-underline whitespace-nowrap"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Show in Folder</span>
              </button>
            )}
          </div>
        )}
      </section>

      {/* Live Print-Ready Change Sheet Preview (Crisp White Document Canvas) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-slate-500 dark:text-slate-400">
            <span className="font-medium text-slate-800 dark:text-slate-200">
              Live Print Preview
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {orientation === 'landscape' ? 'A4 Landscape (Side-by-Side)' : 'A4 Portrait (Stacked)'}
            </span>
            {selectedTasks.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {selectedTasks.length} {selectedTasks.length === 1 ? 'page' : 'pages'}
                </span>
              </>
            )}
            {hiddenElementsCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-blue-600 dark:text-blue-400">
                  {hiddenElementsCount} {hiddenElementsCount === 1 ? 'element' : 'elements'} hidden
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {sheetDesign.showTimeSpent && selectedTrackedSecondsTotal > 0 && (
              <span className="text-[12px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Tracked total: {formatTaskLoggedTime(selectedTrackedSecondsTotal)}
              </span>
            )}
            <label className="inline-flex items-center gap-2 text-[12.5px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={sheetDesign.showTimeSpent}
                onChange={(e) =>
                  handleUpdateSheetDesign({
                    ...sheetDesign,
                    showTimeSpent: e.target.checked,
                  })
                }
                className="h-3.5 w-3.5 rounded border-slate-400 dark:border-slate-600 bg-white dark:bg-slate-900 text-blue-600 focus:ring-blue-500"
              />
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              <span>Include Time Spent</span>
            </label>
          </div>
        </div>

        {selectedTasks.length === 0 || !activeProject ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-16 px-6 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              Check one or more To-Dos above to preview the Before &amp; After Change Sheet.
            </p>
            <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
              Tip: Hold Shift while clicking a second checkbox to select a full range of tasks at once.
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-slate-300/80 dark:border-slate-700/80 bg-slate-100/80 dark:bg-[#0B0E15] p-3 sm:p-6 overflow-x-auto space-y-6">
            {selectedTasks.map((sheetTask, idx) => {
              const pair = imageMap[sheetTask.id];
              const beforeDataUrl = pair?.before ?? null;
              const afterDataUrl = pair?.after ?? null;
              const totalPages = selectedTasks.length;
              const autoTimeLabel = getAutoTimeLabel(sheetTask.id);
              const customTimeValue = customTimeByTask[sheetTask.id] ?? '';
              const resolvedTimeSpent = getResolvedTimeSpent(sheetTask.id);

              return (
                <div key={sheetTask.id} className="space-y-2">
                  {/* Per-sheet quick capture & time bar */}
                  <div
                    className={`mx-auto flex flex-wrap items-center justify-between gap-2 ${
                      orientation === 'portrait' ? 'max-w-[780px]' : 'max-w-[1120px]'
                    }`}
                  >
                    <span className="text-[12px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Page {idx + 1} of {totalPages} · {sheetTask.title}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {sheetDesign.showTimeSpent && (
                        <div className="relative flex items-center">
                          <Clock className="w-3 h-3 text-slate-400 absolute left-2 pointer-events-none" />
                          <input
                            type="text"
                            maxLength={60}
                            value={customTimeValue}
                            onChange={(e) =>
                              handleUpdateTaskCustomTime(sheetTask.id, e.target.value)
                            }
                            aria-label={`Time spent for ${sheetTask.title}`}
                            title={
                              autoTimeLabel
                                ? `Auto-tracked: ${autoTimeLabel}. Type to override on this sheet.`
                                : 'Enter time spent to complete this task (e.g., 1h 30m)'
                            }
                            placeholder={
                              autoTimeLabel ? `Auto: ${autoTimeLabel}` : 'Time (e.g. 1h 30m)'
                            }
                            className={`h-7 pl-6 ${
                              customTimeValue ? 'pr-6' : 'pr-2'
                            } w-36 sm:w-40 text-[12px] font-mono tabular-nums rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-blue-500`}
                          />
                          {customTimeValue && (
                            <button
                              type="button"
                              onClick={() => handleUpdateTaskCustomTime(sheetTask.id, '')}
                              title={
                                autoTimeLabel
                                  ? `Reset to tracked time (${autoTimeLabel})`
                                  : 'Clear custom time'
                              }
                              aria-label="Reset custom time"
                              className="absolute right-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => setCaptureTarget({ task: sheetTask, slot: 'before' })}
                        className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[12px] font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
                      >
                        {sheetTask.beforeImagePath ? (
                          <RefreshCw className="w-3 h-3 text-amber-500" />
                        ) : (
                          <Camera className="w-3 h-3 text-amber-500" />
                        )}
                        <span>{sheetTask.beforeImagePath ? 'Recapture Before' : 'Capture Before'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setCaptureTarget({ task: sheetTask, slot: 'after' })}
                        className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[12px] font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
                      >
                        {sheetTask.afterImagePath ? (
                          <RefreshCw className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Camera className="w-3 h-3 text-emerald-500" />
                        )}
                        <span>{sheetTask.afterImagePath ? 'Recapture After' : 'Capture After'}</span>
                      </button>
                    </div>
                  </div>

                  {/* White A4 Sheet Container */}
                  {(() => {
                    const showLeftHeader =
                      sheetDesign.showKicker ||
                      sheetDesign.showTaskTitle ||
                      sheetDesign.showClientName ||
                      sheetDesign.showProjectName ||
                      sheetDesign.showTimeSpent;
                    const showHeader = showLeftHeader || sheetDesign.showExportDate;
                    const showFrameHeader =
                      sheetDesign.showFrameLabels || sheetDesign.showTimestamps;

                    const beforeCaptionTrimmed = (sheetTask.beforeCaption || '').trim();
                    const afterCaptionTrimmed = (sheetTask.afterCaption || '').trim();
                    const showBeforeCaption =
                      sheetDesign.showCaptions &&
                      (!sheetDesign.hideEmptyCaptions || beforeCaptionTrimmed.length > 0);
                    const showAfterCaption =
                      sheetDesign.showCaptions &&
                      (!sheetDesign.hideEmptyCaptions || afterCaptionTrimmed.length > 0);

                    const footerRightParts: string[] = [];
                    if (sheetDesign.showFooterProjectDate) {
                      footerRightParts.push(activeProject.name);
                      footerRightParts.push(exportDateLabel);
                    }
                    if (sheetDesign.showPageNumbers && totalPages > 1) {
                      footerRightParts.push(`Page ${idx + 1} of ${totalPages}`);
                    }
                    const showFooterRow =
                      sheetDesign.showFooter &&
                      (sheetDesign.showPreparedBy || footerRightParts.length > 0);

                    const headerKickerText =
                      sheetDesign.sheetHeaderLabel.trim() || 'Before & After Change Sheet';
                    const beforeLabelText = sheetDesign.beforeLabel.trim() || 'BEFORE CHANGE';
                    const afterLabelText = sheetDesign.afterLabel.trim() || 'AFTER CHANGE';

                    return (
                      <div
                        className={`mx-auto bg-white text-slate-900 rounded-lg border border-slate-300 shadow-md flex flex-col justify-between ${
                          isCompactSheet ? 'p-4 sm:p-5 gap-3' : 'p-6 sm:p-8 gap-5'
                        } ${orientation === 'portrait' ? 'max-w-[780px]' : 'max-w-[1120px]'}`}
                      >
                        {/* Print Header */}
                        {showHeader && (
                          <div
                            className={`flex flex-col sm:flex-row sm:items-start justify-between gap-4 ${
                              sheetDesign.showHeaderDivider
                                ? isCompactSheet
                                  ? 'pb-2.5 border-b-2'
                                  : 'pb-4 border-b-2'
                                : 'pb-1'
                            }`}
                            style={
                              sheetDesign.showHeaderDivider
                                ? { borderBottomColor: activeTheme.headerRuleColor }
                                : undefined
                            }
                          >
                            <div className="min-w-0">
                              {sheetDesign.showKicker && (
                                <div
                                  className="text-[11px] font-bold uppercase tracking-[0.12em]"
                                  style={{ color: activeTheme.kickerColor }}
                                >
                                  {headerKickerText}
                                  {sheetDesign.showItemCounter && totalPages > 1
                                    ? ` · Item ${idx + 1} of ${totalPages}`
                                    : ''}
                                </div>
                              )}
                              {sheetDesign.showTaskTitle && (
                                <h3
                                  className={`${sheetDesign.showKicker ? 'mt-1' : ''} ${
                                    isCompactSheet ? 'text-lg' : 'text-xl'
                                  } font-bold text-slate-950 leading-snug break-words`}
                                >
                                  {sheetTask.title}
                                </h3>
                              )}
                              {(sheetDesign.showClientName ||
                                sheetDesign.showProjectName ||
                                sheetDesign.showTimeSpent) && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-slate-600">
                                  {sheetDesign.showClientName && (
                                    <span>
                                      <strong className="text-slate-900 font-semibold">
                                        Client:
                                      </strong>{' '}
                                      {activeClientName}
                                    </span>
                                  )}
                                  {sheetDesign.showProjectName && (
                                    <span>
                                      <strong className="text-slate-900 font-semibold">
                                        Project:
                                      </strong>{' '}
                                      {activeProject.name}
                                    </span>
                                  )}
                                  {sheetDesign.showTimeSpent && (
                                    <span className="tabular-nums">
                                      <strong className="text-slate-900 font-semibold">
                                        Time Spent:
                                      </strong>{' '}
                                      {resolvedTimeSpent || '—'}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                            {sheetDesign.showExportDate && (
                              <div className="sm:text-right shrink-0">
                                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                                  Export Date
                                </div>
                                <div className="mt-0.5 text-sm font-semibold text-slate-900 tabular-nums">
                                  {exportDateLabel}
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Comparison Grid */}
                        <div
                          className={`grid ${isCompactSheet ? 'gap-3' : 'gap-5'} ${
                            visibleFrameCount === 1 || orientation === 'portrait'
                              ? 'grid-cols-1'
                              : 'grid-cols-1 md:grid-cols-2'
                          }`}
                        >
                          {/* BEFORE CHANGE Frame */}
                          {sheetDesign.showBeforeFrame && (
                            <div
                              className={`overflow-hidden bg-white flex flex-col ${
                                sheetDesign.showFrameBorders
                                  ? 'rounded-lg border border-slate-300'
                                  : 'rounded-sm'
                              }`}
                            >
                              {showFrameHeader && (
                                <div
                                  className={`flex items-center justify-between gap-2 border-b border-slate-200 ${
                                    sheetDesign.showFrameBorders
                                      ? isCompactSheet
                                        ? 'px-3 py-1.5 bg-slate-50'
                                        : 'px-3.5 py-2.5 bg-slate-50'
                                      : 'px-0 py-1.5 bg-transparent'
                                  }`}
                                >
                                  {sheetDesign.showFrameLabels ? (
                                    <span
                                      className="px-2 py-0.5 rounded text-[11px] font-bold tracking-wider uppercase"
                                      style={{
                                        backgroundColor: activeTheme.beforeBadgeBg,
                                        color: activeTheme.beforeBadgeText,
                                      }}
                                    >
                                      {beforeLabelText}
                                    </span>
                                  ) : (
                                    <span />
                                  )}
                                  {sheetDesign.showTimestamps && (
                                    <span className="text-[11.5px] font-mono tabular-nums text-slate-600">
                                      {sheetTask.beforeCapturedAt
                                        ? formatCaptureTimestamp(sheetTask.beforeCapturedAt)
                                        : 'Not captured'}
                                    </span>
                                  )}
                                </div>
                              )}
                              <div
                                className={`flex items-center justify-center flex-1 overflow-hidden ${
                                  sheetDesign.showFrameBorders ? 'bg-slate-100' : 'bg-white'
                                } ${
                                  isCompactSheet
                                    ? 'p-1.5 min-h-[240px] sm:min-h-[300px]'
                                    : 'p-3 min-h-[240px] sm:min-h-[300px]'
                                }`}
                              >
                                {loadingImages && sheetTask.beforeImagePath && !beforeDataUrl ? (
                                  <div className="flex items-center gap-2 text-xs text-slate-500">
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                    <span>Loading capture...</span>
                                  </div>
                                ) : beforeDataUrl ? (
                                  <img
                                    src={beforeDataUrl}
                                    alt={`${beforeLabelText} — ${sheetTask.title}`}
                                    referrerPolicy="no-referrer"
                                    className={
                                      sheetDesign.imageFit === 'cover'
                                        ? 'w-full h-[320px] sm:h-[360px] object-cover rounded-xs'
                                        : `max-w-full max-h-[360px] object-contain rounded-xs ${
                                            sheetDesign.showFrameBorders ? 'shadow-xs' : ''
                                          }`
                                    }
                                  />
                                ) : (
                                  <div className="text-center space-y-2 py-6">
                                    <ImageOff className="w-6 h-6 mx-auto text-slate-400" />
                                    <p className="text-[12.5px] text-slate-500">
                                      No Before Change capture attached yet
                                    </p>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCaptureTarget({ task: sheetTask, slot: 'before' })
                                      }
                                      className="h-7 px-2.5 inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                                    >
                                      <Camera className="w-3 h-3" />
                                      <span>Capture Before</span>
                                    </button>
                                  </div>
                                )}
                              </div>
                              {showBeforeCaption && (
                                <div
                                  className={`border-t border-slate-200 bg-white text-[13px] text-slate-900 ${
                                    isCompactSheet
                                      ? 'px-3 py-1.5 min-h-[34px]'
                                      : 'px-3.5 py-2.5 min-h-[44px]'
                                  }`}
                                >
                                  {beforeCaptionTrimmed ? (
                                    beforeCaptionTrimmed
                                  ) : (
                                    <span className="text-slate-400 italic">
                                      No caption provided.
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {/* AFTER CHANGE Frame */}
                          {sheetDesign.showAfterFrame && (
                            <div
                              className={`overflow-hidden bg-white flex flex-col ${
                                sheetDesign.showFrameBorders
                                  ? 'rounded-lg border border-slate-300'
                                  : 'rounded-sm'
                              }`}
                            >
                              {showFrameHeader && (
                                <div
                                  className={`flex items-center justify-between gap-2 border-b border-slate-200 ${
                                    sheetDesign.showFrameBorders
                                      ? isCompactSheet
                                        ? 'px-3 py-1.5 bg-slate-50'
                                        : 'px-3.5 py-2.5 bg-slate-50'
                                      : 'px-0 py-1.5 bg-transparent'
                                  }`}
                                >
                                  {sheetDesign.showFrameLabels ? (
                                    <span
                                      className="px-2 py-0.5 rounded text-[11px] font-bold tracking-wider uppercase"
                                      style={{
                                        backgroundColor: activeTheme.afterBadgeBg,
                                        color: activeTheme.afterBadgeText,
                                      }}
                                    >
                                      {afterLabelText}
                                    </span>
                                  ) : (
                                    <span />
                                  )}
                                  {sheetDesign.showTimestamps && (
                                    <span className="text-[11.5px] font-mono tabular-nums text-slate-600">
                                      {sheetTask.afterCapturedAt
                                        ? formatCaptureTimestamp(sheetTask.afterCapturedAt)
                                        : 'Not captured'}
                                    </span>
                                  )}
                                </div>
                              )}
                              <div
                                className={`flex items-center justify-center flex-1 overflow-hidden ${
                                  sheetDesign.showFrameBorders ? 'bg-slate-100' : 'bg-white'
                                } ${
                                  isCompactSheet
                                    ? 'p-1.5 min-h-[240px] sm:min-h-[300px]'
                                    : 'p-3 min-h-[240px] sm:min-h-[300px]'
                                }`}
                              >
                                {loadingImages && sheetTask.afterImagePath && !afterDataUrl ? (
                                  <div className="flex items-center gap-2 text-xs text-slate-500">
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                    <span>Loading capture...</span>
                                  </div>
                                ) : afterDataUrl ? (
                                  <img
                                    src={afterDataUrl}
                                    alt={`${afterLabelText} — ${sheetTask.title}`}
                                    referrerPolicy="no-referrer"
                                    className={
                                      sheetDesign.imageFit === 'cover'
                                        ? 'w-full h-[320px] sm:h-[360px] object-cover rounded-xs'
                                        : `max-w-full max-h-[360px] object-contain rounded-xs ${
                                            sheetDesign.showFrameBorders ? 'shadow-xs' : ''
                                          }`
                                    }
                                  />
                                ) : (
                                  <div className="text-center space-y-2 py-6">
                                    <ImageOff className="w-6 h-6 mx-auto text-slate-400" />
                                    <p className="text-[12.5px] text-slate-500">
                                      No After Change capture attached yet
                                    </p>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCaptureTarget({ task: sheetTask, slot: 'after' })
                                      }
                                      className="h-7 px-2.5 inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                                    >
                                      <Camera className="w-3 h-3" />
                                      <span>Capture After</span>
                                    </button>
                                  </div>
                                )}
                              </div>
                              {showAfterCaption && (
                                <div
                                  className={`border-t border-slate-200 bg-white text-[13px] text-slate-900 ${
                                    isCompactSheet
                                      ? 'px-3 py-1.5 min-h-[34px]'
                                      : 'px-3.5 py-2.5 min-h-[44px]'
                                  }`}
                                >
                                  {afterCaptionTrimmed ? (
                                    afterCaptionTrimmed
                                  ) : (
                                    <span className="text-slate-400 italic">
                                      No caption provided.
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Optional Revision Notes */}
                        {sheetDesign.showNotes && customNotes.trim() && (
                          <div
                            className={`rounded-md border border-slate-200 bg-slate-50 ${
                              isCompactSheet ? 'px-3 py-2' : 'px-3.5 py-2.5'
                            }`}
                          >
                            <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                              Revision Notes
                            </div>
                            <p className="text-[12.5px] text-slate-800 whitespace-pre-wrap leading-relaxed">
                              {customNotes.trim()}
                            </p>
                          </div>
                        )}

                        {/* Print Footer */}
                        {showFooterRow && (
                          <div
                            className={`${
                              isCompactSheet ? 'pt-2' : 'pt-3'
                            } border-t border-slate-300 flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-600`}
                          >
                            <div>
                              {sheetDesign.showPreparedBy && (
                                <>
                                  Prepared by{' '}
                                  <strong className="text-slate-900 font-semibold">
                                    {preparedBy.trim() || 'Riyadh'}
                                  </strong>
                                </>
                              )}
                            </div>
                            <div className="tabular-nums">{footerRightParts.join(' · ')}</div>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {captureTarget && (
        <ScreenCaptureModal
          open
          task={captureTarget.task}
          slot={captureTarget.slot}
          onClose={() => setCaptureTarget(null)}
          onSaved={() => setReloadNonce((n) => n + 1)}
        />
      )}
    </div>
  );
}
