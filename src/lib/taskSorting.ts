import type {
  ActiveTimer,
  SubTaskSortMode,
  Task,
  TaskPriority,
  TaskStatus,
  TaskSubItem,
  TimeEntry,
} from '../types/models';

export type CurrentTaskSort =
  | 'manual'
  | 'number_asc'
  | 'time_desc'
  | 'time_asc'
  | 'logged_asc'
  | 'newest'
  | 'oldest'
  | 'priority_desc'
  | 'priority_asc'
  | 'due_asc'
  | 'estimate_desc'
  | 'title_asc'
  | 'title_desc';

export type CompletedTaskSort =
  | 'completed_desc'
  | 'completed_asc'
  | 'time_desc'
  | 'time_asc'
  | 'logged_asc'
  | 'priority_desc'
  | 'created_desc'
  | 'title_asc'
  | 'title_desc';

export const CURRENT_TASK_SORT_OPTIONS: ReadonlyArray<{
  value: CurrentTaskSort;
  label: string;
}> = [
  { value: 'manual', label: 'Manual Order (Drag & Drop)' },
  { value: 'number_asc', label: 'Task Number' },
  { value: 'time_desc', label: 'Most Time Tracked' },
  { value: 'time_asc', label: 'Least Time Tracked' },
  { value: 'logged_asc', label: 'Oldest Time Logged' },
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'priority_desc', label: 'Priority (High → Low)' },
  { value: 'priority_asc', label: 'Priority (Low → High)' },
  { value: 'due_asc', label: 'Due Date (Earliest)' },
  { value: 'estimate_desc', label: 'Highest Estimate' },
  { value: 'title_asc', label: 'Name (A → Z)' },
  { value: 'title_desc', label: 'Name (Z → A)' },
];

export const FOCUS_TASK_SORT_OPTIONS: ReadonlyArray<{
  value: CurrentTaskSort;
  label: string;
}> = [
  { value: 'manual', label: 'Manual Order (Drag & Drop)' },
  { value: 'number_asc', label: 'Task Number' },
  { value: 'time_desc', label: 'Most Time Tracked' },
  { value: 'time_asc', label: 'Least Time Tracked' },
  { value: 'logged_asc', label: 'Oldest Time Logged' },
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
];

export const SUBTASK_SORT_OPTIONS: ReadonlyArray<{
  value: SubTaskSortMode;
  label: string;
  shortLabel: string;
}> = [
  { value: 'manual', label: 'Manual (Drag & Drop)', shortLabel: 'Manual' },
  { value: 'number', label: 'By Number', shortLabel: 'By Number' },
  { value: 'time_desc', label: 'By Time', shortLabel: 'By Time' },
  { value: 'title_asc', label: 'A–Z', shortLabel: 'A–Z' },
];

export const COMPLETED_TASK_SORT_OPTIONS: ReadonlyArray<{
  value: CompletedTaskSort;
  label: string;
}> = [
  { value: 'completed_desc', label: 'Recently Completed' },
  { value: 'completed_asc', label: 'Oldest Completed' },
  { value: 'time_desc', label: 'Most Time Logged' },
  { value: 'time_asc', label: 'Least Time Logged' },
  { value: 'logged_asc', label: 'Oldest Time Logged' },
  { value: 'priority_desc', label: 'Priority (High → Low)' },
  { value: 'created_desc', label: 'Newest Created' },
  { value: 'title_asc', label: 'Name (A → Z)' },
  { value: 'title_desc', label: 'Name (Z → A)' },
];

const STORAGE_KEY_CURRENT = 'cadence:task-sort:current';
const STORAGE_KEY_COMPLETED = 'cadence:task-sort:completed';

const VALID_CURRENT_SORTS = new Set<string>(CURRENT_TASK_SORT_OPTIONS.map((o) => o.value));
const VALID_COMPLETED_SORTS = new Set<string>(COMPLETED_TASK_SORT_OPTIONS.map((o) => o.value));

export function loadCurrentTaskSort(): CurrentTaskSort {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_CURRENT);
    if (raw && VALID_CURRENT_SORTS.has(raw)) {
      return raw as CurrentTaskSort;
    }
  } catch {
    // ignore storage errors
  }
  return 'manual';
}

export function saveCurrentTaskSort(sort: CurrentTaskSort): void {
  try {
    window.localStorage.setItem(STORAGE_KEY_CURRENT, sort);
  } catch {
    // ignore storage errors
  }
}

export function loadCompletedTaskSort(): CompletedTaskSort {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_COMPLETED);
    if (raw && VALID_COMPLETED_SORTS.has(raw)) {
      return raw as CompletedTaskSort;
    }
  } catch {
    // ignore storage errors
  }
  return 'completed_desc';
}

export function saveCompletedTaskSort(sort: CompletedTaskSort): void {
  try {
    window.localStorage.setItem(STORAGE_KEY_COMPLETED, sort);
  } catch {
    // ignore storage errors
  }
}

const PRIORITY_RANK: Record<TaskPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

const STATUS_RANK: Record<TaskStatus, number> = {
  in_progress: 0,
  review: 1,
  todo: 2,
  done: 3,
};

function extractSortableNumberKey(issueNumber?: string, title?: string): {
  hasKey: boolean;
  numericValue: number | null;
  raw: string;
} {
  const direct = (issueNumber || '').trim();
  if (direct) {
    const match = direct.match(/\d+(?:\.\d+)?/);
    return {
      hasKey: true,
      numericValue: match ? Number(match[0]) : null,
      raw: direct,
    };
  }
  const titleLead = (title || '').trim().match(/^(?:#|task\s*#?)(\d+(?:\.\d+)?)\b/i);
  if (titleLead) {
    return {
      hasKey: true,
      numericValue: Number(titleLead[1]),
      raw: `#${titleLead[1]}`,
    };
  }
  return { hasKey: false, numericValue: null, raw: '' };
}

function compareIssueNumbers(
  aIssue: string | undefined,
  aTitle: string,
  bIssue: string | undefined,
  bTitle: string
): number {
  const aKey = extractSortableNumberKey(aIssue, aTitle);
  const bKey = extractSortableNumberKey(bIssue, bTitle);
  if (aKey.hasKey !== bKey.hasKey) return aKey.hasKey ? -1 : 1;
  if (!aKey.hasKey) return 0;
  if (aKey.numericValue !== null && bKey.numericValue !== null && aKey.numericValue !== bKey.numericValue) {
    return aKey.numericValue - bKey.numericValue;
  }
  return aKey.raw.localeCompare(bKey.raw, undefined, { numeric: true, sensitivity: 'base' });
}

function compareManualFallback(a: Task, b: Task): number {
  const aOrder = typeof a.sortOrder === 'number' ? a.sortOrder : Number.POSITIVE_INFINITY;
  const bOrder = typeof b.sortOrder === 'number' ? b.sortOrder : Number.POSITIVE_INFINITY;
  if (aOrder !== bOrder) return aOrder - bOrder;
  return (b.createdAt || '').localeCompare(a.createdAt || '');
}

export function buildEarliestLoggedTimeByTaskMap(
  timeEntries: ReadonlyArray<
    Pick<TimeEntry, 'taskId' | 'subTaskId' | 'dateKey' | 'startTime' | 'archived'>
  >,
  dateBounds?: { startKey: string; endKey: string } | null,
  liveTimer?: { activeTimer: ActiveTimer | null; todayKey: string }
): Map<string, string> {
  const map = new Map<string, string>();

  const recordKey = (id: string, sortKey: string) => {
    if (!id || !sortKey) return;
    const prev = map.get(id);
    if (!prev || sortKey < prev) {
      map.set(id, sortKey);
    }
  };

  for (const entry of timeEntries) {
    if (entry.archived || !entry.taskId) continue;
    const dk = entry.dateKey || '';
    if (dateBounds) {
      if (!dk || dk < dateBounds.startKey || dk > dateBounds.endKey) continue;
    }
    const sortKey = dk ? `${dk}|${entry.startTime || ''}` : entry.startTime || '';
    if (!sortKey) continue;
    recordKey(entry.taskId, sortKey);
    if (entry.subTaskId) {
      recordKey(`${entry.taskId}::sub::${entry.subTaskId}`, sortKey);
    }
  }

  if (liveTimer?.activeTimer?.taskId) {
    const { activeTimer, todayKey } = liveTimer;
    const inBounds =
      !dateBounds || (todayKey >= dateBounds.startKey && todayKey <= dateBounds.endKey);
    if (inBounds) {
      const liveStartIso =
        typeof activeTimer.startedAtMs === 'number' && Number.isFinite(activeTimer.startedAtMs)
          ? new Date(activeTimer.startedAtMs).toISOString()
          : activeTimer.createdAt || '';
      const sortKey = `${todayKey}|${liveStartIso}`;
      recordKey(activeTimer.taskId, sortKey);
      if (activeTimer.subTaskId) {
        recordKey(`${activeTimer.taskId}::sub::${activeTimer.subTaskId}`, sortKey);
      }
    }
  }

  return map;
}

export function sortCurrentTasks(
  tasks: Task[],
  sortBy: CurrentTaskSort,
  secondsByTask: Map<string, number>,
  options?: {
    preferStatusRankInManual?: boolean;
    earliestLoggedByTask?: Map<string, string>;
  }
): Task[] {
  const preferStatusRank = Boolean(options?.preferStatusRankInManual);
  const earliestLoggedByTask = options?.earliestLoggedByTask;

  return [...tasks].sort((a, b) => {
    switch (sortBy) {
      case 'manual': {
        const aOrder = typeof a.sortOrder === 'number' ? a.sortOrder : Number.POSITIVE_INFINITY;
        const bOrder = typeof b.sortOrder === 'number' ? b.sortOrder : Number.POSITIVE_INFINITY;
        if (aOrder !== bOrder) return aOrder - bOrder;
        if (preferStatusRank) {
          if (STATUS_RANK[a.status] !== STATUS_RANK[b.status]) {
            return STATUS_RANK[a.status] - STATUS_RANK[b.status];
          }
          if (PRIORITY_RANK[a.priority] !== PRIORITY_RANK[b.priority]) {
            return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
          }
          return (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31');
        }
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      }
      case 'number_asc': {
        const cmp = compareIssueNumbers(a.issueNumber, a.title, b.issueNumber, b.title);
        return cmp !== 0 ? cmp : compareManualFallback(a, b);
      }
      case 'newest': {
        const cmp = (b.createdAt || '').localeCompare(a.createdAt || '');
        return cmp !== 0 ? cmp : compareManualFallback(a, b);
      }
      case 'oldest': {
        const cmp = (a.createdAt || '').localeCompare(b.createdAt || '');
        return cmp !== 0 ? cmp : compareManualFallback(a, b);
      }
      case 'priority_desc': {
        const cmp = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        return cmp !== 0 ? cmp : compareManualFallback(a, b);
      }
      case 'priority_asc': {
        const cmp = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
        return cmp !== 0 ? cmp : compareManualFallback(a, b);
      }
      case 'due_asc': {
        const aDue = a.dueDate || '9999-12-31';
        const bDue = b.dueDate || '9999-12-31';
        const cmp = aDue.localeCompare(bDue);
        return cmp !== 0 ? cmp : compareManualFallback(a, b);
      }
      case 'time_desc': {
        const diff = (secondsByTask.get(b.id) ?? 0) - (secondsByTask.get(a.id) ?? 0);
        return diff !== 0 ? diff : compareManualFallback(a, b);
      }
      case 'time_asc': {
        const diff = (secondsByTask.get(a.id) ?? 0) - (secondsByTask.get(b.id) ?? 0);
        return diff !== 0 ? diff : compareManualFallback(a, b);
      }
      case 'logged_asc': {
        const aKey = earliestLoggedByTask?.get(a.id) || '';
        const bKey = earliestLoggedByTask?.get(b.id) || '';
        if (aKey && !bKey) return -1;
        if (!aKey && bKey) return 1;
        if (aKey && bKey) {
          const cmp = aKey.localeCompare(bKey);
          if (cmp !== 0) return cmp;
        }
        return compareManualFallback(a, b);
      }
      case 'estimate_desc': {
        const diff = (b.estimatedMinutes || 0) - (a.estimatedMinutes || 0);
        return diff !== 0 ? diff : compareManualFallback(a, b);
      }
      case 'title_asc': {
        const cmp = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
        return cmp !== 0 ? cmp : compareManualFallback(a, b);
      }
      case 'title_desc': {
        const cmp = b.title.localeCompare(a.title, undefined, { sensitivity: 'base' });
        return cmp !== 0 ? cmp : compareManualFallback(a, b);
      }
    }
  });
}

export function sortSubTasks(
  subTasks: TaskSubItem[],
  mode: SubTaskSortMode = 'manual',
  secondsBySubTaskKey?: Map<string, number>,
  parentTaskId?: string
): TaskSubItem[] {
  const indexMap = new Map<string, number>();
  subTasks.forEach((s, idx) => indexMap.set(s.id, idx));

  const manualCompare = (a: TaskSubItem, b: TaskSubItem): number => {
    const aOrder = typeof a.sortOrder === 'number' ? a.sortOrder : (indexMap.get(a.id) ?? 0);
    const bOrder = typeof b.sortOrder === 'number' ? b.sortOrder : (indexMap.get(b.id) ?? 0);
    if (aOrder !== bOrder) return aOrder - bOrder;
    return (indexMap.get(a.id) ?? 0) - (indexMap.get(b.id) ?? 0);
  };

  const getSecs = (subId: string): number => {
    if (!secondsBySubTaskKey) return 0;
    if (parentTaskId) {
      const composite = secondsBySubTaskKey.get(`${parentTaskId}:${subId}`);
      if (composite !== undefined) return composite;
    }
    return secondsBySubTaskKey.get(subId) ?? 0;
  };

  return [...subTasks].sort((a, b) => {
    switch (mode) {
      case 'manual':
        return manualCompare(a, b);
      case 'number': {
        const cmp = compareIssueNumbers(a.issueNumber, a.title, b.issueNumber, b.title);
        return cmp !== 0 ? cmp : manualCompare(a, b);
      }
      case 'time_desc': {
        const diff = getSecs(b.id) - getSecs(a.id);
        return diff !== 0 ? diff : manualCompare(a, b);
      }
      case 'title_asc': {
        const cmp = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
        return cmp !== 0 ? cmp : manualCompare(a, b);
      }
    }
  });
}

export function sortCompletedTasks(
  tasks: Task[],
  sortBy: CompletedTaskSort,
  secondsByTask: Map<string, number>,
  earliestLoggedByTask?: Map<string, string>
): Task[] {
  return [...tasks].sort((a, b) => {
    const aDoneAt = a.completedAt || a.createdAt || '';
    const bDoneAt = b.completedAt || b.createdAt || '';

    switch (sortBy) {
      case 'completed_desc': {
        const cmp = bDoneAt.localeCompare(aDoneAt);
        return cmp !== 0 ? cmp : a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
      }
      case 'completed_asc': {
        const cmp = aDoneAt.localeCompare(bDoneAt);
        return cmp !== 0 ? cmp : a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
      }
      case 'time_desc': {
        const diff = (secondsByTask.get(b.id) ?? 0) - (secondsByTask.get(a.id) ?? 0);
        return diff !== 0 ? diff : bDoneAt.localeCompare(aDoneAt);
      }
      case 'time_asc': {
        const diff = (secondsByTask.get(a.id) ?? 0) - (secondsByTask.get(b.id) ?? 0);
        return diff !== 0 ? diff : bDoneAt.localeCompare(aDoneAt);
      }
      case 'logged_asc': {
        const aKey = earliestLoggedByTask?.get(a.id) || '';
        const bKey = earliestLoggedByTask?.get(b.id) || '';
        if (aKey && !bKey) return -1;
        if (!aKey && bKey) return 1;
        if (aKey && bKey) {
          const cmp = aKey.localeCompare(bKey);
          if (cmp !== 0) return cmp;
        }
        return aDoneAt.localeCompare(bDoneAt);
      }
      case 'priority_desc': {
        const cmp = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        return cmp !== 0 ? cmp : bDoneAt.localeCompare(aDoneAt);
      }
      case 'created_desc': {
        const cmp = (b.createdAt || '').localeCompare(a.createdAt || '');
        return cmp !== 0 ? cmp : bDoneAt.localeCompare(aDoneAt);
      }
      case 'title_asc': {
        const cmp = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
        return cmp !== 0 ? cmp : bDoneAt.localeCompare(aDoneAt);
      }
      case 'title_desc': {
        const cmp = b.title.localeCompare(a.title, undefined, { sensitivity: 'base' });
        return cmp !== 0 ? cmp : bDoneAt.localeCompare(aDoneAt);
      }
    }
  });
}

export type ChangeSheetTaskSort =
  | 'manual'
  | 'completed_desc'
  | 'completed_asc'
  | 'newest'
  | 'oldest'
  | 'priority_desc'
  | 'priority_asc'
  | 'due_asc'
  | 'time_desc'
  | 'time_asc'
  | 'logged_asc'
  | 'estimate_desc'
  | 'title_asc'
  | 'title_desc';

export const CHANGE_SHEET_TASK_SORT_OPTIONS: ReadonlyArray<{
  value: ChangeSheetTaskSort;
  label: string;
}> = [
  { value: 'manual', label: 'Manual Order' },
  { value: 'completed_desc', label: 'Recently Completed' },
  { value: 'completed_asc', label: 'Oldest Completed' },
  { value: 'newest', label: 'Newest Created' },
  { value: 'oldest', label: 'Oldest Created' },
  { value: 'priority_desc', label: 'Priority (High → Low)' },
  { value: 'priority_asc', label: 'Priority (Low → High)' },
  { value: 'due_asc', label: 'Due Date (Earliest)' },
  { value: 'time_desc', label: 'Most Time Logged' },
  { value: 'time_asc', label: 'Least Time Logged' },
  { value: 'logged_asc', label: 'Oldest Time Logged' },
  { value: 'estimate_desc', label: 'Highest Estimate' },
  { value: 'title_asc', label: 'Name (A → Z)' },
  { value: 'title_desc', label: 'Name (Z → A)' },
];

const STORAGE_KEY_CHANGE_SHEET = 'cadence:task-sort:change-sheet';
const VALID_CHANGE_SHEET_SORTS = new Set<string>(
  CHANGE_SHEET_TASK_SORT_OPTIONS.map((o) => o.value)
);

export function loadChangeSheetTaskSort(): ChangeSheetTaskSort {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_CHANGE_SHEET);
    if (raw && VALID_CHANGE_SHEET_SORTS.has(raw)) {
      return raw as ChangeSheetTaskSort;
    }
  } catch {
    // ignore storage errors
  }
  return 'manual';
}

export function saveChangeSheetTaskSort(sort: ChangeSheetTaskSort): void {
  try {
    window.localStorage.setItem(STORAGE_KEY_CHANGE_SHEET, sort);
  } catch {
    // ignore storage errors
  }
}

export function sortChangeSheetTasks(
  tasks: Task[],
  sortBy: ChangeSheetTaskSort,
  secondsByTask: Map<string, number>,
  manualFallbackCompare: (a: Task, b: Task) => number,
  earliestLoggedByTask?: Map<string, string>
): Task[] {
  return [...tasks].sort((a, b) => {
    switch (sortBy) {
      case 'manual':
        return manualFallbackCompare(a, b);
      case 'completed_desc': {
        const aIsDone = a.status === 'done' || Boolean(a.completedAt);
        const bIsDone = b.status === 'done' || Boolean(b.completedAt);
        if (aIsDone !== bIsDone) return aIsDone ? -1 : 1;
        const aDoneAt = a.completedAt || a.createdAt || '';
        const bDoneAt = b.completedAt || b.createdAt || '';
        const cmp = bDoneAt.localeCompare(aDoneAt);
        return cmp !== 0 ? cmp : manualFallbackCompare(a, b);
      }
      case 'completed_asc': {
        const aIsDone = a.status === 'done' || Boolean(a.completedAt);
        const bIsDone = b.status === 'done' || Boolean(b.completedAt);
        if (aIsDone !== bIsDone) return aIsDone ? -1 : 1;
        const aDoneAt = a.completedAt || a.createdAt || '';
        const bDoneAt = b.completedAt || b.createdAt || '';
        const cmp = aDoneAt.localeCompare(bDoneAt);
        return cmp !== 0 ? cmp : manualFallbackCompare(a, b);
      }
      case 'newest': {
        const cmp = (b.createdAt || '').localeCompare(a.createdAt || '');
        return cmp !== 0 ? cmp : manualFallbackCompare(a, b);
      }
      case 'oldest': {
        const cmp = (a.createdAt || '').localeCompare(b.createdAt || '');
        return cmp !== 0 ? cmp : manualFallbackCompare(a, b);
      }
      case 'priority_desc': {
        const cmp = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        return cmp !== 0 ? cmp : manualFallbackCompare(a, b);
      }
      case 'priority_asc': {
        const cmp = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
        return cmp !== 0 ? cmp : manualFallbackCompare(a, b);
      }
      case 'due_asc': {
        const aDue = a.dueDate || '9999-12-31';
        const bDue = b.dueDate || '9999-12-31';
        const cmp = aDue.localeCompare(bDue);
        return cmp !== 0 ? cmp : manualFallbackCompare(a, b);
      }
      case 'time_desc': {
        const diff = (secondsByTask.get(b.id) ?? 0) - (secondsByTask.get(a.id) ?? 0);
        return diff !== 0 ? diff : manualFallbackCompare(a, b);
      }
      case 'time_asc': {
        const diff = (secondsByTask.get(a.id) ?? 0) - (secondsByTask.get(b.id) ?? 0);
        return diff !== 0 ? diff : manualFallbackCompare(a, b);
      }
      case 'logged_asc': {
        const aKey = earliestLoggedByTask?.get(a.id) || '';
        const bKey = earliestLoggedByTask?.get(b.id) || '';
        if (aKey && !bKey) return -1;
        if (!aKey && bKey) return 1;
        if (aKey && bKey) {
          const cmp = aKey.localeCompare(bKey);
          if (cmp !== 0) return cmp;
        }
        return manualFallbackCompare(a, b);
      }
      case 'estimate_desc': {
        const diff = (b.estimatedMinutes || 0) - (a.estimatedMinutes || 0);
        return diff !== 0 ? diff : manualFallbackCompare(a, b);
      }
      case 'title_asc': {
        const cmp = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
        return cmp !== 0 ? cmp : manualFallbackCompare(a, b);
      }
      case 'title_desc': {
        const cmp = b.title.localeCompare(a.title, undefined, { sensitivity: 'base' });
        return cmp !== 0 ? cmp : manualFallbackCompare(a, b);
      }
    }
  });
}
