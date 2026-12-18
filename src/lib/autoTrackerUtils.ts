import {
  FIELD_LIMITS,
  SYSTEM_MISC_PROJECT_ID,
  type Client,
  type Project,
  type Task,
  type WorkweekStart,
} from '../types/models';
import { getWeekBounds } from './analytics';
import type {
  CadenceDesktopDisplayContext,
  CadenceDesktopWindowInfo,
} from '../types/desktop';

const MAX_KEYWORDS = 24;
const MAX_KEYWORD_LENGTH = 60;

export function parseMatchKeywords(raw: string | string[] | undefined | null): string[] {
  if (!raw) return [];
  const pieces = Array.isArray(raw)
    ? raw.flatMap((item) => String(item || '').split(/[,;\n]/))
    : String(raw).split(/[,;\n]/);

  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of pieces) {
    const cleaned = part.trim().slice(0, MAX_KEYWORD_LENGTH);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= MAX_KEYWORDS) break;
  }
  return out;
}

export function formatMatchKeywords(keywords: string[] | undefined | null): string {
  if (!Array.isArray(keywords) || keywords.length === 0) return '';
  return keywords.join(', ');
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function haystackMatchesToken(haystack: string, token: string): boolean {
  const cleanToken = normalizeWhitespace(token).toLowerCase();
  if (!cleanToken) return false;

  // Short tokens (<= 3 chars, like "BIM" or "MEP") require word-boundary matching
  // so they don't falsely match substrings inside unrelated words.
  if (cleanToken.length <= 3) {
    const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(cleanToken)}([^a-z0-9]|$)`, 'i');
    return pattern.test(haystack);
  }

  return haystack.includes(cleanToken);
}

export interface DisplayProjectMatch {
  projectId: string; // Either a matched active Project ID or SYSTEM_MISC_PROJECT_ID
  isMiscFallback: boolean;
  matchedWindowTitle: string;
  matchedKeyword: string;
  matchedFromFocused: boolean;
}

interface MatchCandidate {
  project: Project;
  tokens: string[];
}

function buildCandidates(projects: Project[], clients: Client[]): MatchCandidate[] {
  const archivedClientIds = new Set(
    clients.filter((c) => Boolean(c.archived)).map((c) => c.id)
  );
  const archivedClientNames = new Set(
    clients.filter((c) => Boolean(c.archived)).map((c) => c.name.trim().toLowerCase())
  );

  const activeProjects = projects.filter((p) => {
    if (p.status !== 'active' || p.completed) return false;
    if (p.isSystemMisc || p.id === SYSTEM_MISC_PROJECT_ID) return false;
    if (p.clientId && archivedClientIds.has(p.clientId)) return false;
    if (p.client && archivedClientNames.has(p.client.trim().toLowerCase())) return false;
    return true;
  });

  return activeProjects.map((project) => {
    const rawTokens = [
      ...(project.matchKeywords || []),
      project.name,
    ];
    // Prefer longer, more specific tokens first so "Meridian Phase 2" beats "Meridian"
    const uniqueTokens = parseMatchKeywords(rawTokens).sort((a, b) => b.length - a.length);
    return { project, tokens: uniqueTokens };
  });
}

function matchSingleWindow(
  win: CadenceDesktopWindowInfo,
  candidates: MatchCandidate[]
): { project: Project; token: string } | null {
  if (win.isMinimized) return null;
  const title = normalizeWhitespace(String(win.title || ''));
  const appName = normalizeWhitespace(String(win.appName || ''));
  if (!title && !appName) return null;

  const combined = `${title} ${appName}`.toLowerCase();

  let bestMatch: { project: Project; token: string; score: number } | null = null;

  for (const candidate of candidates) {
    for (const token of candidate.tokens) {
      if (haystackMatchesToken(combined, token)) {
        // Explicit matchKeywords get a slight tie-breaker bonus, and longer matches win
        const isExplicitKeyword = (candidate.project.matchKeywords || []).some(
          (k) => k.toLowerCase() === token.toLowerCase()
        );
        const score = token.length * 10 + (isExplicitKeyword ? 5 : 0);
        if (!bestMatch || score > bestMatch.score) {
          bestMatch = { project: candidate.project, token, score };
        }
      }
    }
  }

  return bestMatch ? { project: bestMatch.project, token: bestMatch.token } : null;
}

export function matchDisplayToProject(
  ctx: CadenceDesktopDisplayContext,
  projects: Project[],
  clients: Client[]
): DisplayProjectMatch {
  const candidates = buildCandidates(projects, clients);
  const visible = Array.isArray(ctx.visibleWindows)
    ? ctx.visibleWindows.filter((w) => w && !w.isMinimized)
    : [];

  // 1) STRICT FOREGROUND PRIORITY: Check the active focused window FIRST.
  // If it matches an active project's name or matchKeywords, immediately return it
  // even if another project's window is still open in the background or on another monitor.
  const activeFocusedWindow =
    ctx.focusedWindow && !ctx.focusedWindow.isMinimized
      ? ctx.focusedWindow
      : visible.find((w) => w.isFocused) || null;

  if (activeFocusedWindow) {
    const focusedMatch = matchSingleWindow(activeFocusedWindow, candidates);
    if (focusedMatch) {
      return {
        projectId: focusedMatch.project.id,
        isMiscFallback: false,
        matchedWindowTitle: activeFocusedWindow.title || activeFocusedWindow.appName,
        matchedKeyword: focusedMatch.token,
        matchedFromFocused: true,
      };
    }
  }

  // 2) Only fall back to scanning other visible non-minimized windows (in Z-order)
  // if the foreground window did not match any active project.
  for (const win of visible) {
    if (win.isFocused) continue; // Already checked above
    const match = matchSingleWindow(win, candidates);
    if (match) {
      return {
        projectId: match.project.id,
        isMiscFallback: false,
        matchedWindowTitle: win.title || win.appName,
        matchedKeyword: match.token,
        matchedFromFocused: false,
      };
    }
  }

  // 3) No active project matched anywhere on display -> fallback to system Misc
  const fallbackTitle =
    activeFocusedWindow?.title ||
    activeFocusedWindow?.appName ||
    visible[0]?.title ||
    'Desktop Activity';

  return {
    projectId: SYSTEM_MISC_PROJECT_ID,
    isMiscFallback: true,
    matchedWindowTitle: fallbackTitle,
    matchedKeyword: '',
    matchedFromFocused: false,
  };
}

export function findFirstIncompleteTask(projectId: string, tasks: Task[]): Task | null {
  const openTasks = tasks
    .filter((t) => t.projectId === projectId && !t.archived && t.status !== 'done')
    .sort((a, b) => {
      const aOrder = typeof a.sortOrder === 'number' ? a.sortOrder : Number.POSITIVE_INFINITY;
      const bOrder = typeof b.sortOrder === 'number' ? b.sortOrder : Number.POSITIVE_INFINITY;
      if (aOrder !== bOrder) return aOrder - bOrder;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });

  return openTasks[0] || null;
}

export function resolveMiscTaskTitle(rawTitle: string | undefined | null): string {
  const cleaned = normalizeWhitespace(String(rawTitle || ''));
  if (!cleaned) return 'Desktop Activity';
  return cleaned.slice(0, FIELD_LIMITS.TASK_TITLE_MAX);
}

export function getSystemMiscProjectIds(projects: Project[]): Set<string> {
  const miscProjectIds = new Set<string>([SYSTEM_MISC_PROJECT_ID]);
  for (const project of projects) {
    if (project.isSystemMisc) {
      miscProjectIds.add(project.id);
    }
  }
  return miscProjectIds;
}

export function isSystemMiscProject(
  projectId: string | undefined | null,
  projects: Project[]
): boolean {
  if (!projectId) return false;
  return getSystemMiscProjectIds(projects).has(projectId);
}

/**
 * Returns true when a project is completed, archived, or belongs to an archived client
 * and therefore must NOT track hours until reopened/unarchived.
 */
export function isProjectLockedForTracking(
  project: Project | null | undefined,
  clients?: Client[]
): boolean {
  if (!project) return false;
  if (project.status === 'archived' || Boolean(project.completed)) {
    return true;
  }
  if (clients && clients.length > 0 && !project.isSystemMisc && project.id !== SYSTEM_MISC_PROJECT_ID) {
    const parentClient = project.clientId
      ? clients.find((c) => c.id === project.clientId)
      : project.client
        ? clients.find((c) => c.name.trim().toLowerCase() === project.client.trim().toLowerCase())
        : undefined;
    if (parentClient?.archived) {
      return true;
    }
  }
  return false;
}

export function getProjectTrackingLockReason(
  project: Project | null | undefined,
  clients?: Client[]
): string | null {
  if (!project) return null;
  if (project.status === 'archived' && project.completed) {
    return 'Project is completed & archived — unarchive and reopen it to track hours again.';
  }
  if (project.status === 'archived') {
    return 'Project is archived — unarchive it to track hours again.';
  }
  if (project.completed) {
    return 'Project is marked completed — reopen it to track hours again.';
  }
  if (clients && clients.length > 0 && !project.isSystemMisc && project.id !== SYSTEM_MISC_PROJECT_ID) {
    const parentClient = project.clientId
      ? clients.find((c) => c.id === project.clientId)
      : project.client
        ? clients.find((c) => c.name.trim().toLowerCase() === project.client.trim().toLowerCase())
        : undefined;
    if (parentClient?.archived) {
      return `Client "${parentClient.name}" is archived — unarchive it to track hours again.`;
    }
  }
  return null;
}

/**
 * Automatically marks a single finished System > Misc task as completed ('done')
 * and archived so completed Misc activity never clutters active task lists.
 */
export function completeAndArchiveSingleMiscTask(
  tasks: Task[],
  projects: Project[],
  taskId: string | undefined | null,
  nowIso: string = new Date().toISOString()
): Task[] {
  if (!taskId) return tasks;
  const miscProjectIds = getSystemMiscProjectIds(projects);
  let changed = false;
  const nextTasks = tasks.map((task) => {
    if (task.id !== taskId) return task;
    if (!miscProjectIds.has(task.projectId)) return task;
    if (task.archived && task.status === 'done') return task;
    changed = true;
    return {
      ...task,
      status: 'done' as const,
      completedAt: task.completedAt || nowIso,
      archived: true,
      updatedAt: nowIso,
    };
  });
  return changed ? nextTasks : tasks;
}

/**
 * Automatically marks all non-active System > Misc tasks as completed ('done')
 * and archived (excluding the currently tracked activeTaskId, if any).
 */
export function completeAndArchiveMiscTasks(
  tasks: Task[],
  projects: Project[],
  activeTaskId?: string | null,
  now: Date = new Date()
): { tasks: Task[]; archivedCount: number } {
  const miscProjectIds = getSystemMiscProjectIds(projects);
  const nowIso = now.toISOString();

  let archivedCount = 0;
  const nextTasks = tasks.map((task) => {
    if (!miscProjectIds.has(task.projectId)) return task;
    if (activeTaskId && task.id === activeTaskId) return task;
    if (task.archived && task.status === 'done') return task;

    archivedCount += 1;
    return {
      ...task,
      status: 'done' as const,
      completedAt: task.completedAt || nowIso,
      archived: true,
      updatedAt: nowIso,
    };
  });

  return { tasks: archivedCount > 0 ? nextTasks : tasks, archivedCount };
}

/**
 * Automatically marks all previous-week tasks under the system Misc project
 * as completed ('done') and archived so each new workweek starts clean.
 */
export function archivePreviousWeekMiscTasks(
  tasks: Task[],
  projects: Project[],
  workweekStart: WorkweekStart = 'monday',
  activeTaskId?: string | null,
  now: Date = new Date()
): { tasks: Task[]; archivedCount: number } {
  const miscProjectIds = getSystemMiscProjectIds(projects);

  const { start: currentWeekStart } = getWeekBounds(now, workweekStart);
  const currentWeekStartMs = currentWeekStart.getTime();
  const nowIso = now.toISOString();

  let archivedCount = 0;
  const nextTasks = tasks.map((task) => {
    if (!miscProjectIds.has(task.projectId)) return task;
    if (activeTaskId && task.id === activeTaskId) return task;
    if (task.archived && task.status === 'done') return task;

    const referenceTimestamp = task.createdAt || task.updatedAt;
    if (!referenceTimestamp) return task;
    const taskMs = Date.parse(referenceTimestamp);
    if (!Number.isFinite(taskMs) || taskMs >= currentWeekStartMs) return task;

    archivedCount += 1;
    return {
      ...task,
      status: 'done' as const,
      completedAt: task.completedAt || nowIso,
      archived: true,
      updatedAt: nowIso,
    };
  });

  return { tasks: archivedCount > 0 ? nextTasks : tasks, archivedCount };
}
