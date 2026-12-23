import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowUpDown,
  BookOpen,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  Clock,
  Copy,
  DollarSign,
  Flag,
  Folder,
  FolderOpen,
  GripVertical,
  Info,
  Keyboard,
  Layers,
  List,
  Mail,
  MousePointer2,
  MousePointerClick,
  Pause,
  Pencil,
  PictureInPicture2,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Tag,
  Timer,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  getProjectTrackingLockReason,
  isProjectLockedForTracking,
} from '../lib/autoTrackerUtils';
import { getWeekBounds, projectMatchesClient } from '../lib/analytics';
import {
  formatCompactCount,
  formatCurrency,
  formatCursorDistance,
  formatDecimalHours,
  formatHoursMinutes,
  formatShortDate,
  formatTimeRange,
  formatTimerClock,
  getDeadlineMeta,
  toDateKey,
} from '../lib/formatters';
import {
  computeWeeklyCapProgress,
  getProjectStalenessInfo,
  resolveClientForProject,
} from '../lib/productivityUtils';
import {
  buildEarliestLoggedTimeByTaskMap,
  COMPLETED_TASK_SORT_OPTIONS,
  FOCUS_TASK_SORT_OPTIONS,
  loadCompletedTaskSort,
  loadCurrentTaskSort,
  saveCompletedTaskSort,
  saveCurrentTaskSort,
  sortCompletedTasks,
  sortCurrentTasks,
  sortSubTasks,
  type CompletedTaskSort,
  type CurrentTaskSort,
} from '../lib/taskSorting';
import {
  FIELD_LIMITS,
  PROJECT_PALETTE,
  type BillingType,
  type CheckInDraftRequest,
  type InspectableEntity,
  type Task,
  type TaskPriority,
  type TaskStatus,
  type TaskSubItem,
  type TimeEntry,
  type TimerMode,
} from '../types/models';
import { DotMatrixClock } from './DotMatrixClock';
import { PaginationBar } from './PaginationBar';
import { PRIORITY_META, PriorityFilterBar, PriorityFlagButton } from './PriorityFlag';
import { TaskRowCaptureThumbs } from './TaskCaptureControls';
import {
  EXPAND_SUBTASKS_EVENT,
  type ExpandSubTasksEventDetail,
  type TaskQuadMenuRequest,
} from './TaskQuadMenu';

const FOCUS_FOLDER_PAGE_SIZE = 20;
const FOCUS_TASK_GROUP_MODE_KEY = 'cadence:focus-task-group-mode';
const FOCUS_TASK_GROUP_BY_KEY = 'cadence:focus-task-group-by';

type ActiveTaskGroupStatus = Exclude<TaskStatus, 'done'>;
type FocusTaskGroupBy = 'none' | 'status' | 'priority' | 'logged_date' | 'billing' | 'project';

const FOCUS_TASK_GROUP_BY_OPTIONS: ReadonlyArray<{
  value: FocusTaskGroupBy;
  label: string;
  shortLabel: string;
}> = [
  { value: 'none', label: 'No Grouping (List)', shortLabel: 'List' },
  { value: 'status', label: 'Status', shortLabel: 'Status' },
  { value: 'priority', label: 'Priority', shortLabel: 'Priority' },
  { value: 'logged_date', label: 'Logged Date', shortLabel: 'Date' },
  { value: 'billing', label: 'Billing', shortLabel: 'Billing' },
  { value: 'project', label: 'Project', shortLabel: 'Project' },
];

const FOCUS_TASK_GROUPS: ReadonlyArray<{
  status: ActiveTaskGroupStatus;
  label: string;
  dotClass: string;
  headerBgClass: string;
  selectClass: string;
  emptyHint: string;
}> = [
  {
    status: 'in_progress',
    label: 'In Progress',
    dotClass: 'bg-sky-500 dark:bg-cadence-cyan',
    headerBgClass:
      'bg-sky-50/70 dark:bg-cadence-cyan/[0.06] border-sky-200/80 dark:border-cadence-cyan/20',
    selectClass:
      'bg-sky-500/10 dark:bg-cadence-cyan/10 text-sky-700 dark:text-cadence-cyan border-sky-500/30 dark:border-cadence-cyan/30 hover:border-sky-500/50 dark:hover:border-cadence-cyan/50',
    emptyHint: 'Drop a task here or start its timer to mark it In Progress.',
  },
  {
    status: 'review',
    label: 'In Review',
    dotClass: 'bg-amber-500 dark:bg-cadence-warning',
    headerBgClass:
      'bg-amber-50/70 dark:bg-cadence-warning/[0.07] border-amber-200/80 dark:border-cadence-warning/25',
    selectClass:
      'bg-amber-500/10 dark:bg-cadence-warning/10 text-amber-700 dark:text-cadence-warning border-amber-500/30 dark:border-cadence-warning/35 hover:border-amber-500/50 dark:hover:border-cadence-warning/55',
    emptyHint: 'Drop tasks waiting on review or feedback here.',
  },
  {
    status: 'todo',
    label: 'To Do',
    dotClass: 'bg-slate-400 dark:bg-cadence-muted',
    headerBgClass:
      'bg-slate-100/80 dark:bg-cadence-panel/90 border-slate-200/80 dark:border-cadence-border',
    selectClass:
      'bg-slate-100 dark:bg-cadence-panel text-slate-600 dark:text-cadence-muted border-slate-200/90 dark:border-cadence-border hover:border-slate-300 dark:hover:border-cadence-muted/60',
    emptyHint: 'Tasks queued to start next.',
  },
];

const GROUP_STYLE_MAP: Record<ActiveTaskGroupStatus, (typeof FOCUS_TASK_GROUPS)[number]> = {
  in_progress: FOCUS_TASK_GROUPS[0],
  review: FOCUS_TASK_GROUPS[1],
  todo: FOCUS_TASK_GROUPS[2],
};

function loadFocusTaskGroupBy(): FocusTaskGroupBy {
  try {
    const saved = window.localStorage.getItem(FOCUS_TASK_GROUP_BY_KEY);
    if (
      saved === 'none' ||
      saved === 'status' ||
      saved === 'priority' ||
      saved === 'logged_date' ||
      saved === 'billing' ||
      saved === 'project'
    ) {
      return saved;
    }
    const legacy = window.localStorage.getItem(FOCUS_TASK_GROUP_MODE_KEY);
    if (legacy === 'flat') return 'none';
    if (legacy === 'grouped') return 'status';
  } catch {
    // ignore storage errors
  }
  return 'status';
}

type TaskDateFilterPreset =
  | 'all'
  | 'today'
  | 'yesterday'
  | 'week'
  | 'month'
  | 'single'
  | 'custom';

type TaskBillableFilter = 'all' | 'billable' | 'non_billable';
type TaskLoggedHoursFilter = 'all' | 'yes' | 'no';
type TaskCustomizationTab =
  | 'date'
  | 'logged'
  | 'billing'
  | 'status'
  | 'priority'
  | 'grouping'
  | 'sorting';

function isoToLocalDateKey(value?: string): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return '';
  return toDateKey(parsed);
}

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

function formatLoggedDatesMeta(
  dateKeys?: string[]
): { label: string; tooltip: string } | null {
  if (!dateKeys || dateKeys.length === 0) return null;
  const formatted = dateKeys.map((dk) => formatShortDate(dk));
  const latest = formatted[0];
  const extraCount = formatted.length - 1;
  return {
    label: extraCount > 0 ? `${latest} +${extraCount}` : latest,
    tooltip:
      formatted.length === 1
        ? `Logged on ${latest}`
        : `Logged dates (${formatted.length}): ${formatted.join(', ')}`,
  };
}

interface FocusWorkspaceViewProps {
  selectedProjectId: string | 'all';
  selectedClientId?: string | null;
  onSelectProject: (projectId: string | 'all') => void;
  onOpenManualEntry: (entry?: TimeEntry | null) => void;
  onOpenPopoutOverlay: () => void;
  isPopoutOpen: boolean;
  onOpenWrapUp: () => void;
  onDraftCheckIn: (req: Omit<CheckInDraftRequest, 'nonce'>) => void;
  onInspectItem?: (item: InspectableEntity) => void;
  onOpenTaskQuadMenu?: (req: TaskQuadMenuRequest) => void;
  quickAddFocusNonce?: number;
}

const ESTIMATE_OPTIONS = [
  { label: '0h', minutes: 0 },
  { label: '0.5h', minutes: 30 },
  { label: '1h', minutes: 60 },
  { label: '2h', minutes: 120 },
  { label: '4h', minutes: 240 },
] as const;

const FOCUS_25_SECONDS = 25 * 60;

function incrementTrailingNumericToken(text: string): string | null {
  const regex = /(\d+)/g;
  let match: RegExpExecArray | null;
  let candidate: { index: number; raw: string } | null = null;

  while ((match = regex.exec(text)) !== null) {
    const raw = match[1];
    const start = match.index;
    const end = start + raw.length;
    const beforeChar = start > 0 ? text[start - 1] : '';
    const afterText = text.slice(end);
    const numVal = Number(raw);

    // Skip 4-digit years (e.g. 2025/2026), currency amounts ($50), and measurement/duration units (150mm, 30m, 50%)
    if (raw.length === 4 && numVal >= 1900 && numVal <= 2099) continue;
    if (/[$€£¥]/.test(beforeChar)) continue;
    if (
      /^(%|px|em|rem|mm|cm|m|km|ft|in|kg|lb|mb|gb|kb|hz|khz|mhz|ms|sec|min|hr|hrs|h)\b/i.test(
        afterText
      )
    ) {
      continue;
    }

    candidate = { index: start, raw };
  }

  if (!candidate) return null;
  const nextNum = Number(candidate.raw) + 1;
  const padded = String(nextNum).padStart(candidate.raw.length, '0');
  return `${text.slice(0, candidate.index)}${padded}${text.slice(candidate.index + candidate.raw.length)}`;
}

function buildAutoFilledSubTaskDraft(
  aboveTitle: string,
  aboveNumber?: string
): { title: string; number: string } {
  const cleanedTitle = aboveTitle.trim();
  const cleanedNumber = (aboveNumber || '').trim();

  const nextNumber = cleanedNumber
    ? incrementTrailingNumericToken(cleanedNumber) ?? cleanedNumber
    : '';
  const nextTitle = cleanedTitle
    ? incrementTrailingNumericToken(cleanedTitle) ?? cleanedTitle
    : '';

  return { title: nextTitle, number: nextNumber };
}

export function FocusWorkspaceView({
  selectedProjectId,
  selectedClientId = null,
  onSelectProject,
  onOpenManualEntry,
  onOpenPopoutOverlay,
  isPopoutOpen,
  onOpenWrapUp,
  onDraftCheckIn,
  onInspectItem,
  onOpenTaskQuadMenu,
  quickAddFocusNonce = 0,
}: FocusWorkspaceViewProps) {
  const {
    settings,
    clients,
    projects,
    tasks,
    timeEntries,
    activeTimer,
    elapsedSeconds,
    liveActivity,
    startTimer,
    pauseTimer,
    resumeTimer,
    toggleAutoPauseIdle,
    updateLiveTimer,
    stopAndSaveTimer,
    discardTimer,
    createProject,
    toggleClientArchived,
    toggleProjectStatus,
    toggleProjectCompleted,
    createTask,
    addSubTask,
    setTaskStatus,
    updateTaskPriority,
    setSubTaskStatus,
    updateSubTaskPriority,
    reorderTasks,
    reorderSubTasks,
    loadSampleWorkspace,
  } = useWorkspace();

  const todayKey = toDateKey(new Date());
  const [draftMode, setDraftMode] = useState<'stopwatch' | 'focus_25'>('stopwatch');
  const [activityTab, setActivityTab] = useState<'today' | 'recent'>('today');

  // Task composer state (presets + custom hours + status category + priority + billable toggle)
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskHours, setNewTaskHours] = useState('1');
  const [newTaskStatus, setNewTaskStatus] = useState<ActiveTaskGroupStatus>('todo');
  const [newTaskPriority, setNewTaskPriority] = useState<TaskPriority>('medium');
  const [newTaskBillable, setNewTaskBillable] = useState(true);
  const quickAddTaskInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!quickAddFocusNonce) return;
    const el = quickAddTaskInputRef.current;
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.focus();
  }, [quickAddFocusNonce]);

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

  // Filters when viewing "All Projects"
  const [allClientFilter, setAllClientFilter] = useState<string>('all');
  const [allProjectFilter, setAllProjectFilter] = useState<string>('all');
  const [newTaskProjectId, setNewTaskProjectId] = useState<string>('');
  const [completedFolderOpen, setCompletedFolderOpen] = useState(false);
  const [archivedFolderOpen, setArchivedFolderOpen] = useState(false);
  const [completedPage, setCompletedPage] = useState(1);
  const [archivedPage, setArchivedPage] = useState(1);
  const [taskCategoryFilter, setTaskCategoryFilter] = useState<'all' | TaskStatus>('all');
  const [taskPriorityFilter, setTaskPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [taskBillableFilter, setTaskBillableFilter] = useState<TaskBillableFilter>('all');
  const [taskLoggedHoursFilter, setTaskLoggedHoursFilter] = useState<TaskLoggedHoursFilter>('all');
  const [taskDatePreset, setTaskDatePreset] = useState<TaskDateFilterPreset>('all');
  const [taskSingleDate, setTaskSingleDate] = useState<string>(todayKey);
  const [taskDateFrom, setTaskDateFrom] = useState<string>(todayKey);
  const [taskDateTo, setTaskDateTo] = useState<string>(todayKey);
  const [taskCustomizationTab, setTaskCustomizationTab] = useState<TaskCustomizationTab | null>(
    'date'
  );
  const [focusGroupBy, setFocusGroupBy] = useState<FocusTaskGroupBy>(() =>
    loadFocusTaskGroupBy()
  );
  const [collapsedGroups, setCollapsedGroups] = useState<Record<ActiveTaskGroupStatus, boolean>>({
    in_progress: false,
    review: false,
    todo: false,
  });
  const [collapsedDynamicGroups, setCollapsedDynamicGroups] = useState<Record<string, boolean>>({});
  const [dragOverGroupStatus, setDragOverGroupStatus] = useState<ActiveTaskGroupStatus | null>(
    null
  );
  const [currentTaskSort, setCurrentTaskSort] = useState<CurrentTaskSort>(() => {
    const saved = loadCurrentTaskSort();
    return FOCUS_TASK_SORT_OPTIONS.some((opt) => opt.value === saved) ? saved : 'manual';
  });
  const [completedTaskSort, setCompletedTaskSort] = useState<CompletedTaskSort>(() =>
    loadCompletedTaskSort()
  );

  // Sub-tasks expand state (closed by default when sub-tasks exist) & sibling drag-and-drop state
  const [expandedSubTaskIds, setExpandedSubTaskIds] = useState<Record<string, boolean>>({});
  const [draggedSubTask, setDraggedSubTask] = useState<{
    taskId: string;
    subTaskId: string;
  } | null>(null);
  const draggedSubTaskRef = useRef<{ taskId: string; subTaskId: string } | null>(null);
  const [subTaskDropTarget, setSubTaskDropTarget] = useState<{
    taskId: string;
    subTaskId: string;
    position: 'before' | 'after';
  } | null>(null);
  const subTaskDropTargetRef = useRef<{
    taskId: string;
    subTaskId: string;
    position: 'before' | 'after';
  } | null>(null);

  const updateSubTaskDropTarget = (
    next: { taskId: string; subTaskId: string; position: 'before' | 'after' } | null
  ) => {
    subTaskDropTargetRef.current = next;
    setSubTaskDropTarget((prev) =>
      prev?.taskId === next?.taskId &&
      prev?.subTaskId === next?.subTaskId &&
      prev?.position === next?.position
        ? prev
        : next
    );
  };

  const clearSubTaskDragState = () => {
    draggedSubTaskRef.current = null;
    subTaskDropTargetRef.current = null;
    setDraggedSubTask(null);
    setSubTaskDropTarget(null);
  };

  // Persistent per-task inline new sub-task drafts (always shown beneath sub-tasks once ≥1 exists)
  const [inlineSubTaskDrafts, setInlineSubTaskDrafts] = useState<
    Record<string, { title: string; number: string; billable: boolean }>
  >({});
  const [activeInlineSubTaskId, setActiveInlineSubTaskId] = useState<string | null>(null);
  const [inlineSubTaskSavingTaskId, setInlineSubTaskSavingTaskId] = useState<string | null>(null);
  const [inlineSubTaskScrollTarget, setInlineSubTaskScrollTarget] = useState<{
    taskId: string;
    nonce: number;
  } | null>(null);
  const inlineSubTaskInputRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const [selectedRowKeys, setSelectedRowKeys] = useState<Set<string>>(() => new Set());
  const [selectionAnchorKey, setSelectionAnchorKey] = useState<string | null>(null);
  const [copiedSelectionNotice, setCopiedSelectionNotice] = useState(false);

  useEffect(() => {
    setSelectedRowKeys(new Set());
    setSelectionAnchorKey(null);
  }, [selectedProjectId]);

  useEffect(() => {
    if (selectedRowKeys.size === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      setSelectedRowKeys(new Set());
      setSelectionAnchorKey(null);
    };
    const onMouseDownOutside = (e: MouseEvent) => {
      if (e.button === 2) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(
          '[data-selectable-row="true"], [data-selection-toolbar="true"], [role="menu"], [data-cad-clipboard-menu="true"], [role="dialog"]'
        )
      ) {
        return;
      }
      if (document.querySelector('[role="menu"], [role="dialog"]')) {
        return;
      }
      setSelectedRowKeys(new Set());
      setSelectionAnchorKey(null);
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDownOutside);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDownOutside);
    };
  }, [selectedRowKeys.size]);

  const toggleSubTaskExpanded = (taskId: string) => {
    setExpandedSubTaskIds((prev) => {
      const nextExpanded = !prev[taskId];
      if (!nextExpanded) {
        setActiveInlineSubTaskId((cur) => (cur === taskId ? null : cur));
      }
      return { ...prev, [taskId]: nextExpanded };
    });
  };

  useEffect(() => {
    const onExpandSubTasks = (e: Event) => {
      const detail = (e as CustomEvent<ExpandSubTasksEventDetail>).detail;
      const taskId = detail?.taskId;
      if (!taskId) return;
      setExpandedSubTaskIds((prev) => (prev[taskId] ? prev : { ...prev, [taskId]: true }));
      if (detail.openInlineComposer) {
        // Clear any stale custom draft so the inline suggestion auto-fills cleanly in its grayed-out state
        setInlineSubTaskDrafts((prev) => {
          if (!(taskId in prev)) return prev;
          const next = { ...prev };
          delete next[taskId];
          return next;
        });
        setActiveInlineSubTaskId((cur) => (cur === taskId ? null : cur));
        setInlineSubTaskScrollTarget({ taskId, nonce: Date.now() });
      }
    };
    window.addEventListener(EXPAND_SUBTASKS_EVENT, onExpandSubTasks);
    return () => window.removeEventListener(EXPAND_SUBTASKS_EVENT, onExpandSubTasks);
  }, []);

  useEffect(() => {
    if (!inlineSubTaskScrollTarget) return;
    const targetId = inlineSubTaskScrollTarget.taskId;
    const rafId = window.requestAnimationFrame(() => {
      const input = inlineSubTaskInputRefs.current.get(targetId);
      if (!input) return;
      input.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [inlineSubTaskScrollTarget]);

  const handleInlineSubTaskSubmit = async (
    e: React.FormEvent,
    taskId: string,
    draft: { title: string; number: string; billable: boolean }
  ) => {
    e.preventDefault();
    if (inlineSubTaskSavingTaskId === taskId) return;
    const trimmedTitle = draft.title.trim();
    if (!trimmedTitle) return;
    const cleanedNumber = draft.number.trim() || undefined;
    setInlineSubTaskSavingTaskId(taskId);
    try {
      await addSubTask(taskId, trimmedTitle, cleanedNumber, { billable: draft.billable });
      // Reset custom draft & active state so the next auto-filled suggestion rests grayed out until clicked
      setInlineSubTaskDrafts((prev) => {
        if (!(taskId in prev)) return prev;
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
      setActiveInlineSubTaskId(null);
      inlineSubTaskInputRefs.current.get(taskId)?.blur();
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      setInlineSubTaskScrollTarget({ taskId, nonce: Date.now() });
    } finally {
      setInlineSubTaskSavingTaskId(null);
    }
  };

  // Active date filter bounds (null when "All Dates")
  const taskDateBounds = useMemo<{ startKey: string; endKey: string } | null>(() => {
    if (taskDatePreset === 'all') return null;
    if (taskDatePreset === 'today') {
      return { startKey: todayKey, endKey: todayKey };
    }
    if (taskDatePreset === 'yesterday') {
      const yKey = shiftDateKey(todayKey, -1);
      return { startKey: yKey, endKey: yKey };
    }
    if (taskDatePreset === 'week') {
      return getWeekBounds(new Date(), settings.workweekStart ?? 'monday');
    }
    if (taskDatePreset === 'month') {
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      return { startKey: toDateKey(start), endKey: toDateKey(end) };
    }
    if (taskDatePreset === 'single') {
      const target = taskSingleDate || todayKey;
      return { startKey: target, endKey: target };
    }
    const rawStart = taskDateFrom || '0000-01-01';
    const rawEnd = taskDateTo || '9999-12-31';
    if (rawStart > rawEnd) {
      return { startKey: rawEnd, endKey: rawStart };
    }
    return { startKey: rawStart, endKey: rawEnd };
  }, [taskDatePreset, todayKey, settings.workweekStart, taskSingleDate, taskDateFrom, taskDateTo]);

  // Lookup effective billability per sub-task (`${taskId}:${subTaskId}` -> sub.billable ?? task.billable)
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

  // An entry/timer is effectively billable only if both the entry AND its sub-task (if any) are billable
  const isEntryEffectivelyBillable = useCallback(
    (entry: { taskId?: string; subTaskId?: string; billable: boolean }): boolean => {
      if (entry.billable === false) return false;
      if (entry.taskId && entry.subTaskId) {
        const subBillable = subTaskBillableMap.get(`${entry.taskId}:${entry.subTaskId}`);
        if (subBillable === false) return false;
      }
      return true;
    },
    [subTaskBillableMap]
  );

  const matchesEntryBillableFilter = useCallback(
    (entry: { taskId?: string; subTaskId?: string; billable: boolean }): boolean => {
      if (taskBillableFilter === 'all') return true;
      const effectiveBillable = isEntryEffectivelyBillable(entry);
      return taskBillableFilter === 'billable' ? effectiveBillable : !effectiveBillable;
    },
    [taskBillableFilter, isEntryEffectivelyBillable]
  );

  // Per-task billable vs non-billable logged seconds (used for accurate Billing filter counts/matching)
  const { taskBillableSecondsMap, taskNonBillableSecondsMap } = useMemo(() => {
    const billableMap = new Map<string, number>();
    const nonBillableMap = new Map<string, number>();
    const matchesBounds = (dateKey?: string) =>
      !taskDateBounds ||
      (Boolean(dateKey) &&
        dateKey! >= taskDateBounds.startKey &&
        dateKey! <= taskDateBounds.endKey);
    const addEntry = (
      entry: { taskId?: string; subTaskId?: string; billable: boolean },
      seconds: number
    ) => {
      if (!entry.taskId || seconds <= 0) return;
      const target = isEntryEffectivelyBillable(entry) ? billableMap : nonBillableMap;
      target.set(entry.taskId, (target.get(entry.taskId) ?? 0) + seconds);
    };
    for (const entry of timeEntries) {
      if (entry.archived || !entry.taskId) continue;
      if (!matchesBounds(entry.dateKey)) continue;
      addEntry(entry, entry.durationSeconds);
    }
    if (activeTimer?.taskId && elapsedSeconds > 0 && matchesBounds(todayKey)) {
      addEntry(activeTimer, elapsedSeconds);
    }
    return {
      taskBillableSecondsMap: billableMap,
      taskNonBillableSecondsMap: nonBillableMap,
    };
  }, [timeEntries, activeTimer, elapsedSeconds, taskDateBounds, todayKey, isEntryEffectivelyBillable]);

  // Single-pass breakdown per parent task: each log/live timer counts ONCE as either direct parent OR sub-task (never duplicated)
  const taskTimeBreakdownMap = useMemo(() => {
    const map = new Map<
      string,
      { directSeconds: number; subTaskSeconds: number; totalSeconds: number }
    >();
    const addSeconds = (taskId: string, seconds: number, isSub: boolean) => {
      if (!taskId || seconds <= 0) return;
      const cur = map.get(taskId) ?? { directSeconds: 0, subTaskSeconds: 0, totalSeconds: 0 };
      if (isSub) {
        cur.subTaskSeconds += seconds;
      } else {
        cur.directSeconds += seconds;
      }
      cur.totalSeconds = cur.directSeconds + cur.subTaskSeconds;
      map.set(taskId, cur);
    };
    const matchesBounds = (dateKey?: string) =>
      !taskDateBounds ||
      (Boolean(dateKey) &&
        dateKey! >= taskDateBounds.startKey &&
        dateKey! <= taskDateBounds.endKey);
    for (const entry of timeEntries) {
      if (entry.archived || !entry.taskId) continue;
      if (!matchesBounds(entry.dateKey)) continue;
      if (!matchesEntryBillableFilter(entry)) continue;
      addSeconds(entry.taskId, entry.durationSeconds, Boolean(entry.subTaskId));
    }
    if (
      activeTimer?.taskId &&
      elapsedSeconds > 0 &&
      matchesBounds(todayKey) &&
      matchesEntryBillableFilter(activeTimer)
    ) {
      addSeconds(activeTimer.taskId, elapsedSeconds, Boolean(activeTimer.subTaskId));
    }
    return map;
  }, [timeEntries, activeTimer, elapsedSeconds, taskDateBounds, todayKey, matchesEntryBillableFilter]);

  const subTaskRecordedMap = useMemo(() => {
    const map = new Map<string, number>();
    const matchesBounds = (dateKey?: string) =>
      !taskDateBounds ||
      (Boolean(dateKey) &&
        dateKey! >= taskDateBounds.startKey &&
        dateKey! <= taskDateBounds.endKey);
    for (const entry of timeEntries) {
      if (entry.archived || !entry.taskId || !entry.subTaskId) continue;
      if (!matchesBounds(entry.dateKey)) continue;
      if (!matchesEntryBillableFilter(entry)) continue;
      const key = `${entry.taskId}:${entry.subTaskId}`;
      map.set(key, (map.get(key) || 0) + entry.durationSeconds);
    }
    if (
      activeTimer?.taskId &&
      activeTimer.subTaskId &&
      matchesBounds(todayKey) &&
      matchesEntryBillableFilter(activeTimer)
    ) {
      const key = `${activeTimer.taskId}:${activeTimer.subTaskId}`;
      map.set(key, (map.get(key) || 0) + elapsedSeconds);
    }
    return map;
  }, [timeEntries, activeTimer, elapsedSeconds, taskDateBounds, todayKey, matchesEntryBillableFilter]);

  // Unique logged time-entry dates (newest first) per Task and per Sub-task, respecting active date & billing filters
  const { taskLoggedDatesMap, subTaskLoggedDatesMap } = useMemo(() => {
    const taskSetMap = new Map<string, Set<string>>();
    const subSetMap = new Map<string, Set<string>>();
    const matchesBounds = (dateKey?: string) =>
      !taskDateBounds ||
      (Boolean(dateKey) &&
        dateKey! >= taskDateBounds.startKey &&
        dateKey! <= taskDateBounds.endKey);

    const recordDate = (target: Map<string, Set<string>>, key: string, dateKey?: string) => {
      if (!key || !dateKey) return;
      let set = target.get(key);
      if (!set) {
        set = new Set<string>();
        target.set(key, set);
      }
      set.add(dateKey);
    };

    for (const entry of timeEntries) {
      if (entry.archived || !entry.taskId || !entry.dateKey) continue;
      if (!matchesBounds(entry.dateKey)) continue;
      if (!matchesEntryBillableFilter(entry)) continue;
      recordDate(taskSetMap, entry.taskId, entry.dateKey);
      if (entry.subTaskId) {
        recordDate(subSetMap, `${entry.taskId}:${entry.subTaskId}`, entry.dateKey);
      }
    }

    if (activeTimer?.taskId && matchesBounds(todayKey) && matchesEntryBillableFilter(activeTimer)) {
      recordDate(taskSetMap, activeTimer.taskId, todayKey);
      if (activeTimer.subTaskId) {
        recordDate(subSetMap, `${activeTimer.taskId}:${activeTimer.subTaskId}`, todayKey);
      }
    }

    const toSortedMap = (source: Map<string, Set<string>>) => {
      const out = new Map<string, string[]>();
      for (const [key, set] of source.entries()) {
        out.set(
          key,
          Array.from(set).sort((a, b) => b.localeCompare(a))
        );
      }
      return out;
    };

    return {
      taskLoggedDatesMap: toSortedMap(taskSetMap),
      subTaskLoggedDatesMap: toSortedMap(subSetMap),
    };
  }, [
    timeEntries,
    activeTimer,
    taskDateBounds,
    todayKey,
    matchesEntryBillableFilter,
  ]);

  const handleDropSubTask = async (
    task: Task,
    targetSubTaskId: string,
    position: 'before' | 'after',
    explicitDragging?: { taskId: string; subTaskId: string } | null
  ) => {
    const dragging = explicitDragging ?? draggedSubTaskRef.current ?? draggedSubTask;
    clearSubTaskDragState();
    if (!dragging || dragging.taskId !== task.id || dragging.subTaskId === targetSubTaskId) {
      return;
    }
    const sorted = sortSubTasks(
      task.subTasks ?? [],
      task.subTaskSortMode ?? 'manual',
      subTaskRecordedMap,
      task.id
    );
    const ids = sorted.map((s) => s.id);
    const fromIdx = ids.indexOf(dragging.subTaskId);
    if (fromIdx === -1 || !ids.includes(targetSubTaskId)) return;
    const nextIds = [...ids];
    nextIds.splice(fromIdx, 1);
    const targetIdx = nextIds.indexOf(targetSubTaskId);
    const insertAt = position === 'before' ? targetIdx : targetIdx + 1;
    nextIds.splice(insertAt, 0, dragging.subTaskId);
    const hasMissingOrder = sorted.some((s) => typeof s.sortOrder !== 'number');
    if (
      !hasMissingOrder &&
      nextIds.every((id, idx) => id === ids[idx]) &&
      (task.subTaskSortMode ?? 'manual') === 'manual'
    ) {
      return;
    }
    await reorderSubTasks(task.id, nextIds);
  };

  const resolveNearestSubTaskDropTarget = (
    container: HTMLElement,
    clientY: number,
    taskId: string,
    sourceSubTaskId: string
  ): { taskId: string; subTaskId: string; position: 'before' | 'after' } | null => {
    const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-subtask-row-id]'));
    let best: { id: string; position: 'before' | 'after'; dist: number } | null = null;
    for (const row of rows) {
      const id = row.dataset.subtaskRowId;
      if (!id || id === sourceSubTaskId) continue;
      const rect = row.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      const dist = Math.abs(clientY - midY);
      if (!best || dist < best.dist) {
        best = { id, position: clientY < midY ? 'before' : 'after', dist };
      }
    }
    return best ? { taskId, subTaskId: best.id, position: best.position } : null;
  };

  const renderRowQuickActions = ({
    task,
    subTask,
    compact = false,
    allowStartFocus = true,
  }: {
    task: Task;
    subTask?: TaskSubItem;
    compact?: boolean;
    allowStartFocus?: boolean;
  }) => {
    const isTimerOnRow = subTask
      ? activeTimer?.taskId === task.id && activeTimer?.subTaskId === subTask.id
      : activeTimer?.taskId === task.id && !activeTimer?.subTaskId;
    const isRowRunning = Boolean(isTimerOnRow && activeTimer && !activeTimer.isPaused);
    const isRowPaused = Boolean(isTimerOnRow && activeTimer && activeTimer.isPaused);
    const rowProject = projects.find((p) => p.id === task.projectId);
    const rowLockReason = getProjectTrackingLockReason(rowProject, clients);
    const timerBlocked = !isTimerOnRow && Boolean(rowLockReason);
    const rowBillable = subTask
      ? (subTask.billable ?? task.billable) !== false
      : task.billable !== false;
    const hasRowCaptures = Boolean(
      subTask
        ? subTask.beforeImagePath || subTask.afterImagePath
        : task.beforeImagePath || task.afterImagePath
    );
    const showFocusControl = isRowRunning || isRowPaused || allowStartFocus;
    const btnSizeClass = compact ? 'w-6 h-6' : 'w-6.5 h-6.5';
    const iconSizeClass = compact ? 'w-3 h-3' : 'w-3.5 h-3.5';
    const groupVisibilityClass =
      isRowRunning || isRowPaused
        ? 'opacity-100'
        : compact
          ? 'opacity-75 group-hover/sub:opacity-100 focus-within:opacity-100'
          : 'opacity-75 group-hover:opacity-100 focus-within:opacity-100';

    return (
      <div
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className={`inline-flex items-center gap-1 shrink-0 transition-opacity ${groupVisibilityClass}`}
      >
        {showFocusControl && (
          <>
            {isRowRunning ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void pauseTimer();
                }}
                title="Pause Focus Timer"
                aria-label={`Pause focus timer for ${subTask ? subTask.title : task.title}`}
                className={`${btnSizeClass} inline-flex items-center justify-center rounded-[4px] border border-amber-400/75 dark:border-[#F5B942]/75 bg-amber-500/15 dark:bg-[#F5B942]/18 text-amber-600 dark:text-[#F5B942] hover:bg-amber-500/25 dark:hover:bg-[#F5B942]/30 transition-colors shrink-0`}
              >
                <Pause className={`${iconSizeClass} fill-current`} />
              </button>
            ) : isRowPaused ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void resumeTimer();
                }}
                title="Resume Focus Timer"
                aria-label={`Resume focus timer for ${subTask ? subTask.title : task.title}`}
                className={`${btnSizeClass} inline-flex items-center justify-center rounded-[4px] border border-emerald-500/70 dark:border-[#34D399]/70 bg-emerald-500/15 dark:bg-[#34D399]/18 text-emerald-600 dark:text-[#34D399] hover:bg-emerald-500/25 dark:hover:bg-[#34D399]/30 transition-colors shrink-0`}
              >
                <Play className={`${iconSizeClass} fill-current`} />
              </button>
            ) : (
              <button
                type="button"
                disabled={timerBlocked}
                onClick={(e) => {
                  e.stopPropagation();
                  if (timerBlocked) return;
                  void startTimer({
                    projectId: task.projectId,
                    taskId: task.id,
                    subTaskId: subTask?.id,
                    description: subTask ? `${task.title} › ${subTask.title}` : task.title,
                    workType: 'deep_work',
                    billable: rowBillable,
                    mode: 'stopwatch',
                  });
                }}
                title={rowLockReason || 'Start Focus Timer'}
                aria-label={`Start focus timer for ${subTask ? subTask.title : task.title}`}
                className={`${btnSizeClass} inline-flex items-center justify-center rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-white/80 dark:bg-[#0B0F14]/75 text-slate-500 dark:text-[#8CA3BA] hover:text-sky-600 dark:hover:text-[#42D5F5] hover:border-sky-400/75 dark:hover:border-[#42D5F5]/65 hover:bg-sky-50 dark:hover:bg-[#42D5F5]/14 disabled:opacity-35 disabled:cursor-not-allowed transition-colors shrink-0`}
              >
                <Play className={iconSizeClass} />
              </button>
            )}

            {(isRowRunning || isRowPaused) && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void stopAndSaveTimer();
                }}
                title="Stop & Save Focus Timer"
                aria-label={`Stop and save focus timer for ${subTask ? subTask.title : task.title}`}
                className={`${btnSizeClass} inline-flex items-center justify-center rounded-[4px] border border-red-400/65 dark:border-[#EF4444]/65 bg-red-500/12 dark:bg-[#EF4444]/16 text-red-600 dark:text-[#FCA5A5] hover:bg-red-500/25 dark:hover:bg-[#EF4444]/30 hover:text-red-700 dark:hover:text-white transition-colors shrink-0`}
              >
                <Square className={`${compact ? 'w-2.5 h-2.5' : 'w-3 h-3'} fill-current`} />
              </button>
            )}
          </>
        )}

        {onOpenTaskQuadMenu && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenTaskQuadMenu({
                  x: e.clientX,
                  y: e.clientY,
                  taskId: task.id,
                  subTaskId: subTask?.id,
                  directModal: 'edit',
                });
              }}
              title={subTask ? 'Edit Sub-task / Notes' : 'Edit Task / Notes'}
              aria-label={subTask ? `Edit ${subTask.title} and notes` : `Edit ${task.title} and notes`}
              className={`${btnSizeClass} inline-flex items-center justify-center rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-white/80 dark:bg-[#0B0F14]/75 text-slate-500 dark:text-[#8CA3BA] hover:text-sky-600 dark:hover:text-[#42D5F5] hover:border-sky-400/75 dark:hover:border-[#42D5F5]/65 hover:bg-sky-50 dark:hover:bg-[#42D5F5]/14 transition-colors shrink-0`}
            >
              <Pencil className={iconSizeClass} />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenTaskQuadMenu({
                  x: e.clientX,
                  y: e.clientY,
                  taskId: task.id,
                  subTaskId: subTask?.id,
                  directModal: 'inspectCaptures',
                });
              }}
              title={hasRowCaptures ? 'View / Edit Captures' : 'Captures (Before / After)'}
              aria-label={`Captures for ${subTask ? subTask.title : task.title}`}
              className={`${btnSizeClass} inline-flex items-center justify-center rounded-[4px] border transition-colors shrink-0 ${
                hasRowCaptures
                  ? 'border-emerald-500/45 dark:border-[#34D399]/50 bg-emerald-500/10 dark:bg-[#34D399]/12 text-emerald-600 dark:text-[#34D399] hover:border-emerald-500 dark:hover:border-[#34D399] hover:bg-emerald-500/20'
                  : 'border-slate-200/90 dark:border-[#293746] bg-white/80 dark:bg-[#0B0F14]/75 text-slate-500 dark:text-[#8CA3BA] hover:text-emerald-600 dark:hover:text-[#34D399] hover:border-emerald-400/75 dark:hover:border-[#34D399]/65 hover:bg-emerald-50 dark:hover:bg-[#34D399]/14'
              }`}
            >
              <Camera className={iconSizeClass} />
            </button>
          </>
        )}
      </div>
    );
  };

  const getVisibleSubTasksForTask = (task: Task): TaskSubItem[] => {
    const rawSubs = task.subTasks ?? [];
    if (taskBillableFilter === 'all') return rawSubs;
    if (taskBillableFilter === 'billable') {
      return rawSubs.filter((sub) => {
        const effectiveSubBillable = (sub.billable ?? task.billable) !== false;
        if (effectiveSubBillable) return true;
        return (subTaskRecordedMap.get(`${task.id}:${sub.id}`) ?? 0) > 0;
      });
    }
    return rawSubs.filter((sub) => {
      const effectiveSubBillable = (sub.billable ?? task.billable) !== false;
      if (!effectiveSubBillable) return true;
      return (subTaskRecordedMap.get(`${task.id}:${sub.id}`) ?? 0) > 0;
    });
  };

  const renderSubTaskList = (task: Task, parentSerialNumber: number) => {
    const rawSubs = getVisibleSubTasksForTask(task);
    const hasAnySubTasks = (task.subTasks?.length ?? 0) > 0;
    if ((rawSubs.length === 0 && !hasAnySubTasks) || !expandedSubTaskIds[task.id]) return null;

    const sortedSubs = sortSubTasks(
      rawSubs,
      task.subTaskSortMode ?? 'manual',
      subTaskRecordedMap,
      task.id
    );
    const allSortedSubs =
      rawSubs.length === (task.subTasks?.length ?? 0)
        ? sortedSubs
        : sortSubTasks(
            task.subTasks ?? [],
            task.subTaskSortMode ?? 'manual',
            subTaskRecordedMap,
            task.id
          );
    const canDragSub = sortedSubs.length > 1;
    const parentPrefix = String(parentSerialNumber).padStart(2, '0');
    const aboveSub =
      sortedSubs[sortedSubs.length - 1] ?? allSortedSubs[allSortedSubs.length - 1];
    const autoSuggested = aboveSub
      ? buildAutoFilledSubTaskDraft(aboveSub.title, aboveSub.issueNumber)
      : { title: '', number: '' };
    const defaultInlineBillable = aboveSub
      ? (aboveSub.billable ?? task.billable) !== false
      : task.billable !== false;
    const hasCustomInlineDraft = task.id in inlineSubTaskDrafts;
    const isInlineSuggestionEngaged = activeInlineSubTaskId === task.id || hasCustomInlineDraft;
    const activeInlineDraft = inlineSubTaskDrafts[task.id] ?? {
      title: autoSuggested.title,
      number: autoSuggested.number,
      billable: defaultInlineBillable,
    };
    const isSavingInlineForTask = inlineSubTaskSavingTaskId === task.id;

    return (
      <div
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          const dragging = draggedSubTaskRef.current ?? draggedSubTask;
          if (!canDragSub || !dragging || dragging.taskId !== task.id) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'move';
          const nearest = resolveNearestSubTaskDropTarget(
            e.currentTarget,
            e.clientY,
            task.id,
            dragging.subTaskId
          );
          if (nearest) updateSubTaskDropTarget(nearest);
        }}
        onDrop={(e) => {
          const dragging = draggedSubTaskRef.current ?? draggedSubTask;
          if (!canDragSub || !dragging || dragging.taskId !== task.id) return;
          e.preventDefault();
          e.stopPropagation();
          const target =
            resolveNearestSubTaskDropTarget(
              e.currentTarget,
              e.clientY,
              task.id,
              dragging.subTaskId
            ) ?? subTaskDropTargetRef.current;
          if (target && target.taskId === task.id) {
            void handleDropSubTask(task, target.subTaskId, target.position, dragging);
          } else {
            clearSubTaskDragState();
          }
        }}
        className="mt-1.5 ml-4 pl-3 border-l border-slate-200/90 dark:border-[#293746] space-y-1"
      >
        {sortedSubs.map((sub, subIdx) => {
          const subNumberLabel = sub.issueNumber?.trim() || `${parentPrefix}.${subIdx + 1}`;
          const subStatus: TaskStatus = sub.status ?? (sub.completed ? 'done' : 'todo');
          const isSubDone = subStatus === 'done';
          const isSubRunning =
            activeTimer?.taskId === task.id &&
            activeTimer.subTaskId === sub.id &&
            !activeTimer.isPaused;
          const isSubPaused =
            activeTimer?.taskId === task.id &&
            activeTimer.subTaskId === sub.id &&
            activeTimer.isPaused;
          const subRecordedSecs = subTaskRecordedMap.get(`${task.id}:${sub.id}`) || 0;
          const subLoggedDatesMeta = formatLoggedDatesMeta(
            subTaskLoggedDatesMap.get(`${task.id}:${sub.id}`)
          );
          const isDraggingSub =
            draggedSubTask?.taskId === task.id && draggedSubTask?.subTaskId === sub.id;
          const subDropPos =
            subTaskDropTarget?.taskId === task.id && subTaskDropTarget?.subTaskId === sub.id
              ? subTaskDropTarget.position
              : null;

          const subStatusSurfaceClass =
            subStatus === 'in_progress'
              ? 'bg-sky-50/75 dark:bg-[#42D5F5]/[0.08] border-sky-200/85 dark:border-[#42D5F5]/28 hover:border-sky-300 dark:hover:border-[#42D5F5]/55'
              : subStatus === 'review'
                ? 'bg-amber-50/75 dark:bg-[#F5B942]/[0.08] border-amber-200/85 dark:border-[#F5B942]/30 hover:border-amber-300 dark:hover:border-[#F5B942]/55'
                : subStatus === 'done'
                  ? 'bg-emerald-50/70 dark:bg-[#34D399]/[0.08] border-emerald-200/85 dark:border-[#34D399]/30 hover:border-emerald-300 dark:hover:border-[#34D399]/55'
                  : 'bg-[#F6F8FB] dark:bg-[#151E28] border-slate-200/90 dark:border-[#293746] hover:border-slate-300 dark:hover:border-[#42D5F5]/40';

          const subSelectionKey = `sub:${task.id}:${sub.id}`;
          const isSubSelected = selectedRowKeys.has(subSelectionKey);

          return (
            <div
              key={sub.id}
              data-subtask-row-id={sub.id}
              data-selectable-row="true"
              aria-selected={isSubSelected}
              draggable={canDragSub}
              onDragStart={(e) => {
                if (!canDragSub) return;
                const dragTarget = e.target as HTMLElement | null;
                if (
                  dragTarget?.closest(
                    'input, textarea, select, [contenteditable="true"], [data-no-row-drag="true"]'
                  )
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  return;
                }
                e.stopPropagation();
                const payload = { taskId: task.id, subTaskId: sub.id };
                draggedSubTaskRef.current = payload;
                updateSubTaskDropTarget(null);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', `sub:${task.id}:${sub.id}`);
                requestAnimationFrame(() => {
                  if (
                    draggedSubTaskRef.current?.taskId === task.id &&
                    draggedSubTaskRef.current?.subTaskId === sub.id
                  ) {
                    setDraggedSubTask(payload);
                  }
                });
              }}
              onDragOver={(e) => {
                const dragging = draggedSubTaskRef.current ?? draggedSubTask;
                if (!canDragSub || !dragging || dragging.taskId !== task.id) {
                  return;
                }
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'move';
                if (dragging.subTaskId === sub.id) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const position: 'before' | 'after' =
                  e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                updateSubTaskDropTarget({ taskId: task.id, subTaskId: sub.id, position });
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  if (
                    subTaskDropTargetRef.current?.taskId === task.id &&
                    subTaskDropTargetRef.current?.subTaskId === sub.id
                  ) {
                    updateSubTaskDropTarget(null);
                  }
                }
              }}
              onDrop={(e) => {
                const dragging = draggedSubTaskRef.current ?? draggedSubTask;
                if (!canDragSub || !dragging || dragging.taskId !== task.id) return;
                e.preventDefault();
                e.stopPropagation();
                if (dragging.subTaskId === sub.id) {
                  clearSubTaskDragState();
                  return;
                }
                const rect = e.currentTarget.getBoundingClientRect();
                const position: 'before' | 'after' =
                  e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                void handleDropSubTask(task, sub.id, position, dragging);
              }}
              onDragEnd={(e) => {
                e.stopPropagation();
                clearSubTaskDragState();
              }}
              onClick={(e) => {
                e.stopPropagation();
                handleSelectRow(subSelectionKey, e);
              }}
              onContextMenu={(e) => {
                if (!onOpenTaskQuadMenu) return;
                const targetEl = e.target as HTMLElement | null;
                if (targetEl?.closest('input, textarea, select, [contenteditable="true"]')) {
                  return;
                }
                e.preventDefault();
                e.stopPropagation();
                const selectionText = window.getSelection()?.toString().trim() || undefined;
                const isMulti = isSubSelected && selectedRowKeys.size > 1;
                const copyLines = isMulti ? getSelectedCopyLines() : undefined;
                const selectedTargets = isMulti ? getSelectedTargets() : undefined;
                onOpenTaskQuadMenu({
                  x: e.clientX,
                  y: e.clientY,
                  taskId: task.id,
                  subTaskId: sub.id,
                  selectedCopyLines: copyLines,
                  selectedTargets,
                  selectionText,
                });
              }}
              title={
                canDragSub
                  ? 'Click to select · Ctrl/Shift-click for multi-select · Right-click for options'
                  : 'Click to select · Ctrl/Shift-click for multi-select · Right-click for options'
              }
              className={`relative group/sub flex items-center gap-2.5 pl-2.5 pr-2 py-1.5 rounded-[4px] border transition-colors cursor-default ${
                isDraggingSub ? 'opacity-40' : sub.archived ? 'opacity-65' : ''
              } ${
                isSubSelected
                  ? 'ring-1 ring-sky-500/85 dark:ring-[#42D5F5]/85 border-sky-400 dark:border-[#42D5F5]/80 bg-sky-50/95 dark:bg-[#42D5F5]/[0.14]'
                  : isSubRunning
                    ? 'bg-sky-50/85 dark:bg-[#42D5F5]/[0.12] border-sky-300/90 dark:border-[#42D5F5]/55 border-l-[2.5px] border-l-sky-500 dark:border-l-[#42D5F5] shadow-[inset_3px_0_12px_-4px_rgba(66,213,245,0.65)]'
                    : isSubPaused
                      ? 'bg-amber-50/75 dark:bg-[#F5B942]/[0.10] border-amber-300/85 dark:border-[#F5B942]/50 border-l-[2.5px] border-l-amber-500 dark:border-l-[#F5B942]'
                      : subStatusSurfaceClass
              }`}
            >
              {subDropPos === 'before' && (
                <div
                  className="pointer-events-none absolute -top-0.5 left-1.5 right-1.5 h-0.5 rounded-full bg-sky-500 dark:bg-[#42D5F5] z-10"
                  aria-hidden="true"
                />
              )}
              {subDropPos === 'after' && (
                <div
                  className="pointer-events-none absolute -bottom-0.5 left-1.5 right-1.5 h-0.5 rounded-full bg-sky-500 dark:bg-[#42D5F5] z-10"
                  aria-hidden="true"
                />
              )}

              {/* Sub-task Priority Flag on left (shown when explicitly set via right-click) */}
              {sub.priority && (
                <span
                  title={`${PRIORITY_META[sub.priority].tooltipTitle} · Right-click to change`}
                  aria-label={PRIORITY_META[sub.priority].tooltipTitle}
                  className="inline-flex items-center justify-center shrink-0"
                >
                  <Flag
                    className={`w-3 h-3 ${PRIORITY_META[sub.priority].prominentIconClass}`}
                    aria-hidden="true"
                  />
                </span>
              )}

              {/* Sub-task Number */}
              <span
                className={`max-w-[64px] truncate font-mono tabular-nums text-[11.5px] shrink-0 select-none ${
                  isSubRunning
                    ? 'text-sky-600 dark:text-[#42D5F5] font-semibold'
                    : 'text-[#64748B]'
                }`}
              >
                {subNumberLabel}
              </span>

              {/* Sub-task Fixed 2-Line Height (1 Title + 1 Note slot) */}
              <div className="flex-1 min-w-0 h-[35px] flex flex-col justify-center">
                <div className="flex items-center gap-1.5 min-w-0 h-[18px]">
                  <p
                    className={`text-[13px] leading-[18px] truncate ${
                      isSubRunning
                        ? 'text-sky-700 dark:text-[#42D5F5] font-medium'
                        : isSubDone
                          ? 'text-slate-600 dark:text-[#CBD5E1] font-medium'
                          : 'text-slate-700 dark:text-[#E2EAF3] font-medium'
                    }`}
                  >
                    {sub.title}
                  </p>
                  {sub.archived && (
                    <span className="text-[9px] font-mono uppercase px-1 rounded-[2px] border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300 shrink-0">
                      ARCH
                    </span>
                  )}
                </div>
                {sub.notes?.trim() && (
                  <p
                    title={sub.notes.trim()}
                    className="h-[15px] leading-[15px] text-[11.5px] text-slate-400 dark:text-[#64748B] truncate mt-0.5"
                  >
                    {sub.notes.trim().replace(/\s+/g, ' ')}
                  </p>
                )}
              </div>

              {/* Right-aligned Screenshot Thumbnails + Quick Actions + Logged Date + Tracked Time + Hover Drag Handle */}
              <div className="flex items-center gap-2 shrink-0">
                <TaskRowCaptureThumbs task={task} subTask={sub} compact />
                {renderRowQuickActions({
                  task,
                  subTask: sub,
                  compact: true,
                  allowStartFocus: !task.archived && !sub.archived,
                })}
                {subLoggedDatesMeta && (
                  <span
                    title={subLoggedDatesMeta.tooltip}
                    className={`hidden sm:inline-flex items-center gap-1 font-mono tabular-nums text-[10.5px] whitespace-nowrap shrink-0 ${
                      isSubRunning
                        ? 'text-sky-600/90 dark:text-[#42D5F5]/90'
                        : 'text-slate-400 dark:text-[#7E92A8]'
                    }`}
                  >
                    <Calendar className="w-2.5 h-2.5 shrink-0 opacity-80" aria-hidden="true" />
                    <span>{subLoggedDatesMeta.label}</span>
                  </span>
                )}
                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`font-mono tabular-nums text-[12px] text-right min-w-[46px] ${
                      isSubRunning
                        ? 'text-sky-600 dark:text-[#42D5F5] font-semibold'
                        : subRecordedSecs > 0
                          ? 'text-slate-600 dark:text-[#CBD5E1]'
                          : 'text-slate-400 dark:text-[#64748B]'
                    }`}
                  >
                    {subRecordedSecs > 0 ? formatHoursMinutes(subRecordedSecs) : '00:00'}
                  </span>
                  {canDragSub && (
                    <GripVertical
                      className="w-3.5 h-3.5 text-[#64748B] opacity-0 group-hover/sub:opacity-100 transition-opacity shrink-0 cursor-grab active:cursor-grabbing"
                      aria-hidden="true"
                    />
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {/* Always-shown inline new sub-task suggestion beneath existing sub-tasks (grayed out until clicked) */}
        {!task.archived && (
          <form
            data-no-row-drag="true"
            draggable={false}
            onSubmit={(e) => void handleInlineSubTaskSubmit(e, task.id, activeInlineDraft)}
            onMouseDown={(e) => {
              e.stopPropagation();
              const parentLi = e.currentTarget.closest('li[data-task-row-id]');
              if (parentLi) parentLi.setAttribute('draggable', 'false');
              setActiveInlineSubTaskId(task.id);
            }}
            onDragStart={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onContextMenu={(e) => {
              e.stopPropagation();
            }}
            onFocus={() => setActiveInlineSubTaskId(task.id)}
            onBlur={(e) => {
              const nextFocused = e.relatedTarget as Node | null;
              if (nextFocused && e.currentTarget.contains(nextFocused)) return;
              setActiveInlineSubTaskId((cur) => (cur === task.id ? null : cur));
            }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setInlineSubTaskDrafts((prev) => {
                  if (!(task.id in prev)) return prev;
                  const next = { ...prev };
                  delete next[task.id];
                  return next;
                });
                setActiveInlineSubTaskId((cur) => (cur === task.id ? null : cur));
                (e.target as HTMLElement | null)?.blur?.();
              }
            }}
            title={
              isInlineSuggestionEngaged
                ? undefined
                : 'Suggested next sub-task (not added yet) — click to edit or add'
            }
            className={`flex items-center gap-1.5 pl-2.5 pr-2 py-1.5 rounded-[4px] border border-dashed transition-all ${
              isInlineSuggestionEngaged
                ? 'border-sky-400 dark:border-[#42D5F5]/65 bg-sky-50/50 dark:bg-[#111821] opacity-100'
                : 'border-slate-200/75 dark:border-[#293746]/55 bg-slate-100/35 dark:bg-[#0B0F14]/35 opacity-55 hover:opacity-80 hover:border-slate-300 dark:hover:border-[#394B5E]'
            }`}
          >
            <input
              type="text"
              draggable={false}
              onDragStart={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onMouseDown={(e) => {
                e.stopPropagation();
                const parentLi = e.currentTarget.closest('li[data-task-row-id]');
                if (parentLi) parentLi.setAttribute('draggable', 'false');
                setActiveInlineSubTaskId(task.id);
              }}
              value={activeInlineDraft.number}
              maxLength={FIELD_LIMITS.TASK_ISSUE_NUMBER_MAX}
              onChange={(e) =>
                setInlineSubTaskDrafts((prev) => ({
                  ...prev,
                  [task.id]: {
                    ...(prev[task.id] ?? activeInlineDraft),
                    number: e.target.value,
                  },
                }))
              }
              placeholder={`${parentPrefix}.${allSortedSubs.length + 1}`}
              aria-label="Next sub-task number"
              title="Optional sub-task number"
              className={`w-[60px] h-7 px-1.5 rounded-[4px] border font-mono tabular-nums text-[11.5px] placeholder:text-slate-400 dark:placeholder:text-[#647B92] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5] shrink-0 transition-colors cursor-text ${
                isInlineSuggestionEngaged
                  ? 'bg-white/95 dark:bg-[#0B0F14] border-slate-200/90 dark:border-[#293746] text-slate-700 dark:text-[#CBD5E1]'
                  : 'bg-transparent border-slate-200/60 dark:border-[#293746]/55 text-slate-400 dark:text-[#647B92] italic'
              }`}
            />
            <input
              ref={(el) => {
                if (el) {
                  inlineSubTaskInputRefs.current.set(task.id, el);
                } else {
                  inlineSubTaskInputRefs.current.delete(task.id);
                }
              }}
              type="text"
              draggable={false}
              onDragStart={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onMouseDown={(e) => {
                e.stopPropagation();
                const parentLi = e.currentTarget.closest('li[data-task-row-id]');
                if (parentLi) parentLi.setAttribute('draggable', 'false');
                setActiveInlineSubTaskId(task.id);
              }}
              value={activeInlineDraft.title}
              maxLength={FIELD_LIMITS.TASK_TITLE_MAX}
              onChange={(e) =>
                setInlineSubTaskDrafts((prev) => ({
                  ...prev,
                  [task.id]: {
                    ...(prev[task.id] ?? activeInlineDraft),
                    title: e.target.value,
                  },
                }))
              }
              placeholder="Add another sub-task..."
              aria-label="Next sub-task title"
              className={`flex-1 min-w-0 h-7 px-2 rounded-[4px] border text-[13px] placeholder:text-slate-400 dark:placeholder:text-[#647B92] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5] transition-colors cursor-text ${
                isInlineSuggestionEngaged
                  ? 'bg-white/95 dark:bg-[#0B0F14] border-slate-200/90 dark:border-[#293746] text-slate-800 dark:text-[#F0F5FA]'
                  : 'bg-transparent border-slate-200/60 dark:border-[#293746]/55 text-slate-400 dark:text-[#647B92] italic'
              }`}
            />
            <button
              type="button"
              onClick={() => {
                setActiveInlineSubTaskId(task.id);
                setInlineSubTaskDrafts((prev) => {
                  const base = prev[task.id] ?? activeInlineDraft;
                  return {
                    ...prev,
                    [task.id]: { ...base, billable: !base.billable },
                  };
                });
              }}
              title={
                activeInlineDraft.billable
                  ? 'Billable sub-task (click to switch to non-billable)'
                  : 'Non-billable sub-task (click to switch to billable)'
              }
              aria-pressed={activeInlineDraft.billable}
              className={`h-7 px-2 rounded-[4px] border text-[11px] font-mono font-semibold inline-flex items-center gap-1 shrink-0 transition-colors ${
                !isInlineSuggestionEngaged
                  ? 'bg-transparent border-slate-200/65 dark:border-[#293746]/55 text-slate-400 dark:text-[#647B92]'
                  : activeInlineDraft.billable
                    ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-[#34D399] hover:bg-emerald-500/20'
                    : 'bg-white/80 dark:bg-[#0B0F14] border-slate-200/90 dark:border-[#293746] text-slate-500 dark:text-[#647B92] hover:text-slate-700 dark:hover:text-[#CBD5E1]'
              }`}
            >
              <DollarSign className="w-3 h-3 shrink-0" />
              <span>{activeInlineDraft.billable ? 'Billable' : 'Non-bill'}</span>
            </button>
            <button
              type="submit"
              disabled={isSavingInlineForTask || !activeInlineDraft.title.trim()}
              className={`h-7 px-2.5 rounded-[4px] border text-[11.5px] font-semibold inline-flex items-center gap-1 shrink-0 transition-colors disabled:opacity-40 ${
                isInlineSuggestionEngaged
                  ? 'bg-sky-600 dark:bg-[#42D5F5]/20 border-sky-600 dark:border-[#42D5F5]/70 text-white dark:text-[#42D5F5] hover:bg-sky-700 dark:hover:bg-[#42D5F5] dark:hover:text-[#0B0F14]'
                  : 'bg-slate-100/50 dark:bg-[#111821]/60 border-slate-200/75 dark:border-[#293746]/65 text-slate-400 dark:text-[#647B92] hover:text-slate-600 dark:hover:text-[#CBD5E1]'
              }`}
            >
              <Plus className="w-3 h-3 shrink-0" />
              <span>Add</span>
            </button>
          </form>
        )}
      </div>
    );
  };

  const handleFocusGroupByChange = (mode: FocusTaskGroupBy) => {
    setFocusGroupBy(mode);
    setCompletedPage(1);
    try {
      window.localStorage.setItem(FOCUS_TASK_GROUP_BY_KEY, mode);
      window.localStorage.setItem(
        FOCUS_TASK_GROUP_MODE_KEY,
        mode === 'none' ? 'flat' : 'grouped'
      );
    } catch {
      // ignore storage errors
    }
  };

  const toggleGroupCollapsed = (status: ActiveTaskGroupStatus) => {
    setCollapsedGroups((prev) => ({ ...prev, [status]: !prev[status] }));
  };

  const toggleDynamicGroupCollapsed = (groupKey: string) => {
    setCollapsedDynamicGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
  };

  const handleCurrentTaskSortChange = (next: CurrentTaskSort) => {
    setCurrentTaskSort(next);
    saveCurrentTaskSort(next);
  };

  const handleCompletedTaskSortChange = (next: CompletedTaskSort) => {
    setCompletedTaskSort(next);
    saveCompletedTaskSort(next);
    setCompletedPage(1);
  };

  useEffect(() => {
    setCompletedFolderOpen(false);
    setArchivedFolderOpen(false);
    setCompletedPage(1);
    setArchivedPage(1);
  }, [selectedProjectId]);

  // Keep Focus Watch client filter synced with Sidebar Client Quick-Filter Shortcuts
  useEffect(() => {
    if (selectedProjectId !== 'all') return;
    if (selectedClientId && selectedClientId !== '__unassigned__') {
      setAllClientFilter(selectedClientId);
      setAllProjectFilter('all');
    } else if (!selectedClientId) {
      setAllClientFilter('all');
    }
  }, [selectedClientId, selectedProjectId]);

  // First-run onboarding form state
  const [firstClientName, setFirstClientName] = useState('');
  const [firstProjName, setFirstProjName] = useState('');
  const [firstProjBillingType, setFirstProjBillingType] = useState<BillingType>('fixed');
  const [firstProjAmount, setFirstProjAmount] = useState('1500');
  const [firstProjDeadline, setFirstProjDeadline] = useState('');
  const [firstProjColor, setFirstProjColor] = useState<string>(PROJECT_PALETTE[0]);
  const [creatingFirstProj, setCreatingFirstProj] = useState(false);

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects]
  );

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const isAllScope = selectedProjectId === 'all';

  const selectedProject = useMemo(() => {
    if (selectedProjectId === 'all') return null;
    return projects.find((p) => p.id === selectedProjectId) || null;
  }, [projects, selectedProjectId]);

  // Available projects inside "All Projects" filter bar (narrowed by selected Client)
  const allScopeAvailableProjects = useMemo(() => {
    if (allClientFilter === 'all') return activeProjects;
    return activeProjects.filter((p) =>
      projectMatchesClient(p, allClientFilter, clients)
    );
  }, [activeProjects, allClientFilter, clients]);

  useEffect(() => {
    if (
      allProjectFilter !== 'all' &&
      !allScopeAvailableProjects.some((p) => p.id === allProjectFilter)
    ) {
      setAllProjectFilter('all');
    }
  }, [allScopeAvailableProjects, allProjectFilter]);

  const hasSelectedProject = Boolean(
    selectedProject ||
      (allProjectFilter !== 'all' && projectMap.has(allProjectFilter))
  );

  const resolvedNewTaskProjectId = useMemo(() => {
    if (selectedProject) return selectedProject.id;
    if (allProjectFilter !== 'all') return allProjectFilter;
    if (
      newTaskProjectId &&
      allScopeAvailableProjects.some((p) => p.id === newTaskProjectId)
    ) {
      return newTaskProjectId;
    }
    return allScopeAvailableProjects[0]?.id || activeProjects[0]?.id || projects[0]?.id || '';
  }, [selectedProject, allProjectFilter, newTaskProjectId, allScopeAvailableProjects, activeProjects, projects]);

  // Set of project IDs currently in scope (single project OR filtered All Projects)
  const scopedProjectIds = useMemo(() => {
    if (selectedProject) {
      return new Set<string>([selectedProject.id]);
    }
    if (allProjectFilter !== 'all') {
      return new Set<string>([allProjectFilter]);
    }
    if (allClientFilter !== 'all') {
      return new Set<string>(
        projects
          .filter((p) => projectMatchesClient(p, allClientFilter, clients))
          .map((p) => p.id)
      );
    }
    return null; // Unfiltered "All Projects"
  }, [selectedProject, allProjectFilter, allClientFilter, projects, clients]);

  const activeClients = useMemo(
    () => clients.filter((c) => !c.archived),
    [clients]
  );

  const selectedProjectClient = useMemo(
    () => resolveClientForProject(selectedProject, clients),
    [selectedProject, clients]
  );

  const weeklyCapProgress = useMemo(() => {
    if (!selectedProject) return null;
    return computeWeeklyCapProgress({
      project: selectedProject,
      client: selectedProjectClient,
      projects,
      timeEntries,
      activeTimer,
      elapsedSeconds,
      workweekStart: settings.workweekStart,
    });
  }, [
    selectedProject,
    selectedProjectClient,
    projects,
    timeEntries,
    activeTimer,
    elapsedSeconds,
    settings.workweekStart,
  ]);

  const selectedProjectStaleness = useMemo(() => {
    void replyHistoryVersion;
    if (!selectedProject) return null;
    return getProjectStalenessInfo({
      project: selectedProject,
      timeEntries,
      activeTimer,
    });
  }, [selectedProject, timeEntries, activeTimer, replyHistoryVersion]);

  // Keep local mode toggle synced with active timer
  const currentMode: 'stopwatch' | 'focus_25' =
    activeTimer?.mode === 'focus_25'
      ? 'focus_25'
      : activeTimer
      ? 'stopwatch'
      : draftMode;

  // Lifetime tracked seconds for selected project or All scope (including live session, excluding archived)
  const selectedProjectTotalSeconds = useMemo(() => {
    const saved = timeEntries
      .filter((e) => !e.archived && (!scopedProjectIds || scopedProjectIds.has(e.projectId)))
      .reduce((sum, e) => sum + e.durationSeconds, 0);
    const live =
      activeTimer && (!scopedProjectIds || scopedProjectIds.has(activeTimer.projectId))
        ? elapsedSeconds
        : 0;
    return saved + live;
  }, [scopedProjectIds, timeEntries, activeTimer, elapsedSeconds]);

  // Project economics summary (single project mode)
  const projectEconomics = useMemo(() => {
    if (!selectedProject) return null;
    const totalHours = selectedProjectTotalSeconds / 3600;
    if (selectedProject.billingType === 'fixed') {
      return {
        type: 'fixed' as const,
        value: selectedProject.fixedAmount,
        effectiveRate: totalHours > 0 ? selectedProject.fixedAmount / totalHours : null,
      };
    }
    return {
      type: 'hourly' as const,
      rate: selectedProject.hourlyRate,
      earned: totalHours * selectedProject.hourlyRate,
    };
  }, [selectedProject, selectedProjectTotalSeconds]);

  // Total recorded seconds per task (direct parent + sub-tasks, never double-counted)
  const taskRecordedMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const [taskId, breakdown] of taskTimeBreakdownMap.entries()) {
      map.set(taskId, breakdown.totalSeconds);
    }
    return map;
  }, [taskTimeBreakdownMap]);

  // Tasks for the selected project or filtered All Projects (active projects only in All mode)
  const projectTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (scopedProjectIds) return scopedProjectIds.has(t.projectId);
      return projectMap.get(t.projectId)?.status !== 'archived';
    });
  }, [tasks, scopedProjectIds, projectMap]);

  // Logged date keys per task (used by the Focus > Tasks date selection filter, respecting active billing filter)
  const taskActivityDateKeysMap = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const entry of timeEntries) {
      if (entry.archived || !entry.taskId || !entry.dateKey) continue;
      if (!matchesEntryBillableFilter(entry)) continue;
      let dates = map.get(entry.taskId);
      if (!dates) {
        dates = new Set<string>();
        map.set(entry.taskId, dates);
      }
      dates.add(entry.dateKey);
    }
    if (activeTimer?.taskId && matchesEntryBillableFilter(activeTimer)) {
      let dates = map.get(activeTimer.taskId);
      if (!dates) {
        dates = new Set<string>();
        map.set(activeTimer.taskId, dates);
      }
      dates.add(todayKey);
    }
    return map;
  }, [timeEntries, activeTimer, todayKey, matchesEntryBillableFilter]);

  const dateFilteredProjectTasks = useMemo(() => {
    if (!taskDateBounds) return projectTasks;
    const { startKey, endKey } = taskDateBounds;
    const inRange = (key: string) => Boolean(key) && key >= startKey && key <= endKey;
    return projectTasks.filter((task) => {
      if (inRange(isoToLocalDateKey(task.dueDate))) return true;
      if (inRange(isoToLocalDateKey(task.createdAt))) return true;
      if (inRange(isoToLocalDateKey(task.completedAt))) return true;
      const entryDates = taskActivityDateKeysMap.get(task.id);
      if (entryDates) {
        for (const key of entryDates) {
          if (inRange(key)) return true;
        }
      }
      if (task.subTasks?.length) {
        for (const sub of task.subTasks) {
          if (inRange(isoToLocalDateKey(sub.dueDate))) return true;
          if (inRange(isoToLocalDateKey(sub.createdAt))) return true;
          if (inRange(isoToLocalDateKey(sub.completedAt))) return true;
        }
      }
      return false;
    });
  }, [projectTasks, taskDateBounds, taskActivityDateKeysMap]);

  const resetTaskDateFilter = () => {
    setTaskDatePreset('all');
    setCompletedPage(1);
    setArchivedPage(1);
  };

  const resetAllTaskFilters = () => {
    setTaskDatePreset('all');
    setTaskLoggedHoursFilter('all');
    setTaskBillableFilter('all');
    setTaskPriorityFilter('all');
    setTaskCategoryFilter('all');
    setCompletedPage(1);
    setArchivedPage(1);
  };

  const hasActiveTaskFilter =
    taskDatePreset !== 'all' ||
    taskLoggedHoursFilter !== 'all' ||
    taskBillableFilter !== 'all' ||
    taskPriorityFilter !== 'all' ||
    taskCategoryFilter !== 'all';

  const hasTaskCustomizationChanges =
    hasActiveTaskFilter ||
    focusGroupBy !== 'status' ||
    currentTaskSort !== 'manual' ||
    completedTaskSort !== 'completed_desc';

  const resetTaskCustomization = () => {
    resetAllTaskFilters();
    handleFocusGroupByChange('status');
    handleCurrentTaskSortChange('manual');
    handleCompletedTaskSortChange('completed_desc');
  };

  // Logged Hour (Yes / No) counts across all date-filtered task groups
  const allGroupLoggedHoursCounts = useMemo(() => {
    let yes = 0;
    let no = 0;
    for (const task of dateFilteredProjectTasks) {
      if ((taskRecordedMap.get(task.id) ?? 0) > 0) yes += 1;
      else no += 1;
    }
    return { all: dateFilteredProjectTasks.length, yes, no };
  }, [dateFilteredProjectTasks, taskRecordedMap]);

  // Apply Logged Hour (Yes / No) filter across ALL groups (In Progress, In Review, To Do, Completed, Archived)
  const loggedHoursFilteredProjectTasks = useMemo(() => {
    if (taskLoggedHoursFilter === 'all') return dateFilteredProjectTasks;
    const wantLogged = taskLoggedHoursFilter === 'yes';
    return dateFilteredProjectTasks.filter(
      (t) => ((taskRecordedMap.get(t.id) ?? 0) > 0) === wantLogged
    );
  }, [dateFilteredProjectTasks, taskLoggedHoursFilter, taskRecordedMap]);

  const taskMatchesBillableScope = useCallback(
    (task: Task, mode: 'billable' | 'non_billable'): boolean => {
      if (mode === 'billable') {
        return (
          task.billable !== false ||
          Boolean(task.subTasks?.some((s) => s.billable === true)) ||
          (taskBillableSecondsMap.get(task.id) ?? 0) > 0
        );
      }
      return (
        task.billable === false ||
        Boolean(task.subTasks?.some((s) => s.billable === false)) ||
        (taskNonBillableSecondsMap.get(task.id) ?? 0) > 0
      );
    },
    [taskBillableSecondsMap, taskNonBillableSecondsMap]
  );

  // Billable vs Non-Billable counts across all date + logged-hour filtered task groups
  const allGroupBillableCounts = useMemo(() => {
    let billable = 0;
    let nonBillable = 0;
    for (const task of loggedHoursFilteredProjectTasks) {
      if (taskMatchesBillableScope(task, 'billable')) billable += 1;
      if (taskMatchesBillableScope(task, 'non_billable')) nonBillable += 1;
    }
    return { all: loggedHoursFilteredProjectTasks.length, billable, nonBillable };
  }, [loggedHoursFilteredProjectTasks, taskMatchesBillableScope]);

  // Apply Billable / Non-Billable filter across ALL groups (In Progress, In Review, To Do, Completed, Archived)
  const billableFilteredProjectTasks = useMemo(() => {
    if (taskBillableFilter === 'all') return loggedHoursFilteredProjectTasks;
    return loggedHoursFilteredProjectTasks.filter((t) =>
      taskMatchesBillableScope(t, taskBillableFilter)
    );
  }, [loggedHoursFilteredProjectTasks, taskBillableFilter, taskMatchesBillableScope]);

  // Priority counts across all date + billable filtered task groups (open, completed, archived)
  const allGroupPriorityCounts = useMemo<Record<TaskPriority, number>>(() => {
    const counts: Record<TaskPriority, number> = { high: 0, medium: 0, low: 0 };
    for (const task of billableFilteredProjectTasks) {
      counts[task.priority] = (counts[task.priority] ?? 0) + 1;
    }
    return counts;
  }, [billableFilteredProjectTasks]);

  // Apply Priority filter across ALL groups (In Progress, In Review, To Do, Completed, Archived)
  const fullyFilteredProjectTasks = useMemo(
    () =>
      taskPriorityFilter === 'all'
        ? billableFilteredProjectTasks
        : billableFilteredProjectTasks.filter((t) => t.priority === taskPriorityFilter),
    [billableFilteredProjectTasks, taskPriorityFilter]
  );

  const taskEarliestLoggedMap = useMemo(() => {
    const scopedEntries =
      taskBillableFilter === 'all'
        ? timeEntries
        : timeEntries.filter((entry) => matchesEntryBillableFilter(entry));
    const scopedTimer =
      activeTimer && matchesEntryBillableFilter(activeTimer) ? activeTimer : null;
    return buildEarliestLoggedTimeByTaskMap(scopedEntries, taskDateBounds, {
      activeTimer: scopedTimer,
      todayKey,
    });
  }, [timeEntries, taskDateBounds, activeTimer, todayKey, taskBillableFilter, matchesEntryBillableFilter]);

  const openTasks = useMemo(
    () =>
      sortCurrentTasks(
        fullyFilteredProjectTasks.filter((t) => !t.archived && t.status !== 'done'),
        currentTaskSort,
        taskRecordedMap,
        { earliestLoggedByTask: taskEarliestLoggedMap }
      ),
    [fullyFilteredProjectTasks, currentTaskSort, taskRecordedMap, taskEarliestLoggedMap]
  );
  const completedTasks = useMemo(
    () =>
      sortCompletedTasks(
        fullyFilteredProjectTasks.filter((t) => !t.archived && t.status === 'done'),
        completedTaskSort,
        taskRecordedMap,
        taskEarliestLoggedMap
      ),
    [fullyFilteredProjectTasks, completedTaskSort, taskRecordedMap, taskEarliestLoggedMap]
  );
  const archivedTasks = useMemo(
    () => fullyFilteredProjectTasks.filter((t) => Boolean(t.archived)),
    [fullyFilteredProjectTasks]
  );

  const tasksByGroup = useMemo(() => {
    const grouped: Record<ActiveTaskGroupStatus, Task[]> = {
      in_progress: [],
      review: [],
      todo: [],
    };
    for (const task of openTasks) {
      if (task.status === 'in_progress') {
        grouped.in_progress.push(task);
      } else if (task.status === 'review') {
        grouped.review.push(task);
      } else {
        grouped.todo.push(task);
      }
    }
    return grouped;
  }, [openTasks]);

  const filteredOpenTasks = useMemo(
    () =>
      taskCategoryFilter === 'all'
        ? openTasks
        : taskCategoryFilter === 'done'
          ? []
          : tasksByGroup[taskCategoryFilter],
    [openTasks, taskCategoryFilter, tasksByGroup]
  );

  const isDynamicGrouping = focusGroupBy !== 'none' && focusGroupBy !== 'status';

  type DynamicFocusGroup = {
    key: string;
    label: string;
    dotClass: string;
    dotColor?: string;
    headerBgClass: string;
    timeTextClass: string;
    tasks: Task[];
    totalSeconds: number;
  };

  const { openDynamicGroups, completedDynamicGroups, displayCompletedTasks, completedGroupMetaByTaskId } =
    useMemo(() => {
      if (!isDynamicGrouping) {
        return {
          openDynamicGroups: [] as DynamicFocusGroup[],
          completedDynamicGroups: [] as DynamicFocusGroup[],
          displayCompletedTasks: completedTasks,
          completedGroupMetaByTaskId: new Map<
            string,
            {
              key: string;
              label: string;
              dotClass: string;
              dotColor?: string;
              count: number;
              totalSeconds: number;
            }
          >(),
        };
      }

      const yesterdayKey = shiftDateKey(todayKey, -1);

      const resolveTaskBucket = (
        task: Task,
        oldestDateFirst = false
      ): {
        key: string;
        label: string;
        rank: number;
        dotClass: string;
        dotColor?: string;
        headerBgClass: string;
        timeTextClass: string;
      } => {
        switch (focusGroupBy) {
          case 'priority': {
            if (task.priority === 'high') {
              return {
                key: 'priority:high',
                label: 'High Priority',
                rank: 0,
                dotClass: 'bg-red-500 dark:bg-red-400',
                headerBgClass:
                  'bg-red-50/70 dark:bg-red-500/[0.08] border-red-200/80 dark:border-red-500/25',
                timeTextClass: 'text-red-600 dark:text-red-400 font-semibold',
              };
            }
            if (task.priority === 'medium') {
              return {
                key: 'priority:medium',
                label: 'Medium Priority',
                rank: 1,
                dotClass: 'bg-amber-500 dark:bg-cadence-warning',
                headerBgClass:
                  'bg-amber-50/70 dark:bg-cadence-warning/[0.07] border-amber-200/80 dark:border-cadence-warning/25',
                timeTextClass: 'text-amber-600 dark:text-[#F5B942] font-semibold',
              };
            }
            return {
              key: 'priority:low',
              label: 'Low Priority',
              rank: 2,
              dotClass: 'bg-sky-500 dark:bg-cadence-cyan',
              headerBgClass:
                'bg-sky-50/70 dark:bg-cadence-cyan/[0.06] border-sky-200/80 dark:border-cadence-cyan/20',
              timeTextClass: 'text-sky-600 dark:text-[#42D5F5] font-semibold',
            };
          }
          case 'billing': {
            if (task.billable !== false) {
              return {
                key: 'billing:billable',
                label: 'Billable',
                rank: 0,
                dotClass: 'bg-emerald-500 dark:bg-[#34D399]',
                headerBgClass:
                  'bg-emerald-50/70 dark:bg-[#34D399]/[0.07] border-emerald-200/80 dark:border-[#34D399]/25',
                timeTextClass: 'text-emerald-600 dark:text-[#34D399] font-semibold',
              };
            }
            return {
              key: 'billing:non_billable',
              label: 'Non-Billable',
              rank: 1,
              dotClass: 'bg-amber-500 dark:bg-[#F5B942]',
              headerBgClass:
                'bg-amber-50/70 dark:bg-[#F5B942]/[0.07] border-amber-200/80 dark:border-[#F5B942]/25',
              timeTextClass: 'text-amber-600 dark:text-[#F5B942] font-semibold',
            };
          }
          case 'logged_date': {
            const dates = taskLoggedDatesMap.get(task.id);
            const chosenKey =
              dates && dates.length > 0
                ? oldestDateFirst
                  ? dates[dates.length - 1]
                  : dates[0]
                : '';
            if (chosenKey) {
              const formatted = formatShortDate(chosenKey);
              const label =
                chosenKey === todayKey
                  ? `Today · ${formatted}`
                  : chosenKey === yesterdayKey
                    ? `Yesterday · ${formatted}`
                    : formatted;
              return {
                key: `date:${chosenKey}`,
                label,
                rank: 0,
                dotClass:
                  chosenKey === todayKey
                    ? 'bg-sky-500 dark:bg-cadence-cyan'
                    : 'bg-indigo-500 dark:bg-indigo-400',
                headerBgClass:
                  chosenKey === todayKey
                    ? 'bg-sky-50/70 dark:bg-cadence-cyan/[0.06] border-sky-200/80 dark:border-cadence-cyan/20'
                    : 'bg-slate-100/80 dark:bg-cadence-panel/90 border-slate-200/80 dark:border-cadence-border',
                timeTextClass: 'text-sky-600 dark:text-[#42D5F5] font-semibold',
              };
            }
            return {
              key: 'date:__none__',
              label: 'No Logged Date',
              rank: 1,
              dotClass: 'bg-slate-400 dark:bg-cadence-muted',
              headerBgClass:
                'bg-slate-100/80 dark:bg-cadence-panel/90 border-slate-200/80 dark:border-cadence-border',
              timeTextClass: 'text-slate-600 dark:text-[#CBD5E1] font-semibold',
            };
          }
          case 'project': {
            const proj = projectMap.get(task.projectId);
            return {
              key: `project:${task.projectId || '__none__'}`,
              label: proj?.name || 'Unassigned Project',
              rank: proj ? 0 : 1,
              dotClass: 'bg-sky-500 dark:bg-cadence-cyan',
              dotColor: proj?.color || undefined,
              headerBgClass:
                'bg-slate-100/80 dark:bg-cadence-panel/90 border-slate-200/80 dark:border-cadence-border',
              timeTextClass: 'text-sky-600 dark:text-[#42D5F5] font-semibold',
            };
          }
          default:
            return {
              key: 'all',
              label: 'All Tasks',
              rank: 0,
              dotClass: 'bg-slate-400',
              headerBgClass:
                'bg-slate-100/80 dark:bg-cadence-panel/90 border-slate-200/80 dark:border-cadence-border',
              timeTextClass: 'text-slate-700 dark:text-[#CBD5E1] font-semibold',
            };
        }
      };

      const buildGroups = (list: Task[], oldestDateFirst: boolean): DynamicFocusGroup[] => {
        const bucketMap = new Map<
          string,
          DynamicFocusGroup & { rank: number; firstSeen: number }
        >();
        let seen = 0;
        for (const task of list) {
          const info = resolveTaskBucket(task, oldestDateFirst);
          let bucket = bucketMap.get(info.key);
          if (!bucket) {
            bucket = {
              key: info.key,
              label: info.label,
              dotClass: info.dotClass,
              dotColor: info.dotColor,
              headerBgClass: info.headerBgClass,
              timeTextClass: info.timeTextClass,
              tasks: [],
              totalSeconds: 0,
              rank: info.rank,
              firstSeen: seen++,
            };
            bucketMap.set(info.key, bucket);
          }
          bucket.tasks.push(task);
          bucket.totalSeconds += taskRecordedMap.get(task.id) || 0;
        }

        return Array.from(bucketMap.values())
          .sort((a, b) => {
            if (a.rank !== b.rank) return a.rank - b.rank;
            if (focusGroupBy === 'logged_date') {
              return oldestDateFirst
                ? a.key.localeCompare(b.key)
                : b.key.localeCompare(a.key);
            }
            if (focusGroupBy === 'project') {
              return a.label.localeCompare(b.label);
            }
            return a.firstSeen - b.firstSeen;
          })
          .map(({ rank: _rank, firstSeen: _firstSeen, ...rest }) => rest);
      };

      const openBuilt = buildGroups(filteredOpenTasks, currentTaskSort === 'logged_asc');
      const completedBuilt = buildGroups(completedTasks, completedTaskSort === 'logged_asc');
      const flatCompleted: Task[] = [];
      const metaMap = new Map<
        string,
        {
          key: string;
          label: string;
          dotClass: string;
          dotColor?: string;
          count: number;
          totalSeconds: number;
        }
      >();
      for (const grp of completedBuilt) {
        for (const t of grp.tasks) {
          flatCompleted.push(t);
          metaMap.set(t.id, {
            key: grp.key,
            label: grp.label,
            dotClass: grp.dotClass,
            dotColor: grp.dotColor,
            count: grp.tasks.length,
            totalSeconds: grp.totalSeconds,
          });
        }
      }

      return {
        openDynamicGroups: openBuilt,
        completedDynamicGroups: completedBuilt,
        displayCompletedTasks: flatCompleted,
        completedGroupMetaByTaskId: metaMap,
      };
    }, [
      isDynamicGrouping,
      focusGroupBy,
      filteredOpenTasks,
      completedTasks,
      currentTaskSort,
      completedTaskSort,
      taskLoggedDatesMap,
      todayKey,
      projectMap,
      taskRecordedMap,
    ]);

  const visibleSelectableOrder = useMemo(() => {
    const order: string[] = [];
    const pushTaskAndSubs = (task: Task) => {
      order.push(`task:${task.id}`);
      if (!expandedSubTaskIds[task.id]) return;
      const rawSubs = getVisibleSubTasksForTask(task);
      const sortMode = task.subTaskSortMode ?? 'manual';
      const sortedSubs =
        sortMode === 'manual'
          ? rawSubs
          : sortSubTasks(rawSubs, sortMode, subTaskRecordedMap, task.id);
      for (const sub of sortedSubs) {
        order.push(`sub:${task.id}:${sub.id}`);
      }
    };

    if (taskCategoryFilter !== 'done') {
      if (focusGroupBy === 'status' && taskCategoryFilter === 'all') {
        for (const group of FOCUS_TASK_GROUPS) {
          const groupTasks = tasksByGroup[group.status];
          if (groupTasks.length === 0 || collapsedGroups[group.status]) continue;
          for (const task of groupTasks) pushTaskAndSubs(task);
        }
      } else if (isDynamicGrouping) {
        for (const group of openDynamicGroups) {
          if (collapsedDynamicGroups[group.key]) continue;
          for (const task of group.tasks) pushTaskAndSubs(task);
        }
      } else {
        for (const task of filteredOpenTasks) pushTaskAndSubs(task);
      }
    }

    if (
      (taskCategoryFilter === 'all' || taskCategoryFilter === 'done') &&
      (taskCategoryFilter === 'done' || completedFolderOpen)
    ) {
      const start = (completedPage - 1) * FOCUS_FOLDER_PAGE_SIZE;
      const slice = displayCompletedTasks.slice(start, completedPage * FOCUS_FOLDER_PAGE_SIZE);
      for (const task of slice) pushTaskAndSubs(task);
    }

    if (archivedFolderOpen && archivedTasks.length > 0) {
      const start = (archivedPage - 1) * FOCUS_FOLDER_PAGE_SIZE;
      const slice = archivedTasks.slice(start, archivedPage * FOCUS_FOLDER_PAGE_SIZE);
      for (const task of slice) pushTaskAndSubs(task);
    }

    return order;
  }, [
    taskCategoryFilter,
    focusGroupBy,
    tasksByGroup,
    collapsedGroups,
    isDynamicGrouping,
    openDynamicGroups,
    collapsedDynamicGroups,
    filteredOpenTasks,
    completedFolderOpen,
    completedPage,
    displayCompletedTasks,
    archivedFolderOpen,
    archivedPage,
    archivedTasks,
    expandedSubTaskIds,
    taskBillableFilter,
    subTaskRecordedMap,
  ]);

  const handleSelectRow = useCallback(
    (key: string, e: React.MouseEvent) => {
      if (e.ctrlKey || e.metaKey) {
        setSelectedRowKeys((prev) => {
          const next = new Set(prev);
          if (next.has(key)) next.delete(key);
          else next.add(key);
          return next;
        });
        setSelectionAnchorKey(key);
        return;
      }

      if (e.shiftKey) {
        window.getSelection()?.removeAllRanges();
        if (!selectionAnchorKey) {
          setSelectedRowKeys(new Set([key]));
          setSelectionAnchorKey(key);
          return;
        }
        const anchorIdx = visibleSelectableOrder.indexOf(selectionAnchorKey);
        const targetIdx = visibleSelectableOrder.indexOf(key);
        if (anchorIdx === -1 || targetIdx === -1) {
          setSelectedRowKeys(new Set([key]));
          setSelectionAnchorKey(key);
          return;
        }
        const start = Math.min(anchorIdx, targetIdx);
        const end = Math.max(anchorIdx, targetIdx);
        setSelectedRowKeys(new Set(visibleSelectableOrder.slice(start, end + 1)));
        return;
      }

      if (selectedRowKeys.size === 1 && selectedRowKeys.has(key)) {
        setSelectedRowKeys(new Set());
        setSelectionAnchorKey(null);
        return;
      }

      setSelectedRowKeys(new Set([key]));
      setSelectionAnchorKey(key);
    },
    [selectedRowKeys, selectionAnchorKey, visibleSelectableOrder]
  );

  const getSelectedCopyLines = useCallback(() => {
    const taskLookup = new Map(projectTasks.map((t) => [t.id, t]));
    const keysInOrder = visibleSelectableOrder.filter((k) => selectedRowKeys.has(k));
    const lines: string[] = [];
    for (const key of keysInOrder) {
      if (key.startsWith('task:')) {
        const task = taskLookup.get(key.slice(5));
        if (task) lines.push(task.title);
      } else if (key.startsWith('sub:')) {
        const parts = key.split(':');
        const taskId = parts[1];
        const subId = parts.slice(2).join(':');
        const task = taskLookup.get(taskId);
        const sub = task?.subTasks?.find((s) => s.id === subId);
        if (task && sub) lines.push(`${task.title} › ${sub.title}`);
      }
    }
    return lines;
  }, [projectTasks, visibleSelectableOrder, selectedRowKeys]);

  const handleCopySelectedRows = useCallback(async () => {
    const lines = getSelectedCopyLines();
    if (lines.length === 0) return;
    const text = lines.join('\n');
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedSelectionNotice(true);
      window.setTimeout(() => setCopiedSelectionNotice(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  }, [getSelectedCopyLines]);

  const getSelectedTargets = useCallback(() => {
    const keysInOrder = visibleSelectableOrder.filter((k) => selectedRowKeys.has(k));
    const targets: Array<{ taskId: string; subTaskId?: string }> = [];
    for (const key of keysInOrder) {
      if (key.startsWith('task:')) {
        targets.push({ taskId: key.slice(5) });
      } else if (key.startsWith('sub:')) {
        const parts = key.split(':');
        const taskId = parts[1];
        const subTaskId = parts.slice(2).join(':');
        if (taskId && subTaskId) {
          targets.push({ taskId, subTaskId });
        }
      }
    }
    return targets;
  }, [visibleSelectableOrder, selectedRowKeys]);

  const handleBulkStatusChange = useCallback(
    async (nextStatus: TaskStatus) => {
      const targets = getSelectedTargets();
      if (targets.length === 0) return;
      for (const target of targets) {
        if (target.subTaskId) {
          await setSubTaskStatus(target.taskId, target.subTaskId, nextStatus);
        } else {
          await setTaskStatus(target.taskId, nextStatus);
        }
      }
    },
    [getSelectedTargets, setSubTaskStatus, setTaskStatus]
  );

  const handleBulkPriorityChange = useCallback(
    async (nextPriority: TaskPriority) => {
      const targets = getSelectedTargets();
      if (targets.length === 0) return;
      for (const target of targets) {
        if (target.subTaskId) {
          await updateSubTaskPriority(target.taskId, target.subTaskId, nextPriority);
        } else {
          await updateTaskPriority(target.taskId, nextPriority);
        }
      }
    },
    [getSelectedTargets, updateSubTaskPriority, updateTaskPriority]
  );

  const progressSummary = useMemo(() => {
    let inProgress = 0;
    let review = 0;
    let todo = 0;
    for (const task of openTasks) {
      if (task.status === 'in_progress') inProgress += 1;
      else if (task.status === 'review') review += 1;
      else todo += 1;
    }
    const done = completedTasks.length;
    const total = inProgress + review + todo + done;
    const donePct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { inProgress, review, todo, done, total, donePct };
  }, [openTasks, completedTasks.length]);

  // Total filtered tracked seconds per task group (non-duplicating parent + sub-task totals)
  const groupSecondsMap = useMemo(() => {
    const sumSeconds = (list: Task[]) =>
      list.reduce((sum, task) => sum + (taskRecordedMap.get(task.id) || 0), 0);
    const in_progress = sumSeconds(tasksByGroup.in_progress);
    const review = sumSeconds(tasksByGroup.review);
    const todo = sumSeconds(tasksByGroup.todo);
    const done = sumSeconds(completedTasks);
    const archived = sumSeconds(archivedTasks);
    const openTotal = in_progress + review + todo;
    const allVisible =
      taskCategoryFilter === 'all'
        ? openTotal + done + archived
        : taskCategoryFilter === 'done'
          ? done
          : taskCategoryFilter === 'in_progress'
            ? in_progress
            : taskCategoryFilter === 'review'
              ? review
              : todo;
    return {
      in_progress,
      review,
      todo,
      done,
      archived,
      openTotal,
      activeAndDone: openTotal + done,
      allVisible,
    };
  }, [tasksByGroup, completedTasks, archivedTasks, taskCategoryFilter, taskRecordedMap]);

  const taskTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of tasks) {
      map.set(t.id, t.title);
    }
    return map;
  }, [tasks]);

  // Today's recorded sessions scoped to selected project (or filtered All scope, excluding archived)
  const todayEntries = useMemo(
    () =>
      timeEntries.filter(
        (e) =>
          !e.archived &&
          e.dateKey === todayKey &&
          (!scopedProjectIds || scopedProjectIds.has(e.projectId))
      ),
    [timeEntries, todayKey, scopedProjectIds]
  );

  // Recent recorded sessions (across all dates, up to 25) so manual logs on earlier dates can also be edited on Focus Watch
  const recentEntries = useMemo(
    () =>
      timeEntries
        .filter((e) => !e.archived && (!scopedProjectIds || scopedProjectIds.has(e.projectId)))
        .slice(0, 25),
    [timeEntries, scopedProjectIds]
  );

  const visibleActivityEntries = activityTab === 'today' ? todayEntries : recentEntries;

  const todayTotalSeconds = useMemo(() => {
    const saved = todayEntries.reduce((sum, e) => sum + e.durationSeconds, 0);
    const live =
      activeTimer && (!scopedProjectIds || scopedProjectIds.has(activeTimer.projectId))
        ? elapsedSeconds
        : 0;
    return saved + live;
  }, [todayEntries, activeTimer, scopedProjectIds, elapsedSeconds]);

  // Weekly Goal % KPI metric (respects active project/client weekly cap when set, otherwise workspace weeklyTargetHours)
  const weeklyGoalStats = useMemo(() => {
    if (weeklyCapProgress && weeklyCapProgress.capHours > 0) {
      return {
        loggedHours: weeklyCapProgress.loggedHours,
        targetHours: weeklyCapProgress.capHours,
        percent: Math.round(weeklyCapProgress.percent),
        label: 'Weekly Cap',
      };
    }
    const { startKey, endKey } = getWeekBounds(new Date(), settings.workweekStart ?? 'monday');
    let weekSeconds = 0;
    for (const entry of timeEntries) {
      if (entry.archived) continue;
      if (entry.dateKey < startKey || entry.dateKey > endKey) continue;
      if (scopedProjectIds && !scopedProjectIds.has(entry.projectId)) continue;
      weekSeconds += entry.durationSeconds;
    }
    if (activeTimer && (!scopedProjectIds || scopedProjectIds.has(activeTimer.projectId))) {
      weekSeconds += elapsedSeconds;
    }
    const targetHours = Math.max(1, settings.weeklyTargetHours || 40);
    const loggedHours = weekSeconds / 3600;
    return {
      loggedHours,
      targetHours,
      percent: Math.round((loggedHours / targetHours) * 100),
      label: 'Weekly Goal',
    };
  }, [
    weeklyCapProgress,
    settings.workweekStart,
    settings.weeklyTargetHours,
    timeEntries,
    scopedProjectIds,
    activeTimer,
    elapsedSeconds,
  ]);

  // Active timer display metadata
  const activeProject = activeTimer
    ? projectMap.get(activeTimer.projectId) || null
    : null;
  const activeTask = activeTimer?.taskId
    ? tasks.find((t) => t.id === activeTimer.taskId) || null
    : null;
  const activeSubTask =
    activeTask && activeTimer?.subTaskId
      ? (activeTask.subTasks ?? []).find((s) => s.id === activeTimer.subTaskId) || null
      : null;

  const displayedClock = useMemo(() => {
    if (currentMode === 'focus_25') {
      const remaining = activeTimer
        ? Math.max(0, FOCUS_25_SECONDS - elapsedSeconds)
        : FOCUS_25_SECONDS;
      return formatTimerClock(remaining);
    }
    return formatTimerClock(activeTimer ? elapsedSeconds : 0);
  }, [currentMode, activeTimer, elapsedSeconds]);

  const handleModeSelect = async (mode: 'stopwatch' | 'focus_25') => {
    setDraftMode(mode);
    if (activeTimer) {
      await updateLiveTimer({
        projectId: activeTimer.projectId,
        taskId: activeTimer.taskId,
        description: activeTimer.description,
        workType: activeTimer.workType,
        billable: activeTimer.billable,
        mode: mode as TimerMode,
      });
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTaskTitle.trim();
    if (!title || !hasSelectedProject || !resolvedNewTaskProjectId) return;

    const parsedHours = parseFloat(newTaskHours);
    const estimatedMinutes =
      Number.isFinite(parsedHours) && parsedHours > 0
        ? Math.round(Math.min(1000, parsedHours) * 60)
        : 0;

    await createTask({
      projectId: resolvedNewTaskProjectId,
      title,
      notes: '',
      priority: newTaskPriority,
      status: newTaskStatus,
      estimatedMinutes,
      billable: newTaskBillable,
      dueDate: todayKey,
    });
    setNewTaskTitle('');
  };

  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const draggedTaskIdRef = useRef<string | null>(null);
  const [taskDropTarget, setTaskDropTarget] = useState<{
    id: string;
    position: 'before' | 'after';
  } | null>(null);
  const taskDropTargetRef = useRef<{
    id: string;
    position: 'before' | 'after';
  } | null>(null);

  const updateTaskDropTarget = (next: { id: string; position: 'before' | 'after' } | null) => {
    taskDropTargetRef.current = next;
    setTaskDropTarget((prev) =>
      prev?.id === next?.id && prev?.position === next?.position ? prev : next
    );
  };

  const clearTaskDragState = () => {
    draggedTaskIdRef.current = null;
    taskDropTargetRef.current = null;
    setDraggedTaskId(null);
    setTaskDropTarget(null);
    setDragOverGroupStatus(null);
  };

  const resolveNearestTaskDropTarget = (
    container: HTMLElement,
    clientY: number,
    sourceId: string
  ): { id: string; position: 'before' | 'after' } | null => {
    const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-task-row-id]'));
    let best: { id: string; position: 'before' | 'after'; dist: number } | null = null;
    for (const row of rows) {
      const id = row.dataset.taskRowId;
      if (!id || id === sourceId) continue;
      const rect = row.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      const dist = Math.abs(clientY - midY);
      if (!best || dist < best.dist) {
        best = { id, position: clientY < midY ? 'before' : 'after', dist };
      }
    }
    return best ? { id: best.id, position: best.position } : null;
  };

  const handleDropTask = async (
    targetTaskId: string,
    position: 'before' | 'after',
    explicitSourceId?: string | null
  ) => {
    const sourceId = explicitSourceId || draggedTaskIdRef.current || draggedTaskId;
    clearTaskDragState();
    if (!sourceId || sourceId === targetTaskId) return;
    const sourceTask = openTasks.find((t) => t.id === sourceId);
    const targetTask = openTasks.find((t) => t.id === targetTaskId);
    if (!sourceTask || !targetTask) return;

    if (focusGroupBy === 'status' && sourceTask.status !== targetTask.status) {
      await setTaskStatus(sourceId, targetTask.status);
    }

    const ids = openTasks.map((t) => t.id);
    const fromIdx = ids.indexOf(sourceId);
    if (fromIdx === -1 || !ids.includes(targetTaskId)) return;
    const nextIds = [...ids];
    nextIds.splice(fromIdx, 1);
    const updatedTargetIdx = nextIds.indexOf(targetTaskId);
    const insertAt = position === 'before' ? updatedTargetIdx : updatedTargetIdx + 1;
    nextIds.splice(insertAt, 0, sourceId);
    if (currentTaskSort !== 'manual') {
      setCurrentTaskSort('manual');
      saveCurrentTaskSort('manual');
    }
    const hasMissingOrder = openTasks.some((t) => typeof t.sortOrder !== 'number');
    if (
      !hasMissingOrder &&
      nextIds.every((id, idx) => id === ids[idx]) &&
      currentTaskSort === 'manual'
    ) {
      return;
    }
    await reorderTasks(nextIds);
  };

  const handleDropOnGroup = async (
    targetStatus: ActiveTaskGroupStatus,
    explicitSourceId?: string | null
  ) => {
    const sourceId = explicitSourceId || draggedTaskIdRef.current || draggedTaskId;
    const pendingDropTarget = taskDropTargetRef.current;
    clearTaskDragState();
    if (!sourceId) return;
    const sourceTask = openTasks.find((t) => t.id === sourceId);
    if (!sourceTask) return;
    if (sourceTask.status === targetStatus) {
      if (pendingDropTarget && pendingDropTarget.id !== sourceId) {
        const targetTask = openTasks.find((t) => t.id === pendingDropTarget.id);
        if (targetTask && targetTask.status === targetStatus) {
          await handleDropTask(pendingDropTarget.id, pendingDropTarget.position, sourceId);
        }
      }
      return;
    }
    await setTaskStatus(sourceId, targetStatus);
  };

  const primaryWatchTargetProject = useMemo(() => {
    if (selectedProject) return selectedProject;
    return projectMap.get(resolvedNewTaskProjectId) || activeProjects[0] || null;
  }, [selectedProject, projectMap, resolvedNewTaskProjectId, activeProjects]);

  const primaryWatchLockReason = useMemo(
    () => getProjectTrackingLockReason(primaryWatchTargetProject, clients),
    [primaryWatchTargetProject, clients]
  );

  const isPrimaryWatchLocked = !activeTimer && Boolean(primaryWatchLockReason);

  const handleUnlockPrimaryTargetProject = async () => {
    if (!primaryWatchTargetProject) return;
    if (primaryWatchTargetProject.status === 'archived') {
      await toggleProjectStatus(primaryWatchTargetProject.id, 'active');
    }
    if (primaryWatchTargetProject.completed) {
      await toggleProjectCompleted(primaryWatchTargetProject.id, false);
    }
    const parentClient = resolveClientForProject(primaryWatchTargetProject, clients);
    if (parentClient?.archived) {
      await toggleClientArchived(parentClient.id, false);
    }
  };

  const handlePrimaryTimerButton = async () => {
    if (activeTimer) {
      if (activeTimer.isPaused) {
        await resumeTimer();
      } else {
        await pauseTimer();
      }
      return;
    }

    const targetProject = primaryWatchTargetProject;
    if (targetProject && isProjectLockedForTracking(targetProject, clients)) {
      return;
    }
    const nextTask = targetProject
      ? openTasks.find((t) => t.projectId === targetProject.id)
      : openTasks.find((t) => !isProjectLockedForTracking(projectMap.get(t.projectId), clients)) ||
        null;

    await startTimer({
      projectId: nextTask?.projectId || targetProject?.id || '',
      taskId: nextTask?.id || '',
      description:
        nextTask?.title ||
        (targetProject ? `${targetProject.name} session` : 'Focus session'),
      workType: 'deep_work',
      billable: nextTask ? nextTask.billable !== false : newTaskBillable,
      mode: draftMode,
    });
  };

  const handleCreateFirstProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firstProjName.trim()) return;
    setCreatingFirstProj(true);
    try {
      const amount = Math.max(0, parseFloat(firstProjAmount) || 0);
      const id = await createProject({
        name: firstProjName.trim(),
        client: firstClientName.trim() || 'Personal',
        color: firstProjColor,
        billingType: firstProjBillingType,
        hourlyRate: firstProjBillingType === 'hourly' ? amount : 0,
        fixedAmount: firstProjBillingType === 'fixed' ? amount : 0,
        budgetHours: 0,
        deadline: firstProjDeadline,
      });
      setFirstProjName('');
      setFirstClientName('');
      setFirstProjDeadline('');
      onSelectProject(id);
    } finally {
      setCreatingFirstProj(false);
    }
  };

  const timerState: 'ready' | 'running' | 'paused' = !activeTimer
    ? 'ready'
    : activeTimer.isPaused
      ? 'paused'
      : 'running';

  const reticleToneClass =
    timerState === 'running'
      ? 'border-sky-500/80 dark:border-[#42D5F5]/85'
      : timerState === 'paused'
        ? 'border-amber-500/80 dark:border-[#F5B942]/80'
        : 'border-sky-500/40 dark:border-[#42D5F5]/40';

  const [clockHrs = '00', clockMin = '00', clockSec = '00'] = displayedClock.split(':');

  const idleTargetProject =
    selectedProject ||
    (allProjectFilter !== 'all' ? projectMap.get(allProjectFilter) || null : null);

  const targetProjectLabel = activeTimer
    ? (activeProject?.name || 'Focus Session').toUpperCase()
    : idleTargetProject
      ? idleTargetProject.name.toUpperCase()
      : 'ALL PROJECTS';

  const activeSessionSubtitle = activeTimer
    ? activeTask
      ? activeSubTask
        ? `${activeTask.title} › ${activeSubTask.title}`
        : activeTask.title
      : activeTimer.description || ''
    : '';

  // Right Sticky Focus Panel: Precision BIM/CAD Telemetry Instrument + Session Log
  const rightPanel = (
    <aside
      data-cadence-sidebar="right"
      className="w-full xl:w-[344px] 2xl:w-[364px] shrink-0 border-t xl:border-t-0 xl:border-l border-slate-200/90 dark:border-cadence-border bg-white/95 dark:bg-cadence-panel flex flex-col xl:sticky xl:top-[52px] xl:h-[calc(100vh-84px)] xl:overflow-hidden"
    >
      {/* Precision BIM/CAD Telemetry Instrument Housing */}
      <div className="p-4 sm:p-5 border-b border-slate-200/80 dark:border-cadence-border shrink-0">
        <div
          className={`relative rounded-[4px] border p-4 backdrop-blur-md transition-colors ${
            timerState === 'running'
              ? 'bg-sky-50/45 dark:bg-[#0D141D]/62 border-sky-400/70 dark:border-[#42D5F5]/55 shadow-[0_0_24px_-10px_rgba(66,213,245,0.35)]'
              : timerState === 'paused'
                ? 'bg-amber-50/45 dark:bg-[#13141A]/64 border-amber-400/70 dark:border-[#F5B942]/50 shadow-[0_0_20px_-12px_rgba(245,185,66,0.3)]'
                : 'bg-slate-50/65 dark:bg-[#0E151E]/60 border-slate-200/90 dark:border-cadence-border'
          }`}
        >
          {/* Crisp L-Shaped CAD Corner Reticles (#42D5F5 at 40% opacity when ready) */}
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute top-1.5 left-1.5 w-2.5 h-2.5 border-t-[1.5px] border-l-[1.5px] ${reticleToneClass}`}
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute top-1.5 right-1.5 w-2.5 h-2.5 border-t-[1.5px] border-r-[1.5px] ${reticleToneClass}`}
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute bottom-1.5 left-1.5 w-2.5 h-2.5 border-b-[1.5px] border-l-[1.5px] ${reticleToneClass}`}
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute bottom-1.5 right-1.5 w-2.5 h-2.5 border-b-[1.5px] border-r-[1.5px] ${reticleToneClass}`}
          />

          {/* Telemetry State Row + 1m Auto-Idle Guard + Pop-out */}
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 min-w-0">
              {timerState === 'running' ? (
                <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-cadence-cyan opacity-80" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-sky-500 dark:bg-cadence-cyan shadow-[0_0_8px_rgba(66,213,245,0.9)]" />
                </span>
              ) : timerState === 'paused' ? (
                <span
                  className="w-2 h-2 rounded-full bg-amber-500 dark:bg-cadence-warning shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <span
                  className="w-2 h-2 rounded-[1px] bg-slate-300 dark:bg-cadence-border shrink-0"
                  aria-hidden="true"
                />
              )}
              <span
                className={`font-mono text-[10.5px] font-semibold tracking-[0.16em] uppercase whitespace-nowrap ${
                  timerState === 'running'
                    ? 'text-sky-600 dark:text-cadence-cyan'
                    : timerState === 'paused'
                      ? 'text-amber-600 dark:text-cadence-warning'
                      : 'text-slate-500 dark:text-cadence-muted'
                }`}
              >
                {timerState === 'running'
                  ? 'RUNNING'
                  : activeTimer?.autoPausedIdle
                    ? 'PAUSED · IDLE'
                    : timerState === 'paused'
                      ? 'PAUSED'
                      : 'READY'}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => void toggleAutoPauseIdle()}
                title={
                  settings.autoPauseIdleEnabled
                    ? 'Auto-Pause 1m: ON (pauses timer after 1m system idle; click to disable during renders/exports)'
                    : 'Auto-Pause 1m: OFF (click to enable 1m system idle auto-pause)'
                }
                aria-pressed={settings.autoPauseIdleEnabled}
                aria-label={`Auto-Pause 1m: ${settings.autoPauseIdleEnabled ? 'ON' : 'OFF'}`}
                className={`h-6 px-1.5 inline-flex items-center gap-1 rounded-[4px] text-[10.5px] font-mono tabular-nums font-medium border transition-colors whitespace-nowrap ${
                  settings.autoPauseIdleEnabled
                    ? 'text-sky-700 dark:text-cadence-cyan bg-sky-500/10 dark:bg-cadence-cyan/10 border-sky-300/70 dark:border-cadence-cyan/35'
                    : 'text-slate-400 dark:text-cadence-muted bg-transparent border-transparent hover:text-slate-700 dark:hover:text-cadence-text hover:bg-slate-200/60 dark:hover:bg-cadence-card'
                }`}
              >
                <Timer className="w-3 h-3 shrink-0" />
                <span>1m {settings.autoPauseIdleEnabled ? 'ON' : 'OFF'}</span>
              </button>

              <button
                type="button"
                onClick={onOpenPopoutOverlay}
                title={isPopoutOpen ? 'Mini timer open' : 'Float mini timer'}
                aria-label="Float mini timer"
                className={`p-1 rounded-[4px] transition-colors ${
                  isPopoutOpen
                    ? 'text-sky-600 dark:text-cadence-cyan bg-sky-500/10 dark:bg-cadence-cyan/10'
                    : 'text-slate-400 dark:text-cadence-muted hover:text-slate-700 dark:hover:text-cadence-text hover:bg-slate-200/60 dark:hover:bg-cadence-card'
                }`}
              >
                <PictureInPicture2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Segmented Mode Toggle: Stopwatch / 25m Focus (Sharp 4px Geometry) */}
          <div className="mt-3">
            <div
              className="grid grid-cols-2 p-0.5 rounded-[4px] bg-slate-200/75 dark:bg-[#090E14] border border-slate-300/70 dark:border-cadence-border"
              role="tablist"
              aria-label="Timer mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={currentMode === 'stopwatch'}
                onClick={() => void handleModeSelect('stopwatch')}
                className={`h-7 px-2.5 text-[11.5px] font-mono font-medium rounded-[3px] transition-colors whitespace-nowrap ${
                  currentMode === 'stopwatch'
                    ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan border border-slate-200/80 dark:border-cadence-border/90 shadow-2xs'
                    : 'text-slate-500 dark:text-cadence-muted hover:text-slate-800 dark:hover:text-cadence-text border border-transparent'
                }`}
              >
                Stopwatch
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={currentMode === 'focus_25'}
                onClick={() => void handleModeSelect('focus_25')}
                className={`h-7 px-2.5 text-[11.5px] font-mono font-medium rounded-[3px] transition-colors whitespace-nowrap ${
                  currentMode === 'focus_25'
                    ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan border border-slate-200/80 dark:border-cadence-border/90 shadow-2xs'
                    : 'text-slate-500 dark:text-cadence-muted hover:text-slate-800 dark:hover:text-cadence-text border border-transparent'
                }`}
              >
                25m Focus
              </button>
            </div>
          </div>

          {/* Recessed Hardware LED Dot-Matrix Readout Bezel */}
          <div className="mt-3.5 mb-3.5">
            <DotMatrixClock
              hours={clockHrs}
              minutes={clockMin}
              seconds={clockSec}
              mode={currentMode}
              timerState={timerState}
              elapsedSeconds={activeTimer ? elapsedSeconds : 0}
              focusTotalSeconds={FOCUS_25_SECONDS}
            />

            {/* Structured Technical Target Telemetry Strip */}
            <div className="mt-2.5 px-2.5 py-1.5 rounded-[4px] bg-slate-100/80 dark:bg-[#090E14] border border-slate-200/80 dark:border-[#1E293B] flex flex-col gap-0.5">
              <div className="flex items-center justify-center gap-1.5 min-w-0 font-mono text-[11px] leading-snug">
                <span className="text-slate-400 dark:text-[#64748B] tracking-[0.1em] uppercase shrink-0">
                  TARGET //
                </span>
                <span
                  title={targetProjectLabel}
                  className="text-slate-700 dark:text-[#CBD5E1] font-medium tracking-[0.06em] uppercase truncate"
                >
                  {targetProjectLabel}
                </span>
              </div>
              {activeSessionSubtitle && (
                <p
                  title={activeSessionSubtitle}
                  className="text-center text-[11px] text-slate-500 dark:text-cadence-muted truncate"
                >
                  {activeSessionSubtitle}
                </p>
              )}
            </div>
          </div>

          {/* Precision Instrumentation Command Action Button (40px, 4px radius) */}
          <button
            type="button"
            disabled={isPrimaryWatchLocked}
            title={isPrimaryWatchLocked ? primaryWatchLockReason || 'Tracking locked' : undefined}
            onClick={() => void handlePrimaryTimerButton()}
            className={`w-full h-10 inline-flex items-center justify-center gap-2 rounded-[4px] border font-mono text-[12px] font-semibold uppercase tracking-[0.14em] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-sky-500 dark:focus-visible:ring-[#42D5F5] dark:focus-visible:ring-offset-[#0E151E] ${
              isPrimaryWatchLocked
                ? 'bg-slate-100/80 dark:bg-cadence-panel/60 text-slate-400 dark:text-cadence-muted border-slate-200 dark:border-cadence-border cursor-not-allowed opacity-75'
                : timerState === 'running'
                  ? 'cadence-running-cmd bg-sky-500/12 hover:bg-sky-500/20 text-sky-700 border-sky-600 dark:bg-[rgba(66,213,245,0.14)] dark:hover:bg-[rgba(66,213,245,0.22)] dark:border-[#42D5F5] dark:text-[#42D5F5]'
                  : timerState === 'paused'
                    ? 'bg-amber-500/12 hover:bg-amber-500/20 text-amber-700 border-amber-500 dark:bg-[rgba(245,185,66,0.14)] dark:hover:bg-[rgba(245,185,66,0.24)] dark:border-[#F5B942] dark:text-[#F5B942]'
                    : 'bg-sky-500/12 hover:bg-sky-500/20 text-sky-700 border-sky-600 dark:bg-[rgba(66,213,245,0.14)] dark:hover:bg-[rgba(66,213,245,0.24)] dark:border-[#42D5F5] dark:text-[#42D5F5]'
            }`}
          >
            {isPrimaryWatchLocked ? (
              <>
                <Archive className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {primaryWatchTargetProject?.status === 'archived'
                    ? 'ARCHIVED · TRACKING LOCKED'
                    : 'COMPLETED · TRACKING LOCKED'}
                </span>
              </>
            ) : timerState === 'running' ? (
              <>
                <Pause className="w-3.5 h-3.5 fill-current shrink-0" />
                <span>PAUSE FOCUS</span>
              </>
            ) : timerState === 'paused' ? (
              <>
                <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                <span>RESUME FOCUS</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                <span>START FOCUS</span>
              </>
            )}
          </button>

          {isPrimaryWatchLocked && primaryWatchTargetProject && (
            <div className="mt-2.5 rounded-[4px] border border-amber-500/35 dark:border-cadence-warning/40 bg-amber-50/75 dark:bg-cadence-warning/10 px-2.5 py-2 flex items-center justify-between gap-2">
              <p className="text-[11px] leading-snug text-amber-800 dark:text-amber-200/90">
                {primaryWatchLockReason}
              </p>
              <button
                type="button"
                onClick={() => void handleUnlockPrimaryTargetProject()}
                className="shrink-0 h-7 px-2.5 rounded-[4px] border border-amber-500/50 dark:border-cadence-warning/50 bg-white/80 dark:bg-cadence-card hover:bg-amber-500/15 text-amber-800 dark:text-cadence-warning font-mono text-[10.5px] font-semibold uppercase tracking-[0.06em] transition-colors whitespace-nowrap"
              >
                {primaryWatchTargetProject.status === 'archived' ? 'Unarchive' : 'Reopen'}
              </button>
            </div>
          )}

          {/* Quiet Finish / Discard Controls (Only visible while a session is active) */}
          {activeTimer && (
            <div className="mt-2.5 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => void stopAndSaveTimer()}
                className="flex-1 h-8 inline-flex items-center justify-center gap-1.5 rounded-[4px] font-mono text-[11.5px] font-medium uppercase tracking-[0.06em] text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-card hover:bg-slate-100 dark:hover:bg-cadence-border/60 border border-slate-200 dark:border-cadence-border transition-colors"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>Stop &amp; Save</span>
              </button>
              <button
                type="button"
                onClick={() => void discardTimer()}
                className="px-2.5 h-8 rounded-[4px] font-mono text-[11.5px] font-medium uppercase tracking-[0.06em] text-slate-400 dark:text-cadence-muted hover:text-red-600 dark:hover:text-red-400 transition-colors"
              >
                Discard
              </button>
            </div>
          )}

          {/* Live Input Activity Counters (visible while a session is active) */}
          {activeTimer && (
            <div className="mt-3.5 pt-3 border-t border-slate-200/80 dark:border-cadence-border/80 grid grid-cols-3 gap-2">
              <div
                className="rounded-[4px] bg-white dark:bg-[#080C10] border border-slate-200/80 dark:border-[#1E293B] px-2 py-1.5 text-center"
                title={`Cursor travel: ${formatCursorDistance(liveActivity.mouseDistancePx)}`}
              >
                <div className="inline-flex items-center justify-center gap-1 text-[9.5px] font-mono font-medium uppercase tracking-[0.12em] text-slate-400 dark:text-[#64748B]">
                  <MousePointer2 className="w-2.5 h-2.5" />
                  <span>Moves</span>
                </div>
                <p className="mt-0.5 font-mono tabular-nums text-[12.5px] font-semibold text-slate-800 dark:text-cadence-text">
                  {formatCompactCount(liveActivity.mouseMoves)}
                </p>
              </div>
              <div className="rounded-[4px] bg-white dark:bg-[#080C10] border border-slate-200/80 dark:border-[#1E293B] px-2 py-1.5 text-center">
                <div className="inline-flex items-center justify-center gap-1 text-[9.5px] font-mono font-medium uppercase tracking-[0.12em] text-slate-400 dark:text-[#64748B]">
                  <MousePointerClick className="w-2.5 h-2.5" />
                  <span>Clicks</span>
                </div>
                <p className="mt-0.5 font-mono tabular-nums text-[12.5px] font-semibold text-slate-800 dark:text-cadence-text">
                  {formatCompactCount(liveActivity.mouseClicks)}
                </p>
              </div>
              <div className="rounded-[4px] bg-white dark:bg-[#080C10] border border-slate-200/80 dark:border-[#1E293B] px-2 py-1.5 text-center">
                <div className="inline-flex items-center justify-center gap-1 text-[9.5px] font-mono font-medium uppercase tracking-[0.12em] text-slate-400 dark:text-[#64748B]">
                  <Keyboard className="w-2.5 h-2.5" />
                  <span>Keys</span>
                </div>
                <p className="mt-0.5 font-mono tabular-nums text-[12.5px] font-semibold text-slate-800 dark:text-cadence-text">
                  {formatCompactCount(liveActivity.keyPresses)}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Compact Session Log List (Today / Recent) with 4px Custom Dark Hairline Scrollbar */}
      <div className="flex-1 px-4 sm:px-5 py-4 flex flex-col min-h-0">
        <div className="flex items-center justify-between gap-2 mb-3 shrink-0">
          <div className="inline-flex items-center p-0.5 rounded-[4px] bg-slate-100 dark:bg-[#090E14] border border-slate-200/80 dark:border-cadence-border">
            <button
              type="button"
              onClick={() => setActivityTab('today')}
              className={`px-2 py-0.5 text-[11px] font-medium rounded-[3px] transition-colors whitespace-nowrap font-mono tabular-nums ${
                activityTab === 'today'
                  ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan shadow-2xs'
                  : 'text-slate-500 dark:text-cadence-muted hover:text-slate-800 dark:hover:text-cadence-text'
              }`}
            >
              Today{todayTotalSeconds > 0 ? ` · ${formatHoursMinutes(todayTotalSeconds)}` : ''}
            </button>
            <button
              type="button"
              onClick={() => setActivityTab('recent')}
              className={`px-2 py-0.5 text-[11px] font-medium rounded-[3px] transition-colors whitespace-nowrap font-mono tabular-nums ${
                activityTab === 'recent'
                  ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan shadow-2xs'
                  : 'text-slate-500 dark:text-cadence-muted hover:text-slate-800 dark:hover:text-cadence-text'
              }`}
            >
              Recent{recentEntries.length > 0 ? ` (${recentEntries.length})` : ''}
            </button>
          </div>

          <button
            type="button"
            onClick={() => onOpenManualEntry(null)}
            className="inline-flex items-center gap-1 text-[12px] font-mono font-medium text-slate-500 dark:text-cadence-muted hover:text-sky-600 dark:hover:text-cadence-cyan transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Log</span>
          </button>
        </div>

        {visibleActivityEntries.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-[12.5px] text-slate-400 dark:text-cadence-muted leading-[1.55]">
              {activityTab === 'today'
                ? 'No sessions recorded today yet.'
                : 'No time logs recorded yet.'}
            </p>
          </div>
        ) : (
          <ul className="cadence-thin-scroll space-y-1.5 overflow-y-auto pr-1 flex-1 min-h-0">
            {visibleActivityEntries.map((entry) => {
              const proj = projectMap.get(entry.projectId);
              const linkedTaskTitle = entry.taskId ? taskTitleMap.get(entry.taskId) : null;
              const showDatePrefix = activityTab === 'recent' || entry.dateKey !== todayKey;
              return (
                <li
                  key={entry.id}
                  onClick={() => onInspectItem?.({ kind: 'timeEntry', id: entry.id })}
                  title="Click to inspect, or click the pencil icon to edit logged time"
                  className="group py-2 px-2.5 rounded-[4px] border border-transparent hover:border-slate-200/80 dark:hover:border-cadence-border bg-slate-50/50 dark:bg-cadence-card/45 hover:bg-slate-100/80 dark:hover:bg-cadence-card transition-colors cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      <span
                        className="mt-1.5 w-1.5 h-1.5 rounded-[1px] shrink-0"
                        style={{ backgroundColor: proj?.color || '#64748B' }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-slate-800 dark:text-cadence-text truncate">
                          {entry.description || linkedTaskTitle || proj?.name || 'Work session'}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-cadence-muted font-mono tabular-nums truncate">
                          {showDatePrefix ? `${formatShortDate(entry.dateKey)} · ` : ''}
                          {proj ? `${proj.name} · ` : ''}
                          {formatTimeRange(entry.startTime, entry.endTime)}
                        </p>
                        {linkedTaskTitle &&
                          entry.description &&
                          entry.description.trim() !== linkedTaskTitle.trim() && (
                            <p className="mt-0.5 text-[11px] text-slate-400 dark:text-cadence-muted/80 truncate">
                              Task: {linkedTaskTitle}
                            </p>
                          )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0 pt-0.5">
                      <span className="text-[12px] font-mono tabular-nums font-medium text-slate-600 dark:text-cadence-text">
                        {formatHoursMinutes(entry.durationSeconds)}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenManualEntry(entry);
                        }}
                        aria-label={`Edit time log ${entry.description || proj?.name || ''}`}
                        title="Edit logged time"
                        className="p-1 rounded-[3px] text-slate-400 dark:text-cadence-muted hover:text-sky-600 dark:hover:text-cadence-cyan hover:bg-sky-50 dark:hover:bg-cadence-cyan/10 transition-colors"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );

  // First-run minimal onboarding when no projects exist at all
  if (projects.length === 0) {
    return (
      <div className="flex flex-col xl:flex-row min-h-[calc(100vh-84px)]">
        <div className="flex-1 min-w-0 px-6 sm:px-10 lg:px-14 py-10 lg:py-16">
          <div className="max-w-md mx-auto rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border p-6 sm:p-7">
            <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-sky-600 dark:text-cadence-cyan mb-1.5">
              Workspace Setup
            </p>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-cadence-text">
              Start your workspace
            </h1>
            <p className="mt-2 text-sm text-slate-500 dark:text-cadence-muted leading-[1.55]">
              Add your first client and project to organize tasks and track working hours.
            </p>

            <form
              onSubmit={(e) => void handleCreateFirstProject(e)}
              className="mt-7 space-y-4"
            >
              <div>
                <label className="block text-[12.5px] font-medium text-slate-600 dark:text-cadence-muted mb-1.5">
                  Client
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.PROJECT_CLIENT_MAX}
                  value={firstClientName}
                  onChange={(e) => setFirstClientName(e.target.value)}
                  placeholder="e.g., Acme Corp"
                  className="w-full h-10 px-3 text-sm bg-white dark:bg-cadence-panel text-slate-900 dark:text-cadence-text border border-slate-200 dark:border-cadence-border rounded-lg placeholder:text-slate-400 dark:placeholder:text-cadence-muted/60 focus:outline-none focus:border-sky-500 dark:focus:border-cadence-cyan"
                />
              </div>

              <div>
                <label className="block text-[12.5px] font-medium text-slate-600 dark:text-cadence-muted mb-1.5">
                  Project
                </label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.PROJECT_NAME_MAX}
                  value={firstProjName}
                  onChange={(e) => setFirstProjName(e.target.value)}
                  placeholder="e.g., Website Redesign"
                  className="w-full h-10 px-3 text-sm bg-white dark:bg-cadence-panel text-slate-900 dark:text-cadence-text border border-slate-200 dark:border-cadence-border rounded-lg placeholder:text-slate-400 dark:placeholder:text-cadence-muted/60 focus:outline-none focus:border-sky-500 dark:focus:border-cadence-cyan"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="block text-[12.5px] font-medium text-slate-600 dark:text-cadence-muted mb-1.5">
                    Billing
                  </span>
                  <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-100 dark:bg-cadence-panel border border-slate-200/80 dark:border-cadence-border rounded-lg h-10 items-center">
                    <button
                      type="button"
                      onClick={() => {
                        setFirstProjBillingType('fixed');
                        setFirstProjAmount('1500');
                      }}
                      className={`h-8 text-sm font-medium rounded-md transition-colors ${
                        firstProjBillingType === 'fixed'
                          ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-text'
                          : 'text-slate-500 dark:text-cadence-muted'
                      }`}
                    >
                      Fixed
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFirstProjBillingType('hourly');
                        setFirstProjAmount(String(settings.defaultHourlyRate));
                      }}
                      className={`h-8 text-sm font-medium rounded-md transition-colors ${
                        firstProjBillingType === 'hourly'
                          ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-text'
                          : 'text-slate-500 dark:text-cadence-muted'
                      }`}
                    >
                      Hourly
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[12.5px] font-medium text-slate-600 dark:text-cadence-muted mb-1.5">
                    {firstProjBillingType === 'fixed' ? 'Value ($)' : 'Rate ($/h)'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={firstProjAmount}
                    onChange={(e) => setFirstProjAmount(e.target.value)}
                    className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-white dark:bg-cadence-panel text-slate-900 dark:text-cadence-text border border-slate-200 dark:border-cadence-border rounded-lg focus:outline-none focus:border-sky-500 dark:focus:border-cadence-cyan [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12.5px] font-medium text-slate-600 dark:text-cadence-muted mb-1.5">
                  Deadline <span className="font-normal text-slate-400 dark:text-cadence-muted/75">(optional)</span>
                </label>
                <input
                  type="date"
                  value={firstProjDeadline}
                  onChange={(e) => setFirstProjDeadline(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-white dark:bg-cadence-panel text-slate-900 dark:text-cadence-text border border-slate-200 dark:border-cadence-border rounded-lg focus:outline-none focus:border-sky-500 dark:focus:border-cadence-cyan"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                {PROJECT_PALETTE.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setFirstProjColor(hex)}
                    className={`w-5 h-5 rounded-full transition-transform ${
                      firstProjColor === hex
                        ? 'scale-110 ring-2 ring-offset-2 ring-slate-900 dark:ring-cadence-cyan dark:ring-offset-cadence-card'
                        : 'opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: hex }}
                    aria-label={`Select color ${hex}`}
                  />
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-3">
                <button
                  type="submit"
                  disabled={creatingFirstProj || !firstProjName.trim()}
                  className="h-10 inline-flex items-center gap-2 px-4 text-sm font-medium text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-40 rounded-lg transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create Project</span>
                </button>
                <button
                  type="button"
                  onClick={() => void loadSampleWorkspace()}
                  className="h-10 px-4 text-sm font-medium text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text border border-slate-200 dark:border-cadence-border hover:bg-slate-50 dark:hover:bg-cadence-panel rounded-lg transition-colors"
                >
                  Load Sample Data
                </button>
              </div>
            </form>
          </div>
        </div>

        {rightPanel}
      </div>
    );
  }

  const isTrackingInScope = Boolean(
    activeTimer &&
      !activeTimer.isPaused &&
      (!scopedProjectIds || scopedProjectIds.has(activeTimer.projectId))
  );
  const weeklyGoalClampedPct = Math.min(100, Math.max(0, weeklyGoalStats.percent));
  const weeklyGoalTone =
    weeklyCapProgress?.tone === 'red'
      ? 'red'
      : weeklyCapProgress?.tone === 'amber'
        ? 'amber'
        : weeklyGoalStats.percent >= 100
          ? 'emerald'
          : 'cyan';

  return (
    <div className="flex flex-col xl:flex-row min-h-[calc(100vh-84px)]">
      {/* Center Priority Queue */}
      <div className="flex-1 min-w-0 px-5 sm:px-8 lg:px-10 py-6 lg:py-8">
        <div className="max-w-[840px] mx-auto">
          {/* Header: Either "All Projects" with Client/Project filters OR single Project header */}
          {isAllScope || !selectedProject ? (
            <header className="pb-5 border-b border-slate-200/80 dark:border-cadence-border/80">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-sky-600 dark:text-cadence-cyan mb-1">
                    01 · Priority Queue
                  </p>
                  <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-slate-900 dark:text-cadence-text">
                    All Projects
                  </h1>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={onOpenWrapUp}
                    className="h-8 px-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-card hover:bg-slate-50 dark:hover:bg-cadence-panel border border-slate-200/90 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap"
                  >
                    <BookOpen className="w-3.5 h-3.5 text-sky-600 dark:text-cadence-cyan shrink-0" />
                    <span>Daily Wrap-Up</span>
                  </button>
                  <div className="hidden sm:flex items-center gap-2 px-3 h-8 rounded-lg bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400 dark:text-cadence-muted">
                      Scope Total
                    </span>
                    <span className="font-mono tabular-nums text-[13px] font-semibold text-slate-900 dark:text-cadence-text">
                      {formatDecimalHours(selectedProjectTotalSeconds, 2)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Clean inline Client & Project filter bar */}
              <div className="mt-3.5 flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter focus tasks by client"
                  value={allClientFilter}
                  onChange={(e) => setAllClientFilter(e.target.value)}
                  className="h-8 px-2.5 text-[13px] bg-white dark:bg-cadence-card text-slate-700 dark:text-cadence-text border border-slate-200 dark:border-cadence-border rounded-lg focus:outline-none focus:border-sky-500 dark:focus:border-cadence-cyan"
                >
                  <option value="all" className="bg-white dark:bg-cadence-panel">
                    All Clients ({activeClients.length})
                  </option>
                  {activeClients.map((c) => (
                    <option key={c.id} value={c.id} className="bg-white dark:bg-cadence-panel">
                      {c.name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter focus tasks by project"
                  value={allProjectFilter}
                  onChange={(e) => setAllProjectFilter(e.target.value)}
                  className="h-8 px-2.5 text-[13px] bg-white dark:bg-cadence-card text-slate-700 dark:text-cadence-text border border-slate-200 dark:border-cadence-border rounded-lg focus:outline-none focus:border-sky-500 dark:focus:border-cadence-cyan"
                >
                  <option value="all" className="bg-white dark:bg-cadence-panel">
                    All Active Projects ({allScopeAvailableProjects.length})
                  </option>
                  {allScopeAvailableProjects.map((p) => (
                    <option key={p.id} value={p.id} className="bg-white dark:bg-cadence-panel">
                      {allClientFilter === 'all' && p.client ? `${p.client} · ` : ''}
                      {p.name}
                    </option>
                  ))}
                </select>

                {(allClientFilter !== 'all' || allProjectFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setAllClientFilter('all');
                      setAllProjectFilter('all');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 h-8 text-[12.5px] font-medium text-sky-600 dark:text-cadence-cyan hover:text-sky-700 dark:hover:text-sky-300 transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                )}
              </div>
            </header>
          ) : (
            <header className="pb-5 border-b border-slate-200/80 dark:border-cadence-border/80">
              <div className="flex items-center gap-1.5 text-[12px] font-mono text-slate-500 dark:text-cadence-muted mb-1.5">
                {selectedProjectClient ? (
                  <button
                    type="button"
                    onClick={() =>
                      onInspectItem?.({ kind: 'client', id: selectedProjectClient.id })
                    }
                    title="Inspect client details"
                    className="hover:text-slate-900 dark:hover:text-cadence-text transition-colors"
                  >
                    {selectedProjectClient.name}
                  </button>
                ) : (
                  <span>{selectedProject.client || 'Personal'}</span>
                )}
                <ChevronRight className="w-3.5 h-3.5 text-slate-300 dark:text-cadence-muted/60 shrink-0" />
                <span className="text-slate-700 dark:text-cadence-text truncate">
                  {selectedProject.name}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onInspectItem?.({ kind: 'project', id: selectedProject.id })}
                  title="Click to inspect, edit, archive, or delete project"
                  className="group/proj flex items-center gap-2.5 min-w-0 text-left"
                >
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      selectedProject.status === 'archived' ? 'opacity-50' : ''
                    }`}
                    style={{ backgroundColor: selectedProject.color }}
                    aria-hidden="true"
                  />
                  <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-slate-900 dark:text-cadence-text group-hover/proj:text-sky-600 dark:group-hover/proj:text-cadence-cyan transition-colors truncate">
                    {selectedProject.name}
                  </h1>
                  {selectedProject.completed && (
                    <span className="text-[11.5px] font-mono uppercase tracking-wider px-2 py-0.5 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-cadence-success shrink-0">
                      Done
                    </span>
                  )}
                  {selectedProject.status === 'archived' && (
                    <span className="text-[11.5px] font-mono uppercase tracking-wider px-2 py-0.5 rounded border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-cadence-warning shrink-0">
                      Archived
                    </span>
                  )}
                  {!selectedProject.completed &&
                    selectedProject.status !== 'archived' &&
                    selectedProject.priority === 'high' && (
                      <span className="text-[11.5px] font-mono uppercase tracking-wider px-2 py-0.5 rounded border border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400 shrink-0">
                        High Priority
                      </span>
                    )}
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  {!selectedProject.isSystemMisc && (
                    <button
                      type="button"
                      onClick={() =>
                        void toggleProjectCompleted(
                          selectedProject.id,
                          !selectedProject.completed
                        )
                      }
                      title={
                        selectedProject.completed
                          ? 'Project completed — click to mark as running'
                          : 'Tick when this project is successfully completed'
                      }
                      className={`inline-flex items-center gap-1.5 h-8 px-2.5 text-[13px] font-medium rounded-lg border transition-colors whitespace-nowrap ${
                        selectedProject.completed
                          ? 'text-emerald-700 dark:text-cadence-success bg-emerald-50 dark:bg-cadence-success/10 hover:bg-emerald-100 dark:hover:bg-cadence-success/15 border-emerald-200/80 dark:border-cadence-success/30'
                          : 'text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-card hover:bg-slate-50 dark:hover:bg-cadence-panel border-slate-200/90 dark:border-cadence-border'
                      }`}
                    >
                      {selectedProject.completed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-cadence-success shrink-0" />
                      ) : (
                        <Circle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="hidden sm:inline">
                        {selectedProject.completed ? 'Completed' : 'Mark Complete'}
                      </span>
                    </button>
                  )}
                  {selectedProjectStaleness?.isStale && (
                    <button
                      type="button"
                      onClick={() =>
                        onDraftCheckIn({
                          projectId: selectedProject.id,
                          projectName: selectedProject.name,
                          clientName:
                            selectedProjectClient?.name || selectedProject.client || '',
                          daysSinceActivity: selectedProjectStaleness.daysSinceActivity,
                        })
                      }
                      title={`No activity or reply for ${selectedProjectStaleness.daysSinceActivity} days — draft a quick check-in`}
                      className="inline-flex items-center gap-1.5 h-8 px-2.5 text-[13px] font-medium text-amber-700 dark:text-cadence-warning bg-amber-50 dark:bg-cadence-warning/10 hover:bg-amber-100 dark:hover:bg-cadence-warning/15 border border-amber-200/80 dark:border-cadence-warning/30 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Mail className="w-3.5 h-3.5 shrink-0" />
                      <span>Draft Check-In</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenWrapUp}
                    title="Open today's end-of-day digest"
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 text-[13px] font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-card hover:bg-slate-50 dark:hover:bg-cadence-panel border border-slate-200/90 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap"
                  >
                    <BookOpen className="w-3.5 h-3.5 text-sky-600 dark:text-cadence-cyan shrink-0" />
                    <span className="hidden sm:inline">Daily Wrap-Up</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onInspectItem?.({ kind: 'project', id: selectedProject.id })}
                    title="View project details, keywords, edit, archive, or delete"
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 text-[13px] font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-card hover:bg-slate-50 dark:hover:bg-cadence-panel border border-slate-200/90 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Info className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">Details</span>
                  </button>
                </div>
              </div>

              {selectedProject.status === 'archived' && (
                <div className="mt-3.5 px-3.5 py-2.5 rounded-lg bg-amber-50/60 dark:bg-cadence-card border border-amber-200/80 dark:border-cadence-warning/30 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-[12.5px] text-slate-700 dark:text-cadence-text min-w-0">
                    <Archive className="w-3.5 h-3.5 text-amber-600 dark:text-cadence-warning shrink-0" />
                    <span>
                      This project is archived ({selectedProject.completed ? 'completed' : 'incomplete'}). Open Details to restore or manage it.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onInspectItem?.({ kind: 'project', id: selectedProject.id })}
                    className="inline-flex items-center gap-1.5 text-[13px] font-medium text-sky-600 dark:text-cadence-cyan hover:text-sky-700 dark:hover:text-sky-300 transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>Open Details</span>
                  </button>
                </div>
              )}

              {/* Read-only project metrics (click any metric to open safe Details Modal) */}
              <div
                onClick={() => onInspectItem?.({ kind: 'project', id: selectedProject.id })}
                title="Click to inspect or edit project settings"
                className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-slate-500 dark:text-cadence-muted cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-800 dark:text-cadence-text font-mono tabular-nums">
                    {projectEconomics?.type === 'fixed'
                      ? `Fixed ${formatCurrency(projectEconomics.value)}`
                      : `Hourly ${formatCurrency(projectEconomics?.rate || 0)}/h`}
                  </span>
                  {projectEconomics?.type === 'fixed' &&
                    projectEconomics.effectiveRate !== null && (
                      <span className="text-[12px] font-mono tabular-nums text-emerald-600 dark:text-cadence-success">
                        ({formatCurrency(projectEconomics.effectiveRate, 2)}/h eff.)
                      </span>
                    )}
                  {projectEconomics?.type === 'hourly' && projectEconomics.earned > 0 && (
                    <span className="text-[12px] font-mono tabular-nums text-emerald-600 dark:text-cadence-success">
                      ({formatCurrency(projectEconomics.earned, 2)} earned)
                    </span>
                  )}
                </div>

                <span className="text-slate-300 dark:text-cadence-border" aria-hidden="true">
                  |
                </span>

                <div className="flex items-center gap-1.5">
                  <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-cadence-text">
                    {formatDecimalHours(selectedProjectTotalSeconds, 2)}
                  </span>
                  <span>total tracked</span>
                </div>

                {(() => {
                  const deadlineMeta = getDeadlineMeta(
                    selectedProject.deadline,
                    selectedProject.status === 'archived' || Boolean(selectedProject.completed)
                  );
                  if (!deadlineMeta) return null;
                  const toneClass =
                    deadlineMeta.tone === 'overdue'
                      ? 'text-red-600 dark:text-red-400'
                      : deadlineMeta.tone === 'soon'
                        ? 'text-amber-600 dark:text-cadence-warning'
                        : deadlineMeta.tone === 'archived'
                          ? 'text-slate-400 dark:text-cadence-muted'
                          : 'text-slate-700 dark:text-cadence-text';
                  return (
                    <>
                      <span className="text-slate-300 dark:text-cadence-border" aria-hidden="true">
                        |
                      </span>
                      <span className={`inline-flex items-center gap-1.5 ${toneClass}`}>
                        <Calendar className="w-3.5 h-3.5 shrink-0" />
                        <span className="font-medium font-mono tabular-nums">
                          Due {deadlineMeta.formattedDate}
                        </span>
                        <span className="text-[12px] opacity-80">
                          ({deadlineMeta.relativeLabel})
                        </span>
                      </span>
                    </>
                  );
                })()}

                {selectedProject.matchKeywords && selectedProject.matchKeywords.length > 0 && (
                  <>
                    <span className="text-slate-300 dark:text-cadence-border" aria-hidden="true">
                      |
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-[12px] text-slate-500 dark:text-cadence-muted">
                      <Tag className="w-3 h-3 shrink-0" />
                      <span className="truncate max-w-[220px]">
                        {selectedProject.matchKeywords.join(', ')}
                      </span>
                    </span>
                  </>
                )}
              </div>
            </header>
          )}

          {/* 3 Compact KPI Summary Cards: TODAY HOURS · WEEKLY GOAL % · OPEN TASKS */}
          <section
            aria-label="Focus summary metrics"
            className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-3"
          >
            {/* KPI 1: TODAY HOURS */}
            <div className="rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border px-4 py-3 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-mono font-semibold uppercase tracking-[0.13em] text-slate-500 dark:text-cadence-muted">
                  Today Hours
                </span>
                {isTrackingInScope ? (
                  <span className="inline-flex items-center gap-1 text-[10.5px] font-mono font-semibold text-sky-600 dark:text-cadence-cyan">
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-cadence-cyan animate-pulse" />
                    <span>LIVE</span>
                  </span>
                ) : (
                  <span className="text-[10.5px] font-mono tabular-nums text-slate-400 dark:text-cadence-muted/80">
                    {todayEntries.length} {todayEntries.length === 1 ? 'log' : 'logs'}
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <span
                  className={`font-mono tabular-nums text-[22px] font-semibold leading-none tracking-tight ${
                    isTrackingInScope
                      ? 'text-sky-600 dark:text-cadence-cyan'
                      : 'text-slate-900 dark:text-cadence-text'
                  }`}
                >
                  {formatDecimalHours(todayTotalSeconds, 2)}
                </span>
                <span className="font-mono tabular-nums text-[11.5px] text-slate-400 dark:text-cadence-muted">
                  {formatHoursMinutes(todayTotalSeconds)}
                </span>
              </div>
            </div>

            {/* KPI 2: WEEKLY GOAL % */}
            <div className="rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border px-4 py-3 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-mono font-semibold uppercase tracking-[0.13em] text-slate-500 dark:text-cadence-muted">
                  {weeklyGoalStats.label === 'Weekly Cap' ? 'Weekly Cap %' : 'Weekly Goal %'}
                </span>
                <span className="font-mono tabular-nums text-[11px] text-slate-400 dark:text-cadence-muted">
                  {weeklyGoalStats.loggedHours.toFixed(1)}h / {weeklyGoalStats.targetHours}h
                </span>
              </div>
              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <span
                  className={`font-mono tabular-nums text-[22px] font-semibold leading-none tracking-tight ${
                    weeklyGoalTone === 'red'
                      ? 'text-red-600 dark:text-red-400'
                      : weeklyGoalTone === 'amber'
                        ? 'text-amber-600 dark:text-cadence-warning'
                        : weeklyGoalTone === 'emerald'
                          ? 'text-emerald-600 dark:text-cadence-success'
                          : 'text-slate-900 dark:text-cadence-text'
                  }`}
                >
                  {weeklyGoalStats.percent}%
                </span>
                <div className="w-20 h-1.5 rounded-full bg-slate-200/90 dark:bg-cadence-border/70 overflow-hidden shrink-0">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      weeklyGoalTone === 'red'
                        ? 'bg-red-500'
                        : weeklyGoalTone === 'amber'
                          ? 'bg-amber-500 dark:bg-cadence-warning'
                          : weeklyGoalTone === 'emerald'
                            ? 'bg-emerald-500 dark:bg-cadence-success'
                            : 'bg-sky-500 dark:bg-cadence-cyan'
                    }`}
                    style={{ width: `${weeklyGoalClampedPct}%` }}
                  />
                </div>
              </div>
            </div>

            {/* KPI 3: OPEN TASKS */}
            <div className="rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border px-4 py-3 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10.5px] font-mono font-semibold uppercase tracking-[0.13em] text-slate-500 dark:text-cadence-muted">
                  Open Tasks
                </span>
                <span className="font-mono tabular-nums text-[11px] text-emerald-600 dark:text-cadence-success">
                  {progressSummary.done} done
                </span>
              </div>
              <div className="mt-1.5 flex items-baseline justify-between gap-2">
                <span className="font-mono tabular-nums text-[22px] font-semibold leading-none tracking-tight text-slate-900 dark:text-cadence-text">
                  {openTasks.length}
                </span>
                <span className="font-mono tabular-nums text-[11px] text-slate-400 dark:text-cadence-muted truncate">
                  {progressSummary.inProgress} active · {progressSummary.review} review
                </span>
              </div>
            </div>
          </section>

          {/* Priority Queue & Task Input Section */}
          <section className="pt-5">
            {/* Quick-Add Task Bar (visible only when a project is selected) */}
            {hasSelectedProject && (
            <form
              onSubmit={(e) => void handleAddTask(e)}
              className="flex flex-col gap-2 p-2.5 rounded-xl bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border focus-within:border-sky-500/70 dark:focus-within:border-cadence-cyan/60 transition-colors"
            >
              {/* First full line: Task name */}
              <input
                ref={quickAddTaskInputRef}
                type="text"
                maxLength={FIELD_LIMITS.TASK_TITLE_MAX}
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder="Add a task to your queue..."
                className="w-full min-w-0 h-9 px-2 text-sm bg-transparent text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted/65 focus:outline-none"
              />

              {/* Second line: Options */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-cadence-border/70">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  {isAllScope && allProjectFilter === 'all' && allScopeAvailableProjects.length > 0 && (
                    <select
                      aria-label="Project for new task"
                      value={resolvedNewTaskProjectId}
                      onChange={(e) => setNewTaskProjectId(e.target.value)}
                      className="h-8 max-w-[180px] px-2.5 text-[12.5px] font-medium bg-slate-50 dark:bg-cadence-panel text-slate-700 dark:text-cadence-text border border-slate-200/80 dark:border-cadence-border rounded-lg focus:outline-none focus:border-sky-500 dark:focus:border-cadence-cyan shrink-0"
                    >
                      {allScopeAvailableProjects.map((p) => (
                        <option key={p.id} value={p.id} className="bg-white dark:bg-cadence-panel">
                          {p.name}
                        </option>
                      ))}
                    </select>
                  )}

                  <div
                    className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-cadence-panel border border-slate-200/70 dark:border-cadence-border/80"
                    role="group"
                    aria-label="Task time estimate"
                  >
                    {ESTIMATE_OPTIONS.map((opt) => {
                      const presetHours = String(opt.minutes / 60);
                      const parsed =
                        newTaskHours.trim() === '' ? NaN : parseFloat(newTaskHours);
                      const isSelected =
                        Number.isFinite(parsed) && parsed === opt.minutes / 60;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => setNewTaskHours(presetHours)}
                          className={`px-2 py-1 text-[12.5px] font-mono tabular-nums rounded-md transition-colors ${
                            isSelected
                              ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan font-semibold'
                              : 'text-slate-500 dark:text-cadence-muted hover:text-slate-800 dark:hover:text-cadence-text'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}

                    <span
                      className="mx-0.5 h-4 w-px bg-slate-300/80 dark:bg-cadence-border"
                      aria-hidden="true"
                    />

                    <div
                      className="inline-flex items-center bg-white dark:bg-cadence-bg rounded-md px-1.5 h-6 border border-slate-200/80 dark:border-cadence-border"
                      title="Custom estimated hours"
                    >
                      <input
                        type="number"
                        min="0"
                        max="1000"
                        step="0.25"
                        value={newTaskHours}
                        onChange={(e) => setNewTaskHours(e.target.value)}
                        placeholder="0"
                        aria-label="Custom estimated hours"
                        className="w-9 text-right font-mono tabular-nums text-[12.5px] font-medium bg-transparent text-slate-900 dark:text-cadence-text placeholder:text-slate-400 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      />
                      <span className="ml-0.5 text-[11.5px] font-mono text-slate-400 dark:text-cadence-muted">
                        h
                      </span>
                    </div>
                  </div>

                  <select
                    aria-label="New task category"
                    title="Initial task group category"
                    value={newTaskStatus}
                    onChange={(e) => setNewTaskStatus(e.target.value as ActiveTaskGroupStatus)}
                    className={`h-8 px-2 text-[12px] font-medium rounded-lg border transition-colors focus:outline-none shrink-0 ${GROUP_STYLE_MAP[newTaskStatus].selectClass}`}
                  >
                    <option value="todo" className="bg-white dark:bg-cadence-panel text-slate-900 dark:text-cadence-text">
                      To Do
                    </option>
                    <option value="in_progress" className="bg-white dark:bg-cadence-panel text-slate-900 dark:text-cadence-text">
                      In Progress
                    </option>
                    <option value="review" className="bg-white dark:bg-cadence-panel text-slate-900 dark:text-cadence-text">
                      In Review
                    </option>
                  </select>

                  <PriorityFlagButton
                    priority={newTaskPriority}
                    onChange={setNewTaskPriority}
                    size="md"
                    showCaret
                    align="left"
                    ariaLabel="New task priority"
                  />

                  <label
                    className={`h-8 inline-flex items-center gap-1.5 px-2.5 rounded-lg border text-[12px] font-medium cursor-pointer select-none transition-colors shrink-0 ${
                      newTaskBillable
                        ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-cadence-success'
                        : 'bg-slate-50 dark:bg-cadence-panel border-slate-200/80 dark:border-cadence-border text-slate-500 dark:text-cadence-muted hover:text-slate-700 dark:hover:text-cadence-text'
                    }`}
                    title={
                      newTaskBillable
                        ? 'Billable task (click to uncheck)'
                        : 'Non-billable task (click to mark billable)'
                    }
                  >
                    <input
                      type="checkbox"
                      checked={newTaskBillable}
                      onChange={(e) => setNewTaskBillable(e.target.checked)}
                      className="sr-only"
                      aria-label="Billable task"
                    />
                    <span
                      className={`w-3.5 h-3.5 rounded-[4px] inline-flex items-center justify-center border transition-colors ${
                        newTaskBillable
                          ? 'bg-emerald-600 dark:bg-cadence-success border-emerald-600 dark:border-cadence-success text-white dark:text-cadence-bg'
                          : 'border-slate-300 dark:border-cadence-border bg-transparent text-transparent'
                      }`}
                    >
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </span>
                    <span>Billable</span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={!newTaskTitle.trim()}
                  className="h-8 ml-auto inline-flex items-center gap-1 px-3.5 text-[13px] font-medium text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-35 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            </form>
            )}

            {/* Task Queue */}
            <div className={hasSelectedProject ? 'mt-5' : ''}>
              {/* Task Customization Header with Separate Tabs (Date, Billing, Status, Priority, Sorting) */}
              {(projectTasks.length > 0 || hasActiveTaskFilter) && (() => {
                const dateBadgeLabel =
                  taskDatePreset === 'all'
                    ? null
                    : taskDatePreset === 'today'
                      ? 'Today'
                      : taskDatePreset === 'yesterday'
                        ? 'Yesterday'
                        : taskDatePreset === 'week'
                          ? 'Week'
                          : taskDatePreset === 'month'
                            ? 'Month'
                            : taskDatePreset === 'single'
                              ? formatShortDate(taskSingleDate || todayKey)
                              : 'Range';
                const loggedBadgeLabel =
                  taskLoggedHoursFilter === 'yes'
                    ? 'Yes'
                    : taskLoggedHoursFilter === 'no'
                      ? 'No'
                      : null;
                const billingBadgeLabel =
                  taskBillableFilter === 'billable'
                    ? 'Billable'
                    : taskBillableFilter === 'non_billable'
                      ? 'Non-Bill.'
                      : null;
                const statusBadgeLabel =
                  taskCategoryFilter === 'all'
                    ? null
                    : taskCategoryFilter === 'done'
                      ? 'Done'
                      : GROUP_STYLE_MAP[taskCategoryFilter].label;
                const priorityBadgeLabel =
                  taskPriorityFilter === 'all'
                    ? null
                    : taskPriorityFilter === 'high'
                      ? 'High'
                      : taskPriorityFilter === 'medium'
                        ? 'Med'
                        : 'Low';
                const groupBadgeLabel =
                  focusGroupBy === 'status'
                    ? null
                    : FOCUS_TASK_GROUP_BY_OPTIONS.find((opt) => opt.value === focusGroupBy)
                        ?.shortLabel ?? null;
                const sortBadgeLabel =
                  currentTaskSort !== 'manual'
                    ? FOCUS_TASK_SORT_OPTIONS.find((opt) => opt.value === currentTaskSort)?.label ??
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
                      taskLoggedHoursFilter === 'no'
                        ? 'bg-amber-500 dark:bg-[#F5B942]'
                        : 'bg-emerald-500 dark:bg-[#34D399]',
                  },
                  {
                    id: 'billing',
                    label: 'Billing',
                    icon: DollarSign,
                    activeBadge: billingBadgeLabel,
                    dotClass:
                      taskBillableFilter === 'non_billable'
                        ? 'bg-amber-500 dark:bg-[#F5B942]'
                        : 'bg-emerald-500 dark:bg-[#34D399]',
                  },
                  {
                    id: 'status',
                    label: 'Status',
                    icon: CheckCircle2,
                    activeBadge: statusBadgeLabel,
                    dotClass: 'bg-sky-500 dark:bg-[#42D5F5]',
                  },
                  {
                    id: 'priority',
                    label: 'Priority',
                    icon: Flag,
                    activeBadge: priorityBadgeLabel,
                    dotClass:
                      taskPriorityFilter === 'high'
                        ? 'bg-red-500'
                        : taskPriorityFilter === 'medium'
                          ? 'bg-amber-500 dark:bg-[#F5B942]'
                          : 'bg-sky-500 dark:bg-[#42D5F5]',
                  },
                  {
                    id: 'grouping',
                    label: 'Group By',
                    icon: Layers,
                    activeBadge: groupBadgeLabel,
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

                const datePresets: ReadonlyArray<{ value: TaskDateFilterPreset; label: string }> = [
                  { value: 'all', label: 'All Dates' },
                  { value: 'today', label: 'Today' },
                  { value: 'yesterday', label: 'Yesterday' },
                  { value: 'week', label: 'This Week' },
                  { value: 'month', label: 'This Month' },
                  { value: 'single', label: 'Select Date' },
                  { value: 'custom', label: 'Date Range' },
                ];

                return (
                  <div className="mb-3.5 rounded-[4px] bg-white dark:bg-[#111821] border border-slate-200/90 dark:border-[#293746] overflow-hidden">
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
                                  setTaskCustomizationTab((prev) =>
                                    prev === tab.id ? null : tab.id
                                  )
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
                        {hasActiveTaskFilter && (
                          <span
                            title={`${formatDecimalHours(groupSecondsMap.allVisible, 2)} total across matching tasks`}
                            className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]"
                          >
                            {fullyFilteredProjectTasks.length}/{projectTasks.length} ·{' '}
                            <span className="text-sky-600 dark:text-[#42D5F5] font-semibold">
                              {groupSecondsMap.allVisible > 0
                                ? formatHoursMinutes(groupSecondsMap.allVisible)
                                : '0h'}
                            </span>
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={resetTaskCustomization}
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
                          onClick={() =>
                            setTaskCustomizationTab((prev) => (prev ? null : 'date'))
                          }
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
                        className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center gap-2"
                      >
                        <div
                          role="group"
                          aria-label="Filter tasks by date preset"
                          className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-[4px] bg-slate-100/90 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746]"
                        >
                          {datePresets.map((opt) => {
                            const active = taskDatePreset === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                aria-pressed={active}
                                onClick={() => {
                                  setTaskDatePreset(opt.value);
                                  setCompletedPage(1);
                                  setArchivedPage(1);
                                }}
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

                        {taskDatePreset === 'single' && (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setTaskSingleDate((d) => shiftDateKey(d || todayKey, -1));
                                setCompletedPage(1);
                                setArchivedPage(1);
                              }}
                              title="Previous day"
                              aria-label="Previous day"
                              className="h-7 w-7 inline-flex items-center justify-center rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#42D5F5] hover:border-slate-300 dark:hover:border-[#42D5F5]/55 transition-colors"
                            >
                              <ChevronLeft className="w-3.5 h-3.5" />
                            </button>
                            <input
                              type="date"
                              aria-label="Selected task date"
                              value={taskSingleDate}
                              onChange={(e) => {
                                setTaskSingleDate(e.target.value);
                                setCompletedPage(1);
                                setArchivedPage(1);
                              }}
                              className="h-7 px-2 text-[12px] font-mono tabular-nums rounded-[4px] bg-slate-50 dark:bg-[#151E28] text-slate-800 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                setTaskSingleDate((d) => shiftDateKey(d || todayKey, 1));
                                setCompletedPage(1);
                                setArchivedPage(1);
                              }}
                              title="Next day"
                              aria-label="Next day"
                              className="h-7 w-7 inline-flex items-center justify-center rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#42D5F5] hover:border-slate-300 dark:hover:border-[#42D5F5]/55 transition-colors"
                            >
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                            {taskSingleDate !== todayKey && (
                              <button
                                type="button"
                                onClick={() => {
                                  setTaskSingleDate(todayKey);
                                  setCompletedPage(1);
                                  setArchivedPage(1);
                                }}
                                className="h-7 px-2 text-[11px] font-mono font-medium rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-[#9BB0C6] hover:text-sky-600 dark:hover:text-[#42D5F5] hover:border-sky-300 dark:hover:border-[#42D5F5]/55 transition-colors"
                              >
                                Today
                              </button>
                            )}
                          </div>
                        )}

                        {taskDatePreset === 'custom' && (
                          <div className="inline-flex flex-wrap items-center gap-1.5">
                            <input
                              type="date"
                              aria-label="Filter tasks start date"
                              value={taskDateFrom}
                              onChange={(e) => {
                                setTaskDateFrom(e.target.value);
                                setCompletedPage(1);
                                setArchivedPage(1);
                              }}
                              className="h-7 px-2 text-[12px] font-mono tabular-nums rounded-[4px] bg-slate-50 dark:bg-[#151E28] text-slate-800 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                            />
                            <span className="text-[11.5px] font-mono text-slate-400 dark:text-[#64748B]">
                              to
                            </span>
                            <input
                              type="date"
                              aria-label="Filter tasks end date"
                              value={taskDateTo}
                              onChange={(e) => {
                                setTaskDateTo(e.target.value);
                                setCompletedPage(1);
                                setArchivedPage(1);
                              }}
                              className="h-7 px-2 text-[12px] font-mono tabular-nums rounded-[4px] bg-slate-50 dark:bg-[#151E28] text-slate-800 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                            />
                          </div>
                        )}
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
                                count: allGroupLoggedHoursCounts.all,
                                activeClass:
                                  'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] border-slate-200/90 dark:border-[#42D5F5]/50 shadow-2xs',
                              },
                              {
                                value: 'yes',
                                label: 'Yes',
                                count: allGroupLoggedHoursCounts.yes,
                                activeClass:
                                  'bg-emerald-50 dark:bg-[#34D399]/16 text-emerald-700 dark:text-[#34D399] border-emerald-300/90 dark:border-[#34D399]/55 shadow-2xs',
                              },
                              {
                                value: 'no',
                                label: 'No',
                                count: allGroupLoggedHoursCounts.no,
                                activeClass:
                                  'bg-amber-50 dark:bg-[#F5B942]/16 text-amber-700 dark:text-[#F5B942] border-amber-300/90 dark:border-[#F5B942]/55 shadow-2xs',
                              },
                            ] as const
                          ).map((opt) => {
                            const active = taskLoggedHoursFilter === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                aria-pressed={active}
                                onClick={() => {
                                  setTaskLoggedHoursFilter(opt.value);
                                  setCompletedPage(1);
                                  setArchivedPage(1);
                                }}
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
                                count: allGroupBillableCounts.all,
                                activeClass:
                                  'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] border-slate-200/90 dark:border-[#42D5F5]/50 shadow-2xs',
                              },
                              {
                                value: 'billable',
                                label: 'Billable',
                                count: allGroupBillableCounts.billable,
                                activeClass:
                                  'bg-emerald-50 dark:bg-[#34D399]/16 text-emerald-700 dark:text-[#34D399] border-emerald-300/90 dark:border-[#34D399]/55 shadow-2xs',
                              },
                              {
                                value: 'non_billable',
                                label: 'Non-Billable',
                                count: allGroupBillableCounts.nonBillable,
                                activeClass:
                                  'bg-amber-50 dark:bg-[#F5B942]/16 text-amber-700 dark:text-[#F5B942] border-amber-300/90 dark:border-[#F5B942]/55 shadow-2xs',
                              },
                            ] as const
                          ).map((opt) => {
                            const active = taskBillableFilter === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                aria-pressed={active}
                                onClick={() => {
                                  setTaskBillableFilter(opt.value);
                                  setCompletedPage(1);
                                  setArchivedPage(1);
                                }}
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
                          Applies across Open, Completed &amp; Archived groups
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
                          aria-label="Filter all task groups by status"
                          className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-[4px] bg-slate-100/90 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746]"
                        >
                          <button
                            type="button"
                            role="tab"
                            aria-selected={taskCategoryFilter === 'all'}
                            onClick={() => setTaskCategoryFilter('all')}
                            className={`h-6.5 px-2.5 rounded-[3px] text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                              taskCategoryFilter === 'all'
                                ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] shadow-2xs border border-slate-200/80 dark:border-[#42D5F5]/50'
                                : 'text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA] border border-transparent'
                            }`}
                          >
                            All ({openTasks.length + completedTasks.length})
                          </button>
                          {FOCUS_TASK_GROUPS.map((g) => {
                            const count = tasksByGroup[g.status].length;
                            const active = taskCategoryFilter === g.status;
                            return (
                              <button
                                key={g.status}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                onClick={() => setTaskCategoryFilter(g.status)}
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
                            aria-selected={taskCategoryFilter === 'done'}
                            onClick={() => setTaskCategoryFilter('done')}
                            className={`h-6.5 px-2.5 inline-flex items-center gap-1.5 rounded-[3px] text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                              taskCategoryFilter === 'done'
                                ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] shadow-2xs border border-slate-200/80 dark:border-[#34D399]/55'
                                : 'text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA] border border-transparent'
                            }`}
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-cadence-success"
                              aria-hidden="true"
                            />
                            <span>Done ({completedTasks.length})</span>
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
                          value={taskPriorityFilter}
                          onChange={(next) => {
                            setTaskPriorityFilter(next);
                            setCompletedPage(1);
                            setArchivedPage(1);
                          }}
                          counts={allGroupPriorityCounts}
                        />
                        <span className="text-[11px] font-mono text-slate-400 dark:text-[#64748B]">
                          Filter by urgency level across all groups
                        </span>
                      </div>
                    )}

                    {taskCustomizationTab === 'grouping' && (() => {
                      const activeGroupCount =
                        focusGroupBy === 'status'
                          ? FOCUS_TASK_GROUPS.filter((g) => tasksByGroup[g.status].length > 0).length
                          : isDynamicGrouping
                            ? openDynamicGroups.length
                            : 0;
                      const allActiveCollapsed =
                        focusGroupBy === 'status'
                          ? FOCUS_TASK_GROUPS.filter((g) => tasksByGroup[g.status].length > 0).every(
                              (g) => collapsedGroups[g.status]
                            )
                          : isDynamicGrouping && openDynamicGroups.length > 0
                            ? openDynamicGroups.every((g) => Boolean(collapsedDynamicGroups[g.key]))
                            : false;

                      const handleToggleAllGroups = () => {
                        const nextCollapsed = !allActiveCollapsed;
                        if (focusGroupBy === 'status') {
                          setCollapsedGroups({
                            in_progress: nextCollapsed,
                            review: nextCollapsed,
                            todo: nextCollapsed,
                          });
                        } else if (isDynamicGrouping) {
                          const nextMap: Record<string, boolean> = {};
                          for (const g of openDynamicGroups) {
                            nextMap[g.key] = nextCollapsed;
                          }
                          setCollapsedDynamicGroups(nextMap);
                        }
                      };

                      return (
                        <div
                          role="tabpanel"
                          aria-label="Group-wise presentation"
                          className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div
                            role="group"
                            aria-label="Group tasks by"
                            className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-[4px] bg-slate-100/90 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746]"
                          >
                            {FOCUS_TASK_GROUP_BY_OPTIONS.map((opt) => {
                              const active = focusGroupBy === opt.value;
                              return (
                                <button
                                  key={opt.value}
                                  type="button"
                                  aria-pressed={active}
                                  onClick={() => handleFocusGroupByChange(opt.value)}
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
                                  <span>{opt.label}</span>
                                </button>
                              );
                            })}
                          </div>

                          {focusGroupBy !== 'none' && activeGroupCount > 0 && (
                            <div className="inline-flex items-center gap-2 shrink-0">
                              <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-[#64748B]">
                                {activeGroupCount}{' '}
                                {activeGroupCount === 1 ? 'group' : 'groups'}
                                {isDynamicGrouping && completedDynamicGroups.length > 0
                                  ? ` · ${completedDynamicGroups.length} in Completed`
                                  : ''}
                              </span>
                              <button
                                type="button"
                                onClick={handleToggleAllGroups}
                                className="h-6.5 px-2 rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-[11px] font-medium text-slate-600 dark:text-[#9BB0C6] hover:text-sky-600 dark:hover:text-[#42D5F5] hover:border-sky-300 dark:hover:border-[#42D5F5]/55 transition-colors whitespace-nowrap"
                              >
                                {allActiveCollapsed ? 'Expand all' : 'Collapse all'}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {taskCustomizationTab === 'sorting' && (
                      <div
                        role="tabpanel"
                        aria-label="Sorting and layout customization"
                        className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center gap-3"
                      >
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-[#64748B]">
                          <span>Group By</span>
                          <select
                            aria-label="Group tasks by"
                            value={focusGroupBy}
                            onChange={(e) =>
                              handleFocusGroupByChange(e.target.value as FocusTaskGroupBy)
                            }
                            className="h-7 px-2 text-[12px] font-sans normal-case tracking-normal font-medium bg-slate-50 dark:bg-[#151E28] text-slate-700 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] rounded-[4px] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                          >
                            {FOCUS_TASK_GROUP_BY_OPTIONS.map((opt) => (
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
                          <span>Open Sort</span>
                          <select
                            aria-label="Sort open tasks"
                            value={currentTaskSort}
                            onChange={(e) =>
                              handleCurrentTaskSortChange(e.target.value as CurrentTaskSort)
                            }
                            className="h-7 px-2 text-[12px] font-sans normal-case tracking-normal font-medium bg-slate-50 dark:bg-[#151E28] text-slate-700 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] rounded-[4px] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                          >
                            {FOCUS_TASK_SORT_OPTIONS.map((opt) => (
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
                          <span>Done Sort</span>
                          <select
                            aria-label="Sort completed tasks"
                            value={completedTaskSort}
                            onChange={(e) =>
                              handleCompletedTaskSortChange(
                                e.target.value as CompletedTaskSort
                              )
                            }
                            className="h-7 px-2 text-[12px] font-sans normal-case tracking-normal font-medium bg-slate-50 dark:bg-[#151E28] text-slate-700 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] rounded-[4px] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                          >
                            {COMPLETED_TASK_SORT_OPTIONS.map((opt) => (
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
                      </div>
                    )}
                  </div>
                );
              })()}

              {openTasks.length === 0 && completedTasks.length === 0 && archivedTasks.length === 0 ? (
                <div className="py-14 px-6 text-center rounded-xl bg-white dark:bg-cadence-card border border-dashed border-slate-200 dark:border-cadence-border">
                  <p className="text-sm font-medium text-slate-700 dark:text-cadence-text">
                    {hasActiveTaskFilter
                      ? 'No tasks match the active filters.'
                      : selectedProject
                        ? `No tasks in ${selectedProject.name} yet.`
                        : 'No tasks match the current filter.'}
                  </p>
                  <p className="mt-1 text-[12.5px] text-slate-500 dark:text-cadence-muted">
                    {taskDatePreset !== 'all'
                      ? 'Date filter checks due date, created/completed date, and logged time across all task groups.'
                      : hasSelectedProject
                        ? 'Add a task above, then right-click any task for timer, edit, details, or capture options.'
                        : 'Select a project to add a task, or right-click any task for timer, edit, details, or capture options.'}
                  </p>
                  {hasActiveTaskFilter && (
                    <button
                      type="button"
                      onClick={resetAllTaskFilters}
                      className="mt-3 h-7 px-3 inline-flex items-center gap-1.5 rounded-[4px] border border-sky-300/90 dark:border-[#42D5F5]/50 bg-sky-50/80 dark:bg-[#42D5F5]/12 text-[12px] font-medium text-sky-700 dark:text-[#42D5F5] hover:bg-sky-100 dark:hover:bg-[#42D5F5]/20 transition-colors"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset filters</span>
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {/* Work Progress Overview Bar */}
                  {progressSummary.total > 0 && (
                    <div className="mb-4 rounded-xl border border-slate-200/90 dark:border-cadence-border bg-white dark:bg-cadence-card px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                        <span className="font-medium text-slate-700 dark:text-cadence-text font-mono tabular-nums">
                          Progress · {progressSummary.done}/{progressSummary.total} Done ({progressSummary.donePct}%)
                          <span
                            title={`${formatDecimalHours(groupSecondsMap.activeAndDone, 2)} total${taskDateBounds ? ' in selected date range' : ''}`}
                            className="ml-2 text-sky-600 dark:text-[#42D5F5] font-semibold"
                          >
                            · {groupSecondsMap.activeAndDone > 0 ? formatHoursMinutes(groupSecondsMap.activeAndDone) : '0h'}
                          </span>
                        </span>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-sky-500 dark:bg-cadence-cyan" aria-hidden="true" />
                            <span>In Progress {progressSummary.inProgress}</span>
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-amber-500 dark:bg-cadence-warning" aria-hidden="true" />
                            <span>In Review {progressSummary.review}</span>
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-slate-400 dark:bg-cadence-muted" aria-hidden="true" />
                            <span>To Do {progressSummary.todo}</span>
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-emerald-500 dark:bg-cadence-success" aria-hidden="true" />
                            <span>Done {progressSummary.done}</span>
                          </span>
                        </div>
                      </div>
                      <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-cadence-border/70 overflow-hidden flex">
                        {progressSummary.done > 0 && (
                          <div
                            className="h-full bg-emerald-500 dark:bg-cadence-success transition-all"
                            style={{ width: `${(progressSummary.done / progressSummary.total) * 100}%` }}
                          />
                        )}
                        {progressSummary.inProgress > 0 && (
                          <div
                            className="h-full bg-sky-500 dark:bg-cadence-cyan transition-all"
                            style={{ width: `${(progressSummary.inProgress / progressSummary.total) * 100}%` }}
                          />
                        )}
                        {progressSummary.review > 0 && (
                          <div
                            className="h-full bg-amber-500 dark:bg-cadence-warning transition-all"
                            style={{ width: `${(progressSummary.review / progressSummary.total) * 100}%` }}
                          />
                        )}
                      </div>
                    </div>
                  )}

                  {/* Compact Multi-Selection Action Strip */}
                  {selectedRowKeys.size > 1 && (
                    <div
                      data-selection-toolbar="true"
                      className="mb-2.5 px-3 py-1.5 rounded-lg border border-sky-400/70 dark:border-[#42D5F5]/60 bg-sky-50/90 dark:bg-[#42D5F5]/[0.12] flex flex-wrap items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono tabular-nums font-semibold text-sky-800 dark:text-[#E0F7FF] shrink-0">
                          {selectedRowKeys.size} selected
                        </span>
                        <span className="hidden sm:inline-block h-3.5 w-px bg-sky-400/40 dark:bg-[#42D5F5]/30" />
                        <div className="flex items-center gap-1" role="group" aria-label="Bulk status">
                          {(
                            [
                              {
                                value: 'todo' as TaskStatus,
                                label: 'To Do',
                                dot: 'bg-slate-400 dark:bg-[#9BB0C6]',
                              },
                              {
                                value: 'in_progress' as TaskStatus,
                                label: 'In Progress',
                                dot: 'bg-sky-500 dark:bg-[#42D5F5]',
                              },
                              {
                                value: 'review' as TaskStatus,
                                label: 'In Review',
                                dot: 'bg-amber-500 dark:bg-[#F5B942]',
                              },
                              {
                                value: 'done' as TaskStatus,
                                label: 'Done',
                                dot: 'bg-emerald-500 dark:bg-[#34D399]',
                              },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => void handleBulkStatusChange(opt.value)}
                              title={`Set ${selectedRowKeys.size} selected items to ${opt.label}`}
                              className="h-6 px-2 inline-flex items-center gap-1 rounded-[4px] border border-slate-300/90 dark:border-[#293746] bg-white/90 dark:bg-[#0B0F14]/80 text-slate-700 dark:text-[#D9E6F2] hover:border-sky-400 dark:hover:border-[#42D5F5]/70 hover:bg-sky-50 dark:hover:bg-[#151E28] font-medium transition-colors whitespace-nowrap"
                            >
                              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${opt.dot}`} />
                              <span>{opt.label}</span>
                            </button>
                          ))}
                        </div>
                        <span className="hidden md:inline-block h-3.5 w-px bg-sky-400/40 dark:bg-[#42D5F5]/30" />
                        <div className="flex items-center gap-1" role="group" aria-label="Bulk priority">
                          {(
                            [
                              {
                                value: 'high' as TaskPriority,
                                label: 'High',
                                cls: 'text-rose-600 dark:text-[#F87171] hover:border-rose-400/70 dark:hover:border-[#EF4444]/60',
                              },
                              {
                                value: 'medium' as TaskPriority,
                                label: 'Med',
                                cls: 'text-amber-600 dark:text-[#F5B942] hover:border-amber-400/70 dark:hover:border-[#F5B942]/60',
                              },
                              {
                                value: 'low' as TaskPriority,
                                label: 'Low',
                                cls: 'text-sky-600 dark:text-[#42D5F5] hover:border-sky-400/70 dark:hover:border-[#42D5F5]/60',
                              },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() => void handleBulkPriorityChange(opt.value)}
                              title={`Set ${selectedRowKeys.size} selected items to ${opt.label} priority`}
                              className={`h-6 px-2 inline-flex items-center gap-1 rounded-[4px] border border-slate-300/90 dark:border-[#293746] bg-white/90 dark:bg-[#0B0F14]/80 hover:bg-slate-50 dark:hover:bg-[#151E28] font-medium transition-colors whitespace-nowrap ${opt.cls}`}
                            >
                              <Flag className="w-2.5 h-2.5 shrink-0" />
                              <span>{opt.label}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 ml-auto">
                        <button
                          type="button"
                          onClick={() => void handleCopySelectedRows()}
                          className="h-6 px-2.5 inline-flex items-center gap-1 rounded-[4px] border border-sky-500/45 dark:border-[#42D5F5]/55 bg-white dark:bg-[#0B0F14]/80 text-sky-700 dark:text-[#42D5F5] hover:bg-sky-100 dark:hover:bg-[#42D5F5]/20 font-medium transition-colors"
                        >
                          <Copy className="w-3 h-3 shrink-0" />
                          <span>{copiedSelectionNotice ? 'Copied' : 'Copy'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRowKeys(new Set());
                            setSelectionAnchorKey(null);
                          }}
                          className="h-6 px-2 inline-flex items-center gap-1 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white/80 dark:bg-[#0B0F14]/60 text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-white transition-colors"
                        >
                          <X className="w-3 h-3 shrink-0" />
                          <span>Clear</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Open Tasks with Group Categories */}
                  {taskCategoryFilter !== 'done' && (openTasks.length > 0 || taskCategoryFilter !== 'all') && (() => {
                    const renderOpenTaskRow = (
                      task: Task,
                      allowGroupDrag: boolean,
                      serialNumber: number
                    ) => {
                      const isRunningThis =
                        activeTimer?.taskId === task.id &&
                        !activeTimer.subTaskId &&
                        !activeTimer.isPaused;
                      const isPausedThis =
                        activeTimer?.taskId === task.id &&
                        !activeTimer.subTaskId &&
                        activeTimer.isPaused;
                      const isAnySubRunningThis =
                        activeTimer?.taskId === task.id &&
                        Boolean(activeTimer.subTaskId) &&
                        !activeTimer.isPaused;
                      const isActiveTrackingRow = isRunningThis || isAnySubRunningThis;
                      const taskBreakdown = taskTimeBreakdownMap.get(task.id);
                      const recordedSecs = taskBreakdown?.totalSeconds || 0;
                      const taskLoggedDatesMeta = formatLoggedDatesMeta(
                        taskLoggedDatesMap.get(task.id)
                      );
                      const recordedBreakdownTooltip =
                        taskBreakdown && taskBreakdown.subTaskSeconds > 0
                          ? `Total: ${formatHoursMinutes(taskBreakdown.totalSeconds)} (Main task: ${
                              taskBreakdown.directSeconds > 0
                                ? formatHoursMinutes(taskBreakdown.directSeconds)
                                : '0m'
                            } + Sub-tasks: ${formatHoursMinutes(taskBreakdown.subTaskSeconds)})`
                          : undefined;
                      const canDragThis = allowGroupDrag || openTasks.length > 1;
                      const isDraggingThis = draggedTaskId === task.id;
                      const dropPos =
                        taskDropTarget?.id === task.id ? taskDropTarget.position : null;
                      const numberLabel =
                        task.issueNumber?.trim() || String(serialNumber).padStart(2, '0');
                      const visibleSubTasks = getVisibleSubTasksForTask(task);
                      const subCount = visibleSubTasks.length;
                      const isSubsExpanded = Boolean(expandedSubTaskIds[task.id]);

                      const taskSelectionKey = `task:${task.id}`;
                      const isTaskSelected = selectedRowKeys.has(taskSelectionKey);

                      return (
                        <li
                          key={task.id}
                          data-task-row-id={task.id}
                          data-selectable-row="true"
                          aria-selected={isTaskSelected}
                          draggable={canDragThis && activeInlineSubTaskId !== task.id}
                          onDragStart={(e) => {
                            const dragTarget = e.target as HTMLElement | null;
                            if (
                              activeInlineSubTaskId === task.id ||
                              dragTarget?.closest(
                                'input, textarea, select, [contenteditable="true"], [data-no-row-drag="true"]'
                              )
                            ) {
                              e.preventDefault();
                              e.stopPropagation();
                              return;
                            }
                            if (!canDragThis || draggedSubTaskRef.current || draggedSubTask) return;
                            draggedTaskIdRef.current = task.id;
                            updateTaskDropTarget(null);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', task.id);
                            requestAnimationFrame(() => {
                              if (draggedTaskIdRef.current === task.id) {
                                setDraggedTaskId(task.id);
                              }
                            });
                          }}
                          onDragOver={(e) => {
                            const activeSourceId = draggedTaskIdRef.current || draggedTaskId;
                            if (
                              !canDragThis ||
                              !activeSourceId ||
                              draggedSubTaskRef.current ||
                              draggedSubTask
                            ) {
                              return;
                            }
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect = 'move';
                            if (activeSourceId === task.id) return;
                            const rect = e.currentTarget.getBoundingClientRect();
                            const position: 'before' | 'after' =
                              e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                            updateTaskDropTarget({ id: task.id, position });
                          }}
                          onDragLeave={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                              if (taskDropTargetRef.current?.id === task.id) {
                                updateTaskDropTarget(null);
                              }
                            }
                          }}
                          onDrop={(e) => {
                            if (draggedSubTaskRef.current || draggedSubTask) return;
                            const rawData = e.dataTransfer.getData('text/plain');
                            const activeSourceId =
                              draggedTaskIdRef.current ||
                              draggedTaskId ||
                              (rawData && !rawData.startsWith('sub:') ? rawData : null);
                            if (!canDragThis || !activeSourceId) return;
                            e.preventDefault();
                            e.stopPropagation();
                            if (activeSourceId === task.id) {
                              clearTaskDragState();
                              return;
                            }
                            const rect = e.currentTarget.getBoundingClientRect();
                            const position: 'before' | 'after' =
                              e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                            void handleDropTask(task.id, position, activeSourceId);
                          }}
                          onDragEnd={() => {
                            clearTaskDragState();
                          }}
                          onClick={(e) => {
                            const clickTarget = e.target as HTMLElement | null;
                            if (
                              clickTarget?.closest(
                                'input, textarea, select, [contenteditable="true"], [data-no-row-drag="true"]'
                              )
                            ) {
                              return;
                            }
                            handleSelectRow(taskSelectionKey, e);
                          }}
                          onDoubleClick={(e) => {
                            const clickTarget = e.target as HTMLElement | null;
                            if (
                              clickTarget?.closest(
                                'button, input, textarea, select, [contenteditable="true"], [data-no-row-drag="true"]'
                              )
                            ) {
                              return;
                            }
                            if (subCount > 0) {
                              toggleSubTaskExpanded(task.id);
                            }
                          }}
                          onContextMenu={(e) => {
                            if (!onOpenTaskQuadMenu) return;
                            const targetEl = e.target as HTMLElement | null;
                            if (
                              targetEl?.closest(
                                'input, textarea, select, [contenteditable="true"]'
                              )
                            ) {
                              return;
                            }
                            e.preventDefault();
                            e.stopPropagation();
                            const selectionText =
                              window.getSelection()?.toString().trim() || undefined;
                            const isMulti = isTaskSelected && selectedRowKeys.size > 1;
                            const copyLines = isMulti ? getSelectedCopyLines() : undefined;
                            const selectedTargets = isMulti ? getSelectedTargets() : undefined;
                            onOpenTaskQuadMenu({
                              x: e.clientX,
                              y: e.clientY,
                              taskId: task.id,
                              selectedCopyLines: copyLines,
                              selectedTargets,
                              selectionText,
                            });
                          }}
                          title={
                            subCount > 0
                              ? 'Click to select · Ctrl/Shift-click for multi-select · Double-click or chevron to toggle sub-tasks'
                              : 'Click to select · Ctrl/Shift-click for multi-select · Right-click for options'
                          }
                          className={`relative group flex flex-col px-3 py-2 rounded-[4px] border transition-colors ${
                            isTaskSelected
                              ? 'bg-sky-50/95 dark:bg-[#42D5F5]/[0.14] ring-1 ring-sky-500/85 dark:ring-[#42D5F5]/85 border-sky-400 dark:border-[#42D5F5]/80'
                              : 'bg-[#F6F8FB] dark:bg-[#151E28]'
                          } cursor-default ${
                            isDraggingThis ? 'opacity-40' : ''
                          } ${
                            isTaskSelected
                              ? ''
                              : isRunningThis
                                ? 'border-sky-300/90 dark:border-[#42D5F5]/50 border-l-[2.5px] border-l-sky-500 dark:border-l-[#42D5F5] shadow-[inset_3px_0_12px_-4px_rgba(66,213,245,0.65)]'
                                : isPausedThis
                                  ? 'border-amber-300/80 dark:border-[#F5B942]/45 border-l-[2.5px] border-l-amber-500 dark:border-l-[#F5B942]'
                                  : 'border-slate-200/90 dark:border-[#293746] hover:border-slate-300 dark:hover:border-[#42D5F5]/40'
                          }`}
                        >
                          {dropPos === 'before' && (
                            <div
                              className="pointer-events-none absolute -top-1 left-2 right-2 h-0.5 rounded-full bg-sky-500 dark:bg-[#42D5F5] z-10"
                              aria-hidden="true"
                            />
                          )}
                          {dropPos === 'after' && (
                            <div
                              className="pointer-events-none absolute -bottom-1 left-2 right-2 h-0.5 rounded-full bg-sky-500 dark:bg-[#42D5F5] z-10"
                              aria-hidden="true"
                            />
                          )}

                          <div className="flex items-center gap-3 h-[38px]">
                            {/* Left-Side Priority Flag */}
                            {(() => {
                              const pMeta = PRIORITY_META[task.priority] ?? PRIORITY_META.medium;
                              return (
                                <span
                                  title={`${pMeta.tooltipTitle} — ${pMeta.tooltipHint} · Right-click to change`}
                                  aria-label={pMeta.tooltipTitle}
                                  className="inline-flex items-center justify-center w-4 shrink-0"
                                >
                                  <Flag
                                    className={`w-3.5 h-3.5 ${pMeta.prominentIconClass}`}
                                    aria-hidden="true"
                                  />
                                </span>
                              );
                            })()}

                            {/* Main Task Complete Mark */}
                            <button
                              type="button"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                void setTaskStatus(task.id, 'done');
                              }}
                              aria-label={`Mark "${task.title}" as complete`}
                              title="Mark task complete"
                              className="w-[18px] h-[18px] rounded-[4px] border border-slate-300 dark:border-[#394A5E] bg-white dark:bg-[#0B0F14]/70 hover:border-emerald-500 dark:hover:border-[#34D399] hover:bg-emerald-50 dark:hover:bg-[#34D399]/15 text-transparent hover:text-emerald-600 dark:hover:text-[#34D399] inline-flex items-center justify-center transition-colors shrink-0"
                            >
                              <Check className="w-3 h-3 stroke-[2.8]" />
                            </button>

                            {/* Task Index or Issue Tag */}
                            {subCount > 0 ? (
                              <button
                                type="button"
                                aria-expanded={isSubsExpanded}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleSubTaskExpanded(task.id);
                                }}
                                title={
                                  isSubsExpanded
                                    ? `Hide ${subCount} sub-task${subCount === 1 ? '' : 's'}`
                                    : `Show ${subCount} sub-task${subCount === 1 ? '' : 's'}`
                                }
                                className={`max-w-[72px] inline-flex items-center gap-1 font-mono tabular-nums text-[12px] shrink-0 select-none transition-colors ${
                                  isActiveTrackingRow
                                    ? 'text-sky-600 dark:text-[#42D5F5] font-semibold'
                                    : 'text-[#64748B] hover:text-slate-700 dark:hover:text-[#F0F5FA]'
                                }`}
                              >
                                {isSubsExpanded ? (
                                  <ChevronDown className="w-3 h-3 shrink-0 stroke-[2.6] text-sky-500 dark:text-[#42D5F5]" />
                                ) : (
                                  <ChevronRight className="w-3 h-3 shrink-0 stroke-[2.6] text-sky-500 dark:text-[#42D5F5]" />
                                )}
                                <span className="truncate">{numberLabel}</span>
                              </button>
                            ) : (
                              <span
                                className={`max-w-[72px] inline-flex items-center gap-1 font-mono tabular-nums text-[12px] shrink-0 select-none ${
                                  isActiveTrackingRow
                                    ? 'text-sky-600 dark:text-[#42D5F5] font-semibold'
                                    : 'text-[#64748B]'
                                }`}
                              >
                                <span
                                  className="w-3 h-3 inline-flex items-center justify-center shrink-0 opacity-70"
                                  aria-hidden="true"
                                >
                                  <span className="w-1 h-1 rounded-full bg-current" />
                                </span>
                                <span className="truncate">{numberLabel}</span>
                              </span>
                            )}

                            {/* Fixed 2-Line Height: 1 Title Line + 1 Note Line (always reserved) */}
                            <div className="flex-1 min-w-0 text-left h-[38px] flex flex-col justify-center">
                              <div className="flex items-center gap-1.5 min-w-0 h-[20px]">
                                <p
                                  className={`text-[13.5px] leading-[20px] truncate transition-colors ${
                                    isRunningThis
                                      ? 'text-sky-700 dark:text-[#42D5F5] font-semibold'
                                      : 'text-slate-800 dark:text-[#F0F5FA] font-medium'
                                  }`}
                                >
                                  {task.title}
                                </p>
                                {subCount > 0 && (
                                  <span
                                    title={`${subCount} sub-task${subCount === 1 ? '' : 's'}`}
                                    className="text-[10.5px] font-mono tabular-nums text-slate-400 dark:text-[#64748B] shrink-0"
                                  >
                                    ({subCount})
                                  </span>
                                )}
                              </div>
                              {task.notes?.trim() && (
                                <p
                                  title={task.notes.trim()}
                                  className="h-[16px] leading-[16px] text-[11.5px] text-slate-400 dark:text-[#64748B] truncate mt-0.5"
                                >
                                  {task.notes.trim().replace(/\s+/g, ' ')}
                                </p>
                              )}
                            </div>

                            {/* Right-Aligned Screenshot Thumbnails + Logged Date + Monospace Tracked Time + Subtle Hover Drag Handle */}
                            <div className="flex items-center gap-2 shrink-0">
                              <TaskRowCaptureThumbs
                                task={task}
                                orderedSubTasks={
                                  subCount > 0 && !task.beforeImagePath && !task.afterImagePath
                                    ? sortSubTasks(
                                        visibleSubTasks,
                                        task.subTaskSortMode ?? 'manual',
                                        subTaskRecordedMap,
                                        task.id
                                      )
                                    : undefined
                                }
                              />
                              {renderRowQuickActions({
                                task,
                                allowStartFocus: !task.archived,
                              })}
                              {taskLoggedDatesMeta && (
                                <span
                                  title={taskLoggedDatesMeta.tooltip}
                                  className={`hidden sm:inline-flex items-center gap-1 font-mono tabular-nums text-[11px] whitespace-nowrap shrink-0 ${
                                    isActiveTrackingRow
                                      ? 'text-sky-600/90 dark:text-[#42D5F5]/90'
                                      : 'text-slate-400 dark:text-[#7E92A8]'
                                  }`}
                                >
                                  <Calendar className="w-3 h-3 shrink-0 opacity-80" aria-hidden="true" />
                                  <span>{taskLoggedDatesMeta.label}</span>
                                </span>
                              )}
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span
                                  title={recordedBreakdownTooltip}
                                  className={`font-mono tabular-nums text-[12.5px] text-right min-w-[50px] ${
                                    isActiveTrackingRow
                                      ? 'text-sky-600 dark:text-[#42D5F5] font-semibold'
                                      : recordedSecs > 0
                                        ? 'text-slate-700 dark:text-[#CBD5E1] font-medium'
                                        : 'text-slate-400 dark:text-[#64748B]'
                                  }`}
                                >
                                  {recordedSecs > 0 ? formatHoursMinutes(recordedSecs) : '00:00'}
                                </span>
                                {canDragThis && (
                                  <GripVertical
                                    className="w-3.5 h-3.5 text-[#64748B] opacity-40 group-hover:opacity-100 transition-opacity shrink-0 cursor-grab active:cursor-grabbing"
                                    aria-hidden="true"
                                  />
                                )}
                              </div>
                            </div>
                          </div>

                          {renderSubTaskList(task, serialNumber)}
                        </li>
                      );
                    };

                    const showStatusGroupedSections =
                      focusGroupBy === 'status' && taskCategoryFilter === 'all';
                    const showDynamicGroupedSections = isDynamicGrouping;
                    const visibleGroups = FOCUS_TASK_GROUPS.filter(
                      (g) => tasksByGroup[g.status].length > 0
                    );
                    const emptyGroupsForDrop = draggedTaskId
                      ? FOCUS_TASK_GROUPS.filter((g) => tasksByGroup[g.status].length === 0)
                      : [];

                    return (
                      <div>
                        {showStatusGroupedSections ? (
                          visibleGroups.length === 0 ? (
                            <div className="py-8 text-center rounded-xl bg-white dark:bg-cadence-card border border-dashed border-slate-200 dark:border-cadence-border">
                              <p className="text-[13px] text-slate-500 dark:text-cadence-muted">
                                No{' '}
                                {taskBillableFilter === 'billable'
                                  ? 'billable '
                                  : taskBillableFilter === 'non_billable'
                                    ? 'non-billable '
                                    : ''}
                                {taskPriorityFilter !== 'all' ? `${taskPriorityFilter}-priority ` : ''}
                                tasks match the current filter.
                              </p>
                              {(taskPriorityFilter !== 'all' || taskBillableFilter !== 'all') && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTaskPriorityFilter('all');
                                    setTaskBillableFilter('all');
                                  }}
                                  className="mt-2 text-[12px] font-medium text-sky-600 dark:text-cadence-cyan hover:underline"
                                >
                                  Clear task filters
                                </button>
                              )}
                            </div>
                          ) : (
                          <div className="space-y-3.5">
                            {(() => {
                              let openDisplaySerial = 0;
                              return visibleGroups.map((group) => {
                              const groupTasks = tasksByGroup[group.status];
                              const isCollapsed = collapsedGroups[group.status];
                              const isDropTarget =
                                Boolean(draggedTaskId) && dragOverGroupStatus === group.status;

                              return (
                                <div
                                  key={group.status}
                                  onDragOver={(e) => {
                                    const activeSourceId = draggedTaskIdRef.current || draggedTaskId;
                                    if (!activeSourceId || draggedSubTaskRef.current) return;
                                    e.preventDefault();
                                    e.dataTransfer.dropEffect = 'move';
                                    if (dragOverGroupStatus !== group.status) {
                                      setDragOverGroupStatus(group.status);
                                    }
                                  }}
                                  onDragLeave={(e) => {
                                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                                      setDragOverGroupStatus((prev) =>
                                        prev === group.status ? null : prev
                                      );
                                    }
                                  }}
                                  onDrop={(e) => {
                                    if (draggedSubTaskRef.current) return;
                                    const rawData = e.dataTransfer.getData('text/plain');
                                    const activeSourceId =
                                      draggedTaskIdRef.current ||
                                      draggedTaskId ||
                                      (rawData && !rawData.startsWith('sub:') ? rawData : null);
                                    if (!activeSourceId) return;
                                    e.preventDefault();
                                    void handleDropOnGroup(group.status, activeSourceId);
                                  }}
                                  className={`rounded-xl border transition-colors ${
                                    isDropTarget
                                      ? 'border-sky-500 dark:border-cadence-cyan ring-1 ring-sky-500/40 dark:ring-cadence-cyan/40 bg-sky-50/30 dark:bg-cadence-cyan/[0.06]'
                                      : 'border-slate-200/90 dark:border-cadence-border bg-slate-50/70 dark:bg-cadence-panel/80'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => toggleGroupCollapsed(group.status)}
                                    aria-expanded={!isCollapsed}
                                    className={`w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left border-b transition-colors ${
                                      isCollapsed
                                        ? 'rounded-xl border-transparent'
                                        : 'rounded-t-xl border-slate-200/70 dark:border-cadence-border/70'
                                    } ${group.headerBgClass}`}
                                  >
                                    <span className="flex items-center gap-2 min-w-0">
                                      <span
                                        className={`w-2 h-2 rounded-full shrink-0 ${group.dotClass}`}
                                        aria-hidden="true"
                                      />
                                      <span className="text-[12.5px] font-semibold uppercase tracking-wider font-mono text-slate-700 dark:text-cadence-text">
                                        {group.label}
                                      </span>
                                      <span className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
                                        {groupTasks.length}
                                      </span>
                                    </span>
                                    <span className="flex items-center gap-2 shrink-0">
                                      <span
                                        title={`${formatDecimalHours(groupSecondsMap[group.status], 2)} total${taskDateBounds ? ' in selected date range' : ''}`}
                                        className={`text-[12px] font-mono tabular-nums ${
                                          groupSecondsMap[group.status] > 0
                                            ? group.status === 'in_progress'
                                              ? 'text-sky-600 dark:text-[#42D5F5] font-semibold'
                                              : group.status === 'review'
                                                ? 'text-amber-600 dark:text-[#F5B942] font-semibold'
                                                : 'text-slate-700 dark:text-[#CBD5E1] font-semibold'
                                            : 'text-slate-400 dark:text-[#64748B]'
                                        }`}
                                      >
                                        {groupSecondsMap[group.status] > 0
                                          ? formatHoursMinutes(groupSecondsMap[group.status])
                                          : '0h'}
                                      </span>
                                      <span className="text-slate-400 dark:text-cadence-muted">
                                        {isCollapsed ? (
                                          <ChevronRight className="w-4 h-4" />
                                        ) : (
                                          <ChevronDown className="w-4 h-4" />
                                        )}
                                      </span>
                                    </span>
                                  </button>

                                  {!isCollapsed && (
                                    groupTasks.length === 0 ? (
                                      <div className="px-3.5 py-3 text-[12px] text-slate-400 dark:text-cadence-muted italic">
                                        {group.emptyHint}
                                      </div>
                                    ) : (
                                      <ul
                                        onDragOver={(e) => {
                                          const activeSourceId =
                                            draggedTaskIdRef.current || draggedTaskId;
                                          if (!activeSourceId || draggedSubTaskRef.current) return;
                                          e.preventDefault();
                                          e.stopPropagation();
                                          e.dataTransfer.dropEffect = 'move';
                                          const nearest = resolveNearestTaskDropTarget(
                                            e.currentTarget,
                                            e.clientY,
                                            activeSourceId
                                          );
                                          if (nearest) updateTaskDropTarget(nearest);
                                          if (dragOverGroupStatus !== group.status) {
                                            setDragOverGroupStatus(group.status);
                                          }
                                        }}
                                        onDrop={(e) => {
                                          if (draggedSubTaskRef.current) return;
                                          const rawData = e.dataTransfer.getData('text/plain');
                                          const activeSourceId =
                                            draggedTaskIdRef.current ||
                                            draggedTaskId ||
                                            (rawData && !rawData.startsWith('sub:')
                                              ? rawData
                                              : null);
                                          if (!activeSourceId) return;
                                          e.preventDefault();
                                          e.stopPropagation();
                                          const target =
                                            resolveNearestTaskDropTarget(
                                              e.currentTarget,
                                              e.clientY,
                                              activeSourceId
                                            ) ?? taskDropTargetRef.current;
                                          if (target && target.id !== activeSourceId) {
                                            void handleDropTask(
                                              target.id,
                                              target.position,
                                              activeSourceId
                                            );
                                          } else {
                                            void handleDropOnGroup(group.status, activeSourceId);
                                          }
                                        }}
                                        className="p-2 space-y-2"
                                      >
                                        {groupTasks.map((task) => {
                                          openDisplaySerial += 1;
                                          return renderOpenTaskRow(task, true, openDisplaySerial);
                                        })}
                                      </ul>
                                    )
                                  )}
                                </div>
                              );
                            });
                            })()}
                            {emptyGroupsForDrop.length > 0 && (
                              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                <span className="text-[10.5px] font-mono uppercase tracking-wider text-slate-400 dark:text-[#64748B]">
                                  Move to:
                                </span>
                                {emptyGroupsForDrop.map((group) => {
                                  const isDropTarget = dragOverGroupStatus === group.status;
                                  return (
                                    <div
                                      key={group.status}
                                      onDragOver={(e) => {
                                        const activeSourceId =
                                          draggedTaskIdRef.current || draggedTaskId;
                                        if (!activeSourceId || draggedSubTaskRef.current) return;
                                        e.preventDefault();
                                        e.stopPropagation();
                                        e.dataTransfer.dropEffect = 'move';
                                        if (dragOverGroupStatus !== group.status) {
                                          setDragOverGroupStatus(group.status);
                                        }
                                      }}
                                      onDragLeave={(e) => {
                                        if (
                                          !e.currentTarget.contains(
                                            e.relatedTarget as Node | null
                                          )
                                        ) {
                                          setDragOverGroupStatus((prev) =>
                                            prev === group.status ? null : prev
                                          );
                                        }
                                      }}
                                      onDrop={(e) => {
                                        if (draggedSubTaskRef.current) return;
                                        const rawData = e.dataTransfer.getData('text/plain');
                                        const activeSourceId =
                                          draggedTaskIdRef.current ||
                                          draggedTaskId ||
                                          (rawData && !rawData.startsWith('sub:')
                                            ? rawData
                                            : null);
                                        if (!activeSourceId) return;
                                        e.preventDefault();
                                        e.stopPropagation();
                                        void handleDropOnGroup(group.status, activeSourceId);
                                      }}
                                      className={`flex-1 min-w-[140px] px-3 py-2 rounded-lg border border-dashed inline-flex items-center justify-center gap-2 text-[11.5px] font-mono font-medium transition-colors ${
                                        isDropTarget
                                          ? 'border-sky-500 dark:border-cadence-cyan bg-sky-50/70 dark:bg-cadence-cyan/15 text-sky-700 dark:text-cadence-cyan'
                                          : 'border-slate-300 dark:border-[#293746] bg-slate-50/70 dark:bg-[#111821]/80 text-slate-500 dark:text-[#9BB0C6]'
                                      }`}
                                    >
                                      <span
                                        className={`w-2 h-2 rounded-full shrink-0 ${group.dotClass}`}
                                        aria-hidden="true"
                                      />
                                      <span>Drop into {group.label}</span>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                          )
                        ) : showDynamicGroupedSections ? (
                          openDynamicGroups.length === 0 ? (
                            <div className="py-8 text-center rounded-xl bg-white dark:bg-cadence-card border border-dashed border-slate-200 dark:border-cadence-border">
                              <p className="text-[13px] text-slate-500 dark:text-cadence-muted">
                                No{' '}
                                {taskBillableFilter === 'billable'
                                  ? 'billable '
                                  : taskBillableFilter === 'non_billable'
                                    ? 'non-billable '
                                    : ''}
                                {taskPriorityFilter !== 'all'
                                  ? `${taskPriorityFilter}-priority `
                                  : ''}
                                tasks match the current filter.
                              </p>
                              {hasActiveTaskFilter && (
                                <button
                                  type="button"
                                  onClick={resetAllTaskFilters}
                                  className="mt-2 text-[12px] font-medium text-sky-600 dark:text-cadence-cyan hover:underline"
                                >
                                  Clear task filters
                                </button>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-3.5">
                              {(() => {
                                let openDisplaySerial = 0;
                                return openDynamicGroups.map((group, grpIdx) => {
                                  const isCollapsed = Boolean(collapsedDynamicGroups[group.key]);
                                  return (
                                    <div
                                      key={group.key}
                                      className="rounded-xl border border-slate-200/90 dark:border-cadence-border bg-slate-50/70 dark:bg-cadence-panel/80 transition-colors"
                                    >
                                      <button
                                        type="button"
                                        onClick={() => toggleDynamicGroupCollapsed(group.key)}
                                        aria-expanded={!isCollapsed}
                                        className={`w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left border-b transition-colors ${
                                          isCollapsed
                                            ? 'rounded-xl border-transparent'
                                            : 'rounded-t-xl border-slate-200/70 dark:border-cadence-border/70'
                                        } ${group.headerBgClass}`}
                                      >
                                        <span className="flex items-center gap-2 min-w-0">
                                          <span
                                            className={`w-2 h-2 rounded-full shrink-0 ${group.dotColor ? '' : group.dotClass}`}
                                            style={
                                              group.dotColor
                                                ? { backgroundColor: group.dotColor }
                                                : undefined
                                            }
                                            aria-hidden="true"
                                          />
                                          <span className="text-[10px] font-mono font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-[#0B0F14]/70 text-slate-600 dark:text-[#9BB0C6] shrink-0">
                                            G{grpIdx + 1}
                                          </span>
                                          <span className="text-[12.5px] font-semibold uppercase tracking-wider font-mono text-slate-700 dark:text-cadence-text truncate">
                                            {group.label}
                                          </span>
                                          <span className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted shrink-0">
                                            {group.tasks.length}
                                          </span>
                                        </span>
                                        <span className="flex items-center gap-2 shrink-0">
                                          <span
                                            title={`${formatDecimalHours(group.totalSeconds, 2)} total${taskDateBounds ? ' in selected date range' : ''}`}
                                            className={`text-[12px] font-mono tabular-nums ${
                                              group.totalSeconds > 0
                                                ? group.timeTextClass
                                                : 'text-slate-400 dark:text-[#64748B]'
                                            }`}
                                          >
                                            {group.totalSeconds > 0
                                              ? formatHoursMinutes(group.totalSeconds)
                                              : '0h'}
                                          </span>
                                          <span className="text-slate-400 dark:text-cadence-muted">
                                            {isCollapsed ? (
                                              <ChevronRight className="w-4 h-4" />
                                            ) : (
                                              <ChevronDown className="w-4 h-4" />
                                            )}
                                          </span>
                                        </span>
                                      </button>

                                      {!isCollapsed && (
                                        <ul
                                          onDragOver={(e) => {
                                            const activeSourceId =
                                              draggedTaskIdRef.current || draggedTaskId;
                                            if (!activeSourceId || draggedSubTaskRef.current)
                                              return;
                                            e.preventDefault();
                                            e.stopPropagation();
                                            e.dataTransfer.dropEffect = 'move';
                                            const nearest = resolveNearestTaskDropTarget(
                                              e.currentTarget,
                                              e.clientY,
                                              activeSourceId
                                            );
                                            if (nearest) updateTaskDropTarget(nearest);
                                          }}
                                          onDrop={(e) => {
                                            if (draggedSubTaskRef.current) return;
                                            const rawData = e.dataTransfer.getData('text/plain');
                                            const activeSourceId =
                                              draggedTaskIdRef.current ||
                                              draggedTaskId ||
                                              (rawData && !rawData.startsWith('sub:')
                                                ? rawData
                                                : null);
                                            if (!activeSourceId) return;
                                            e.preventDefault();
                                            e.stopPropagation();
                                            const target =
                                              resolveNearestTaskDropTarget(
                                                e.currentTarget,
                                                e.clientY,
                                                activeSourceId
                                              ) ?? taskDropTargetRef.current;
                                            if (target && target.id !== activeSourceId) {
                                              void handleDropTask(
                                                target.id,
                                                target.position,
                                                activeSourceId
                                              );
                                            } else {
                                              clearTaskDragState();
                                            }
                                          }}
                                          className="p-2 space-y-2"
                                        >
                                          {group.tasks.map((task) => {
                                            openDisplaySerial += 1;
                                            return renderOpenTaskRow(
                                              task,
                                              false,
                                              openDisplaySerial
                                            );
                                          })}
                                        </ul>
                                      )}
                                    </div>
                                  );
                                });
                              })()}
                            </div>
                          )
                        ) : filteredOpenTasks.length === 0 ? (
                          <div className="py-8 text-center rounded-xl bg-white dark:bg-cadence-card border border-dashed border-slate-200 dark:border-cadence-border">
                            <p className="text-[13px] text-slate-500 dark:text-cadence-muted">
                              No{' '}
                              {taskBillableFilter === 'billable'
                                ? 'billable '
                                : taskBillableFilter === 'non_billable'
                                  ? 'non-billable '
                                  : ''}
                              {taskPriorityFilter !== 'all' ? `${taskPriorityFilter}-priority ` : ''}
                              tasks in{' '}
                              {taskCategoryFilter === 'all'
                                ? 'this view'
                                : GROUP_STYLE_MAP[taskCategoryFilter].label}{' '}
                              yet.
                            </p>
                            {(taskPriorityFilter !== 'all' || taskBillableFilter !== 'all') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setTaskPriorityFilter('all');
                                  setTaskBillableFilter('all');
                                }}
                                className="mt-2 text-[12px] font-medium text-sky-600 dark:text-cadence-cyan hover:underline"
                              >
                                Clear task filters
                              </button>
                            )}
                          </div>
                        ) : (
                          <div>
                            {(() => {
                              const flatHeaderSeconds =
                                taskCategoryFilter === 'all'
                                  ? groupSecondsMap.openTotal
                                  : groupSecondsMap[taskCategoryFilter];
                              const flatHeaderLabel =
                                taskCategoryFilter === 'all'
                                  ? 'Open Tasks'
                                  : GROUP_STYLE_MAP[taskCategoryFilter].label;
                              return (
                                <div className="mb-2 px-3 py-1.5 rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50/80 dark:bg-[#111821] flex items-center justify-between gap-2">
                                  <span className="flex items-center gap-2 text-[11.5px] font-mono uppercase tracking-wider text-slate-600 dark:text-[#9BB0C6]">
                                    <span className="font-semibold text-slate-700 dark:text-[#F0F5FA]">
                                      {flatHeaderLabel}
                                    </span>
                                    <span className="tabular-nums text-slate-400 dark:text-[#64748B]">
                                      {filteredOpenTasks.length}
                                    </span>
                                  </span>
                                  <span
                                    title={`${formatDecimalHours(flatHeaderSeconds, 2)} total${taskDateBounds ? ' in selected date range' : ''}`}
                                    className={`text-[12px] font-mono tabular-nums ${
                                      flatHeaderSeconds > 0
                                        ? 'text-sky-600 dark:text-[#42D5F5] font-semibold'
                                        : 'text-slate-400 dark:text-[#64748B]'
                                    }`}
                                  >
                                    {flatHeaderSeconds > 0
                                      ? formatHoursMinutes(flatHeaderSeconds)
                                      : '0h'}
                                  </span>
                                </div>
                              );
                            })()}
                            <ul
                              onDragOver={(e) => {
                                const activeSourceId = draggedTaskIdRef.current || draggedTaskId;
                                if (!activeSourceId || draggedSubTaskRef.current) return;
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect = 'move';
                                const nearest = resolveNearestTaskDropTarget(
                                  e.currentTarget,
                                  e.clientY,
                                  activeSourceId
                                );
                                if (nearest) updateTaskDropTarget(nearest);
                              }}
                              onDrop={(e) => {
                                if (draggedSubTaskRef.current) return;
                                const rawData = e.dataTransfer.getData('text/plain');
                                const activeSourceId =
                                  draggedTaskIdRef.current ||
                                  draggedTaskId ||
                                  (rawData && !rawData.startsWith('sub:') ? rawData : null);
                                if (!activeSourceId) return;
                                e.preventDefault();
                                e.stopPropagation();
                                const target =
                                  resolveNearestTaskDropTarget(
                                    e.currentTarget,
                                    e.clientY,
                                    activeSourceId
                                  ) ?? taskDropTargetRef.current;
                                if (target && target.id !== activeSourceId) {
                                  void handleDropTask(target.id, target.position, activeSourceId);
                                } else {
                                  clearTaskDragState();
                                }
                              }}
                              className="space-y-2"
                            >
                              {filteredOpenTasks.map((task, idx) =>
                                renderOpenTaskRow(task, false, idx + 1)
                              )}
                            </ul>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Completed Tasks Folder (collapsed by default in All view; always expanded when Done tab selected) */}
                  {(taskCategoryFilter === 'all' || taskCategoryFilter === 'done') &&
                    (completedTasks.length > 0 || taskCategoryFilter === 'done') && (
                    <div className={taskCategoryFilter === 'all' && openTasks.length > 0 ? 'mt-6' : ''}>
                      {completedTasks.length === 0 ? (
                        <div className="py-8 text-center rounded-xl bg-white dark:bg-cadence-card border border-dashed border-slate-200 dark:border-cadence-border">
                          <p className="text-[13px] text-slate-500 dark:text-cadence-muted">
                            No completed tasks match the active filters.
                          </p>
                          {hasActiveTaskFilter && (
                            <button
                              type="button"
                              onClick={resetAllTaskFilters}
                              className="mt-2 text-[12px] font-medium text-sky-600 dark:text-cadence-cyan hover:underline"
                            >
                              Reset filters
                            </button>
                          )}
                        </div>
                      ) : (
                        <>
                      <button
                        type="button"
                        onClick={() => setCompletedFolderOpen((open) => !open)}
                        aria-expanded={taskCategoryFilter === 'done' || completedFolderOpen}
                        className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-slate-200/90 dark:border-cadence-border bg-white dark:bg-cadence-card hover:bg-slate-50 dark:hover:bg-cadence-panel text-left transition-colors"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          {taskCategoryFilter === 'done' || completedFolderOpen ? (
                            <FolderOpen className="w-4 h-4 text-emerald-600 dark:text-cadence-success shrink-0" />
                          ) : (
                            <Folder className="w-4 h-4 text-emerald-600 dark:text-cadence-success shrink-0" />
                          )}
                          <span className="text-[13.5px] font-medium text-slate-800 dark:text-cadence-text">
                            Completed
                          </span>
                        </span>
                        <span className="flex items-center gap-2 text-[12px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted shrink-0">
                          <span
                            title={`${formatDecimalHours(groupSecondsMap.done, 2)} total${taskDateBounds ? ' in selected date range' : ''}`}
                            className={
                              groupSecondsMap.done > 0
                                ? 'text-emerald-600 dark:text-[#34D399] font-semibold'
                                : 'text-slate-400 dark:text-[#64748B]'
                            }
                          >
                            {groupSecondsMap.done > 0
                              ? formatHoursMinutes(groupSecondsMap.done)
                              : '0h'}
                          </span>
                          <span className="text-slate-300 dark:text-[#293746]">·</span>
                          <span>{completedTasks.length}</span>
                          {taskCategoryFilter === 'done' || completedFolderOpen ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </span>
                      </button>

                      {(taskCategoryFilter === 'done' || completedFolderOpen) && (
                        <div className="mt-2 rounded-xl border border-slate-200/90 dark:border-cadence-border bg-slate-50/70 dark:bg-cadence-panel">
                          <div className="px-3.5 py-2 rounded-t-xl border-b border-slate-200/80 dark:border-cadence-border bg-white/70 dark:bg-cadence-card/60 flex items-center justify-between gap-2">
                            <span className="text-[12px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                              Sort completed
                            </span>
                            <label className="inline-flex items-center gap-1.5 text-[12px] text-slate-500 dark:text-cadence-muted">
                              <ArrowUpDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <select
                                aria-label="Sort completed tasks"
                                value={completedTaskSort}
                                onChange={(e) =>
                                  handleCompletedTaskSortChange(
                                    e.target.value as CompletedTaskSort
                                  )
                                }
                                className="h-7 px-2 text-[12px] font-medium bg-white dark:bg-cadence-card text-slate-700 dark:text-cadence-text border border-slate-200/90 dark:border-cadence-border rounded-lg focus:outline-none focus:border-sky-500 dark:focus:border-cadence-cyan"
                              >
                                {COMPLETED_TASK_SORT_OPTIONS.map((opt) => (
                                  <option
                                    key={opt.value}
                                    value={opt.value}
                                    className="bg-white dark:bg-cadence-panel"
                                  >
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                          <ul className="p-2 space-y-1.5">
                            {(() => {
                              const pageStart = (completedPage - 1) * FOCUS_FOLDER_PAGE_SIZE;
                              const pageSlice = displayCompletedTasks.slice(
                                pageStart,
                                completedPage * FOCUS_FOLDER_PAGE_SIZE
                              );
                              const prevPageLastKey =
                                isDynamicGrouping && pageStart > 0
                                  ? completedGroupMetaByTaskId.get(
                                      displayCompletedTasks[pageStart - 1].id
                                    )?.key
                                  : undefined;
                              let prevRenderedGroupKey: string | undefined = undefined;

                              return pageSlice.map((task, idx) => {
                                const completedSerial = pageStart + idx + 1;
                                const gMeta = isDynamicGrouping
                                  ? completedGroupMetaByTaskId.get(task.id)
                                  : undefined;
                                const showGroupDivider = Boolean(
                                  gMeta && gMeta.key !== prevRenderedGroupKey
                                );
                                const isContinuedFromPrevPage = Boolean(
                                  showGroupDivider &&
                                    idx === 0 &&
                                    gMeta &&
                                    gMeta.key === prevPageLastKey
                                );
                                prevRenderedGroupKey = gMeta?.key;

                                const taskBreakdown = taskTimeBreakdownMap.get(task.id);
                                const recordedSecs = taskBreakdown?.totalSeconds || 0;
                                const completedLoggedDatesMeta = formatLoggedDatesMeta(
                                  taskLoggedDatesMap.get(task.id)
                                );
                                const completedBreakdownTooltip =
                                  taskBreakdown && taskBreakdown.subTaskSeconds > 0
                                    ? `Total: ${formatHoursMinutes(taskBreakdown.totalSeconds)} (Main task: ${
                                        taskBreakdown.directSeconds > 0
                                          ? formatHoursMinutes(taskBreakdown.directSeconds)
                                          : '0m'
                                      } + Sub-tasks: ${formatHoursMinutes(taskBreakdown.subTaskSeconds)})`
                                    : undefined;
                                const completedNumberLabel =
                                  task.issueNumber?.trim() ||
                                  String(completedSerial).padStart(2, '0');
                                const visibleCompletedSubTasks = getVisibleSubTasksForTask(task);
                                const completedSubCount = visibleCompletedSubTasks.length;
                                const isCompletedSubsExpanded = Boolean(
                                  expandedSubTaskIds[task.id]
                                );
                                return (
                                  <Fragment key={task.id}>
                                    {showGroupDivider && gMeta && (
                                      <li
                                        aria-label={`Group ${gMeta.label}`}
                                        className={`px-2.5 py-1.5 rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-100/90 dark:bg-[#111821] flex items-center justify-between gap-2 ${
                                          idx > 0 ? 'mt-2.5' : ''
                                        }`}
                                      >
                                        <span className="inline-flex items-center gap-2 min-w-0">
                                          <span
                                            className={`w-2 h-2 rounded-full shrink-0 ${gMeta.dotColor ? '' : gMeta.dotClass}`}
                                            style={
                                              gMeta.dotColor
                                                ? { backgroundColor: gMeta.dotColor }
                                                : undefined
                                            }
                                            aria-hidden="true"
                                          />
                                          <span className="text-[11.5px] font-mono font-semibold uppercase tracking-wider text-slate-700 dark:text-cadence-text truncate">
                                            {gMeta.label}
                                            {isContinuedFromPrevPage ? ' (Continued)' : ''}
                                          </span>
                                          <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted shrink-0">
                                            {gMeta.count}
                                          </span>
                                        </span>
                                        <span
                                          title={`${formatDecimalHours(gMeta.totalSeconds, 2)} total`}
                                          className="text-[11.5px] font-mono tabular-nums font-semibold text-emerald-600 dark:text-[#34D399] shrink-0"
                                        >
                                          {gMeta.totalSeconds > 0
                                            ? formatHoursMinutes(gMeta.totalSeconds)
                                            : '0h'}
                                        </span>
                                      </li>
                                    )}
                                    <li
                                      data-selectable-row="true"
                                      aria-selected={selectedRowKeys.has(`task:${task.id}`)}
                                      onClick={(e) => {
                                        const clickTarget = e.target as HTMLElement | null;
                                        if (
                                          clickTarget?.closest(
                                            'input, textarea, select, [contenteditable="true"], [data-no-row-drag="true"]'
                                          )
                                        ) {
                                          return;
                                        }
                                        handleSelectRow(`task:${task.id}`, e);
                                      }}
                                      onDoubleClick={(e) => {
                                        const clickTarget = e.target as HTMLElement | null;
                                        if (
                                          clickTarget?.closest(
                                            'button, input, textarea, select, [contenteditable="true"], [data-no-row-drag="true"]'
                                          )
                                        ) {
                                          return;
                                        }
                                        if (completedSubCount > 0) {
                                          toggleSubTaskExpanded(task.id);
                                        }
                                      }}
                                      onContextMenu={(e) => {
                                        if (!onOpenTaskQuadMenu) return;
                                        const targetEl = e.target as HTMLElement | null;
                                        if (
                                          targetEl?.closest(
                                            'input, textarea, select, [contenteditable="true"]'
                                          )
                                        ) {
                                          return;
                                        }
                                        e.preventDefault();
                                        e.stopPropagation();
                                        const selectionText =
                                          window.getSelection()?.toString().trim() || undefined;
                                        const isSelected = selectedRowKeys.has(`task:${task.id}`);
                                        const isMulti = isSelected && selectedRowKeys.size > 1;
                                        const copyLines = isMulti ? getSelectedCopyLines() : undefined;
                                        const selectedTargets = isMulti ? getSelectedTargets() : undefined;
                                        onOpenTaskQuadMenu({
                                          x: e.clientX,
                                          y: e.clientY,
                                          taskId: task.id,
                                          selectedCopyLines: copyLines,
                                          selectedTargets,
                                          selectionText,
                                        });
                                      }}
                                      title={
                                        completedSubCount > 0
                                          ? 'Click to select · Ctrl/Shift-click for multi-select · Double-click or chevron to toggle sub-tasks'
                                          : 'Click to select · Ctrl/Shift-click for multi-select · Right-click for options'
                                      }
                                      className={`group flex flex-col py-2 px-3 rounded-[4px] border transition-colors cursor-default ${
                                        selectedRowKeys.has(`task:${task.id}`)
                                          ? 'bg-sky-50/95 dark:bg-[#42D5F5]/[0.14] ring-1 ring-sky-500/85 dark:ring-[#42D5F5]/85 border-sky-400 dark:border-[#42D5F5]/80'
                                          : 'bg-emerald-50/55 dark:bg-[#34D399]/[0.07] border-emerald-200/80 dark:border-[#34D399]/25 hover:border-emerald-300 dark:hover:border-[#34D399]/45'
                                      }`}
                                    >
                                      <div className="flex items-center gap-3 h-[38px]">
                                      {/* Left-Side Priority Flag */}
                                      {(() => {
                                        const pMeta =
                                          PRIORITY_META[task.priority] ?? PRIORITY_META.medium;
                                        return (
                                          <span
                                            title={`${pMeta.tooltipTitle} — ${pMeta.tooltipHint} · Right-click to change`}
                                            aria-label={pMeta.tooltipTitle}
                                            className="inline-flex items-center justify-center w-4 shrink-0 opacity-80"
                                          >
                                            <Flag
                                              className={`w-3.5 h-3.5 ${pMeta.prominentIconClass}`}
                                              aria-hidden="true"
                                            />
                                          </span>
                                        );
                                      })()}
                                      {/* Main Task Complete Mark (Completed -> Reopen) */}
                                      <button
                                        type="button"
                                        onMouseDown={(e) => e.stopPropagation()}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void setTaskStatus(task.id, 'todo');
                                        }}
                                        aria-label={`Mark "${task.title}" as incomplete`}
                                        title="Mark task incomplete"
                                        className="w-[18px] h-[18px] rounded-[4px] border border-emerald-600 dark:border-[#34D399] bg-emerald-600 dark:bg-[#34D399] hover:bg-emerald-500 dark:hover:bg-[#34D399]/85 text-white dark:text-[#0B0F14] inline-flex items-center justify-center transition-colors shrink-0"
                                      >
                                        <Check className="w-3 h-3 stroke-[3]" />
                                      </button>
                                      {completedSubCount > 0 ? (
                                        <button
                                          type="button"
                                          aria-expanded={isCompletedSubsExpanded}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            toggleSubTaskExpanded(task.id);
                                          }}
                                          title={
                                            isCompletedSubsExpanded
                                              ? `Hide ${completedSubCount} sub-task${completedSubCount === 1 ? '' : 's'}`
                                              : `Show ${completedSubCount} sub-task${completedSubCount === 1 ? '' : 's'}`
                                          }
                                          className="max-w-[72px] inline-flex items-center gap-1 font-mono tabular-nums text-[12px] text-[#64748B] hover:text-slate-700 dark:hover:text-[#F0F5FA] shrink-0 select-none transition-colors"
                                        >
                                          {isCompletedSubsExpanded ? (
                                            <ChevronDown className="w-3 h-3 shrink-0 stroke-[2.6] text-sky-500 dark:text-[#42D5F5]" />
                                          ) : (
                                            <ChevronRight className="w-3 h-3 shrink-0 stroke-[2.6] text-sky-500 dark:text-[#42D5F5]" />
                                          )}
                                          <span className="truncate">{completedNumberLabel}</span>
                                        </button>
                                      ) : (
                                        <span className="max-w-[72px] inline-flex items-center gap-1 font-mono tabular-nums text-[12px] text-[#64748B] shrink-0 select-none">
                                          <span
                                            className="w-3 h-3 inline-flex items-center justify-center shrink-0 opacity-70"
                                            aria-hidden="true"
                                          >
                                            <span className="w-1 h-1 rounded-full bg-current" />
                                          </span>
                                          <span className="truncate">{completedNumberLabel}</span>
                                        </span>
                                      )}
                                      <div className="flex-1 min-w-0 h-[38px] flex flex-col justify-center">
                                        <div className="flex items-center gap-1.5 min-w-0 h-[20px]">
                                          <p className="text-[13.5px] leading-[20px] text-slate-600 dark:text-[#9BB0C6] truncate">
                                            {task.title}
                                          </p>
                                          {completedSubCount > 0 && (
                                            <span
                                              title={`${completedSubCount} sub-task${completedSubCount === 1 ? '' : 's'}`}
                                              className="text-[10.5px] font-mono tabular-nums text-slate-400 dark:text-[#64748B] shrink-0"
                                            >
                                              ({completedSubCount})
                                            </span>
                                          )}
                                        </div>
                                        {task.notes?.trim() && (
                                          <p
                                            title={task.notes.trim()}
                                            className="mt-0.5 h-[16px] leading-[16px] text-[11.5px] text-slate-400 dark:text-[#64748B] truncate"
                                          >
                                            {task.notes.trim().replace(/\s+/g, ' ')}
                                          </p>
                                        )}
                                      </div>
                                      <div className="flex items-center gap-2 shrink-0">
                                        <TaskRowCaptureThumbs
                                          task={task}
                                          orderedSubTasks={
                                            completedSubCount > 0 &&
                                            !task.beforeImagePath &&
                                            !task.afterImagePath
                                              ? sortSubTasks(
                                                  visibleCompletedSubTasks,
                                                  task.subTaskSortMode ?? 'manual',
                                                  subTaskRecordedMap,
                                                  task.id
                                                )
                                              : undefined
                                          }
                                        />
                                        {renderRowQuickActions({
                                          task,
                                          allowStartFocus: true,
                                        })}
                                        {completedLoggedDatesMeta && (
                                          <span
                                            title={completedLoggedDatesMeta.tooltip}
                                            className="hidden sm:inline-flex items-center gap-1 font-mono tabular-nums text-[11px] text-slate-400 dark:text-[#7E92A8] whitespace-nowrap shrink-0"
                                          >
                                            <Calendar
                                              className="w-3 h-3 shrink-0 opacity-80"
                                              aria-hidden="true"
                                            />
                                            <span>{completedLoggedDatesMeta.label}</span>
                                          </span>
                                        )}
                                        <span
                                          title={completedBreakdownTooltip}
                                          className="font-mono tabular-nums text-[12px] text-slate-500 dark:text-[#9BB0C6] shrink-0 min-w-[50px] text-right"
                                        >
                                          {recordedSecs > 0 ? formatHoursMinutes(recordedSecs) : '00:00'}
                                        </span>
                                      </div>
                                    </div>
                                    {renderSubTaskList(task, completedSerial)}
                                    </li>
                                  </Fragment>
                                );
                              });
                            })()}
                          </ul>
                          <PaginationBar
                            page={completedPage}
                            pageSize={FOCUS_FOLDER_PAGE_SIZE}
                            totalItems={completedTasks.length}
                            onPageChange={setCompletedPage}
                            itemLabel="completed tasks"
                          />
                        </div>
                      )}
                        </>
                      )}
                    </div>
                  )}

                  {/* Archived Tasks Folder (collapsed by default, opens on click) */}
                  {taskCategoryFilter === 'all' && archivedTasks.length > 0 && (
                    <div className={openTasks.length > 0 || completedTasks.length > 0 ? 'mt-3.5' : ''}>
                      <button
                        type="button"
                        onClick={() => setArchivedFolderOpen((open) => !open)}
                        aria-expanded={archivedFolderOpen}
                        className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-slate-200/90 dark:border-cadence-border bg-white dark:bg-cadence-card hover:bg-slate-50 dark:hover:bg-cadence-panel text-left transition-colors"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          {archivedFolderOpen ? (
                            <FolderOpen className="w-4 h-4 text-amber-500 dark:text-cadence-warning shrink-0" />
                          ) : (
                            <Folder className="w-4 h-4 text-amber-500 dark:text-cadence-warning shrink-0" />
                          )}
                          <span className="text-[13.5px] font-medium text-slate-800 dark:text-cadence-text">
                            Archived Tasks
                          </span>
                        </span>
                        <span className="flex items-center gap-2 text-[12px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted shrink-0">
                          <span
                            title={`${formatDecimalHours(groupSecondsMap.archived, 2)} total${taskDateBounds ? ' in selected date range' : ''}`}
                            className={
                              groupSecondsMap.archived > 0
                                ? 'text-amber-600 dark:text-[#F5B942] font-semibold'
                                : 'text-slate-400 dark:text-[#64748B]'
                            }
                          >
                            {groupSecondsMap.archived > 0
                              ? formatHoursMinutes(groupSecondsMap.archived)
                              : '0h'}
                          </span>
                          <span className="text-slate-300 dark:text-[#293746]">·</span>
                          <span>{archivedTasks.length}</span>
                          {archivedFolderOpen ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </span>
                      </button>

                      {archivedFolderOpen && (
                        <div className="mt-2 rounded-xl border border-slate-200/90 dark:border-cadence-border bg-slate-50/70 dark:bg-cadence-panel">
                          <ul className="p-2 space-y-1.5">
                            {archivedTasks
                              .slice(
                                (archivedPage - 1) * FOCUS_FOLDER_PAGE_SIZE,
                                archivedPage * FOCUS_FOLDER_PAGE_SIZE
                              )
                              .map((task, idx) => {
                                const archivedSerial =
                                  (archivedPage - 1) * FOCUS_FOLDER_PAGE_SIZE + idx + 1;
                                const recordedSecs = taskRecordedMap.get(task.id) || 0;
                                const archivedLoggedDatesMeta = formatLoggedDatesMeta(
                                  taskLoggedDatesMap.get(task.id)
                                );
                                const archivedNumberLabel =
                                  task.issueNumber?.trim() ||
                                  String(archivedSerial).padStart(2, '0');
                                const visibleArchivedSubTasks = getVisibleSubTasksForTask(task);
                                const archivedSubCount = visibleArchivedSubTasks.length;
                                const isArchivedSubsExpanded = Boolean(
                                  expandedSubTaskIds[task.id]
                                );
                                return (
                                  <li
                                    key={task.id}
                                    data-selectable-row="true"
                                    aria-selected={selectedRowKeys.has(`task:${task.id}`)}
                                    onClick={(e) => {
                                      const clickTarget = e.target as HTMLElement | null;
                                      if (
                                        clickTarget?.closest(
                                          'input, textarea, select, [contenteditable="true"], [data-no-row-drag="true"]'
                                        )
                                      ) {
                                        return;
                                      }
                                      handleSelectRow(`task:${task.id}`, e);
                                    }}
                                    onDoubleClick={(e) => {
                                      const clickTarget = e.target as HTMLElement | null;
                                      if (
                                        clickTarget?.closest(
                                          'button, input, textarea, select, [contenteditable="true"], [data-no-row-drag="true"]'
                                        )
                                      ) {
                                        return;
                                      }
                                      if (archivedSubCount > 0) {
                                        toggleSubTaskExpanded(task.id);
                                      }
                                    }}
                                    onContextMenu={(e) => {
                                      if (!onOpenTaskQuadMenu) return;
                                      const targetEl = e.target as HTMLElement | null;
                                      if (
                                        targetEl?.closest(
                                          'input, textarea, select, [contenteditable="true"]'
                                        )
                                      ) {
                                        return;
                                      }
                                      e.preventDefault();
                                      e.stopPropagation();
                                      const selectionText =
                                        window.getSelection()?.toString().trim() || undefined;
                                      const isSelected = selectedRowKeys.has(`task:${task.id}`);
                                      const isMulti = isSelected && selectedRowKeys.size > 1;
                                      const copyLines = isMulti ? getSelectedCopyLines() : undefined;
                                      const selectedTargets = isMulti ? getSelectedTargets() : undefined;
                                      onOpenTaskQuadMenu({
                                        x: e.clientX,
                                        y: e.clientY,
                                        taskId: task.id,
                                        selectedCopyLines: copyLines,
                                        selectedTargets,
                                        selectionText,
                                      });
                                    }}
                                    title={
                                      archivedSubCount > 0
                                        ? 'Click to select · Ctrl/Shift-click for multi-select · Double-click or chevron to toggle sub-tasks'
                                        : 'Click to select · Ctrl/Shift-click for multi-select · Right-click for options'
                                    }
                                    className={`flex flex-col py-2 px-3 rounded-[4px] border transition-colors cursor-default ${
                                      selectedRowKeys.has(`task:${task.id}`)
                                        ? 'bg-sky-50/95 dark:bg-[#42D5F5]/[0.14] ring-1 ring-sky-500/85 dark:ring-[#42D5F5]/85 border-sky-400 dark:border-[#42D5F5]/80'
                                        : 'bg-white dark:bg-[#151E28] border-slate-200/80 dark:border-[#293746] hover:border-slate-300 dark:hover:border-[#42D5F5]/40'
                                    }`}
                                  >
                                    <div className="flex items-center gap-3 h-[38px]">
                                      {/* Left-Side Priority Flag */}
                                      {(() => {
                                        const pMeta =
                                          PRIORITY_META[task.priority] ?? PRIORITY_META.medium;
                                        return (
                                          <span
                                            title={`${pMeta.tooltipTitle} — ${pMeta.tooltipHint} · Right-click to change`}
                                            aria-label={pMeta.tooltipTitle}
                                            className="inline-flex items-center justify-center w-4 shrink-0 opacity-70"
                                          >
                                            <Flag
                                              className={`w-3.5 h-3.5 ${pMeta.prominentIconClass}`}
                                              aria-hidden="true"
                                            />
                                          </span>
                                        );
                                      })()}
                                      {archivedSubCount > 0 ? (
                                        <button
                                          type="button"
                                          aria-expanded={isArchivedSubsExpanded}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            toggleSubTaskExpanded(task.id);
                                          }}
                                          title={
                                            isArchivedSubsExpanded
                                              ? `Hide ${archivedSubCount} sub-task${archivedSubCount === 1 ? '' : 's'}`
                                              : `Show ${archivedSubCount} sub-task${archivedSubCount === 1 ? '' : 's'}`
                                          }
                                          className="max-w-[72px] inline-flex items-center gap-1 font-mono tabular-nums text-[12px] text-[#64748B] hover:text-slate-700 dark:hover:text-[#F0F5FA] shrink-0 select-none transition-colors"
                                        >
                                          {isArchivedSubsExpanded ? (
                                            <ChevronDown className="w-3 h-3 shrink-0 stroke-[2.6] text-sky-500 dark:text-[#42D5F5]" />
                                          ) : (
                                            <ChevronRight className="w-3 h-3 shrink-0 stroke-[2.6] text-sky-500 dark:text-[#42D5F5]" />
                                          )}
                                          <span className="truncate">{archivedNumberLabel}</span>
                                        </button>
                                      ) : (
                                        <span className="max-w-[72px] inline-flex items-center gap-1 font-mono tabular-nums text-[12px] text-[#64748B] shrink-0 select-none">
                                          <span
                                            className="w-3 h-3 inline-flex items-center justify-center shrink-0 opacity-70"
                                            aria-hidden="true"
                                          >
                                            <span className="w-1 h-1 rounded-full bg-current" />
                                          </span>
                                          <span className="truncate">{archivedNumberLabel}</span>
                                        </span>
                                      )}
                                      <div className="flex-1 min-w-0 h-[38px] flex flex-col justify-center">
                                        <div className="flex items-center gap-1.5 min-w-0 h-[20px]">
                                          <p className="text-[13.5px] leading-[20px] text-slate-500 dark:text-[#9BB0C6] truncate">
                                            {task.title}
                                          </p>
                                          {archivedSubCount > 0 && (
                                            <span
                                              title={`${archivedSubCount} sub-task${archivedSubCount === 1 ? '' : 's'}`}
                                              className="text-[10.5px] font-mono tabular-nums text-slate-400 dark:text-[#64748B] shrink-0"
                                            >
                                              ({archivedSubCount})
                                            </span>
                                          )}
                                        </div>
                                        {task.notes?.trim() && (
                                          <p
                                            title={task.notes.trim()}
                                            className="mt-0.5 h-[16px] leading-[16px] text-[11.5px] text-slate-400 dark:text-[#64748B] truncate"
                                          >
                                            {task.notes.trim().replace(/\s+/g, ' ')}
                                          </p>
                                        )}
                                      </div>
                                      <div className="flex items-center gap-2 shrink-0">
                                        <TaskRowCaptureThumbs
                                          task={task}
                                          orderedSubTasks={
                                            archivedSubCount > 0 &&
                                            !task.beforeImagePath &&
                                            !task.afterImagePath
                                              ? sortSubTasks(
                                                  visibleArchivedSubTasks,
                                                  task.subTaskSortMode ?? 'manual',
                                                  subTaskRecordedMap,
                                                  task.id
                                                )
                                              : undefined
                                          }
                                        />
                                        {renderRowQuickActions({
                                          task,
                                          allowStartFocus: false,
                                        })}
                                        {archivedLoggedDatesMeta && (
                                          <span
                                            title={archivedLoggedDatesMeta.tooltip}
                                            className="hidden sm:inline-flex items-center gap-1 font-mono tabular-nums text-[11px] text-slate-400 dark:text-[#7E92A8] whitespace-nowrap shrink-0"
                                          >
                                            <Calendar
                                              className="w-3 h-3 shrink-0 opacity-80"
                                              aria-hidden="true"
                                            />
                                            <span>{archivedLoggedDatesMeta.label}</span>
                                          </span>
                                        )}
                                        <span className="font-mono tabular-nums text-[12px] text-slate-500 dark:text-[#64748B] shrink-0 min-w-[50px] text-right">
                                          {recordedSecs > 0 ? formatHoursMinutes(recordedSecs) : '00:00'}
                                        </span>
                                      </div>
                                    </div>
                                    {renderSubTaskList(task, archivedSerial)}
                                  </li>
                                );
                              })}
                          </ul>
                          <PaginationBar
                            page={archivedPage}
                            pageSize={FOCUS_FOLDER_PAGE_SIZE}
                            totalItems={archivedTasks.length}
                            onPageChange={setArchivedPage}
                            itemLabel="archived tasks"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Right Sticky Focus Panel */}
      {rightPanel}
    </div>
  );
}
