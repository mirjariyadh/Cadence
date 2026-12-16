import type { Task, TaskPriority, TaskStatus } from '../types/models';

export type CurrentTaskSort =
  | 'manual'
  | 'newest'
  | 'oldest'
  | 'priority_desc'
  | 'priority_asc'
  | 'due_asc'
  | 'time_desc'
  | 'estimate_desc'
  | 'title_asc'
  | 'title_desc';

export type CompletedTaskSort =
  | 'completed_desc'
  | 'completed_asc'
  | 'time_desc'
  | 'time_asc'
  | 'priority_desc'
  | 'created_desc'
  | 'title_asc'
  | 'title_desc';

export const CURRENT_TASK_SORT_OPTIONS: ReadonlyArray<{
  value: CurrentTaskSort;
  label: string;
}> = [
  { value: 'manual', label: 'Manual Order' },
  { value: 'newest', label: 'Newest Created' },
  { value: 'oldest', label: 'Oldest Created' },
  { value: 'priority_desc', label: 'Priority (High → Low)' },
  { value: 'priority_asc', label: 'Priority (Low → High)' },
  { value: 'due_asc', label: 'Due Date (Earliest)' },
  { value: 'time_desc', label: 'Most Time Logged' },
  { value: 'estimate_desc', label: 'Highest Estimate' },
  { value: 'title_asc', label: 'Name (A → Z)' },
  { value: 'title_desc', label: 'Name (Z → A)' },
];

export const COMPLETED_TASK_SORT_OPTIONS: ReadonlyArray<{
  value: CompletedTaskSort;
  label: string;
}> = [
  { value: 'completed_desc', label: 'Recently Completed' },
  { value: 'completed_asc', label: 'Oldest Completed' },
  { value: 'time_desc', label: 'Most Time Logged' },
  { value: 'time_asc', label: 'Least Time Logged' },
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

function compareManualFallback(a: Task, b: Task): number {
  const aOrder = typeof a.sortOrder === 'number' ? a.sortOrder : Number.POSITIVE_INFINITY;
  const bOrder = typeof b.sortOrder === 'number' ? b.sortOrder : Number.POSITIVE_INFINITY;
  if (aOrder !== bOrder) return aOrder - bOrder;
  return (b.createdAt || '').localeCompare(a.createdAt || '');
}

export function sortCurrentTasks(
  tasks: Task[],
  sortBy: CurrentTaskSort,
  secondsByTask: Map<string, number>,
  options?: { preferStatusRankInManual?: boolean }
): Task[] {
  const preferStatusRank = Boolean(options?.preferStatusRankInManual);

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

export function sortCompletedTasks(
  tasks: Task[],
  sortBy: CompletedTaskSort,
  secondsByTask: Map<string, number>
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
  manualFallbackCompare: (a: Task, b: Task) => number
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
