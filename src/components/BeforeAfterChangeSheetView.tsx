import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  CornerDownRight,
  DollarSign,
  FileDown,
  FileText,
  Flag,
  FolderOpen,
  GripVertical,
  Layers,
  List,
  ListChecks,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { getWeekBounds, projectMatchesClient } from '../lib/analytics';
import {
  formatDecimalHours,
  formatHoursMinutes,
  formatShortDate,
  toDateKey,
} from '../lib/formatters';
import {
  buildEarliestLoggedTimeByTaskMap,
  CHANGE_SHEET_TASK_SORT_OPTIONS,
  loadChangeSheetTaskSort,
  saveChangeSheetTaskSort,
  sortChangeSheetTasks,
  type ChangeSheetTaskSort,
} from '../lib/taskSorting';
import {
  CAPTURE_IMAGE_UPDATED_EVENT,
  CHANGE_SHEET_ACCENT_THEMES,
  CHANGE_SHEET_GROUP_BY_OPTIONS,
  exportBeforeAfterChangeSheetPdf,
  formatCaptureTimestamp,
  loadChangeSheetDesignConfig,
  loadTaskCaptureDataUrl,
  paginateCoverSheetItems,
  paginateTextListItems,
  saveChangeSheetDesignConfig,
  type ChangeSheetDesignConfig,
} from '../lib/captureService';
import type { CadenceChangeSheetGroupBy } from '../types/desktop';
import type {
  CaptureSlot,
  Task,
  TaskPriority,
  TaskStatus,
  TaskSubItem,
  TimeEntry,
  WorkweekStart,
} from '../types/models';
import {
  ChangeSheetCustomizePanel,
  countHiddenSheetElements,
  isSheetDesignCustomized,
} from './ChangeSheetCustomizeMenu';
import { PriorityFilterBar } from './PriorityFlag';
import { ScreenCaptureModal } from './ScreenCaptureModal';

type ReportableSheetTask = Task & {
  isSubTask?: boolean;
  parentTask?: Task;
  subTaskItem?: TaskSubItem;
};

type CustomCaptureFilter = 'all' | 'any' | 'both' | 'single' | 'none';
type CustomLoggedTimeFilter = 'all' | 'with_time' | 'without_time';
type TaskBillableFilter = 'all' | 'billable' | 'non_billable';
type TaskCustomizationTab =
  | 'date'
  | 'logged'
  | 'billing'
  | 'status'
  | 'priority'
  | 'grouping'
  | 'sorting';
type CustomLoggedDateMode =
  | 'all'
  | 'today'
  | 'yesterday'
  | 'week'
  | 'month'
  | 'single'
  | 'range';

interface LoggedDateBounds {
  startKey: string;
  endKey: string;
}

interface CustomTaskFilterState {
  status: 'all' | TaskStatus;
  billable: TaskBillableFilter;
  capture: CustomCaptureFilter;
  priority: 'all' | TaskPriority;
  loggedTime: CustomLoggedTimeFilter;
  dateMode: CustomLoggedDateMode;
  singleDate: string;
  dateFrom: string;
  dateTo: string;
  keyword: string;
}

const DEFAULT_CUSTOM_TASK_FILTER: CustomTaskFilterState = {
  status: 'all',
  billable: 'all',
  capture: 'all',
  priority: 'all',
  loggedTime: 'all',
  dateMode: 'all',
  singleDate: '',
  dateFrom: '',
  dateTo: '',
  keyword: '',
};

const FOCUS_STATUS_GROUPS: ReadonlyArray<{
  status: Exclude<TaskStatus, 'done'>;
  label: string;
  dotClass: string;
}> = [
  { status: 'in_progress', label: 'In Progress', dotClass: 'bg-sky-500 dark:bg-cadence-cyan' },
  { status: 'review', label: 'In Review', dotClass: 'bg-amber-500 dark:bg-cadence-warning' },
  { status: 'todo', label: 'To Do', dotClass: 'bg-slate-400 dark:bg-cadence-muted' },
];

const FOCUS_STATUS_LABEL_MAP: Record<TaskStatus, string> = {
  in_progress: 'In Progress',
  review: 'In Review',
  todo: 'To Do',
  done: 'Done',
};

const LOGGED_DATE_MODE_OPTIONS: ReadonlyArray<{ value: CustomLoggedDateMode; label: string }> = [
  { value: 'all', label: 'All Dates' },
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'week', label: 'This Week' },
  { value: 'month', label: 'This Month' },
  { value: 'single', label: 'Select Date' },
  { value: 'range', label: 'Date Range' },
];

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) {
    const d = new Date();
    d.setDate(d.getDate() + deltaDays);
    return toDateKey(d);
  }
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays);
  return toDateKey(d);
}

function resolveLoggedDateBounds(
  filter: CustomTaskFilterState,
  workweekStart: WorkweekStart
): LoggedDateBounds | null {
  const now = new Date();
  if (filter.dateMode === 'all') return null;

  if (filter.dateMode === 'today') {
    const key = toDateKey(now);
    return { startKey: key, endKey: key };
  }

  if (filter.dateMode === 'yesterday') {
    const yest = new Date(now);
    yest.setDate(yest.getDate() - 1);
    const key = toDateKey(yest);
    return { startKey: key, endKey: key };
  }

  if (filter.dateMode === 'week') {
    const { startKey, endKey } = getWeekBounds(now, workweekStart);
    return { startKey, endKey };
  }

  if (filter.dateMode === 'month') {
    const startKey = toDateKey(new Date(now.getFullYear(), now.getMonth(), 1));
    const endKey = toDateKey(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    return { startKey, endKey };
  }

  if (filter.dateMode === 'single') {
    if (!filter.singleDate || !/^\d{4}-\d{2}-\d{2}$/.test(filter.singleDate)) return null;
    return { startKey: filter.singleDate, endKey: filter.singleDate };
  }

  // 'range'
  const rawFrom = /^\d{4}-\d{2}-\d{2}$/.test(filter.dateFrom) ? filter.dateFrom : '';
  const rawTo = /^\d{4}-\d{2}-\d{2}$/.test(filter.dateTo) ? filter.dateTo : '';
  if (!rawFrom && !rawTo) return null;
  let startKey = rawFrom || '0000-01-01';
  let endKey = rawTo || '9999-12-31';
  if (rawFrom && rawTo && startKey > endKey) {
    const tmp = startKey;
    startKey = endKey;
    endKey = tmp;
  }
  return { startKey, endKey };
}

function isSheetEntryEffectivelyBillable(
  entry: Pick<TimeEntry, 'taskId' | 'subTaskId' | 'billable'>,
  subTaskBillableMap: Map<string, boolean>
): boolean {
  if (entry.billable === false) return false;
  if (entry.taskId && entry.subTaskId) {
    if (subTaskBillableMap.get(`${entry.taskId}:${entry.subTaskId}`) === false) {
      return false;
    }
  }
  return true;
}

function matchesSheetEntryBillableFilter(
  entry: Pick<TimeEntry, 'taskId' | 'subTaskId' | 'billable'>,
  billableFilter: TaskBillableFilter,
  subTaskBillableMap: Map<string, boolean>
): boolean {
  if (billableFilter === 'all') return true;
  const effectiveBillable = isSheetEntryEffectivelyBillable(entry, subTaskBillableMap);
  return billableFilter === 'billable' ? effectiveBillable : !effectiveBillable;
}

function buildLoggedSecondsByTaskMap(
  entries: TimeEntry[],
  bounds: LoggedDateBounds | null,
  billableFilter: TaskBillableFilter = 'all',
  subTaskBillableMap: Map<string, boolean> = new Map()
): Map<string, number> {
  const map = new Map<string, number>();
  for (const entry of entries) {
    if (entry.archived || !entry.taskId) continue;
    if (bounds) {
      if (!entry.dateKey || entry.dateKey < bounds.startKey || entry.dateKey > bounds.endKey) {
        continue;
      }
    }
    if (!matchesSheetEntryBillableFilter(entry, billableFilter, subTaskBillableMap)) {
      continue;
    }
    map.set(entry.taskId, (map.get(entry.taskId) ?? 0) + entry.durationSeconds);
    if (entry.subTaskId) {
      const subKey = `${entry.taskId}::sub::${entry.subTaskId}`;
      map.set(subKey, (map.get(subKey) ?? 0) + entry.durationSeconds);
    }
  }
  return map;
}

function buildEntryDateKeysByTaskMap(
  entries: TimeEntry[],
  billableFilter: TaskBillableFilter = 'all',
  subTaskBillableMap: Map<string, boolean> = new Map()
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const entry of entries) {
    if (entry.archived || !entry.taskId || !entry.dateKey) continue;
    if (!matchesSheetEntryBillableFilter(entry, billableFilter, subTaskBillableMap)) {
      continue;
    }
    let set = map.get(entry.taskId);
    if (!set) {
      set = new Set<string>();
      map.set(entry.taskId, set);
    }
    set.add(entry.dateKey);
    if (entry.subTaskId) {
      const subKey = `${entry.taskId}::sub::${entry.subTaskId}`;
      let subSet = map.get(subKey);
      if (!subSet) {
        subSet = new Set<string>();
        map.set(subKey, subSet);
      }
      subSet.add(entry.dateKey);
    }
  }
  return map;
}

function matchesCustomTaskFilter(
  t: ReportableSheetTask,
  filter: CustomTaskFilterState,
  bounds: LoggedDateBounds | null,
  loggedSecsMap: Map<string, number>,
  entryDatesMap: Map<string, Set<string>>
): boolean {
  if (filter.status !== 'all' && t.status !== filter.status) return false;
  if (filter.billable !== 'all') {
    const wantBillable = filter.billable === 'billable';
    if ((t.billable !== false) !== wantBillable) return false;
  }
  if (filter.priority !== 'all' && t.priority !== filter.priority) return false;

  const rank = getTaskCaptureRank(t);
  if (filter.capture === 'any' && rank === 0) return false;
  if (filter.capture === 'both' && rank !== 2) return false;
  if (filter.capture === 'single' && rank !== 1) return false;
  if (filter.capture === 'none' && rank !== 0) return false;

  const secs = loggedSecsMap.get(t.id) ?? 0;
  if (filter.loggedTime === 'with_time' && secs <= 0) return false;
  if (filter.loggedTime === 'without_time' && secs > 0) return false;

  if (bounds) {
    // Strictly match Logged Time Entries dates (entry.dateKey) only
    const loggedDates = entryDatesMap.get(t.id);
    if (!loggedDates || loggedDates.size === 0) return false;
    let matchesDate = false;
    for (const dk of loggedDates) {
      if (dk >= bounds.startKey && dk <= bounds.endKey) {
        matchesDate = true;
        break;
      }
    }
    if (!matchesDate) return false;
  }

  const kw = filter.keyword.trim().toLowerCase();
  if (kw) {
    const hay = `${t.title} ${t.notes || ''} ${t.beforeCaption || ''} ${t.afterCaption || ''}`.toLowerCase();
    if (!hay.includes(kw)) return false;
  }

  return true;
}

function countActiveCustomTaskFilters(
  f: CustomTaskFilterState,
  workweekStart: WorkweekStart
): number {
  let count = 0;
  if (f.status !== 'all') count += 1;
  if (f.billable !== 'all') count += 1;
  if (f.capture !== 'all') count += 1;
  if (f.priority !== 'all') count += 1;
  if (f.loggedTime !== 'all') count += 1;
  if (resolveLoggedDateBounds(f, workweekStart) !== null) count += 1;
  if (f.keyword.trim()) count += 1;
  return count;
}

function formatTaskLoggedDatesBadge(
  dateSet: Set<string> | undefined,
  bounds: LoggedDateBounds | null
): { label: string; title: string } | null {
  if (!dateSet || dateSet.size === 0) return null;
  const filtered = Array.from(dateSet)
    .filter((dk) => !bounds || (dk >= bounds.startKey && dk <= bounds.endKey))
    .sort((a, b) => b.localeCompare(a));
  if (filtered.length === 0) return null;
  const latest = formatShortDate(filtered[0]);
  const label = filtered.length === 1 ? latest : `${latest} +${filtered.length - 1}`;
  const title = `Logged Time Entries: ${filtered.map((dk) => formatShortDate(dk)).join(', ')}`;
  return { label, title };
}

/**
 * Parses human-readable duration strings (e.g. "1h 30m", "2.5h", "45m", "1:30", "60")
 * into total seconds so manual per-task time inputs can still participate in ratio distribution.
 */
function parseDurationTextToSeconds(raw?: string): number | null {
  const s = (raw || '').trim().toLowerCase();
  if (!s) return null;

  // Format: "H:MM" or "H:MM:SS"
  const colonMatch = s.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if (colonMatch) {
    const h = Number(colonMatch[1]);
    const m = Number(colonMatch[2]);
    const sec = colonMatch[3] ? Number(colonMatch[3]) : 0;
    const total = h * 3600 + m * 60 + sec;
    return Number.isFinite(total) && total > 0 ? total : null;
  }

  // Format: "1h 30m", "2.5 hrs", "45 min", "90m"
  let totalSec = 0;
  let matchedUnit = false;
  const hourMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/);
  if (hourMatch) {
    totalSec += Number(hourMatch[1]) * 3600;
    matchedUnit = true;
  }
  const minMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/);
  if (minMatch) {
    totalSec += Number(minMatch[1]) * 60;
    matchedUnit = true;
  }
  const secMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b/);
  if (secMatch) {
    totalSec += Number(secMatch[1]);
    matchedUnit = true;
  }
  if (matchedUnit) {
    return Number.isFinite(totalSec) && totalSec > 0 ? Math.round(totalSec) : null;
  }

  // Plain numeric value treated as minutes
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    const mins = Number(s);
    return Number.isFinite(mins) && mins > 0 ? Math.round(mins * 60) : null;
  }

  return null;
}

export interface ChangeSheetPreselectRequest {
  nonce: number;
  projectId: string;
  taskId: string;
  subTaskId?: string;
}

interface BeforeAfterChangeSheetViewProps {
  selectedProjectId: string | 'all';
  preselectRequest?: ChangeSheetPreselectRequest | null;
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
  preselectRequest = null,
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
  const [taskOrderByProject, setTaskOrderByProject] = useState<Record<string, string[]>>(() =>
    readSavedTaskOrderMap()
  );
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverInfo, setDragOverInfo] = useState<{ id: string; position: 'above' | 'below' } | null>(
    null
  );
  const lastClickedIdxRef = useRef<number | null>(null);
  const lastProjectRef = useRef<string>('');
  const lastAppliedPreselectNonceRef = useRef<number>(0);
  const pendingPreselectTargetIdRef = useRef<string | null>(null);

  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const [previewStageWidth, setPreviewStageWidth] = useState<number>(1123);
  const [preparedBy, setPreparedBy] = useState<string>('Riyadh');
  const [customNotes, setCustomNotes] = useState<string>('');
  const [additionalMinutesInput, setAdditionalMinutesInput] = useState<string>('0');
  const [showCustomFilterPanel, setShowCustomFilterPanel] = useState(false);
  const [showCustomizeSheetPanel, setShowCustomizeSheetPanel] = useState(false);
  const [taskCustomizationTab, setTaskCustomizationTab] = useState<TaskCustomizationTab | null>(
    null
  );
  const [customFilter, setCustomFilter] = useState<CustomTaskFilterState>(
    DEFAULT_CUSTOM_TASK_FILTER
  );
  const [customTimeByTask, setCustomTimeByTask] = useState<Record<string, string>>(() =>
    readSavedCustomTimeMap()
  );
  const [sheetDesign, setSheetDesign] = useState<ChangeSheetDesignConfig>(() =>
    loadChangeSheetDesignConfig()
  );
  const [taskSort, setTaskSort] = useState<ChangeSheetTaskSort>(() =>
    loadChangeSheetTaskSort()
  );

  const handleTaskSortChange = (next: ChangeSheetTaskSort) => {
    setTaskSort(next);
    saveChangeSheetTaskSort(next);
    lastClickedIdxRef.current = null;
  };

  const additionalMinutes = useMemo(() => {
    const parsed = Number(additionalMinutesInput);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return Math.min(100000, Math.round(parsed));
  }, [additionalMinutesInput]);

  const workweekStart: WorkweekStart = settings?.workweekStart ?? 'monday';
  const todayKey = toDateKey(new Date());

  const activeLoggedDateBounds = useMemo(
    () => resolveLoggedDateBounds(customFilter, workweekStart),
    [customFilter, workweekStart]
  );

  const activeCustomFilterCount = useMemo(
    () => countActiveCustomTaskFilters(customFilter, workweekStart),
    [customFilter, workweekStart]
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

  const subTaskBillableMap = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const t of tasks) {
      if (!t.subTasks?.length) continue;
      for (const sub of t.subTasks) {
        map.set(`${t.id}:${sub.id}`, (sub.billable ?? t.billable) !== false);
      }
    }
    return map;
  }, [tasks]);

  const loggedSecondsByTask = useMemo(
    () =>
      buildLoggedSecondsByTaskMap(
        timeEntries,
        activeLoggedDateBounds,
        customFilter.billable,
        subTaskBillableMap
      ),
    [timeEntries, activeLoggedDateBounds, customFilter.billable, subTaskBillableMap]
  );

  const earliestLoggedByTask = useMemo(() => {
    const scopedEntries =
      customFilter.billable === 'all'
        ? timeEntries
        : timeEntries.filter((entry) =>
            matchesSheetEntryBillableFilter(entry, customFilter.billable, subTaskBillableMap)
          );
    return buildEarliestLoggedTimeByTaskMap(scopedEntries, activeLoggedDateBounds);
  }, [timeEntries, activeLoggedDateBounds, customFilter.billable, subTaskBillableMap]);

  const entryDateKeysByTask = useMemo(
    () => buildEntryDateKeysByTaskMap(timeEntries, customFilter.billable, subTaskBillableMap),
    [timeEntries, customFilter.billable, subTaskBillableMap]
  );

  const getAutoTimeLabel = (taskId: string): string =>
    formatTaskLoggedTime(loggedSecondsByTask.get(taskId) ?? 0);

  const activeTheme = CHANGE_SHEET_ACCENT_THEMES[sheetDesign.accentTheme];
  const hiddenElementsCount = countHiddenSheetElements(sheetDesign);
  const isSheetCustomized = isSheetDesignCustomized(sheetDesign);
  const isCompactSheet = sheetDesign.density === 'compact';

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
  const [captureTarget, setCaptureTarget] = useState<{
    task: Task;
    subTask?: TaskSubItem | null;
    slot: CaptureSlot;
  } | null>(null);

  // Apply explicit task/sub-task pre-selection when launched from the Quad Menu
  useEffect(() => {
    if (!preselectRequest || preselectRequest.nonce === lastAppliedPreselectNonceRef.current) {
      return;
    }
    lastAppliedPreselectNonceRef.current = preselectRequest.nonce;
    const proj = projectMap.get(preselectRequest.projectId);
    if (proj) {
      setSelectedClientId(proj.clientId || 'all');
      setSelectedProjId(proj.id);
    }
    const targetId = preselectRequest.subTaskId
      ? `${preselectRequest.taskId}::sub::${preselectRequest.subTaskId}`
      : preselectRequest.taskId;
    pendingPreselectTargetIdRef.current = targetId;
    lastProjectRef.current = preselectRequest.projectId;
    lastClickedIdxRef.current = null;
    setCustomFilter(DEFAULT_CUSTOM_TASK_FILTER);
    setSelectedTaskIds([targetId]);
  }, [preselectRequest, projectMap]);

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
        tasks.some(
          (t) =>
            t.projectId === p.id &&
            (Boolean(t.beforeImagePath || t.afterImagePath) ||
              Boolean(t.subTasks?.some((s) => s.beforeImagePath || s.afterImagePath)))
        )
      );
      setSelectedProjId((withCaptures || clientProjects[0]).id);
    }
  }, [clientProjects, selectedProjId, tasks]);

  // Effective base seconds per task (respects custom time override if parseable, else tracked time)
  const sortableSecondsByTask = useMemo(() => {
    const map = new Map<string, number>(loggedSecondsByTask);
    for (const [taskId, raw] of Object.entries(customTimeByTask)) {
      const parsed = parseDurationTextToSeconds(raw);
      if (parsed !== null) {
        map.set(taskId, parsed);
      }
    }
    return map;
  }, [loggedSecondsByTask, customTimeByTask]);

  // Filtered To-Dos for chosen Project — applies selected Sort option (default: Manual Order with captured-first fallback)
  // Expands each parent task's sub-tasks immediately beneath it so users can report any combination of tasks & sub-tasks.
  const projectTasks = useMemo<ReportableSheetTask[]>(() => {
    if (!selectedProjId) return [];
    const customOrder = taskOrderByProject[selectedProjId] || [];
    const orderIndexMap = new Map(customOrder.map((id, idx) => [id, idx]));

    const manualCompare = (a: Task, b: Task) => {
      const idxA = orderIndexMap.get(a.id);
      const idxB = orderIndexMap.get(b.id);
      if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
      if (idxA !== undefined) return -1;
      if (idxB !== undefined) return 1;
      const diff = getTaskCaptureRank(b) - getTaskCaptureRank(a);
      if (diff !== 0) return diff;
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    };

    const scoped = tasks.filter((t) => t.projectId === selectedProjId);
    const sortedParents = sortChangeSheetTasks(
      scoped,
      taskSort,
      sortableSecondsByTask,
      manualCompare,
      earliestLoggedByTask
    );

    const expanded: ReportableSheetTask[] = [];
    for (const parent of sortedParents) {
      expanded.push(parent);
      if (parent.subTasks && parent.subTasks.length > 0) {
        const orderedSubs =
          taskSort === 'logged_asc'
            ? [...parent.subTasks].sort((a, b) => {
                const aKey = earliestLoggedByTask.get(`${parent.id}::sub::${a.id}`) || '';
                const bKey = earliestLoggedByTask.get(`${parent.id}::sub::${b.id}`) || '';
                if (aKey && !bKey) return -1;
                if (!aKey && bKey) return 1;
                if (aKey && bKey) return aKey.localeCompare(bKey);
                return 0;
              })
            : parent.subTasks;
        for (const sub of orderedSubs) {
          expanded.push({
            ...parent,
            id: `${parent.id}::sub::${sub.id}`,
            title: `${parent.title} › ${sub.title}`,
            issueNumber:
              (sub.issueNumber || '').trim() || (parent.issueNumber || '').trim() || undefined,
            notes: sub.notes || '',
            status: sub.status ?? (sub.completed ? 'done' : parent.status),
            priority: sub.priority ?? parent.priority,
            billable: sub.billable ?? parent.billable,
            completedAt: sub.completedAt || '',
            beforeImagePath: sub.beforeImagePath,
            beforeCaption: sub.beforeCaption,
            beforeCapturedAt: sub.beforeCapturedAt,
            afterImagePath: sub.afterImagePath,
            afterCaption: sub.afterCaption,
            afterCapturedAt: sub.afterCapturedAt,
            subTasks: undefined,
            createdAt: sub.createdAt || parent.createdAt,
            updatedAt: sub.updatedAt || parent.updatedAt,
            isSubTask: true,
            parentTask: parent,
            subTaskItem: sub,
          });
        }
      }
    }
    return expanded;
  }, [
    tasks,
    selectedProjId,
    taskOrderByProject,
    taskSort,
    sortableSecondsByTask,
    earliestLoggedByTask,
  ]);

  const handleReorderProjectTask = (
    sourceId: string,
    targetId: string,
    position: 'above' | 'below'
  ) => {
    if (!selectedProjId || !sourceId || !targetId || sourceId === targetId) return;
    const currentOrder = projectTasks.filter((t) => !t.isSubTask).map((t) => t.id);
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

  // Separate Custom Filter applied over projectTasks
  const customFilteredTasks = useMemo(() => {
    return projectTasks.filter((t) =>
      matchesCustomTaskFilter(
        t,
        customFilter,
        activeLoggedDateBounds,
        loggedSecondsByTask,
        entryDateKeysByTask
      )
    );
  }, [
    projectTasks,
    customFilter,
    activeLoggedDateBounds,
    loggedSecondsByTask,
    entryDateKeysByTask,
  ]);

  const handleUpdateCustomFilter = (patch: Partial<CustomTaskFilterState>) => {
    const nextFilter = { ...customFilter, ...patch };
    setCustomFilter(nextFilter);

    // Immediately sync task selection to match the updated custom filter criteria
    const nextBounds = resolveLoggedDateBounds(nextFilter, workweekStart);
    const nextLoggedSeconds = buildLoggedSecondsByTaskMap(
      timeEntries,
      nextBounds,
      nextFilter.billable,
      subTaskBillableMap
    );
    const nextEntryDateKeys = buildEntryDateKeysByTaskMap(
      timeEntries,
      nextFilter.billable,
      subTaskBillableMap
    );
    const matchingIds = projectTasks
      .filter((t) =>
        matchesCustomTaskFilter(
          t,
          nextFilter,
          nextBounds,
          nextLoggedSeconds,
          nextEntryDateKeys
        )
      )
      .map((t) => t.id);

    setSelectedTaskIds(matchingIds);
    lastClickedIdxRef.current = null;
  };

  const handleSelectLoggedDateMode = (mode: CustomLoggedDateMode) => {
    const todayKey = toDateKey(new Date());
    if (mode === 'single') {
      const nextSingle = customFilter.singleDate || customFilter.dateFrom || todayKey;
      handleUpdateCustomFilter({ dateMode: 'single', singleDate: nextSingle });
      return;
    }
    if (mode === 'range') {
      const weekBounds = getWeekBounds(new Date(), workweekStart);
      const nextFrom = customFilter.dateFrom || customFilter.singleDate || weekBounds.startKey;
      const nextTo = customFilter.dateTo || customFilter.singleDate || todayKey;
      handleUpdateCustomFilter({ dateMode: 'range', dateFrom: nextFrom, dateTo: nextTo });
      return;
    }
    if (mode === 'all') {
      handleUpdateCustomFilter({ dateMode: 'all', singleDate: '', dateFrom: '', dateTo: '' });
      return;
    }
    handleUpdateCustomFilter({ dateMode: mode });
  };

  const handleResetCustomFilter = () => {
    setCustomFilter(DEFAULT_CUSTOM_TASK_FILTER);
    setSelectedTaskIds(projectTasks.map((t) => t.id));
    lastClickedIdxRef.current = null;
  };

  const hasTaskCustomizationChanges =
    activeCustomFilterCount > 0 || sheetDesign.groupBy !== 'none' || taskSort !== 'manual';

  const handleResetTaskCustomization = () => {
    setCustomFilter(DEFAULT_CUSTOM_TASK_FILTER);
    if (sheetDesign.groupBy !== 'none') {
      handleUpdateSheetDesign({ ...sheetDesign, groupBy: 'none' });
    }
    if (taskSort !== 'manual') {
      handleTaskSortChange('manual');
    }
    setSelectedTaskIds(projectTasks.map((t) => t.id));
    lastClickedIdxRef.current = null;
  };

  const visibleProjectTasks = useMemo(
    () => (activeCustomFilterCount > 0 ? customFilteredTasks : projectTasks),
    [activeCustomFilterCount, customFilteredTasks, projectTasks]
  );

  // Cascading counts matching Focus > Task Customization (Date -> Logged Hour -> Billing -> Priority -> Status)
  const dateAndBaseFilteredTasks = useMemo(() => {
    const baseFilter: CustomTaskFilterState = {
      ...customFilter,
      loggedTime: 'all',
      billable: 'all',
      priority: 'all',
      status: 'all',
    };
    return projectTasks.filter((t) =>
      matchesCustomTaskFilter(
        t,
        baseFilter,
        activeLoggedDateBounds,
        loggedSecondsByTask,
        entryDateKeysByTask
      )
    );
  }, [
    projectTasks,
    customFilter,
    activeLoggedDateBounds,
    loggedSecondsByTask,
    entryDateKeysByTask,
  ]);

  const loggedHoursCounts = useMemo(() => {
    let yes = 0;
    let no = 0;
    for (const t of dateAndBaseFilteredTasks) {
      if ((loggedSecondsByTask.get(t.id) ?? 0) > 0) yes += 1;
      else no += 1;
    }
    return { all: dateAndBaseFilteredTasks.length, yes, no };
  }, [dateAndBaseFilteredTasks, loggedSecondsByTask]);

  const loggedHoursFilteredTasks = useMemo(() => {
    if (customFilter.loggedTime === 'all') return dateAndBaseFilteredTasks;
    const wantLogged = customFilter.loggedTime === 'with_time';
    return dateAndBaseFilteredTasks.filter(
      (t) => ((loggedSecondsByTask.get(t.id) ?? 0) > 0) === wantLogged
    );
  }, [dateAndBaseFilteredTasks, customFilter.loggedTime, loggedSecondsByTask]);

  const billableCounts = useMemo(() => {
    let billable = 0;
    let nonBillable = 0;
    for (const t of loggedHoursFilteredTasks) {
      if (t.billable === false) nonBillable += 1;
      else billable += 1;
    }
    return { all: loggedHoursFilteredTasks.length, billable, nonBillable };
  }, [loggedHoursFilteredTasks]);

  const billableFilteredTasks = useMemo(() => {
    if (customFilter.billable === 'all') return loggedHoursFilteredTasks;
    const wantBillable = customFilter.billable === 'billable';
    return loggedHoursFilteredTasks.filter((t) => (t.billable !== false) === wantBillable);
  }, [loggedHoursFilteredTasks, customFilter.billable]);

  const priorityCounts = useMemo(() => {
    const counts: Record<TaskPriority, number> = { high: 0, medium: 0, low: 0 };
    for (const t of billableFilteredTasks) {
      counts[t.priority] = (counts[t.priority] ?? 0) + 1;
    }
    return counts;
  }, [billableFilteredTasks]);

  const statusCounts = useMemo(() => {
    const priorityFiltered =
      customFilter.priority === 'all'
        ? billableFilteredTasks
        : billableFilteredTasks.filter((t) => t.priority === customFilter.priority);
    const counts: Record<TaskStatus, number> & { all: number } = {
      all: priorityFiltered.length,
      in_progress: 0,
      review: 0,
      todo: 0,
      done: 0,
    };
    for (const t of priorityFiltered) {
      counts[t.status] = (counts[t.status] ?? 0) + 1;
    }
    return counts;
  }, [billableFilteredTasks, customFilter.priority]);

  const visibleLoggedSecondsTotal = useMemo(() => {
    const visibleParentIds = new Set(
      visibleProjectTasks.filter((t) => !t.isSubTask).map((t) => t.id)
    );
    let sum = 0;
    for (const t of visibleProjectTasks) {
      if (t.isSubTask && t.parentTask && visibleParentIds.has(t.parentTask.id)) {
        continue;
      }
      sum += loggedSecondsByTask.get(t.id) ?? 0;
    }
    return sum;
  }, [visibleProjectTasks, loggedSecondsByTask]);

  const capturedTasksInProject = useMemo(
    () => visibleProjectTasks.filter((t) => t.beforeImagePath || t.afterImagePath),
    [visibleProjectTasks]
  );

  // Whenever a project is selected, select all parent tasks + captured sub-tasks by default and reset filters
  useEffect(() => {
    const pendingTargetId = pendingPreselectTargetIdRef.current;
    if (pendingTargetId) {
      if (projectTasks.some((t) => t.id === pendingTargetId)) {
        pendingPreselectTargetIdRef.current = null;
        lastProjectRef.current = selectedProjId;
        setSelectedTaskIds([pendingTargetId]);
        return;
      }
    }

    if (selectedProjId !== lastProjectRef.current) {
      lastProjectRef.current = selectedProjId;
      lastClickedIdxRef.current = null;
      setCustomFilter(DEFAULT_CUSTOM_TASK_FILTER);
      setSelectedTaskIds(
        projectTasks
          .filter((t) => !t.isSubTask || Boolean(t.beforeImagePath || t.afterImagePath))
          .map((t) => t.id)
      );
      return;
    }

    // Prune deleted task/sub-task IDs without resetting user's manual selections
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

  // Distribute additionalMinutes across selectedTasks proportionally by spent-time ratio
  const timeAllocationByTask = useMemo(() => {
    const map = new Map<
      string,
      {
        baseSeconds: number;
        extraMinutes: number;
        ratioPct: number;
        totalSeconds: number;
        unparseableCustomText: string | null;
      }
    >();

    const selectedSubSecondsByParent = new Map<string, number>();
    for (const task of selectedTasks) {
      if (task.isSubTask && task.parentTask) {
        const subSecs = loggedSecondsByTask.get(task.id) ?? 0;
        if (subSecs > 0) {
          selectedSubSecondsByParent.set(
            task.parentTask.id,
            (selectedSubSecondsByParent.get(task.parentTask.id) ?? 0) + subSecs
          );
        }
      }
    }

    const eligible: Array<{ taskId: string; baseSeconds: number }> = [];

    for (const task of selectedTasks) {
      const customRaw = (customTimeByTask[task.id] || '').trim();
      if (customRaw) {
        const parsed = parseDurationTextToSeconds(customRaw);
        if (parsed !== null) {
          eligible.push({ taskId: task.id, baseSeconds: parsed });
        } else {
          map.set(task.id, {
            baseSeconds: 0,
            extraMinutes: 0,
            ratioPct: 0,
            totalSeconds: 0,
            unparseableCustomText: customRaw,
          });
        }
      } else {
        const rawSeconds = loggedSecondsByTask.get(task.id) ?? 0;
        const dedupedSeconds = !task.isSubTask
          ? Math.max(0, rawSeconds - (selectedSubSecondsByParent.get(task.id) ?? 0))
          : rawSeconds;
        eligible.push({
          taskId: task.id,
          baseSeconds: dedupedSeconds,
        });
      }
    }

    const totalBaseSeconds = eligible.reduce((sum, item) => sum + item.baseSeconds, 0);

    if (additionalMinutes <= 0 || eligible.length === 0) {
      for (const item of eligible) {
        const ratio = totalBaseSeconds > 0 ? item.baseSeconds / totalBaseSeconds : 0;
        map.set(item.taskId, {
          baseSeconds: item.baseSeconds,
          extraMinutes: 0,
          ratioPct: Math.round(ratio * 100),
          totalSeconds: item.baseSeconds,
          unparseableCustomText: null,
        });
      }
      return { map, totalBaseSeconds, distributedMinutes: 0 };
    }

    // Hamilton / Largest Remainder apportionment so allocated minutes sum to EXACTLY additionalMinutes
    const shares = eligible.map((item) => {
      const weight =
        totalBaseSeconds > 0 ? item.baseSeconds / totalBaseSeconds : 1 / eligible.length;
      const exactMinutes = additionalMinutes * weight;
      const floored = Math.floor(exactMinutes);
      return {
        taskId: item.taskId,
        baseSeconds: item.baseSeconds,
        weight,
        allocatedMinutes: floored,
        remainder: exactMinutes - floored,
      };
    });

    const remainderMinutes =
      additionalMinutes - shares.reduce((sum, s) => sum + s.allocatedMinutes, 0);
    if (remainderMinutes > 0) {
      const ranked = [...shares].sort((a, b) => {
        if (b.remainder !== a.remainder) return b.remainder - a.remainder;
        return b.weight - a.weight;
      });
      for (let i = 0; i < remainderMinutes && i < ranked.length; i++) {
        ranked[i].allocatedMinutes += 1;
      }
    }

    let distributedMinutes = 0;
    for (const s of shares) {
      distributedMinutes += s.allocatedMinutes;
      map.set(s.taskId, {
        baseSeconds: s.baseSeconds,
        extraMinutes: s.allocatedMinutes,
        ratioPct: Math.round(s.weight * 100),
        totalSeconds: s.baseSeconds + s.allocatedMinutes * 60,
        unparseableCustomText: null,
      });
    }

    return { map, totalBaseSeconds, distributedMinutes };
  }, [selectedTasks, customTimeByTask, loggedSecondsByTask, additionalMinutes]);

  const getResolvedTimeSpent = (taskId: string): string => {
    const alloc = timeAllocationByTask.map.get(taskId);
    if (alloc) {
      if (alloc.unparseableCustomText) return alloc.unparseableCustomText;
      return formatTaskLoggedTime(alloc.totalSeconds);
    }
    const custom = (customTimeByTask[taskId] || '').trim();
    if (custom) return custom;
    return getAutoTimeLabel(taskId);
  };

  const selectedTrackedSecondsTotal = timeAllocationByTask.totalBaseSeconds;
  const selectedFinalSecondsTotal =
    timeAllocationByTask.totalBaseSeconds + timeAllocationByTask.distributedMinutes * 60;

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

  // Measure the Live Print Preview container so the true A4 sheet (1123x794 or 794x1123)
  // scales proportionally to match the exported PDF 1:1 without horizontal overflow.
  const hasPreviewSheets = selectedTasks.length > 0 && Boolean(activeProject);
  useEffect(() => {
    const el = previewStageRef.current;
    if (!el) return;
    const measure = () => {
      const style = window.getComputedStyle(el);
      const padX =
        (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const inner = Math.max(280, Math.floor(el.clientWidth - padX));
      setPreviewStageWidth(inner);
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [hasPreviewSheets]);

  const a4SheetWidthPx = orientation === 'portrait' ? 794 : 1123;
  const a4SheetHeightPx = orientation === 'portrait' ? 1123 : 794;
  const previewScale = Math.min(1, previewStageWidth / a4SheetWidthPx);
  const scaledSheetWidthPx = Math.round(a4SheetWidthPx * previewScale);
  const scaledSheetHeightPx = Math.round(a4SheetHeightPx * previewScale);

  const tasksPerSheet = sheetDesign.tasksPerSheet === 2 ? 2 : 1;
  const isGroupedPresentation = sheetDesign.groupBy !== 'none';

  const {
    capturedTasks,
    uncapturedTasks,
    orderedTasks,
    groupMetaByTaskId,
    presentationGroups,
    groupNumberByKey,
    capturedEntries,
    uncapturedEntries,
  } = useMemo(() => {
    const hasShotForTask = (t: ReportableSheetTask) => {
      const pair = imageMap[t.id];
      return Boolean(t.beforeImagePath || t.afterImagePath || pair?.before || pair?.after);
    };

    const getTaskTimeSeconds = (taskId: string) =>
      timeAllocationByTask.map.get(taskId)?.totalSeconds ?? 0;

    if (!isGroupedPresentation) {
      const captured: ReportableSheetTask[] = [];
      const uncaptured: ReportableSheetTask[] = [];
      for (const t of selectedTasks) {
        if (hasShotForTask(t)) captured.push(t);
        else uncaptured.push(t);
      }
      const ordered = [...captured, ...uncaptured];
      const indexed = ordered.map((item, globalIdx) => ({ item, globalIdx }));
      return {
        capturedTasks: captured,
        uncapturedTasks: uncaptured,
        orderedTasks: ordered,
        groupMetaByTaskId: new Map<
          string,
          {
            groupKey: string;
            groupLabel: string;
            groupTimeTotal: string;
            groupItemCount: number;
            groupNumber: number;
          }
        >(),
        presentationGroups: [] as Array<{
          key: string;
          label: string;
          groupNumber: number;
          itemCount: number;
          capturedCount: number;
          timeTotal: string;
        }>,
        groupNumberByKey: new Map<string, number>(),
        capturedEntries: indexed.slice(0, captured.length),
        uncapturedEntries: indexed.slice(captured.length),
      };
    }

    // Build group buckets according to sheetDesign.groupBy
    const parentHasSelectedSubTask = new Set<string>();
    if (sheetDesign.groupBy === 'parent_task') {
      for (const t of selectedTasks) {
        if (t.isSubTask && t.parentTask) {
          parentHasSelectedSubTask.add(t.parentTask.id);
        }
      }
    }

    const resolveGroupForTask = (t: ReportableSheetTask): { key: string; label: string; rank: number } => {
      switch (sheetDesign.groupBy) {
        case 'status': {
          const order: Record<TaskStatus, { label: string; rank: number }> = {
            done: { label: 'Done', rank: 0 },
            review: { label: 'In Review', rank: 1 },
            in_progress: { label: 'In Progress', rank: 2 },
            todo: { label: 'To Do', rank: 3 },
          };
          const meta = order[t.status] ?? { label: 'To Do', rank: 3 };
          return { key: `status:${t.status}`, label: meta.label, rank: meta.rank };
        }
        case 'priority': {
          const order: Record<TaskPriority, { label: string; rank: number }> = {
            high: { label: 'High Priority', rank: 0 },
            medium: { label: 'Medium Priority', rank: 1 },
            low: { label: 'Low Priority', rank: 2 },
          };
          const meta = order[t.priority] ?? { label: 'Medium Priority', rank: 1 };
          return { key: `priority:${t.priority}`, label: meta.label, rank: meta.rank };
        }
        case 'billing': {
          const isBillable = t.billable !== false;
          return isBillable
            ? { key: 'billing:billable', label: 'Billable', rank: 0 }
            : { key: 'billing:non_billable', label: 'Non-Billable', rank: 1 };
        }
        case 'parent_task': {
          if (t.isSubTask && t.parentTask) {
            return {
              key: `parent:${t.parentTask.id}`,
              label: t.parentTask.title,
              rank: 0,
            };
          }
          if (parentHasSelectedSubTask.has(t.id)) {
            return {
              key: `parent:${t.id}`,
              label: t.title,
              rank: 0,
            };
          }
          return {
            key: 'parent:__standalone__',
            label: 'Standalone Tasks',
            rank: 1,
          };
        }
        case 'logged_date': {
          const rawDates = entryDateKeysByTask.get(t.id);
          const pickOldest = taskSort === 'logged_asc';
          let chosenKey = '';
          if (rawDates && rawDates.size > 0) {
            for (const dk of rawDates) {
              if (
                activeLoggedDateBounds &&
                (dk < activeLoggedDateBounds.startKey || dk > activeLoggedDateBounds.endKey)
              ) {
                continue;
              }
              if (!chosenKey || (pickOldest ? dk < chosenKey : dk > chosenKey)) {
                chosenKey = dk;
              }
            }
          }
          if (chosenKey) {
            return {
              key: `date:${chosenKey}`,
              label: formatShortDate(chosenKey),
              rank: 0,
            };
          }
          return {
            key: 'date:__none__',
            label: 'No Logged Date',
            rank: 1,
          };
        }
        default:
          return { key: 'all', label: 'All Tasks', rank: 0 };
      }
    };

    const bucketMap = new Map<
      string,
      {
        key: string;
        label: string;
        rank: number;
        firstSeenOrder: number;
        captured: ReportableSheetTask[];
        uncaptured: ReportableSheetTask[];
      }
    >();

    let seenOrder = 0;
    for (const t of selectedTasks) {
      const info = resolveGroupForTask(t);
      let bucket = bucketMap.get(info.key);
      if (!bucket) {
        bucket = {
          key: info.key,
          label: info.label,
          rank: info.rank,
          firstSeenOrder: seenOrder++,
          captured: [],
          uncaptured: [],
        };
        bucketMap.set(info.key, bucket);
      }
      if (hasShotForTask(t)) bucket.captured.push(t);
      else bucket.uncaptured.push(t);
    }

    const sortedBuckets = Array.from(bucketMap.values()).sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (sheetDesign.groupBy === 'logged_date') {
        // Ascending by YYYY-MM-DD when sorting by Oldest Time Logged, otherwise descending
        return taskSort === 'logged_asc'
          ? a.key.localeCompare(b.key)
          : b.key.localeCompare(a.key);
      }
      return a.firstSeenOrder - b.firstSeenOrder;
    });

    const ordered: ReportableSheetTask[] = [];
    const capturedAll: ReportableSheetTask[] = [];
    const uncapturedAll: ReportableSheetTask[] = [];
    const metaByTaskId = new Map<
      string,
      {
        groupKey: string;
        groupLabel: string;
        groupTimeTotal: string;
        groupItemCount: number;
        groupNumber: number;
      }
    >();
    const groupSummaryList: Array<{
      key: string;
      label: string;
      groupNumber: number;
      itemCount: number;
      capturedCount: number;
      timeTotal: string;
    }> = [];
    const numByKey = new Map<string, number>();

    sortedBuckets.forEach((bucket, idx) => {
      const groupNumber = idx + 1;
      numByKey.set(bucket.key, groupNumber);
      const groupItems = [...bucket.captured, ...bucket.uncaptured];
      const totalSecs = groupItems.reduce((sum, item) => sum + getTaskTimeSeconds(item.id), 0);
      const timeTotal = totalSecs > 0 ? formatTaskLoggedTime(totalSecs) : '';
      groupSummaryList.push({
        key: bucket.key,
        label: bucket.label,
        groupNumber,
        itemCount: groupItems.length,
        capturedCount: bucket.captured.length,
        timeTotal,
      });
      for (const item of groupItems) {
        ordered.push(item);
        metaByTaskId.set(item.id, {
          groupKey: bucket.key,
          groupLabel: bucket.label,
          groupTimeTotal: timeTotal,
          groupItemCount: groupItems.length,
          groupNumber,
        });
      }
      capturedAll.push(...bucket.captured);
      uncapturedAll.push(...bucket.uncaptured);
    });

    const indexed = ordered.map((item, globalIdx) => ({ item, globalIdx }));
    const capEntries = indexed.filter(({ item }) => hasShotForTask(item));
    const uncapEntries = indexed.filter(({ item }) => !hasShotForTask(item));

    return {
      capturedTasks: capturedAll,
      uncapturedTasks: uncapturedAll,
      orderedTasks: ordered,
      groupMetaByTaskId: metaByTaskId,
      presentationGroups: groupSummaryList,
      groupNumberByKey: numByKey,
      capturedEntries: capEntries,
      uncapturedEntries: uncapEntries,
    };
  }, [
    selectedTasks,
    imageMap,
    isGroupedPresentation,
    sheetDesign.groupBy,
    taskSort,
    entryDateKeysByTask,
    activeLoggedDateBounds,
    timeAllocationByTask,
  ]);

  const coverPages = useMemo(() => {
    if (!sheetDesign.showCoverSheet) return [];
    return paginateCoverSheetItems(orderedTasks, {
      orientation,
      isCompact: isCompactSheet,
      showCoverTaskList: sheetDesign.showCoverTaskList,
      showTotalRow: sheetDesign.showCoverTotalTime && sheetDesign.showCoverTimePerTask,
      hasCoverNotes: Boolean(sheetDesign.showCoverNotes && customNotes.trim()),
      getTitle: (t) => t.title,
      getGroupKey: isGroupedPresentation
        ? (t) => groupMetaByTaskId.get(t.id)?.groupKey || '__other__'
        : undefined,
    });
  }, [
    sheetDesign.showCoverSheet,
    sheetDesign.showCoverTaskList,
    sheetDesign.showCoverTotalTime,
    sheetDesign.showCoverTimePerTask,
    sheetDesign.showCoverNotes,
    orderedTasks,
    orientation,
    isCompactSheet,
    customNotes,
    isGroupedPresentation,
    groupMetaByTaskId,
  ]);

  const taskPages = useMemo(() => {
    const pages: Array<{
      entries: Array<{ task: ReportableSheetTask; globalIdx: number }>;
      groupBanner: {
        groupNumber: number;
        totalGroups: number;
        label: string;
        itemCount: number;
        timeTotal: string;
      } | null;
    }> = [];

    if (isGroupedPresentation) {
      const seenVisualGroups = new Set<string>();
      const totalGroups = presentationGroups.length;
      let idx = 0;
      while (idx < capturedEntries.length) {
        const first = capturedEntries[idx];
        const firstMeta = groupMetaByTaskId.get(first.item.id);
        const gk = firstMeta?.groupKey || '__other__';
        const chunk: Array<{ task: ReportableSheetTask; globalIdx: number }> = [
          { task: first.item, globalIdx: first.globalIdx },
        ];
        idx += 1;
        while (
          chunk.length < tasksPerSheet &&
          idx < capturedEntries.length &&
          (groupMetaByTaskId.get(capturedEntries[idx].item.id)?.groupKey || '__other__') === gk
        ) {
          chunk.push({
            task: capturedEntries[idx].item,
            globalIdx: capturedEntries[idx].globalIdx,
          });
          idx += 1;
        }
        const isFirstVisualOfGroup = !seenVisualGroups.has(gk);
        seenVisualGroups.add(gk);
        pages.push({
          entries: chunk,
          groupBanner: isFirstVisualOfGroup
            ? {
                groupNumber: groupNumberByKey.get(gk) ?? 1,
                totalGroups,
                label: firstMeta?.groupLabel || 'Group',
                itemCount: firstMeta?.groupItemCount ?? chunk.length,
                timeTotal: firstMeta?.groupTimeTotal || '',
              }
            : null,
        });
      }
      return pages;
    }

    for (let i = 0; i < capturedEntries.length; i += tasksPerSheet) {
      pages.push({
        entries: capturedEntries.slice(i, i + tasksPerSheet).map(({ item, globalIdx }) => ({
          task: item,
          globalIdx,
        })),
        groupBanner: null,
      });
    }
    return pages;
  }, [
    capturedEntries,
    tasksPerSheet,
    isGroupedPresentation,
    groupMetaByTaskId,
    groupNumberByKey,
    presentationGroups.length,
  ]);

  const showTrailingNotesOnTextList = Boolean(
    sheetDesign.showNotes &&
      customNotes.trim() &&
      taskPages.length === 0 &&
      (!sheetDesign.showCoverSheet || !sheetDesign.showCoverNotes)
  );

  const textListPages = useMemo(() => {
    return paginateTextListItems(uncapturedEntries, {
      orientation,
      isCompact: isCompactSheet,
      showNotes: sheetDesign.showNotes,
      hasTrailingNotes: showTrailingNotesOnTextList,
      getTitle: (t) => t.title,
      getNotes: (t) => t.notes || '',
      getGroupKey: isGroupedPresentation
        ? (t) => groupMetaByTaskId.get(t.id)?.groupKey || '__other__'
        : undefined,
    });
  }, [
    uncapturedEntries,
    orientation,
    isCompactSheet,
    sheetDesign.showNotes,
    showTrailingNotesOnTextList,
    isGroupedPresentation,
    groupMetaByTaskId,
  ]);

  const totalPreviewPages = coverPages.length + taskPages.length + textListPages.length;

  const handleExportPdf = async () => {
    if (orderedTasks.length === 0 || !activeProject) return;
    setExporting(true);
    setExportResult(null);
    try {
      const primaryTask = orderedTasks[0];
      const safeSlug =
        orderedTasks.length === 1
          ? `${activeProject.name}-${primaryTask.title}`
          : `${activeProject.name}-${orderedTasks.length}-Tasks`;
      const cleanSlug = safeSlug
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 72);
      const dateStr = new Date().toISOString().slice(0, 10);

      const totalTimeUsedStr =
        selectedFinalSecondsTotal > 0 ? formatTaskLoggedTime(selectedFinalSecondsTotal) : '';

      const items = orderedTasks.map((t) => {
        const pair = imageMap[t.id];
        const groupMeta = isGroupedPresentation ? groupMetaByTaskId.get(t.id) : undefined;
        return {
          taskTitle: t.title,
          issueNumber: (t.issueNumber || '').trim(),
          taskNotes: (t.notes || '').trim(),
          timeSpent: getResolvedTimeSpent(t.id),
          completedAt: t.completedAt ? formatCaptureTimestamp(t.completedAt) : '',
          status: t.status,
          groupKey: groupMeta?.groupKey,
          groupLabel: groupMeta?.groupLabel,
          groupTimeTotal: groupMeta?.groupTimeTotal,
          groupItemCount: groupMeta?.groupItemCount,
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

      const exportedPageCount = totalPreviewPages;

      const res = await exportBeforeAfterChangeSheetPdf({
        projectName: activeProject.name,
        clientName: activeClientName,
        taskTitle: primaryTask.title,
        issueNumber: (primaryTask.issueNumber || '').trim(),
        taskNotes: (primaryTask.notes || '').trim(),
        timeSpent: getResolvedTimeSpent(primaryTask.id),
        totalTimeUsed: totalTimeUsedStr,
        completedAt: primaryTask.completedAt ? formatCaptureTimestamp(primaryTask.completedAt) : '',
        status: primaryTask.status,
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
          ? `Opened print preview (${exportedPageCount} ${exportedPageCount === 1 ? 'page' : 'pages'}) — choose "Save as PDF" to export.`
          : `Change Sheet PDF exported (${exportedPageCount} ${exportedPageCount === 1 ? 'page' : 'pages'}).`,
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
      <section className="print:hidden bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 sm:p-6 space-y-5">
        <div className="space-y-4">
          <div className="min-w-0">
            <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-slate-500 dark:text-cadence-cyan">
              03 · Submittal Document Builder
            </p>
            <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-cadence-text mt-0.5">
              Before &amp; After Change Sheet
            </h2>
            <p className="mt-1 text-[13px] text-slate-500 dark:text-cadence-muted">
              Select a Client, Project, and one or more To-Dos to generate a client-ready A4 PDF comparing Before and After screen captures.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <div
                role="group"
                aria-label="PDF page orientation"
                className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-cadence-bg border border-slate-200 dark:border-cadence-border"
              >
                <button
                  type="button"
                  onClick={() => setOrientation('landscape')}
                  aria-pressed={orientation === 'landscape'}
                  className={`h-8 px-3 text-[12.5px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    orientation === 'landscape'
                      ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan border border-slate-200/80 dark:border-cadence-cyan/35 shadow-xs'
                      : 'text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text border border-transparent'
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
                      ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan border border-slate-200/80 dark:border-cadence-cyan/35 shadow-xs'
                      : 'text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text border border-transparent'
                  }`}
                >
                  A4 Portrait
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowCustomFilterPanel((v) => {
                    const next = !v;
                    if (next) setShowCustomizeSheetPanel(false);
                    return next;
                  });
                }}
                aria-expanded={showCustomFilterPanel}
                className={`h-9 px-3 inline-flex items-center gap-1.5 rounded-lg border text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  showCustomFilterPanel ||
                  (projectTasks.length > 0 && selectedTasks.length !== projectTasks.length)
                    ? 'border-blue-500/60 dark:border-cadence-cyan/50 bg-blue-50/70 dark:bg-cadence-cyan/10 text-blue-700 dark:text-cadence-cyan'
                    : 'border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-panel hover:bg-slate-50 dark:hover:bg-cadence-bg text-slate-700 dark:text-cadence-text'
                }`}
              >
                <ListChecks className="w-3.5 h-3.5 shrink-0" />
                <span>Task Selection</span>
                {projectTasks.length > 0 && (
                  <span className="text-[11.5px] font-mono tabular-nums opacity-80">
                    · {selectedTasks.length}/{projectTasks.length}
                  </span>
                )}
                {showCustomFilterPanel ? (
                  <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowCustomizeSheetPanel((v) => {
                    const next = !v;
                    if (next) setShowCustomFilterPanel(false);
                    return next;
                  });
                }}
                aria-expanded={showCustomizeSheetPanel}
                className={`h-9 px-3 inline-flex items-center gap-1.5 rounded-lg border text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  showCustomizeSheetPanel || isSheetCustomized
                    ? 'border-blue-500/60 dark:border-cadence-cyan/50 bg-blue-50/70 dark:bg-cadence-cyan/10 text-blue-700 dark:text-cadence-cyan'
                    : 'border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-panel hover:bg-slate-50 dark:hover:bg-cadence-bg text-slate-700 dark:text-cadence-text'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>Customize Sheet</span>
                {hiddenElementsCount > 0 && (
                  <span className="text-[11.5px] font-mono tabular-nums opacity-80">
                    · {hiddenElementsCount} hidden
                  </span>
                )}
                {showCustomizeSheetPanel ? (
                  <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>
            </div>

            <button
              type="button"
              disabled={selectedTasks.length === 0 || exporting}
              onClick={() => void handleExportPdf()}
              className="h-9 px-4 inline-flex items-center gap-2 rounded-lg text-sm font-semibold text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-45 transition-colors whitespace-nowrap shadow-xs"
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

        {/* 1. Client & 2. Project Row */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-slate-200/80 dark:border-cadence-border">
          <div>
            <label
              htmlFor="change-sheet-client"
              className="block text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted mb-1.5"
            >
              1. Client
            </label>
            <select
              id="change-sheet-client"
              value={selectedClientId}
              onChange={(e) => setSelectedClientId(e.target.value)}
              className="w-full h-9 px-3 text-sm bg-slate-50 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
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
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="change-sheet-project"
                className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted"
              >
                2. Project
              </label>
              {projectTasks.length > 0 && (
                <span className="text-[11.5px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted">
                  {selectedTasks.length}/{projectTasks.length} tasks · {capturedTasksInProject.length} captured
                </span>
              )}
            </div>
            <select
              id="change-sheet-project"
              value={selectedProjId}
              onChange={(e) => setSelectedProjId(e.target.value)}
              disabled={clientProjects.length === 0}
              className="w-full h-9 px-3 text-sm bg-slate-50 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan disabled:opacity-50"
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
        </div>

        {/* Focus-Matched Task Customization Filter System (Date, Billing, Status, Priority, Sorting) */}
        {(projectTasks.length > 0 || activeCustomFilterCount > 0) && (() => {
          const dateBadgeLabel =
            customFilter.dateMode === 'all'
              ? null
              : customFilter.dateMode === 'today'
                ? 'Today'
                : customFilter.dateMode === 'yesterday'
                  ? 'Yesterday'
                  : customFilter.dateMode === 'week'
                    ? 'Week'
                    : customFilter.dateMode === 'month'
                      ? 'Month'
                      : customFilter.dateMode === 'single'
                        ? formatShortDate(customFilter.singleDate || todayKey)
                        : 'Range';
          const loggedBadgeLabel =
            customFilter.loggedTime === 'with_time'
              ? 'Yes'
              : customFilter.loggedTime === 'without_time'
                ? 'No'
                : null;
          const billingBadgeLabel =
            customFilter.billable === 'billable'
              ? 'Billable'
              : customFilter.billable === 'non_billable'
                ? 'Non-Bill.'
                : null;
          const statusBadgeLabel =
            customFilter.status === 'all' ? null : FOCUS_STATUS_LABEL_MAP[customFilter.status];
          const priorityBadgeLabel =
            customFilter.priority === 'all'
              ? null
              : customFilter.priority === 'high'
                ? 'High'
                : customFilter.priority === 'medium'
                  ? 'Med'
                  : 'Low';
          const groupByBadgeLabel =
            sheetDesign.groupBy === 'none'
              ? null
              : CHANGE_SHEET_GROUP_BY_OPTIONS.find((opt) => opt.value === sheetDesign.groupBy)
                  ?.shortLabel || 'Grouped';
          const sortBadgeLabel =
            customFilter.capture !== 'all'
              ? 'Screenshots'
              : customFilter.keyword.trim()
                ? 'Search'
                : taskSort !== 'manual'
                  ? CHANGE_SHEET_TASK_SORT_OPTIONS.find((o) => o.value === taskSort)?.label ||
                    'Sorted'
                  : null;

          const customizationTabs: ReadonlyArray<{
            id: TaskCustomizationTab;
            label: string;
            icon: typeof Calendar;
            activeBadge: string | null;
            dotClass: string;
          }> = [
            {
              id: 'date',
              label: 'Date',
              icon: Calendar,
              activeBadge: dateBadgeLabel,
              dotClass: 'bg-sky-500 dark:bg-[#42D5F5]',
            },
            {
              id: 'logged',
              label: 'Logged Hour',
              icon: Clock,
              activeBadge: loggedBadgeLabel,
              dotClass:
                customFilter.loggedTime === 'without_time'
                  ? 'bg-amber-500 dark:bg-[#F5B942]'
                  : 'bg-emerald-500 dark:bg-[#34D399]',
            },
            {
              id: 'billing',
              label: 'Billing',
              icon: DollarSign,
              activeBadge: billingBadgeLabel,
              dotClass:
                customFilter.billable === 'non_billable'
                  ? 'bg-amber-500 dark:bg-[#F5B942]'
                  : 'bg-emerald-500 dark:bg-[#34D399]',
            },
            {
              id: 'status',
              label: 'Status',
              icon: CheckCircle2,
              activeBadge: statusBadgeLabel,
              dotClass:
                customFilter.status === 'done'
                  ? 'bg-emerald-500 dark:bg-[#34D399]'
                  : customFilter.status === 'review'
                    ? 'bg-amber-500 dark:bg-[#F5B942]'
                    : 'bg-sky-500 dark:bg-[#42D5F5]',
            },
            {
              id: 'priority',
              label: 'Priority',
              icon: Flag,
              activeBadge: priorityBadgeLabel,
              dotClass:
                customFilter.priority === 'high'
                  ? 'bg-red-500'
                  : customFilter.priority === 'medium'
                    ? 'bg-amber-500 dark:bg-[#F5B942]'
                    : 'bg-sky-500 dark:bg-[#42D5F5]',
            },
            {
              id: 'grouping',
              label: 'Group-Wise',
              icon: Layers,
              activeBadge: groupByBadgeLabel,
              dotClass: 'bg-sky-500 dark:bg-[#42D5F5]',
            },
            {
              id: 'sorting',
              label: 'Sorting',
              icon: ArrowUpDown,
              activeBadge: sortBadgeLabel,
              dotClass: 'bg-sky-500 dark:bg-[#42D5F5]',
            },
          ];

          return (
            <div className="rounded-[4px] bg-white dark:bg-[#111821] border border-slate-200/90 dark:border-[#293746] overflow-hidden">
              {/* Task Customization Header Bar */}
              <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 bg-slate-50/75 dark:bg-[#151E28]/70">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="inline-flex items-center gap-1.5 text-[10.5px] font-mono font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-[#9BB0C6] shrink-0 pr-1">
                    <SlidersHorizontal
                      className="w-3.5 h-3.5 text-sky-600 dark:text-[#42D5F5] shrink-0"
                      aria-hidden="true"
                    />
                    <span>Task Customization</span>
                  </span>

                  <span
                    aria-hidden="true"
                    className="hidden sm:inline-block h-4 w-px bg-slate-200 dark:bg-[#293746] shrink-0"
                  />

                  <div
                    role="tablist"
                    aria-label="Task customization sections"
                    className="inline-flex flex-wrap items-center gap-1"
                  >
                    {customizationTabs.map((tab) => {
                      const Icon = tab.icon;
                      const isSelected = taskCustomizationTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={isSelected}
                          onClick={() =>
                            setTaskCustomizationTab((prev) => (prev === tab.id ? null : tab.id))
                          }
                          className={`h-7 px-2.5 rounded-[4px] border text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                            isSelected
                              ? 'bg-sky-50 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border-sky-300/90 dark:border-[#42D5F5]/55 shadow-2xs'
                              : 'bg-white/70 dark:bg-[#0B0F14]/60 text-slate-600 dark:text-[#9BB0C6] border-slate-200/80 dark:border-[#293746] hover:text-slate-900 dark:hover:text-[#F0F5FA] hover:border-slate-300 dark:hover:border-[#42D5F5]/35'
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

                <div className="flex items-center gap-2 shrink-0">
                  {activeCustomFilterCount > 0 && (
                    <span
                      title={`${formatDecimalHours(visibleLoggedSecondsTotal, 2)} total logged across matching tasks`}
                      className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]"
                    >
                      {visibleProjectTasks.length}/{projectTasks.length} ·{' '}
                      <span className="text-sky-600 dark:text-[#42D5F5] font-semibold">
                        {visibleLoggedSecondsTotal > 0
                          ? formatHoursMinutes(visibleLoggedSecondsTotal)
                          : '0h'}
                      </span>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleResetTaskCustomization}
                    disabled={!hasTaskCustomizationChanges}
                    title={
                      hasTaskCustomizationChanges
                        ? 'Reset all task customization settings to default'
                        : 'Task customization is at default'
                    }
                    className={`h-6.5 px-2 inline-flex items-center gap-1 rounded-[4px] border text-[11px] font-medium transition-colors ${
                      hasTaskCustomizationChanges
                        ? 'border-sky-300/90 dark:border-[#42D5F5]/45 bg-sky-50/80 dark:bg-[#42D5F5]/10 text-sky-700 dark:text-[#42D5F5] hover:bg-sky-100 dark:hover:bg-[#42D5F5]/20 hover:border-sky-400 dark:hover:border-[#42D5F5]/70'
                        : 'border-slate-200/80 dark:border-[#293746] bg-white/70 dark:bg-[#0B0F14]/60 text-slate-400 dark:text-[#64748B] opacity-60 cursor-not-allowed'
                    }`}
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>Reset</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTaskCustomizationTab((prev) => (prev ? null : 'date'))}
                    title={
                      taskCustomizationTab
                        ? 'Collapse customization bar'
                        : 'Expand customization bar'
                    }
                    aria-label={
                      taskCustomizationTab
                        ? 'Collapse customization bar'
                        : 'Expand customization bar'
                    }
                    className="h-6.5 w-6.5 inline-flex items-center justify-center rounded-[4px] border border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14] text-slate-500 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#42D5F5] transition-colors"
                  >
                    {taskCustomizationTab ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {/* Active Customization Tab Panel */}
              {taskCustomizationTab === 'date' && (
                <div
                  role="tabpanel"
                  aria-label="Date customization"
                  className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      role="group"
                      aria-label="Filter tasks by Logged Time Entries date preset"
                      className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-[4px] bg-slate-100/90 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746]"
                    >
                      {LOGGED_DATE_MODE_OPTIONS.map((opt) => {
                        const active = customFilter.dateMode === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => handleSelectLoggedDateMode(opt.value)}
                            className={`h-6.5 px-2 rounded-[3px] border text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-sky-50 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border-sky-300/90 dark:border-[#42D5F5]/55 shadow-2xs'
                                : 'border-transparent text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>

                    {customFilter.dateMode === 'single' && (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateCustomFilter({
                              dateMode: 'single',
                              singleDate: shiftDateKey(customFilter.singleDate || todayKey, -1),
                            })
                          }
                          title="Previous day"
                          aria-label="Previous day"
                          className="h-7 w-7 inline-flex items-center justify-center rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#42D5F5] hover:border-slate-300 dark:hover:border-[#42D5F5]/55 transition-colors"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="date"
                          aria-label="Selected Logged Time Entries date"
                          value={customFilter.singleDate}
                          onChange={(e) =>
                            handleUpdateCustomFilter({
                              dateMode: e.target.value ? 'single' : 'all',
                              singleDate: e.target.value,
                            })
                          }
                          className="h-7 px-2 text-[12px] font-mono tabular-nums rounded-[4px] bg-slate-50 dark:bg-[#151E28] text-slate-800 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            handleUpdateCustomFilter({
                              dateMode: 'single',
                              singleDate: shiftDateKey(customFilter.singleDate || todayKey, 1),
                            })
                          }
                          title="Next day"
                          aria-label="Next day"
                          className="h-7 w-7 inline-flex items-center justify-center rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#42D5F5] hover:border-slate-300 dark:hover:border-[#42D5F5]/55 transition-colors"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                        {customFilter.singleDate !== todayKey && (
                          <button
                            type="button"
                            onClick={() =>
                              handleUpdateCustomFilter({
                                dateMode: 'single',
                                singleDate: todayKey,
                              })
                            }
                            className="h-7 px-2 text-[11px] font-mono font-medium rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-[#9BB0C6] hover:text-sky-600 dark:hover:text-[#42D5F5] hover:border-sky-300 dark:hover:border-[#42D5F5]/55 transition-colors"
                          >
                            Today
                          </button>
                        )}
                      </div>
                    )}

                    {customFilter.dateMode === 'range' && (
                      <div className="inline-flex flex-wrap items-center gap-1.5">
                        <input
                          type="date"
                          aria-label="Filter Logged Time Entries start date"
                          value={customFilter.dateFrom}
                          onChange={(e) =>
                            handleUpdateCustomFilter({
                              dateMode: e.target.value || customFilter.dateTo ? 'range' : 'all',
                              dateFrom: e.target.value,
                            })
                          }
                          className="h-7 px-2 text-[12px] font-mono tabular-nums rounded-[4px] bg-slate-50 dark:bg-[#151E28] text-slate-800 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                        />
                        <span className="text-[11.5px] font-mono text-slate-400 dark:text-[#64748B]">
                          to
                        </span>
                        <input
                          type="date"
                          aria-label="Filter Logged Time Entries end date"
                          value={customFilter.dateTo}
                          onChange={(e) =>
                            handleUpdateCustomFilter({
                              dateMode: customFilter.dateFrom || e.target.value ? 'range' : 'all',
                              dateTo: e.target.value,
                            })
                          }
                          className="h-7 px-2 text-[12px] font-mono tabular-nums rounded-[4px] bg-slate-50 dark:bg-[#151E28] text-slate-800 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                        />
                      </div>
                    )}
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 dark:text-[#64748B]">
                    Filters by Logged Time Entries date
                  </span>
                </div>
              )}

              {taskCustomizationTab === 'logged' && (
                <div
                  role="tabpanel"
                  aria-label="Logged hour customization"
                  className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center justify-between gap-2"
                >
                  <div
                    role="group"
                    aria-label="Filter tasks by logged hour"
                    className="inline-flex items-center p-0.5 rounded-[4px] bg-slate-100/90 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746]"
                  >
                    {(
                      [
                        {
                          value: 'all',
                          label: 'All Tasks',
                          count: loggedHoursCounts.all,
                          activeClass:
                            'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] border-slate-200/90 dark:border-[#42D5F5]/50 shadow-2xs',
                        },
                        {
                          value: 'with_time',
                          label: 'Yes',
                          count: loggedHoursCounts.yes,
                          activeClass:
                            'bg-emerald-50 dark:bg-[#34D399]/16 text-emerald-700 dark:text-[#34D399] border-emerald-300/90 dark:border-[#34D399]/55 shadow-2xs',
                        },
                        {
                          value: 'without_time',
                          label: 'No',
                          count: loggedHoursCounts.no,
                          activeClass:
                            'bg-amber-50 dark:bg-[#F5B942]/16 text-amber-700 dark:text-[#F5B942] border-amber-300/90 dark:border-[#F5B942]/55 shadow-2xs',
                        },
                      ] as const
                    ).map((opt) => {
                      const active = customFilter.loggedTime === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleUpdateCustomFilter({ loggedTime: opt.value })}
                          className={`h-6.5 px-2.5 rounded-[3px] border text-[11.5px] font-medium transition-colors whitespace-nowrap inline-flex items-center gap-1 ${
                            active
                              ? opt.activeClass
                              : 'border-transparent text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                          }`}
                        >
                          <span>{opt.label}</span>
                          <span className="font-mono tabular-nums text-[10.5px] opacity-80">
                            ({opt.count})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 dark:text-[#64748B]">
                    Logged hour: Yes (has logged time) or No (0h logged)
                  </span>
                </div>
              )}

              {taskCustomizationTab === 'billing' && (
                <div
                  role="tabpanel"
                  aria-label="Billing customization"
                  className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center justify-between gap-2"
                >
                  <div
                    role="group"
                    aria-label="Filter tasks by billable status"
                    className="inline-flex items-center p-0.5 rounded-[4px] bg-slate-100/90 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746]"
                  >
                    {(
                      [
                        {
                          value: 'all',
                          label: 'All Tasks',
                          count: billableCounts.all,
                          activeClass:
                            'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] border-slate-200/90 dark:border-[#42D5F5]/50 shadow-2xs',
                        },
                        {
                          value: 'billable',
                          label: 'Billable',
                          count: billableCounts.billable,
                          activeClass:
                            'bg-emerald-50 dark:bg-[#34D399]/16 text-emerald-700 dark:text-[#34D399] border-emerald-300/90 dark:border-[#34D399]/55 shadow-2xs',
                        },
                        {
                          value: 'non_billable',
                          label: 'Non-Billable',
                          count: billableCounts.nonBillable,
                          activeClass:
                            'bg-amber-50 dark:bg-[#F5B942]/16 text-amber-700 dark:text-[#F5B942] border-amber-300/90 dark:border-[#F5B942]/55 shadow-2xs',
                        },
                      ] as const
                    ).map((opt) => {
                      const active = customFilter.billable === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => handleUpdateCustomFilter({ billable: opt.value })}
                          className={`h-6.5 px-2.5 rounded-[3px] border text-[11.5px] font-medium transition-colors whitespace-nowrap inline-flex items-center gap-1 ${
                            active
                              ? opt.activeClass
                              : 'border-transparent text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                          }`}
                        >
                          <span>{opt.label}</span>
                          <span className="font-mono tabular-nums text-[10.5px] opacity-80">
                            ({opt.count})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 dark:text-[#64748B]">
                    Applies across Change Sheet tasks &amp; sub-tasks
                  </span>
                </div>
              )}

              {taskCustomizationTab === 'status' && (
                <div
                  role="tabpanel"
                  aria-label="Status customization"
                  className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center justify-between gap-2"
                >
                  <div
                    role="tablist"
                    aria-label="Filter Change Sheet tasks by status"
                    className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-[4px] bg-slate-100/90 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746]"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={customFilter.status === 'all'}
                      onClick={() => handleUpdateCustomFilter({ status: 'all' })}
                      className={`h-6.5 px-2.5 rounded-[3px] text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                        customFilter.status === 'all'
                          ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] shadow-2xs border border-slate-200/80 dark:border-[#42D5F5]/50'
                          : 'text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA] border border-transparent'
                      }`}
                    >
                      All ({statusCounts.all})
                    </button>
                    {FOCUS_STATUS_GROUPS.map((g) => {
                      const count = statusCounts[g.status];
                      const active = customFilter.status === g.status;
                      return (
                        <button
                          key={g.status}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => handleUpdateCustomFilter({ status: g.status })}
                          className={`h-6.5 px-2.5 inline-flex items-center gap-1.5 rounded-[3px] text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] shadow-2xs border border-slate-200/80 dark:border-[#42D5F5]/50'
                              : 'text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA] border border-transparent'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${g.dotClass}`}
                            aria-hidden="true"
                          />
                          <span>
                            {g.label} ({count})
                          </span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      role="tab"
                      aria-selected={customFilter.status === 'done'}
                      onClick={() => handleUpdateCustomFilter({ status: 'done' })}
                      className={`h-6.5 px-2.5 inline-flex items-center gap-1.5 rounded-[3px] text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                        customFilter.status === 'done'
                          ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] shadow-2xs border border-slate-200/80 dark:border-[#34D399]/55'
                          : 'text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA] border border-transparent'
                      }`}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-cadence-success"
                        aria-hidden="true"
                      />
                      <span>Done ({statusCounts.done})</span>
                    </button>
                  </div>
                </div>
              )}

              {taskCustomizationTab === 'priority' && (
                <div
                  role="tabpanel"
                  aria-label="Priority customization"
                  className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center justify-between gap-2"
                >
                  <PriorityFilterBar
                    value={customFilter.priority}
                    onChange={(next) => handleUpdateCustomFilter({ priority: next })}
                    counts={priorityCounts}
                  />
                  <span className="text-[11px] font-mono text-slate-400 dark:text-[#64748B]">
                    Filter by urgency level across all tasks
                  </span>
                </div>
              )}

              {taskCustomizationTab === 'grouping' && (
                <div
                  role="tabpanel"
                  aria-label="Group-wise presentation"
                  className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center justify-between gap-2"
                >
                  <div
                    role="group"
                    aria-label="Group Change Sheet tasks by"
                    className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-[4px] bg-slate-100/90 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746]"
                  >
                    {CHANGE_SHEET_GROUP_BY_OPTIONS.map((opt) => {
                      const active = sheetDesign.groupBy === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            handleUpdateSheetDesign({
                              ...sheetDesign,
                              groupBy: opt.value,
                            })
                          }
                          className={`h-6.5 px-2.5 inline-flex items-center gap-1.5 rounded-[3px] border text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-sky-50 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border-sky-300/90 dark:border-[#42D5F5]/55 shadow-2xs'
                              : 'border-transparent text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                          }`}
                        >
                          {opt.value === 'none' ? (
                            <List className="w-3 h-3 shrink-0" aria-hidden="true" />
                          ) : (
                            <Layers className="w-3 h-3 shrink-0" aria-hidden="true" />
                          )}
                          <span>{opt.value === 'none' ? 'No Grouping' : opt.shortLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-[#64748B]">
                    {isGroupedPresentation
                      ? `${presentationGroups.length} ${presentationGroups.length === 1 ? 'group' : 'groups'} across ${selectedTasks.length} ${selectedTasks.length === 1 ? 'task' : 'tasks'}`
                      : 'Organize Change Sheet preview & PDF into group sections'}
                  </span>
                </div>
              )}

              {taskCustomizationTab === 'sorting' && (
                <div
                  role="tabpanel"
                  aria-label="Sorting and report filters customization"
                  className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center gap-3"
                >
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-[#64748B]">
                    <span>Task Sort</span>
                    <select
                      aria-label="Sort Change Sheet tasks"
                      value={taskSort}
                      onChange={(e) => handleTaskSortChange(e.target.value as ChangeSheetTaskSort)}
                      className="h-7 px-2 text-[12px] font-sans normal-case tracking-normal font-medium bg-slate-50 dark:bg-[#151E28] text-slate-700 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] rounded-[4px] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                    >
                      {CHANGE_SHEET_TASK_SORT_OPTIONS.map((opt) => (
                        <option
                          key={opt.value}
                          value={opt.value}
                          className="bg-white dark:bg-[#111821]"
                        >
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-[#64748B]">
                    <span>Screenshots</span>
                    <select
                      aria-label="Filter by screenshots"
                      value={customFilter.capture}
                      onChange={(e) =>
                        handleUpdateCustomFilter({
                          capture: e.target.value as CustomCaptureFilter,
                        })
                      }
                      className="h-7 px-2 text-[12px] font-sans normal-case tracking-normal font-medium bg-slate-50 dark:bg-[#151E28] text-slate-700 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] rounded-[4px] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                    >
                      <option value="all" className="bg-white dark:bg-[#111821]">
                        All
                      </option>
                      <option value="any" className="bg-white dark:bg-[#111821]">
                        Has Screenshots
                      </option>
                      <option value="both" className="bg-white dark:bg-[#111821]">
                        Before + After
                      </option>
                      <option value="single" className="bg-white dark:bg-[#111821]">
                        Single Screenshot
                      </option>
                      <option value="none" className="bg-white dark:bg-[#111821]">
                        No Screenshots
                      </option>
                    </select>
                  </label>

                  <div className="relative min-w-[200px] flex-1 max-w-[280px] ml-auto">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={customFilter.keyword}
                      onChange={(e) => handleUpdateCustomFilter({ keyword: e.target.value })}
                      placeholder="Search title, note, or caption..."
                      aria-label="Search tasks by keyword"
                      className="w-full h-7 pl-7 pr-2 text-[12px] bg-slate-50 dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] placeholder:text-slate-400 border border-slate-200/90 dark:border-[#293746] rounded-[4px] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* Task Checkbox Selection Panel */}
        {showCustomFilterPanel && (
          <div className="rounded-xl border border-slate-200 dark:border-cadence-border bg-slate-50/70 dark:bg-cadence-panel p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Task Selection
                </span>
                <span className="text-slate-400" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {selectedTasks.length} selected · {visibleProjectTasks.length} of {projectTasks.length} shown
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowCustomFilterPanel(false)}
                aria-label="Close task selection panel"
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Draggable Task Checkbox Selection List */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-3.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {selectedTasks.length}/{visibleProjectTasks.length} checked
                  {activeCustomFilterCount > 0 ? ' (filtered)' : ''}
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={visibleProjectTasks.length === 0}
                    onClick={() => setSelectedTaskIds(visibleProjectTasks.map((t) => t.id))}
                    className="font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-40 whitespace-nowrap"
                  >
                    {activeCustomFilterCount > 0 ? 'Select Filtered' : 'Select All'}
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

              {projectTasks.length === 0 ? (
                <div className="px-4 py-5 text-center text-[13px] text-slate-500 dark:text-slate-400">
                  No To-Dos found in this project.
                </div>
              ) : visibleProjectTasks.length === 0 ? (
                <div className="px-4 py-5 text-center text-[13px] text-slate-500 dark:text-slate-400">
                  No To-Dos match your current filter criteria.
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

                    const canDragReorder = taskSort === 'manual' && !t.isSubTask;

                    return (
                      <div
                        key={t.id}
                        draggable={canDragReorder}
                        onDragStart={(e) => {
                          if (!canDragReorder) return;
                          setDraggedTaskId(t.id);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', t.id);
                        }}
                        onDragOver={(e) => {
                          if (!canDragReorder) return;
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
                          if (!canDragReorder) return;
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
                        className={`flex items-center justify-between gap-2.5 ${
                          t.isSubTask ? 'pl-7 pr-3 py-1.5 text-[12.5px]' : 'px-3 py-2 text-[13px]'
                        } cursor-pointer select-none transition-colors ${dropIndicatorClass} ${
                          isDragging
                            ? 'opacity-45 bg-blue-50 dark:bg-blue-950/40'
                            : checked
                              ? 'bg-blue-50/70 dark:bg-blue-950/30 text-slate-900 dark:text-slate-100'
                              : t.isSubTask
                                ? 'bg-slate-50/60 dark:bg-slate-950/40 text-slate-600 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
                                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {canDragReorder && (
                            <span
                              title="Drag up or down to reorder"
                              className="text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300 cursor-grab active:cursor-grabbing shrink-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <GripVertical className="w-3.5 h-3.5" />
                            </span>
                          )}
                          {t.isSubTask && (
                            <CornerDownRight
                              className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0"
                              aria-hidden="true"
                            />
                          )}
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
                          {t.isSubTask && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono uppercase tracking-wider border border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300 shrink-0">
                              Sub-task
                            </span>
                          )}
                          <span className="truncate font-medium">
                            {t.isSubTask && t.subTaskItem ? t.subTaskItem.title : t.title}
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          {(() => {
                            const loggedDateBadge = formatTaskLoggedDatesBadge(
                              entryDateKeysByTask.get(t.id),
                              activeLoggedDateBounds
                            );
                            return loggedDateBadge ? (
                              <span
                                title={loggedDateBadge.title}
                                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800/80 text-[10.5px] font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap"
                              >
                                <Calendar className="w-2.5 h-2.5 opacity-75" />
                                {loggedDateBadge.label}
                              </span>
                            ) : null;
                          })()}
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

              <div className="px-3.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 flex items-center justify-between gap-2 text-[11.5px] text-slate-400 dark:text-slate-500">
                <span>
                  {taskSort === 'manual'
                    ? 'Drag tasks up/down to reorder · Shift+click to select a range'
                    : 'Switch Sort to Manual Order to drag tasks · Shift+click to select a range'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowCustomFilterPanel(false)}
                  className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium text-xs transition-colors"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Customize Sheet Design Inline Panel (opens identically to Custom Filter) */}
        {showCustomizeSheetPanel && (
          <ChangeSheetCustomizePanel
            design={sheetDesign}
            onChange={handleUpdateSheetDesign}
            onClose={() => setShowCustomizeSheetPanel(false)}
          />
        )}

        {/* Additional Time Distribution, Footer Author & Optional Custom Notes */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className={`md:col-span-3 ${!sheetDesign.showTimeSpent ? 'opacity-55' : ''}`}>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="change-sheet-additional-time"
                className="text-[12.5px] font-medium text-slate-600 dark:text-slate-400"
              >
                Additional Time (min)
              </label>
              {!sheetDesign.showTimeSpent ? (
                <span className="text-[11px] text-slate-400 dark:text-slate-500">Hidden on sheet</span>
              ) : additionalMinutes > 0 ? (
                <button
                  type="button"
                  onClick={() => setAdditionalMinutesInput('0')}
                  className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Reset to 0
                </button>
              ) : null}
            </div>
            <div className="relative flex items-center">
              <Clock className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
              <input
                id="change-sheet-additional-time"
                type="number"
                min={0}
                max={100000}
                step={5}
                value={additionalMinutesInput}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '') {
                    setAdditionalMinutesInput('');
                    return;
                  }
                  const num = Number(val);
                  if (Number.isFinite(num) && num >= 0) {
                    setAdditionalMinutesInput(val);
                  }
                }}
                onBlur={() => {
                  if (additionalMinutesInput.trim() === '') {
                    setAdditionalMinutesInput('0');
                  }
                }}
                placeholder="0"
                className="w-full h-9 pl-8 pr-11 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
              />
              <span className="absolute right-3 text-xs font-mono text-slate-400 dark:text-slate-500 pointer-events-none">
                min
              </span>
            </div>
            {additionalMinutes > 0 && selectedTasks.length > 0 && (
              <p className="mt-1 text-[11px] text-blue-600 dark:text-blue-400 tabular-nums">
                {selectedTrackedSecondsTotal > 0
                  ? `+${additionalMinutes}m distributed by spent-time ratio (${selectedTasks.length} ${selectedTasks.length === 1 ? 'task' : 'tasks'})`
                  : `+${additionalMinutes}m distributed equally (${selectedTasks.length} ${selectedTasks.length === 1 ? 'task' : 'tasks'})`}
              </p>
            )}
          </div>

          <div
            className={`md:col-span-3 ${
              !sheetDesign.showFooter || !sheetDesign.showPreparedBy ? 'opacity-55' : ''
            }`}
          >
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

          <div className={`md:col-span-6 ${!sheetDesign.showNotes ? 'opacity-55' : ''}`}>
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
      <section className="space-y-3 print:space-y-0">
        <div className="print:hidden flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-slate-500 dark:text-slate-400">
            <span className="font-medium text-slate-800 dark:text-slate-200">
              Exact Print Preview
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {orientation === 'landscape'
                ? 'A4 Landscape · 297 × 210 mm'
                : 'A4 Portrait · 210 × 297 mm'}
            </span>
            {selectedTasks.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {totalPreviewPages}{' '}
                  {totalPreviewPages === 1 ? 'page' : 'pages'}
                  {coverPages.length > 0
                    ? coverPages.length > 1
                      ? ` (${coverPages.length} cover)`
                      : ' (incl. cover)'
                    : ''}
                  {textListPages.length > 0
                    ? ` · ${textListPages.length} text-list`
                    : ''}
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
            {sheetDesign.showTimeSpent && selectedFinalSecondsTotal > 0 && (
              <span className="text-[12px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {timeAllocationByTask.distributedMinutes > 0
                  ? `Total: ${formatTaskLoggedTime(selectedFinalSecondsTotal)} (${
                      selectedTrackedSecondsTotal > 0
                        ? formatTaskLoggedTime(selectedTrackedSecondsTotal)
                        : '0m'
                    } + ${formatTaskLoggedTime(timeAllocationByTask.distributedMinutes * 60)})`
                  : `Tracked total: ${formatTaskLoggedTime(selectedTrackedSecondsTotal)}`}
              </span>
            )}
            <label className="relative inline-flex items-center">
              <Layers
                className="w-3.5 h-3.5 text-slate-400 dark:text-cadence-muted absolute left-2 pointer-events-none"
                aria-hidden="true"
              />
              <select
                aria-label="Group-wise presentation mode"
                value={sheetDesign.groupBy}
                onChange={(e) =>
                  handleUpdateSheetDesign({
                    ...sheetDesign,
                    groupBy: e.target.value as CadenceChangeSheetGroupBy,
                  })
                }
                className={`h-7 pl-7 pr-2 text-[11.5px] font-medium rounded-md border transition-colors focus:outline-none focus:border-cadence-cyan ${
                  isGroupedPresentation
                    ? 'border-blue-500/60 dark:border-cadence-cyan/50 bg-blue-50/70 dark:bg-cadence-cyan/10 text-blue-700 dark:text-cadence-cyan'
                    : 'border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-bg text-slate-700 dark:text-cadence-text'
                }`}
              >
                {CHANGE_SHEET_GROUP_BY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.value === 'none' ? 'Group: None' : `Group: ${opt.shortLabel}`}
                  </option>
                ))}
              </select>
            </label>
            <div
              role="group"
              aria-label="To-Dos per A4 sheet"
              className="inline-flex items-center rounded-md border border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-bg p-0.5"
            >
              {([1, 2] as const).map((count) => {
                const active = tasksPerSheet === count;
                return (
                  <button
                    key={count}
                    type="button"
                    onClick={() =>
                      handleUpdateSheetDesign({
                        ...sheetDesign,
                        tasksPerSheet: count,
                      })
                    }
                    className={`h-6 px-2 rounded text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-cadence-card dark:text-cadence-cyan dark:border dark:border-cadence-cyan/35'
                        : 'text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text'
                    }`}
                  >
                    {count} / sheet
                  </button>
                );
              })}
            </div>
            <label className="inline-flex items-center gap-2 text-[12.5px] font-medium text-slate-700 dark:text-cadence-text cursor-pointer select-none">
              <input
                type="checkbox"
                checked={sheetDesign.showCoverSheet}
                onChange={(e) =>
                  handleUpdateSheetDesign({
                    ...sheetDesign,
                    showCoverSheet: e.target.checked,
                  })
                }
                className="h-3.5 w-3.5 rounded border-slate-400 dark:border-cadence-border bg-white dark:bg-cadence-bg text-cadence-action focus:ring-cadence-cyan"
              />
              <FileText className="w-3.5 h-3.5 text-slate-400 dark:text-cadence-muted" />
              <span>Include Cover Sheet</span>
            </label>
            <label className="inline-flex items-center gap-2 text-[12.5px] font-medium text-slate-700 dark:text-cadence-text cursor-pointer select-none">
              <input
                type="checkbox"
                checked={sheetDesign.showTimeSpent}
                onChange={(e) =>
                  handleUpdateSheetDesign({
                    ...sheetDesign,
                    showTimeSpent: e.target.checked,
                  })
                }
                className="h-3.5 w-3.5 rounded border-slate-400 dark:border-cadence-border bg-white dark:bg-cadence-bg text-cadence-action focus:ring-cadence-cyan"
              />
              <Clock className="w-3.5 h-3.5 text-slate-400 dark:text-cadence-muted" />
              <span>Include Time Spent</span>
            </label>
          </div>
        </div>

        {selectedTasks.length === 0 || !activeProject ? (
          <div className="rounded-xl border border-slate-200/90 dark:border-cadence-border bg-white dark:bg-cadence-card py-16 px-6 text-center space-y-3">
            <p className="text-sm font-medium text-slate-700 dark:text-cadence-text">
              No To-Dos selected for the Before &amp; After Change Sheet.
            </p>
            <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted">
              Open Task Selection to choose tasks from the checkbox list (Shift+click to select a range).
            </p>
            {!showCustomFilterPanel && projectTasks.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowCustomFilterPanel(true)}
                  className="h-8 px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-cadence-border bg-slate-50 dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-bg text-xs font-medium text-slate-700 dark:text-cadence-text transition-colors"
                >
                  <ListChecks className="w-3.5 h-3.5" />
                  <span>Open Task Selection</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div
            ref={previewStageRef}
            className="rounded-xl border border-slate-300/80 dark:border-cadence-border bg-slate-100/80 dark:bg-cadence-panel p-3 sm:p-6 overflow-hidden space-y-6 print:border-0 print:bg-[#FFFFFF] print:p-0 print:rounded-none print:space-y-0"
          >
            {/* Compact Group Overview Strip when Group-Wise Presentation is active */}
            {isGroupedPresentation && presentationGroups.length > 0 && (
              <div
                className="print:hidden mx-auto rounded-lg border border-slate-200/90 dark:border-cadence-border bg-white/90 dark:bg-cadence-card/90 px-3.5 py-2.5 flex flex-wrap items-center gap-2"
                style={{ maxWidth: `${scaledSheetWidthPx}px` }}
              >
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-cadence-cyan mr-1">
                  <Layers className="w-3.5 h-3.5" />
                  <span>
                    {presentationGroups.length}{' '}
                    {presentationGroups.length === 1 ? 'Group' : 'Groups'}
                  </span>
                </span>
                {presentationGroups.map((grp) => (
                  <span
                    key={grp.key}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-cadence-border bg-slate-50 dark:bg-cadence-panel px-2 py-0.5 text-[11.5px] text-slate-700 dark:text-cadence-text"
                  >
                    <span
                      className="inline-block px-1.5 py-0.2 rounded text-[9.5px] font-bold uppercase tracking-wider text-white"
                      style={{ backgroundColor: activeTheme.kickerColor }}
                    >
                      G{grp.groupNumber}
                    </span>
                    <span className="font-medium max-w-[180px] truncate">{grp.label}</span>
                    <span className="font-mono tabular-nums text-[10.5px] text-slate-500 dark:text-cadence-muted">
                      · {grp.itemCount}
                      {sheetDesign.showTimeSpent && grp.timeTotal ? ` · ${grp.timeTotal}` : ''}
                    </span>
                  </span>
                ))}
              </div>
            )}

            {/* Optional Cover Sheet(s) — auto-paginates across additional sheets so every task is covered */}
            {(() => {
              const seenCoverGroups = new Set<string>();
              return coverPages.map((coverPage, coverPageIdx) => {
              const totalPagesAll = totalPreviewPages;
              const pageNumber = coverPageIdx + 1;
              const isFirstCoverPage = coverPageIdx === 0;
              const isLastCoverPage = coverPageIdx === coverPages.length - 1;
              const completedCount = orderedTasks.filter(
                (t) => t.status === 'done' || Boolean(t.completedAt)
              ).length;
              const totalTimeUsedLabel =
                selectedFinalSecondsTotal > 0
                  ? formatTaskLoggedTime(selectedFinalSecondsTotal)
                  : '—';
              const denseCoverTable = coverPage.dense;
              const coverTitleText =
                sheetDesign.coverTitle.trim() || 'Before & After Change Summary';
              const coverSubtitleText = sheetDesign.coverSubtitle.trim();
              const coverNotesText = customNotes.trim();
              const coverFooterRightParts: string[] = [];
              if (sheetDesign.showFooterProjectDate) {
                coverFooterRightParts.push(activeProject.name);
                coverFooterRightParts.push(exportDateLabel);
              }
              if (sheetDesign.showPageNumbers && totalPagesAll > 1) {
                coverFooterRightParts.push(`Page ${pageNumber} of ${totalPagesAll}`);
              }
              const showCoverFooterRow =
                sheetDesign.showFooter &&
                (sheetDesign.showPreparedBy || coverFooterRightParts.length > 0);
              const totalColSpan =
                3 +
                (sheetDesign.showCoverIssueNumber ? 1 : 0) +
                (sheetDesign.showCoverCompletionTime ? 1 : 0);

              return (
                <div key={`cover-page-${coverPageIdx}`} className="space-y-2">
                  <div
                    className="print:hidden mx-auto flex flex-wrap items-center justify-between gap-2"
                    style={{ maxWidth: `${scaledSheetWidthPx}px` }}
                  >
                    <span className="text-[12px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Page {pageNumber} of {totalPagesAll} · Cover Sheet
                      {coverPages.length > 1
                        ? ` (${coverPageIdx + 1} of ${coverPages.length})`
                        : ''}{' '}
                      ({activeProject.name})
                    </span>
                    {isFirstCoverPage && (
                      <button
                        type="button"
                        onClick={() => setShowCustomizeSheetPanel(true)}
                        className="text-[12px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        Customize Cover Fields
                      </button>
                    )}
                  </div>

                  <div
                    className={`mx-auto rounded-lg border border-[#CBD5E1] shadow-md overflow-hidden bg-[#FFFFFF] print:shadow-none print:border-0 print:rounded-none ${
                      pageNumber < totalPagesAll ? 'print:break-after-page' : ''
                    }`}
                    style={{
                      width: `${scaledSheetWidthPx}px`,
                      height: `${scaledSheetHeightPx}px`,
                    }}
                  >
                    <div
                      className={`bg-[#FFFFFF] text-[#0F172A] flex flex-col overflow-hidden origin-top-left ${
                        isCompactSheet ? 'px-[20px] py-[16px]' : 'px-[30px] py-[24px]'
                      }`}
                      style={{
                        width: `${a4SheetWidthPx}px`,
                        height: `${a4SheetHeightPx}px`,
                        transform: previewScale < 1 ? `scale(${previewScale})` : undefined,
                        fontFamily:
                          '"Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif',
                      }}
                    >
                      {/* Cover Header */}
                      <div
                        className={`flex items-start justify-between gap-[16px] border-b-[2.5px] shrink-0 ${
                          isCompactSheet ? 'pb-[10px]' : 'pb-[14px]'
                        }`}
                        style={{ borderBottomColor: activeTheme.headerRuleColor }}
                      >
                        <div className="min-w-0 flex-1">
                          <div
                            className="text-[10px] font-bold uppercase tracking-[0.12em] mb-[2px]"
                            style={{ color: activeTheme.kickerColor }}
                          >
                            {isFirstCoverPage
                              ? `Cover Sheet · Project Delivery Summary${
                                  coverPages.length > 1
                                    ? ` (Sheet 1 of ${coverPages.length})`
                                    : ''
                                }`
                              : `Cover Sheet · Continued (Sheet ${coverPageIdx + 1} of ${coverPages.length})`}
                          </div>
                          <h3
                            className={`${
                              isFirstCoverPage
                                ? isCompactSheet
                                  ? 'text-[21px]'
                                  : 'text-[25px]'
                                : isCompactSheet
                                  ? 'text-[17px]'
                                  : 'text-[19px]'
                            } font-bold text-[#0F172A] leading-[1.2] tracking-[-0.01em] break-words`}
                            style={{ fontFamily: 'inherit' }}
                          >
                            {coverTitleText}
                          </h3>
                          {isFirstCoverPage && coverSubtitleText && (
                            <p className="mt-[4px] text-[12.5px] text-[#475569]">
                              {coverSubtitleText}
                            </p>
                          )}
                        </div>
                        {sheetDesign.showExportDate && (
                          <div className="text-right shrink-0">
                            <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#64748B]">
                              Export Date
                            </div>
                            <div className="mt-[2px] text-[13px] font-semibold text-[#0F172A] tabular-nums">
                              {exportDateLabel}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Cover KPI Summary Cards (Page 1 only) */}
                      {isFirstCoverPage && (
                        <div
                          className={`grid shrink-0 ${
                            isCompactSheet ? 'mt-[12px] gap-[8px]' : 'mt-[16px] gap-[12px]'
                          }`}
                          style={{
                            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                          }}
                        >
                          {sheetDesign.showCoverProjectName && (
                            <div
                              className={`rounded-[7px] border border-[#E2E8F0] bg-[#F8FAFC] min-w-0 ${
                                isCompactSheet ? 'px-[11px] py-[8px]' : 'px-[14px] py-[10px]'
                              }`}
                            >
                              <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#64748B]">
                                Project
                              </div>
                              <div className="mt-[3px] text-[14.5px] font-bold text-[#0F172A] truncate">
                                {activeProject.name}
                              </div>
                            </div>
                          )}
                          {sheetDesign.showCoverClientName && (
                            <div
                              className={`rounded-[7px] border border-[#E2E8F0] bg-[#F8FAFC] min-w-0 ${
                                isCompactSheet ? 'px-[11px] py-[8px]' : 'px-[14px] py-[10px]'
                              }`}
                            >
                              <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#64748B]">
                                Client
                              </div>
                              <div className="mt-[3px] text-[14.5px] font-bold text-[#0F172A] truncate">
                                {activeClientName}
                              </div>
                            </div>
                          )}
                          <div
                            className={`rounded-[7px] border border-[#E2E8F0] bg-[#F8FAFC] min-w-0 ${
                              isCompactSheet ? 'px-[11px] py-[8px]' : 'px-[14px] py-[10px]'
                            }`}
                          >
                            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#64748B]">
                              To-Dos Included
                            </div>
                            <div className="mt-[3px] text-[14.5px] font-bold text-[#0F172A] tabular-nums truncate">
                              {orderedTasks.length}{' '}
                              {orderedTasks.length === 1 ? 'task' : 'tasks'}{' '}
                              <span className="text-[11.5px] font-medium text-[#64748B]">
                                ({completedCount} done)
                              </span>
                            </div>
                          </div>
                          {sheetDesign.showCoverTotalTime && (
                            <div
                              className={`rounded-[7px] border border-[#CBD5E1] bg-[#F1F5F9] min-w-0 ${
                                isCompactSheet ? 'px-[11px] py-[8px]' : 'px-[14px] py-[10px]'
                              }`}
                            >
                              <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#64748B]">
                                Total Time Used
                              </div>
                              <div className="mt-[3px] text-[14.5px] font-bold text-[#0F172A] tabular-nums truncate">
                                {totalTimeUsedLabel}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Cover Task List Table */}
                      {sheetDesign.showCoverTaskList ? (
                        <div
                          className={`flex-[1_1_0%] min-h-0 flex flex-col overflow-hidden ${
                            isCompactSheet ? 'mt-[12px]' : 'mt-[16px]'
                          }`}
                        >
                          <div className="text-[10.5px] font-bold uppercase tracking-[0.09em] text-[#475569] mb-[6px] shrink-0">
                            {isFirstCoverPage
                              ? 'Included To-Do Summary'
                              : 'Included To-Do Summary (Continued)'}
                          </div>
                          <div className="rounded-[6px] border border-[#CBD5E1] overflow-hidden bg-[#FFFFFF]">
                            <table className="w-full border-collapse text-left">
                              <thead>
                                <tr className="bg-[#F1F5F9] border-b border-[#CBD5E1]">
                                  <th
                                    className={`w-[36px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#334155] ${
                                      denseCoverTable
                                        ? 'px-[8px] py-[5px]'
                                        : isCompactSheet
                                          ? 'px-[9px] py-[6px]'
                                          : 'px-[11px] py-[8px]'
                                    }`}
                                  >
                                    #
                                  </th>
                                  {sheetDesign.showCoverIssueNumber && (
                                    <th
                                      className={`w-[88px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#334155] whitespace-nowrap ${
                                        denseCoverTable
                                          ? 'px-[8px] py-[5px]'
                                          : isCompactSheet
                                            ? 'px-[9px] py-[6px]'
                                            : 'px-[11px] py-[8px]'
                                      }`}
                                    >
                                      Issue / #
                                    </th>
                                  )}
                                  <th
                                    className={`text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#334155] ${
                                      denseCoverTable
                                        ? 'px-[8px] py-[5px]'
                                        : isCompactSheet
                                          ? 'px-[9px] py-[6px]'
                                          : 'px-[11px] py-[8px]'
                                    }`}
                                  >
                                    To-Do Name
                                  </th>
                                  <th
                                    className={`w-[98px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#334155] whitespace-nowrap ${
                                      denseCoverTable
                                        ? 'px-[8px] py-[5px]'
                                        : isCompactSheet
                                          ? 'px-[9px] py-[6px]'
                                          : 'px-[11px] py-[8px]'
                                    }`}
                                  >
                                    Status
                                  </th>
                                  {sheetDesign.showCoverCompletionTime && (
                                    <th
                                      className={`w-[170px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#334155] whitespace-nowrap ${
                                        denseCoverTable
                                          ? 'px-[8px] py-[5px]'
                                          : isCompactSheet
                                            ? 'px-[9px] py-[6px]'
                                            : 'px-[11px] py-[8px]'
                                      }`}
                                    >
                                      Completion Time
                                    </th>
                                  )}
                                  {sheetDesign.showCoverTimePerTask && (
                                    <th
                                      className={`w-[105px] text-right text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#334155] whitespace-nowrap ${
                                        denseCoverTable
                                          ? 'px-[8px] py-[5px]'
                                          : isCompactSheet
                                            ? 'px-[9px] py-[6px]'
                                            : 'px-[11px] py-[8px]'
                                      }`}
                                    >
                                      Time Used
                                    </th>
                                  )}
                                </tr>
                              </thead>
                              <tbody>
                                {(() => {
                                  const coverTableColCount =
                                    3 +
                                    (sheetDesign.showCoverIssueNumber ? 1 : 0) +
                                    (sheetDesign.showCoverCompletionTime ? 1 : 0) +
                                    (sheetDesign.showCoverTimePerTask ? 1 : 0);
                                  let prevPageGroupKey: string | undefined = undefined;
                                  return coverPage.entries.map(({ item: t, globalIdx }, rowIdx) => {
                                    const gMeta = isGroupedPresentation
                                      ? groupMetaByTaskId.get(t.id)
                                      : undefined;
                                    const gk = gMeta?.groupKey;
                                    const showGroupHeader = Boolean(gk && gk !== prevPageGroupKey);
                                    const isContinuedGroup =
                                      showGroupHeader && gk ? seenCoverGroups.has(gk) : false;
                                    if (showGroupHeader && gk) {
                                      seenCoverGroups.add(gk);
                                    }
                                    prevPageGroupKey = gk;

                                    const statusLabel =
                                      t.status === 'done'
                                        ? 'Done'
                                        : t.status === 'in_progress'
                                          ? 'In Progress'
                                          : t.status === 'review'
                                            ? 'In Review'
                                            : 'To Do';
                                    const statusBadgeClass =
                                      t.status === 'done'
                                        ? 'bg-[#dcfce7] text-[#166534]'
                                        : t.status === 'in_progress'
                                          ? 'bg-[#dbeafe] text-[#1e40af]'
                                          : t.status === 'review'
                                            ? 'bg-[#fef3c7] text-[#92400e]'
                                            : 'bg-[#e2e8f0] text-[#334155]';
                                    const cellPad = denseCoverTable
                                      ? 'px-[8px] py-[4.5px] text-[11.5px]'
                                      : isCompactSheet
                                        ? 'px-[9px] py-[6px] text-[12px]'
                                        : 'px-[11px] py-[8px] text-[12px]';
                                    const taskTimeStr = getResolvedTimeSpent(t.id) || '—';
                                    const taskCompletedStr = t.completedAt
                                      ? formatCaptureTimestamp(t.completedAt)
                                      : '—';
                                    return (
                                      <Fragment key={t.id}>
                                        {showGroupHeader && gMeta && (
                                          <tr className="bg-[#E2E8F0] border-t border-b border-[#CBD5E1]">
                                            <td
                                              colSpan={coverTableColCount}
                                              className={
                                                isCompactSheet
                                                  ? 'px-[9px] py-[4.5px]'
                                                  : 'px-[11px] py-[5.5px]'
                                              }
                                            >
                                              <div className="flex items-center justify-between gap-[10px]">
                                                <span className="inline-flex items-center gap-[7px] min-w-0">
                                                  <span
                                                    className="inline-block rounded-[3px] px-[6px] py-[1.5px] text-[9.5px] font-bold uppercase tracking-[0.08em] text-[#FFFFFF] whitespace-nowrap"
                                                    style={{
                                                      backgroundColor: activeTheme.kickerColor,
                                                    }}
                                                  >
                                                    Group {gMeta.groupNumber}
                                                  </span>
                                                  <span className="text-[11.5px] font-bold text-[#0F172A] truncate">
                                                    {gMeta.groupLabel}
                                                    {isContinuedGroup ? ' (Continued)' : ''}
                                                  </span>
                                                  <span className="text-[10.5px] font-medium text-[#475569] tabular-nums whitespace-nowrap">
                                                    {gMeta.groupItemCount}{' '}
                                                    {gMeta.groupItemCount === 1 ? 'task' : 'tasks'}
                                                  </span>
                                                </span>
                                                {sheetDesign.showCoverTimePerTask &&
                                                  gMeta.groupTimeTotal && (
                                                    <span className="text-[11px] font-bold text-[#0F172A] tabular-nums whitespace-nowrap">
                                                      {gMeta.groupTimeTotal}
                                                    </span>
                                                  )}
                                              </div>
                                            </td>
                                          </tr>
                                        )}
                                        <tr
                                          className={`border-b border-[#E2E8F0] ${
                                            rowIdx % 2 === 1 ? 'bg-[#FAFBFC]' : 'bg-[#FFFFFF]'
                                          }`}
                                        >
                                          <td className={`${cellPad} text-[#64748B] tabular-nums`}>
                                            {globalIdx + 1}
                                          </td>
                                          {sheetDesign.showCoverIssueNumber && (
                                            <td
                                              className={`${cellPad} font-mono text-[11px] tabular-nums whitespace-nowrap ${
                                                (t.issueNumber || '').trim()
                                                  ? 'font-semibold text-[#334155]'
                                                  : 'font-normal text-[#94A3B8]'
                                              }`}
                                            >
                                              {(t.issueNumber || '').trim() || '—'}
                                            </td>
                                          )}
                                          <td className={`${cellPad} font-medium text-[#0F172A]`}>
                                            {t.title}
                                          </td>
                                          <td className={`${cellPad} whitespace-nowrap`}>
                                            <span
                                              className={`inline-block text-[10px] font-bold uppercase tracking-[0.04em] px-[7px] py-[2px] rounded-[4px] ${statusBadgeClass}`}
                                            >
                                              {statusLabel}
                                            </span>
                                          </td>
                                          {sheetDesign.showCoverCompletionTime && (
                                            <td
                                              className={`${cellPad} text-[#475569] tabular-nums whitespace-nowrap`}
                                            >
                                              {taskCompletedStr}
                                            </td>
                                          )}
                                          {sheetDesign.showCoverTimePerTask && (
                                            <td
                                              className={`${cellPad} text-right font-semibold text-[#0F172A] tabular-nums whitespace-nowrap`}
                                            >
                                              {taskTimeStr}
                                            </td>
                                          )}
                                        </tr>
                                      </Fragment>
                                    );
                                  });
                                })()}
                              </tbody>
                              {isLastCoverPage &&
                                sheetDesign.showCoverTotalTime &&
                                sheetDesign.showCoverTimePerTask && (
                                  <tfoot>
                                    <tr className="bg-[#F1F5F9] border-t-[1.5px] border-[#CBD5E1] font-bold text-[#0F172A] text-[12px]">
                                      <td
                                        colSpan={totalColSpan}
                                        className={
                                          isCompactSheet
                                            ? 'px-[9px] py-[6px]'
                                            : 'px-[11px] py-[8px]'
                                        }
                                      >
                                        Total Time Used ({orderedTasks.length}{' '}
                                        {orderedTasks.length === 1 ? 'task' : 'tasks'})
                                      </td>
                                      <td
                                        className={`text-right tabular-nums whitespace-nowrap ${
                                          isCompactSheet
                                            ? 'px-[9px] py-[6px]'
                                            : 'px-[11px] py-[8px]'
                                        }`}
                                      >
                                        {totalTimeUsedLabel}
                                      </td>
                                    </tr>
                                  </tfoot>
                                )}
                            </table>
                          </div>
                        </div>
                      ) : (
                        <div className="flex-[1_1_0%]" />
                      )}

                      {/* Cover Delivery Notes (Last Cover Page only) */}
                      {isLastCoverPage && sheetDesign.showCoverNotes && coverNotesText && (
                        <div
                          className={`rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] shrink-0 ${
                            isCompactSheet
                              ? 'mt-[7px] px-[10px] py-[6px]'
                              : 'mt-[10px] px-[12px] py-[8px]'
                          }`}
                        >
                          <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#475569] mb-[3px]">
                            Delivery &amp; Revision Notes
                          </div>
                          <p className="text-[11.5px] text-[#1E293B] whitespace-pre-wrap break-words leading-[1.45]">
                            {coverNotesText}
                          </p>
                        </div>
                      )}

                      {/* Cover Footer */}
                      {showCoverFooterRow && (
                        <div
                          className={`${
                            isCompactSheet ? 'mt-[7px] pt-[5px]' : 'mt-[10px] pt-[7px]'
                          } border-t border-[#CBD5E1] flex items-center justify-between gap-2 text-[11.5px] text-[#475569] shrink-0`}
                        >
                          <div>
                            {sheetDesign.showPreparedBy && (
                              <>
                                Prepared by{' '}
                                <strong className="text-[#0F172A] font-semibold">
                                  {preparedBy.trim() || 'Riyadh'}
                                </strong>
                              </>
                            )}
                          </div>
                          <div className="tabular-nums">{coverFooterRightParts.join(' · ')}</div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            });
            })()}

            {taskPages.map(({ entries: pageEntries, groupBanner }, pageIdx) => {
              const taskCount = orderedTasks.length;
              const totalPages = totalPreviewPages;
              const pageNumber = coverPages.length + pageIdx + 1;
              const isDualPage = pageEntries.length > 1;

              const footerRightParts: string[] = [];
              if (sheetDesign.showFooterProjectDate) {
                footerRightParts.push(activeProject.name);
                footerRightParts.push(exportDateLabel);
              }
              if (sheetDesign.showPageNumbers && totalPages > 1) {
                footerRightParts.push(`Page ${pageNumber} of ${totalPages}`);
              }
              const showFooterRow =
                sheetDesign.showFooter &&
                (sheetDesign.showPreparedBy || footerRightParts.length > 0);
              const sheetCustomNoteTrimmed = customNotes.trim();
              const pageKey = pageEntries.map((entry) => entry.task.id).join('__');

              return (
                <div key={pageKey} className="space-y-2">
                  {/* Per-sheet quick capture & time bar(s) */}
                  <div
                    className="print:hidden mx-auto space-y-1.5"
                    style={{ maxWidth: `${scaledSheetWidthPx}px` }}
                  >
                    {pageEntries.map(({ task: sheetTask, globalIdx }, slotIdx) => {
                      const rawAutoSeconds = loggedSecondsByTask.get(sheetTask.id) ?? 0;
                      const taskAlloc = timeAllocationByTask.map.get(sheetTask.id);
                      const customTimeValue = customTimeByTask[sheetTask.id] ?? '';
                      const effectiveAutoSeconds =
                        !customTimeValue.trim() && taskAlloc
                          ? taskAlloc.baseSeconds
                          : rawAutoSeconds;
                      const autoTimeLabel = formatTaskLoggedTime(effectiveAutoSeconds);
                      const hasDedupedSubTime =
                        !sheetTask.isSubTask &&
                        !customTimeValue.trim() &&
                        Boolean(taskAlloc) &&
                        rawAutoSeconds > effectiveAutoSeconds;

                      return (
                        <div
                          key={sheetTask.id}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <span className="text-[12px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {slotIdx === 0 ? `Page ${pageNumber} of ${totalPages} · ` : ''}
                            {isDualPage ? `Item ${globalIdx + 1}: ` : ''}
                            {sheetTask.title}
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            {sheetDesign.showTimeSpent && (
                              <div className="flex items-center gap-1.5">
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
                                      hasDedupedSubTime
                                        ? `Main task direct time: ${autoTimeLabel || '0m'} (total with sub-tasks: ${formatTaskLoggedTime(rawAutoSeconds)}; selected sub-task hours are listed separately so nothing is double-counted). Type to override.`
                                        : autoTimeLabel
                                          ? `Base tracked: ${autoTimeLabel}. Type to override base time on this sheet.`
                                          : 'Enter base time spent to complete this task (e.g., 1h 30m)'
                                    }
                                    placeholder={
                                      autoTimeLabel
                                        ? `Auto: ${autoTimeLabel}`
                                        : 'Time (e.g. 1h 30m)'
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
                                {taskAlloc && taskAlloc.extraMinutes > 0 && (
                                  <span
                                    title={`+${taskAlloc.extraMinutes}m added from ${additionalMinutes}m additional time (${taskAlloc.ratioPct}% share)`}
                                    className="text-[11.5px] font-mono tabular-nums text-blue-600 dark:text-blue-400 whitespace-nowrap"
                                  >
                                    +{formatTaskLoggedTime(taskAlloc.extraMinutes * 60)} (
                                    {taskAlloc.ratioPct}%)
                                  </span>
                                )}
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setCaptureTarget({
                                  task: sheetTask.parentTask ?? sheetTask,
                                  subTask: sheetTask.subTaskItem ?? null,
                                  slot: 'before',
                                })
                              }
                              className="print:hidden h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[12px] font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
                            >
                              {sheetTask.beforeImagePath ? (
                                <RefreshCw className="w-3 h-3 text-red-500" />
                              ) : (
                                <Camera className="w-3 h-3 text-red-500" />
                              )}
                              <span>
                                {sheetTask.beforeImagePath ? 'Recapture Before' : 'Capture Before'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setCaptureTarget({
                                  task: sheetTask.parentTask ?? sheetTask,
                                  subTask: sheetTask.subTaskItem ?? null,
                                  slot: 'after',
                                })
                              }
                              className="print:hidden h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[12px] font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
                            >
                              {sheetTask.afterImagePath ? (
                                <RefreshCw className="w-3 h-3 text-emerald-500" />
                              ) : (
                                <Camera className="w-3 h-3 text-emerald-500" />
                              )}
                              <span>
                                {sheetTask.afterImagePath ? 'Recapture After' : 'Capture After'}
                              </span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* True 1:1 A4 Sheet Container (scaled to fit viewport, identical to exported PDF) */}
                  <div
                    className={`mx-auto rounded-lg border border-[#CBD5E1] shadow-md overflow-hidden bg-[#FFFFFF] print:shadow-none print:border-0 print:rounded-none ${
                      pageNumber < totalPages ? 'print:break-after-page' : ''
                    }`}
                    style={{
                      width: `${scaledSheetWidthPx}px`,
                      height: `${scaledSheetHeightPx}px`,
                    }}
                  >
                    <div
                      className={`bg-[#FFFFFF] text-[#0F172A] flex flex-col overflow-hidden origin-top-left ${
                        isDualPage
                          ? isCompactSheet
                            ? 'px-[18px] py-[12px]'
                            : 'px-[22px] py-[16px]'
                          : isCompactSheet
                            ? 'px-[20px] py-[16px]'
                            : 'px-[30px] py-[24px]'
                      }`}
                      style={{
                        width: `${a4SheetWidthPx}px`,
                        height: `${a4SheetHeightPx}px`,
                        transform: previewScale < 1 ? `scale(${previewScale})` : undefined,
                        fontFamily:
                          '"Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif',
                      }}
                    >
                      {groupBanner && (
                        <div
                          className={`flex items-center justify-between gap-[12px] rounded-[5px] bg-[#F1F5F9] border border-[#CBD5E1] border-l-[4px] shrink-0 ${
                            isCompactSheet
                              ? 'px-[10px] py-[4px] mb-[6px]'
                              : 'px-[12px] py-[5px] mb-[8px]'
                          }`}
                          style={{ borderLeftColor: activeTheme.kickerColor }}
                        >
                          <div className="inline-flex items-center gap-[8px] min-w-0">
                            <span
                              className="inline-block rounded-[3px] px-[6px] py-[1.5px] text-[9.5px] font-bold uppercase tracking-[0.08em] text-[#FFFFFF] whitespace-nowrap"
                              style={{ backgroundColor: activeTheme.kickerColor }}
                            >
                              Group {groupBanner.groupNumber}
                              {groupBanner.totalGroups > 1 ? ` of ${groupBanner.totalGroups}` : ''}
                            </span>
                            <span className="text-[12.5px] font-bold text-[#0F172A] truncate">
                              {groupBanner.label}
                            </span>
                          </div>
                          <div className="inline-flex items-center gap-[6px] text-[11px] font-semibold text-[#475569] tabular-nums whitespace-nowrap">
                            <span>
                              {groupBanner.itemCount}{' '}
                              {groupBanner.itemCount === 1 ? 'task' : 'tasks'}
                            </span>
                            {sheetDesign.showTimeSpent && groupBanner.timeTotal && (
                              <span>· {groupBanner.timeTotal}</span>
                            )}
                          </div>
                        </div>
                      )}
                      <div
                        className={`flex-[1_1_0%] min-h-0 flex flex-col overflow-hidden ${
                          isDualPage ? (isCompactSheet ? 'gap-[8px]' : 'gap-[10px]') : ''
                        }`}
                      >
                        {pageEntries.map(({ task: sheetTask, globalIdx }, slotIdx) => {
                          const pair = imageMap[sheetTask.id];
                          const beforeDataUrl = pair?.before ?? null;
                          const afterDataUrl = pair?.after ?? null;
                          const resolvedTimeSpent = getResolvedTimeSpent(sheetTask.id);

                          const hasBeforeCapture = Boolean(
                            sheetTask.beforeImagePath || beforeDataUrl
                          );
                          const hasAfterCapture = Boolean(
                            sheetTask.afterImagePath || afterDataUrl
                          );
                          const isTextOnlySummary = !hasBeforeCapture && !hasAfterCapture;
                          const isSingleShotMode =
                            (hasBeforeCapture && !hasAfterCapture && sheetDesign.showBeforeFrame) ||
                            (!hasBeforeCapture && hasAfterCapture && sheetDesign.showAfterFrame);
                          const renderBeforeFrame =
                            !isTextOnlySummary &&
                            (isSingleShotMode ? hasBeforeCapture : sheetDesign.showBeforeFrame);
                          const renderAfterFrame =
                            !isTextOnlySummary &&
                            (isSingleShotMode ? hasAfterCapture : sheetDesign.showAfterFrame);
                          const pageFrameCount =
                            (renderBeforeFrame ? 1 : 0) + (renderAfterFrame ? 1 : 0);
                          const isSideBySidePair =
                            !isTextOnlySummary &&
                            pageFrameCount === 2 &&
                            (isDualPage || orientation === 'landscape');

                          const sheetIssueNumber = (sheetTask.issueNumber || '').trim();
                          const showSheetIssueTag =
                            sheetDesign.showIssueNumber && Boolean(sheetIssueNumber);
                          const showLeftHeader =
                            sheetDesign.showKicker ||
                            sheetDesign.showTaskTitle ||
                            showSheetIssueTag ||
                            sheetDesign.showClientName ||
                            sheetDesign.showProjectName ||
                            sheetDesign.showTimeSpent;
                          const showExportDateForSlot =
                            sheetDesign.showExportDate && (!isDualPage || slotIdx === 0);
                          const showHeader = showLeftHeader || showExportDateForSlot;
                          const showBeforeFrameHeader = isSingleShotMode
                            ? sheetDesign.showTimestamps && Boolean(sheetTask.beforeCapturedAt)
                            : sheetDesign.showFrameLabels || sheetDesign.showTimestamps;
                          const showAfterFrameHeader = isSingleShotMode
                            ? sheetDesign.showTimestamps && Boolean(sheetTask.afterCapturedAt)
                            : sheetDesign.showFrameLabels || sheetDesign.showTimestamps;

                          const beforeCaptionTrimmed = (sheetTask.beforeCaption || '').trim();
                          const afterCaptionTrimmed = (sheetTask.afterCaption || '').trim();
                          const showBeforeCaption =
                            sheetDesign.showCaptions &&
                            (!sheetDesign.hideEmptyCaptions || beforeCaptionTrimmed.length > 0);
                          const showAfterCaption =
                            sheetDesign.showCaptions &&
                            (!sheetDesign.hideEmptyCaptions || afterCaptionTrimmed.length > 0);

                          const rawHeaderLabel = sheetDesign.sheetHeaderLabel.trim();
                          const isDefaultBeforeAfterLabel =
                            !rawHeaderLabel ||
                            rawHeaderLabel.toLowerCase() === 'before & after change sheet';
                          const headerKickerText =
                            isTextOnlySummary && isDefaultBeforeAfterLabel
                              ? 'Task Summary'
                              : isSingleShotMode && isDefaultBeforeAfterLabel
                                ? 'Task Report'
                                : rawHeaderLabel || 'Before & After Change Sheet';
                          const beforeLabelText =
                            sheetDesign.beforeLabel.trim() || 'BEFORE CHANGE';
                          const afterLabelText = sheetDesign.afterLabel.trim() || 'AFTER CHANGE';

                          const gridTrackClass =
                            pageFrameCount === 1
                              ? 'grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]'
                              : isSideBySidePair
                                ? 'grid-cols-[minmax(0,1fr)_22px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)]'
                                : 'grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)_minmax(0,1fr)]';

                          const taskNoteTrimmed = (sheetTask.notes || '').trim();
                          const slotCustomNoteTrimmed = isDualPage ? '' : sheetCustomNoteTrimmed;
                          const showBothNotes = Boolean(
                            taskNoteTrimmed &&
                              slotCustomNoteTrimmed &&
                              taskNoteTrimmed !== slotCustomNoteTrimmed
                          );
                          const summaryDateText = sheetTask.completedAt
                            ? formatCaptureTimestamp(sheetTask.completedAt)
                            : exportDateLabel;
                          const statusBadgeMeta =
                            sheetTask.status === 'done'
                              ? { label: 'Done', bg: '#dcfce7', color: '#166534' }
                              : sheetTask.status === 'in_progress'
                                ? { label: 'In Progress', bg: '#dbeafe', color: '#1e40af' }
                                : sheetTask.status === 'review'
                                  ? { label: 'In Review', bg: '#fef3c7', color: '#92400e' }
                                  : { label: 'To Do', bg: '#e2e8f0', color: '#334155' };

                          return (
                            <div
                              key={sheetTask.id}
                              className={`${
                                isDualPage && isTextOnlySummary
                                  ? 'flex-none'
                                  : 'flex-[1_1_0%] min-h-0'
                              } flex flex-col overflow-hidden ${
                                isDualPage && slotIdx > 0
                                  ? isCompactSheet
                                    ? 'pt-[8px] border-t border-[#CBD5E1]'
                                    : 'pt-[10px] border-t border-[#CBD5E1]'
                                  : ''
                              }`}
                            >
                              {/* Print Header Band */}
                              {showHeader && (
                                <div
                                  className={`flex items-start justify-between gap-[16px] shrink-0 bg-[#F1F5F9] border-l-[3px] border-l-[#0284C7] border-t border-r border-[#E2E8F0] rounded-r-[5px] ${
                                    sheetDesign.showHeaderDivider
                                      ? 'border-b border-b-[#CBD5E1]'
                                      : 'border-b border-b-[#E2E8F0]'
                                  } ${
                                    isDualPage
                                      ? 'px-[10px] py-[5px]'
                                      : isCompactSheet
                                        ? 'px-[10px] py-[6px]'
                                        : 'px-[12px] py-[8px]'
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    {sheetDesign.showKicker && (
                                      <div
                                        className={`font-bold uppercase tracking-[0.12em] ${
                                          isDualPage
                                            ? 'text-[9px] mb-[1px]'
                                            : 'text-[10px] mb-[2px]'
                                        }`}
                                        style={{ color: activeTheme.kickerColor }}
                                      >
                                        {isGroupedPresentation &&
                                        groupMetaByTaskId.get(sheetTask.id)?.groupLabel
                                          ? `${groupMetaByTaskId.get(sheetTask.id)?.groupLabel} · `
                                          : ''}
                                        {headerKickerText}
                                        {sheetDesign.showItemCounter && taskCount > 1
                                          ? ` · Item ${globalIdx + 1} of ${taskCount}`
                                          : ''}
                                      </div>
                                    )}
                                    {sheetDesign.showTaskTitle && (
                                      <h3
                                        className={`${
                                          isDualPage
                                            ? 'text-[14.5px] leading-[1.2]'
                                            : isCompactSheet
                                              ? 'text-[16px] leading-[1.25]'
                                              : 'text-[18.5px] leading-[1.25]'
                                        } font-bold text-[#0F172A] break-words`}
                                        style={{ fontFamily: 'inherit' }}
                                      >
                                        {showSheetIssueTag && (
                                          <span
                                            className={`inline-block align-middle rounded-[4px] border border-[#CBD5E1] bg-[#FFFFFF] font-mono font-semibold text-[#334155] tabular-nums leading-[1.35] ${
                                              isDualPage
                                                ? 'mr-[5px] px-[5px] py-[1px] text-[10px]'
                                                : 'mr-[7px] px-[6px] py-[1px] text-[11px]'
                                            }`}
                                          >
                                            {sheetIssueNumber}
                                          </span>
                                        )}
                                        {sheetTask.title}
                                      </h3>
                                    )}
                                    {(sheetDesign.showClientName ||
                                      sheetDesign.showProjectName ||
                                      sheetDesign.showTimeSpent ||
                                      (showSheetIssueTag && !sheetDesign.showTaskTitle)) && (
                                      <div
                                        className={`${
                                          isDualPage
                                            ? 'mt-[2px] gap-x-[12px] gap-y-[2px] text-[11px]'
                                            : `${
                                                isCompactSheet ? 'mt-[3px]' : 'mt-[4px]'
                                              } gap-x-[14px] gap-y-[4px] text-[12px]`
                                        } flex flex-wrap items-center text-slate-600`}
                                      >
                                        {showSheetIssueTag && !sheetDesign.showTaskTitle && (
                                          <span className="tabular-nums">
                                            <strong className="text-slate-900 font-semibold">
                                              Issue / #:
                                            </strong>{' '}
                                            <span className="font-mono">{sheetIssueNumber}</span>
                                          </span>
                                        )}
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
                                  {showExportDateForSlot && (
                                    <div className="text-right shrink-0">
                                      <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                                        Export Date
                                      </div>
                                      <div className="mt-[2px] text-[13px] font-semibold text-slate-900 tabular-nums">
                                        {exportDateLabel}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* Compact Text Summary Layout (when neither Before nor After capture exists) */}
                              {isTextOnlySummary ? (
                                <div
                                  className={`${
                                    isDualPage
                                      ? 'mt-[6px]'
                                      : isCompactSheet
                                        ? 'mt-[7px]'
                                        : 'mt-[10px]'
                                  } rounded-[6px] border border-[#CBD5E1] bg-[#F8FAFC] overflow-hidden shrink-0`}
                                >
                                  <div
                                    className={`flex items-center justify-between gap-2 bg-[#FFFFFF] border-b border-[#E2E8F0] ${
                                      isDualPage || isCompactSheet
                                        ? 'px-[10px] py-[5px]'
                                        : 'px-[12px] py-[7px]'
                                    }`}
                                  >
                                    <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-slate-600">
                                      Text Summary · No Visual Capture Attached
                                    </span>
                                    <span
                                      className="rounded-[4px] px-[7px] py-[1.5px] text-[10px] font-bold uppercase tracking-[0.05em]"
                                      style={{
                                        backgroundColor: statusBadgeMeta.bg,
                                        color: statusBadgeMeta.color,
                                      }}
                                    >
                                      {statusBadgeMeta.label}
                                    </span>
                                  </div>

                                  <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] bg-[#FFFFFF] border-b border-[#E2E8F0] divide-x divide-[#E2E8F0]">
                                    <div
                                      className={
                                        isDualPage || isCompactSheet
                                          ? 'px-[10px] py-[6px] min-w-0'
                                          : 'px-[12px] py-[8px] min-w-0'
                                      }
                                    >
                                      <div className="text-[9.5px] font-bold uppercase tracking-[0.08em] text-slate-500">
                                        Task / Deliverable
                                      </div>
                                      <div
                                        className={`mt-[2px] font-semibold text-slate-900 break-words ${
                                          isDualPage || isCompactSheet
                                            ? 'text-[12px]'
                                            : 'text-[13px]'
                                        }`}
                                      >
                                        {showSheetIssueTag && (
                                          <span className="inline-block align-middle mr-[5px] rounded-[4px] border border-[#CBD5E1] bg-[#FFFFFF] px-[5px] py-[1px] font-mono text-[10px] font-semibold text-[#334155] tabular-nums leading-[1.35]">
                                            {sheetIssueNumber}
                                          </span>
                                        )}
                                        {sheetTask.title}
                                      </div>
                                    </div>
                                    <div
                                      className={
                                        isDualPage || isCompactSheet
                                          ? 'px-[10px] py-[6px] min-w-0'
                                          : 'px-[12px] py-[8px] min-w-0'
                                      }
                                    >
                                      <div className="text-[9.5px] font-bold uppercase tracking-[0.08em] text-slate-500">
                                        Time Spent
                                      </div>
                                      <div
                                        className={`mt-[2px] font-semibold text-slate-900 tabular-nums ${
                                          isDualPage || isCompactSheet
                                            ? 'text-[12px]'
                                            : 'text-[13px]'
                                        }`}
                                      >
                                        {resolvedTimeSpent || '—'}
                                      </div>
                                    </div>
                                    <div
                                      className={
                                        isDualPage || isCompactSheet
                                          ? 'px-[10px] py-[6px] min-w-0'
                                          : 'px-[12px] py-[8px] min-w-0'
                                      }
                                    >
                                      <div className="text-[9.5px] font-bold uppercase tracking-[0.08em] text-[#64748B]">
                                        {sheetTask.completedAt ? 'Completed Date' : 'Report Date'}
                                      </div>
                                      <div
                                        className={`mt-[2px] font-semibold text-[#0F172A] tabular-nums ${
                                          isDualPage || isCompactSheet
                                            ? 'text-[12px]'
                                            : 'text-[13px]'
                                        }`}
                                      >
                                        {summaryDateText}
                                      </div>
                                    </div>
                                  </div>

                                  <div
                                    className={`bg-[#F8FAFC] ${
                                      isDualPage || isCompactSheet
                                        ? 'px-[10px] py-[8px]'
                                        : 'px-[12px] py-[10px]'
                                    }`}
                                  >
                                    <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#475569] mb-[3px]">
                                      Notes &amp; Activity Summary
                                    </div>
                                    {taskNoteTrimmed ? (
                                      <p
                                        className={`text-[#1E293B] whitespace-pre-wrap break-words ${
                                          isDualPage
                                            ? 'text-[10.5px] leading-[1.35]'
                                            : 'text-[11.5px] leading-[1.45]'
                                        }`}
                                      >
                                        {taskNoteTrimmed}
                                      </p>
                                    ) : !slotCustomNoteTrimmed ? (
                                      <p className="text-[11.5px] text-[#64748B] italic">
                                        No additional notes recorded for this item.
                                      </p>
                                    ) : null}

                                    {slotCustomNoteTrimmed &&
                                      (!taskNoteTrimmed || showBothNotes) && (
                                        <div
                                          className={
                                            showBothNotes
                                              ? 'mt-[5px] pt-[5px] border-t border-[#E2E8F0]'
                                              : ''
                                          }
                                        >
                                          <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#475569] mb-[2px]">
                                            Revision Notes
                                          </div>
                                          <p
                                            className={`text-[#1E293B] whitespace-pre-wrap break-words ${
                                              isDualPage
                                                ? 'text-[10.5px] leading-[1.35]'
                                                : 'text-[11.5px] leading-[1.45]'
                                            }`}
                                          >
                                            {slotCustomNoteTrimmed}
                                          </p>
                                        </div>
                                      )}
                                  </div>
                                </div>
                              ) : (
                                /* Comparison Grid (or Full-Sheet Single Screenshot) */
                                <div
                                  className={`flex-[1_1_0%] min-h-0 grid items-stretch ${
                                    isSideBySidePair
                                      ? isDualPage
                                        ? 'mt-[6px] gap-[6px]'
                                        : isCompactSheet
                                          ? 'mt-[7px] gap-[6px]'
                                          : 'mt-[10px] gap-[6px]'
                                      : isDualPage
                                        ? 'mt-[6px] gap-[8px]'
                                        : isCompactSheet
                                          ? 'mt-[7px] gap-[8px]'
                                          : 'mt-[10px] gap-[12px]'
                                  } ${gridTrackClass}`}
                                >
                                  {/* BEFORE CHANGE Frame (or Single Full-Sheet Screenshot) */}
                                  {renderBeforeFrame && (
                                    <div
                                      className={`min-w-0 min-h-0 h-full overflow-hidden bg-[#FFFFFF] flex flex-col ${
                                        sheetDesign.showFrameBorders
                                          ? 'rounded-[6px] border border-[#CBD5E1]'
                                          : 'rounded-[4px]'
                                      }`}
                                    >
                                      {showBeforeFrameHeader && (
                                        <div
                                          className={`flex items-center justify-between gap-[10px] shrink-0 ${
                                            sheetDesign.showFrameBorders
                                              ? isDualPage
                                                ? 'px-[8px] py-[3px] bg-[#FFFFFF] border-b border-[#E2E8F0]'
                                                : isCompactSheet
                                                  ? 'px-[10px] py-[4px] bg-[#FFFFFF] border-b border-[#E2E8F0]'
                                                  : 'px-[12px] py-[6px] bg-[#FFFFFF] border-b border-[#E2E8F0]'
                                              : isDualPage
                                                ? 'px-0 py-[3px] bg-transparent'
                                                : isCompactSheet
                                                  ? 'px-0 py-[4px] bg-transparent'
                                                  : 'px-0 py-[5px] bg-transparent'
                                          }`}
                                        >
                                          {!isSingleShotMode && sheetDesign.showFrameLabels ? (
                                            <span
                                              className={`rounded-[4px] font-bold tracking-[0.08em] uppercase ${
                                                isDualPage
                                                  ? 'px-[6px] py-[1.5px] text-[9.5px]'
                                                  : 'px-[8px] py-[2px] text-[10.5px]'
                                              }`}
                                              style={{
                                                backgroundColor: activeTheme.beforeBadgeBg,
                                                color: activeTheme.beforeBadgeText,
                                                boxShadow: 'inset 0 0 0 1px rgba(15, 23, 42, 0.08)',
                                              }}
                                            >
                                              {beforeLabelText}
                                            </span>
                                          ) : (
                                            <span />
                                          )}
                                          {sheetDesign.showTimestamps && (
                                            <span
                                              className={`tabular-nums text-slate-600 ${
                                                isDualPage ? 'text-[10px]' : 'text-[11px]'
                                              }`}
                                            >
                                              {sheetTask.beforeCapturedAt
                                                ? formatCaptureTimestamp(sheetTask.beforeCapturedAt)
                                                : 'Timestamp not recorded'}
                                            </span>
                                          )}
                                        </div>
                                      )}
                                      <div
                                        className={`flex-[1_1_0%] min-w-0 min-h-0 w-full flex items-center justify-center overflow-hidden bg-[#F8FAFC] ${
                                          !sheetDesign.showFrameBorders
                                            ? 'border border-[#CBD5E1] rounded-[4px]'
                                            : ''
                                        } ${
                                          isDualPage
                                            ? 'p-[3px]'
                                            : isCompactSheet
                                              ? 'p-[4px]'
                                              : 'p-[6px]'
                                        }`}
                                      >
                                        {loadingImages &&
                                        sheetTask.beforeImagePath &&
                                        !beforeDataUrl ? (
                                          <div className="flex items-center gap-2 text-xs text-slate-500">
                                            <Loader2 className="w-4 h-4 animate-spin" />
                                            <span>Loading capture...</span>
                                          </div>
                                        ) : beforeDataUrl ? (
                                          <img
                                            src={beforeDataUrl}
                                            alt={
                                              isSingleShotMode
                                                ? sheetTask.title
                                                : `${beforeLabelText} — ${sheetTask.title}`
                                            }
                                            referrerPolicy="no-referrer"
                                            className={`w-full h-full block rounded-[2px] border border-[#CBD5E1] bg-[#F8FAFC] ${
                                              sheetDesign.imageFit === 'cover'
                                                ? 'object-cover object-center'
                                                : 'object-contain object-center'
                                            }`}
                                          />
                                        ) : (
                                          <div className="p-[20px] text-center text-[12.5px] text-[#64748B]">
                                            No {beforeLabelText.toLowerCase()} image attached
                                          </div>
                                        )}
                                      </div>
                                      {showBeforeCaption && (
                                        <div
                                          className={`border-t border-[#E2E8F0] bg-[#FFFFFF] leading-[1.4] text-slate-900 shrink-0 ${
                                            isDualPage
                                              ? 'px-[8px] py-[4px] text-[11px] min-h-[24px]'
                                              : isCompactSheet
                                                ? 'px-[10px] py-[5px] text-[12px] min-h-[28px]'
                                                : 'px-[12px] py-[8px] text-[12px] min-h-[36px]'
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

                                  {/* Subtle Arrow Divider between Side-by-Side Before & After Pairs */}
                                  {isSideBySidePair && (
                                    <div
                                      className="flex flex-col items-center justify-center self-stretch select-none"
                                      aria-hidden="true"
                                    >
                                      <div className="w-px flex-1 bg-[#E2E8F0]" />
                                      <span className="my-1.5 w-[20px] h-[20px] rounded-full bg-[#F1F5F9] border border-[#CBD5E1] text-[#475569] flex items-center justify-center text-[11px] font-bold leading-none">
                                        →
                                      </span>
                                      <div className="w-px flex-1 bg-[#E2E8F0]" />
                                    </div>
                                  )}

                                  {/* AFTER CHANGE Frame (or Single Full-Sheet Screenshot) */}
                                  {renderAfterFrame && (
                                    <div
                                      className={`min-w-0 min-h-0 h-full overflow-hidden bg-[#FFFFFF] flex flex-col ${
                                        sheetDesign.showFrameBorders
                                          ? 'rounded-[6px] border border-[#CBD5E1]'
                                          : 'rounded-[4px]'
                                      }`}
                                    >
                                      {showAfterFrameHeader && (
                                        <div
                                          className={`flex items-center justify-between gap-[10px] shrink-0 ${
                                            sheetDesign.showFrameBorders
                                              ? isDualPage
                                                ? 'px-[8px] py-[3px] bg-[#FFFFFF] border-b border-[#E2E8F0]'
                                                : isCompactSheet
                                                  ? 'px-[10px] py-[4px] bg-[#FFFFFF] border-b border-[#E2E8F0]'
                                                  : 'px-[12px] py-[6px] bg-[#FFFFFF] border-b border-[#E2E8F0]'
                                              : isDualPage
                                                ? 'px-0 py-[3px] bg-transparent'
                                                : isCompactSheet
                                                  ? 'px-0 py-[4px] bg-transparent'
                                                  : 'px-0 py-[5px] bg-transparent'
                                          }`}
                                        >
                                          {!isSingleShotMode && sheetDesign.showFrameLabels ? (
                                            <span
                                              className={`rounded-[4px] font-bold tracking-[0.08em] uppercase ${
                                                isDualPage
                                                  ? 'px-[6px] py-[1.5px] text-[9.5px]'
                                                  : 'px-[8px] py-[2px] text-[10.5px]'
                                              }`}
                                              style={{
                                                backgroundColor: activeTheme.afterBadgeBg,
                                                color: activeTheme.afterBadgeText,
                                                boxShadow: 'inset 0 0 0 1px rgba(15, 23, 42, 0.08)',
                                              }}
                                            >
                                              {afterLabelText}
                                            </span>
                                          ) : (
                                            <span />
                                          )}
                                          {sheetDesign.showTimestamps && (
                                            <span
                                              className={`tabular-nums text-slate-600 ${
                                                isDualPage ? 'text-[10px]' : 'text-[11px]'
                                              }`}
                                            >
                                              {sheetTask.afterCapturedAt
                                                ? formatCaptureTimestamp(sheetTask.afterCapturedAt)
                                                : 'Timestamp not recorded'}
                                            </span>
                                          )}
                                        </div>
                                      )}
                                      <div
                                        className={`flex-[1_1_0%] min-w-0 min-h-0 w-full flex items-center justify-center overflow-hidden bg-[#F8FAFC] ${
                                          !sheetDesign.showFrameBorders
                                            ? 'border border-[#CBD5E1] rounded-[4px]'
                                            : ''
                                        } ${
                                          isDualPage
                                            ? 'p-[3px]'
                                            : isCompactSheet
                                              ? 'p-[4px]'
                                              : 'p-[6px]'
                                        }`}
                                      >
                                        {loadingImages &&
                                        sheetTask.afterImagePath &&
                                        !afterDataUrl ? (
                                          <div className="flex items-center gap-2 text-xs text-slate-500">
                                            <Loader2 className="w-4 h-4 animate-spin" />
                                            <span>Loading capture...</span>
                                          </div>
                                        ) : afterDataUrl ? (
                                          <img
                                            src={afterDataUrl}
                                            alt={
                                              isSingleShotMode
                                                ? sheetTask.title
                                                : `${afterLabelText} — ${sheetTask.title}`
                                            }
                                            referrerPolicy="no-referrer"
                                            className={`w-full h-full block rounded-[2px] border border-[#CBD5E1] bg-[#F8FAFC] ${
                                              sheetDesign.imageFit === 'cover'
                                                ? 'object-cover object-center'
                                                : 'object-contain object-center'
                                            }`}
                                          />
                                        ) : (
                                          <div className="p-[20px] text-center text-[12.5px] text-[#64748B]">
                                            No {afterLabelText.toLowerCase()} image attached
                                          </div>
                                        )}
                                      </div>
                                      {showAfterCaption && (
                                        <div
                                          className={`border-t border-[#E2E8F0] bg-[#FFFFFF] leading-[1.4] text-slate-900 shrink-0 ${
                                            isDualPage
                                              ? 'px-[8px] py-[4px] text-[11px] min-h-[24px]'
                                              : isCompactSheet
                                                ? 'px-[10px] py-[5px] text-[12px] min-h-[28px]'
                                                : 'px-[12px] py-[8px] text-[12px] min-h-[36px]'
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
                              )}

                              {/* Task Footer Notes & Optional Revision Notes (visual sheets only; text-only cards include notes inline) */}
                              {!isTextOnlySummary &&
                                sheetDesign.showNotes &&
                                (taskNoteTrimmed || slotCustomNoteTrimmed) && (
                                  <div
                                    className={`rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] shrink-0 ${
                                      isDualPage
                                        ? 'mt-[5px] px-[8px] py-[4px]'
                                        : isCompactSheet
                                          ? 'mt-[7px] px-[10px] py-[6px]'
                                          : 'mt-[10px] px-[12px] py-[8px]'
                                    }`}
                                  >
                                    {taskNoteTrimmed && (
                                      <div>
                                        <div
                                          className={`font-bold uppercase tracking-[0.08em] text-slate-600 ${
                                            isDualPage
                                              ? 'text-[9.5px] mb-[1.5px]'
                                              : 'text-[10px] mb-[3px]'
                                          }`}
                                        >
                                          Task Notes
                                        </div>
                                        <p
                                          className={`text-slate-800 whitespace-pre-wrap break-words ${
                                            isDualPage
                                              ? 'text-[10.5px] leading-[1.35]'
                                              : 'text-[11.5px] leading-[1.45]'
                                          }`}
                                        >
                                          {taskNoteTrimmed}
                                        </p>
                                      </div>
                                    )}
                                    {slotCustomNoteTrimmed &&
                                      (!taskNoteTrimmed || showBothNotes) && (
                                        <div
                                          className={
                                            showBothNotes
                                              ? 'mt-[5px] pt-[5px] border-t border-[#E2E8F0]'
                                              : ''
                                          }
                                        >
                                          <div
                                            className={`font-bold uppercase tracking-[0.08em] text-slate-600 ${
                                              isDualPage
                                                ? 'text-[9.5px] mb-[1.5px]'
                                                : 'text-[10px] mb-[3px]'
                                            }`}
                                          >
                                            Revision Notes
                                          </div>
                                          <p
                                            className={`text-slate-800 whitespace-pre-wrap break-words ${
                                              isDualPage
                                                ? 'text-[10.5px] leading-[1.35]'
                                                : 'text-[11.5px] leading-[1.45]'
                                            }`}
                                          >
                                            {slotCustomNoteTrimmed}
                                          </p>
                                        </div>
                                      )}
                                  </div>
                                )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Sheet-Level Revision Notes for Dual-Task Sheet */}
                      {isDualPage && sheetDesign.showNotes && sheetCustomNoteTrimmed && (
                        <div className="mt-[5px] px-[8px] py-[4px] rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] shrink-0">
                          <div className="text-[9.5px] font-bold uppercase tracking-[0.08em] text-[#475569] mb-[1.5px]">
                            Revision Notes
                          </div>
                          <p className="text-[10.5px] text-[#1E293B] whitespace-pre-wrap break-words leading-[1.35]">
                            {sheetCustomNoteTrimmed}
                          </p>
                        </div>
                      )}

                      {/* Print Footer */}
                      {showFooterRow && (
                        <div
                          className={`${
                            isDualPage
                              ? 'mt-[6px] pt-[4px] text-[11px]'
                              : isCompactSheet
                                ? 'mt-[7px] pt-[5px] text-[11.5px]'
                                : 'mt-[10px] pt-[7px] text-[11.5px]'
                          } border-t border-[#CBD5E1] flex items-center justify-between gap-2 text-[#475569] shrink-0`}
                        >
                          <div>
                            {sheetDesign.showPreparedBy && (
                              <>
                                Prepared by{' '}
                                <strong className="text-[#0F172A] font-semibold">
                                  {preparedBy.trim() || 'Riyadh'}
                                </strong>
                              </>
                            )}
                          </div>
                          <div className="tabular-nums">{footerRightParts.join(' · ')}</div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Trailing Text-List Sheets for Uncaptured Tasks (automatically grouped at the end) */}
            {(() => {
              const seenTextListGroups = new Set<string>();
              return textListPages.map((pageEntries, listPageIdx) => {
              const totalPages = totalPreviewPages;
              const pageNumber = coverPages.length + taskPages.length + listPageIdx + 1;
              const isLastTextListPage = listPageIdx === textListPages.length - 1;
              const footerRightParts: string[] = [];
              if (sheetDesign.showFooterProjectDate) {
                footerRightParts.push(activeProject.name);
                footerRightParts.push(exportDateLabel);
              }
              if (sheetDesign.showPageNumbers && totalPages > 1) {
                footerRightParts.push(`Page ${pageNumber} of ${totalPages}`);
              }
              const showFooterRow =
                sheetDesign.showFooter &&
                (sheetDesign.showPreparedBy || footerRightParts.length > 0);
              const trailingNotesText = customNotes.trim();
              const cellPad = isCompactSheet
                ? 'px-[9px] py-[6px] text-[12px]'
                : 'px-[11px] py-[8px] text-[12px]';

              return (
                <div key={`text-list-page-${listPageIdx}`} className="space-y-2">
                  {/* Per-sheet quick capture & time bar for uncaptured tasks (hidden in print/PDF) */}
                  <div
                    className="print:hidden mx-auto space-y-1.5"
                    style={{ maxWidth: `${scaledSheetWidthPx}px` }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        Page {pageNumber} of {totalPages} · Additional Tasks Text List
                        {textListPages.length > 1
                          ? ` (${listPageIdx + 1} of ${textListPages.length})`
                          : ''}{' '}
                        · {pageEntries.length}{' '}
                        {pageEntries.length === 1 ? 'task' : 'tasks'} (no screenshot)
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-200/90 dark:border-cadence-border bg-white/80 dark:bg-cadence-card/80 px-2.5 py-2 space-y-1.5">
                      {pageEntries.map(({ item: sheetTask, globalIdx }) => {
                        const rawAutoSeconds = loggedSecondsByTask.get(sheetTask.id) ?? 0;
                        const taskAlloc = timeAllocationByTask.map.get(sheetTask.id);
                        const customTimeValue = customTimeByTask[sheetTask.id] ?? '';
                        const effectiveAutoSeconds =
                          !customTimeValue.trim() && taskAlloc
                            ? taskAlloc.baseSeconds
                            : rawAutoSeconds;
                        const autoTimeLabel = formatTaskLoggedTime(effectiveAutoSeconds);

                        return (
                          <div
                            key={sheetTask.id}
                            className="flex flex-wrap items-center justify-between gap-2"
                          >
                            <span className="text-[12px] font-mono tabular-nums text-slate-600 dark:text-slate-300 truncate min-w-0 flex-1">
                              #{globalIdx + 1} · {sheetTask.title}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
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
                                    placeholder={
                                      autoTimeLabel
                                        ? `Auto: ${autoTimeLabel}`
                                        : 'Time (e.g. 30m)'
                                    }
                                    className={`h-6.5 pl-6 ${
                                      customTimeValue ? 'pr-5' : 'pr-2'
                                    } w-32 sm:w-36 text-[11.5px] font-mono tabular-nums rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-blue-500`}
                                  />
                                  {customTimeValue && (
                                    <button
                                      type="button"
                                      onClick={() => handleUpdateTaskCustomTime(sheetTask.id, '')}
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
                                onClick={() =>
                                  setCaptureTarget({
                                    task: sheetTask.parentTask ?? sheetTask,
                                    subTask: sheetTask.subTaskItem ?? null,
                                    slot: 'before',
                                  })
                                }
                                className="h-6.5 px-2 inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11.5px] font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
                              >
                                <Camera className="w-3 h-3 text-red-500" />
                                <span>Before</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setCaptureTarget({
                                    task: sheetTask.parentTask ?? sheetTask,
                                    subTask: sheetTask.subTaskItem ?? null,
                                    slot: 'after',
                                  })
                                }
                                className="h-6.5 px-2 inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11.5px] font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
                              >
                                <Camera className="w-3 h-3 text-emerald-500" />
                                <span>After</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* True 1:1 A4 Text-List Sheet Container */}
                  <div
                    className={`mx-auto rounded-lg border border-[#CBD5E1] shadow-md overflow-hidden bg-[#FFFFFF] print:shadow-none print:border-0 print:rounded-none ${
                      pageNumber < totalPages ? 'print:break-after-page' : ''
                    }`}
                    style={{
                      width: `${scaledSheetWidthPx}px`,
                      height: `${scaledSheetHeightPx}px`,
                    }}
                  >
                    <div
                      className={`bg-[#FFFFFF] text-[#0F172A] flex flex-col overflow-hidden origin-top-left ${
                        isCompactSheet ? 'px-[20px] py-[16px]' : 'px-[30px] py-[24px]'
                      }`}
                      style={{
                        width: `${a4SheetWidthPx}px`,
                        height: `${a4SheetHeightPx}px`,
                        transform: previewScale < 1 ? `scale(${previewScale})` : undefined,
                        fontFamily:
                          '"Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif',
                      }}
                    >
                      {/* Text-List Sheet Header Band */}
                      <div
                        className={`flex items-start justify-between gap-[16px] shrink-0 bg-[#F1F5F9] border-l-[3px] border-l-[#0284C7] border-t border-r border-[#E2E8F0] border-b ${
                          sheetDesign.showHeaderDivider
                            ? 'border-b-[#CBD5E1]'
                            : 'border-b-[#E2E8F0]'
                        } rounded-r-[5px] ${
                          isCompactSheet ? 'px-[10px] py-[6px]' : 'px-[12px] py-[8px]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div
                            className="text-[10px] font-bold uppercase tracking-[0.12em] mb-[2px]"
                            style={{ color: activeTheme.kickerColor }}
                          >
                            Text Summary · Additional Tasks
                            {textListPages.length > 1
                              ? ` · Sheet ${listPageIdx + 1} of ${textListPages.length}`
                              : ''}
                          </div>
                          <h3
                            className={`${
                              isCompactSheet
                                ? 'text-[16px] leading-[1.25]'
                                : 'text-[18.5px] leading-[1.25]'
                            } font-bold text-[#0F172A] break-words`}
                            style={{ fontFamily: 'inherit' }}
                          >
                            Additional Task Summary (Text List)
                          </h3>
                          {(sheetDesign.showClientName || sheetDesign.showProjectName) && (
                            <div
                              className={`${
                                isCompactSheet ? 'mt-[3px]' : 'mt-[4px]'
                              } flex flex-wrap items-center gap-x-[14px] gap-y-[4px] text-[12px] text-[#475569]`}
                            >
                              {sheetDesign.showClientName && (
                                <span>
                                  <strong className="text-[#0F172A] font-semibold">Client:</strong>{' '}
                                  {activeClientName}
                                </span>
                              )}
                              {sheetDesign.showProjectName && (
                                <span>
                                  <strong className="text-[#0F172A] font-semibold">Project:</strong>{' '}
                                  {activeProject.name}
                                </span>
                              )}
                              <span>
                                <strong className="text-[#0F172A] font-semibold">Items:</strong>{' '}
                                {uncapturedTasks.length}{' '}
                                {uncapturedTasks.length === 1 ? 'task' : 'tasks'}
                              </span>
                            </div>
                          )}
                        </div>
                        {sheetDesign.showExportDate && (
                          <div className="text-right shrink-0">
                            <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[#64748B]">
                              Export Date
                            </div>
                            <div className="mt-[2px] text-[13px] font-semibold text-[#0F172A] tabular-nums">
                              {exportDateLabel}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Text-List Table */}
                      <div
                        className={`flex-[1_1_0%] min-h-0 flex flex-col overflow-hidden ${
                          isCompactSheet ? 'mt-[10px]' : 'mt-[14px]'
                        }`}
                      >
                        <div className="rounded-[6px] border border-[#CBD5E1] overflow-hidden bg-[#FFFFFF]">
                          <table className="w-full border-collapse text-left">
                            <thead>
                              <tr className="bg-[#F1F5F9] border-b border-[#CBD5E1]">
                                <th
                                  className={`w-[36px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#334155] ${
                                    isCompactSheet ? 'px-[9px] py-[6px]' : 'px-[11px] py-[8px]'
                                  }`}
                                >
                                  #
                                </th>
                                {sheetDesign.showIssueNumber && (
                                  <th
                                    className={`w-[88px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#334155] whitespace-nowrap ${
                                      isCompactSheet ? 'px-[9px] py-[6px]' : 'px-[11px] py-[8px]'
                                    }`}
                                  >
                                    Issue / #
                                  </th>
                                )}
                                <th
                                  className={`text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#334155] ${
                                    isCompactSheet ? 'px-[9px] py-[6px]' : 'px-[11px] py-[8px]'
                                  }`}
                                >
                                  Task / Notes
                                </th>
                                <th
                                  className={`w-[98px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#334155] whitespace-nowrap ${
                                    isCompactSheet ? 'px-[9px] py-[6px]' : 'px-[11px] py-[8px]'
                                  }`}
                                >
                                  Status
                                </th>
                                <th
                                  className={`w-[148px] text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#334155] whitespace-nowrap ${
                                    isCompactSheet ? 'px-[9px] py-[6px]' : 'px-[11px] py-[8px]'
                                  }`}
                                >
                                  Date
                                </th>
                                {sheetDesign.showTimeSpent && (
                                  <th
                                    className={`w-[105px] text-right text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#334155] whitespace-nowrap ${
                                      isCompactSheet ? 'px-[9px] py-[6px]' : 'px-[11px] py-[8px]'
                                    }`}
                                  >
                                    Time Spent
                                  </th>
                                )}
                              </tr>
                            </thead>
                            <tbody>
                              {(() => {
                                const textListColCount =
                                  4 +
                                  (sheetDesign.showIssueNumber ? 1 : 0) +
                                  (sheetDesign.showTimeSpent ? 1 : 0);
                                let prevListGroupKey: string | undefined = undefined;
                                return pageEntries.map(({ item: t, globalIdx }, rowIdx) => {
                                  const gMeta = isGroupedPresentation
                                    ? groupMetaByTaskId.get(t.id)
                                    : undefined;
                                  const gk = gMeta?.groupKey;
                                  const showGroupHeader = Boolean(gk && gk !== prevListGroupKey);
                                  const isContinuedGroup =
                                    showGroupHeader && gk ? seenTextListGroups.has(gk) : false;
                                  if (showGroupHeader && gk) {
                                    seenTextListGroups.add(gk);
                                  }
                                  prevListGroupKey = gk;

                                  const statusLabel =
                                    t.status === 'done'
                                      ? 'Done'
                                      : t.status === 'in_progress'
                                        ? 'In Progress'
                                        : t.status === 'review'
                                          ? 'In Review'
                                          : 'To Do';
                                  const statusBadgeClass =
                                    t.status === 'done'
                                      ? 'bg-[#dcfce7] text-[#166534]'
                                      : t.status === 'in_progress'
                                        ? 'bg-[#dbeafe] text-[#1e40af]'
                                        : t.status === 'review'
                                          ? 'bg-[#fef3c7] text-[#92400e]'
                                          : 'bg-[#e2e8f0] text-[#334155]';
                                  const noteText = sheetDesign.showNotes
                                    ? (t.notes || '').trim()
                                    : '';
                                  const dateStr = t.completedAt
                                    ? formatCaptureTimestamp(t.completedAt)
                                    : exportDateLabel;
                                  const timeStr = getResolvedTimeSpent(t.id) || '—';

                                  return (
                                    <Fragment key={t.id}>
                                      {showGroupHeader && gMeta && (
                                        <tr className="bg-[#E2E8F0] border-t border-b border-[#CBD5E1]">
                                          <td
                                            colSpan={textListColCount}
                                            className={
                                              isCompactSheet
                                                ? 'px-[9px] py-[4.5px]'
                                                : 'px-[11px] py-[5.5px]'
                                            }
                                          >
                                            <div className="flex items-center justify-between gap-[10px]">
                                              <span className="inline-flex items-center gap-[7px] min-w-0">
                                                <span
                                                  className="inline-block rounded-[3px] px-[6px] py-[1.5px] text-[9.5px] font-bold uppercase tracking-[0.08em] text-[#FFFFFF] whitespace-nowrap"
                                                  style={{
                                                    backgroundColor: activeTheme.kickerColor,
                                                  }}
                                                >
                                                  Group {gMeta.groupNumber}
                                                </span>
                                                <span className="text-[11.5px] font-bold text-[#0F172A] truncate">
                                                  {gMeta.groupLabel}
                                                  {isContinuedGroup ? ' (Continued)' : ''}
                                                </span>
                                                <span className="text-[10.5px] font-medium text-[#475569] tabular-nums whitespace-nowrap">
                                                  {gMeta.groupItemCount}{' '}
                                                  {gMeta.groupItemCount === 1 ? 'task' : 'tasks'}
                                                </span>
                                              </span>
                                              {sheetDesign.showTimeSpent &&
                                                gMeta.groupTimeTotal && (
                                                  <span className="text-[11px] font-bold text-[#0F172A] tabular-nums whitespace-nowrap">
                                                    {gMeta.groupTimeTotal}
                                                  </span>
                                                )}
                                            </div>
                                          </td>
                                        </tr>
                                      )}
                                      <tr
                                        className={`border-b border-[#E2E8F0] ${
                                          rowIdx % 2 === 1 ? 'bg-[#FAFBFC]' : 'bg-[#FFFFFF]'
                                        }`}
                                      >
                                        <td
                                          className={`${cellPad} align-top text-[#64748B] tabular-nums`}
                                        >
                                          {globalIdx + 1}
                                        </td>
                                        {sheetDesign.showIssueNumber && (
                                          <td
                                            className={`${cellPad} align-top font-mono text-[11px] tabular-nums whitespace-nowrap ${
                                              (t.issueNumber || '').trim()
                                                ? 'font-semibold text-[#334155]'
                                                : 'font-normal text-[#94A3B8]'
                                            }`}
                                          >
                                            {(t.issueNumber || '').trim() || '—'}
                                          </td>
                                        )}
                                        <td className={`${cellPad} align-top`}>
                                          <div className="font-semibold text-[#0F172A] leading-[1.35] break-words">
                                            {t.title}
                                          </div>
                                          {noteText && (
                                            <div className="mt-[3px] text-[11px] text-[#475569] leading-[1.4] whitespace-pre-wrap break-words font-normal">
                                              {noteText}
                                            </div>
                                          )}
                                        </td>
                                        <td className={`${cellPad} align-top whitespace-nowrap`}>
                                          <span
                                            className={`inline-block text-[10px] font-bold uppercase tracking-[0.04em] px-[7px] py-[2px] rounded-[4px] ${statusBadgeClass}`}
                                          >
                                            {statusLabel}
                                          </span>
                                        </td>
                                        <td
                                          className={`${cellPad} align-top text-[#475569] tabular-nums whitespace-nowrap`}
                                        >
                                          {dateStr}
                                        </td>
                                        {sheetDesign.showTimeSpent && (
                                          <td
                                            className={`${cellPad} align-top text-right font-semibold text-[#0F172A] tabular-nums whitespace-nowrap`}
                                          >
                                            {timeStr}
                                          </td>
                                        )}
                                      </tr>
                                    </Fragment>
                                  );
                                });
                              })()}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Trailing Revision Notes (only if no visual sheets & cover didn't show notes) */}
                      {isLastTextListPage && showTrailingNotesOnTextList && trailingNotesText && (
                        <div
                          className={`rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] shrink-0 ${
                            isCompactSheet
                              ? 'mt-[7px] px-[10px] py-[6px]'
                              : 'mt-[10px] px-[12px] py-[8px]'
                          }`}
                        >
                          <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#475569] mb-[3px]">
                            Revision Notes
                          </div>
                          <p className="text-[11.5px] text-[#1E293B] whitespace-pre-wrap break-words leading-[1.45]">
                            {trailingNotesText}
                          </p>
                        </div>
                      )}

                      {/* Print Footer */}
                      {showFooterRow && (
                        <div
                          className={`${
                            isCompactSheet ? 'mt-[7px] pt-[5px]' : 'mt-[10px] pt-[7px]'
                          } border-t border-[#CBD5E1] flex items-center justify-between gap-2 text-[11.5px] text-[#475569] shrink-0`}
                        >
                          <div>
                            {sheetDesign.showPreparedBy && (
                              <>
                                Prepared by{' '}
                                <strong className="text-[#0F172A] font-semibold">
                                  {preparedBy.trim() || 'Riyadh'}
                                </strong>
                              </>
                            )}
                          </div>
                          <div className="tabular-nums">{footerRightParts.join(' · ')}</div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            });
            })()}
          </div>
        )}
      </section>

      {captureTarget && (
        <ScreenCaptureModal
          open
          task={captureTarget.task}
          subTask={captureTarget.subTask}
          slot={captureTarget.slot}
          onClose={() => setCaptureTarget(null)}
          onSaved={() => setReloadNonce((n) => n + 1)}
        />
      )}
    </div>
  );
}
