import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  ArchiveRestore,
  ArrowUpDown,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Copy,
  Crosshair,
  DollarSign,
  Eye,
  FileDown,
  Flag,
  FolderInput,
  FolderPlus,
  Hash,
  History,
  Info,
  ListPlus,
  Mail,
  Pause,
  Pencil,
  Play,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { getProjectTrackingLockReason } from '../lib/autoTrackerUtils';
import {
  deleteTaskCaptureFile,
  readClipboardCaptureImage,
  saveTaskCaptureImage,
} from '../lib/captureService';
import { formatHoursMinutes, getDeadlineMeta, toDateKey } from '../lib/formatters';
import { SUBTASK_SORT_OPTIONS } from '../lib/taskSorting';
import {
  FIELD_LIMITS,
  SYSTEM_MISC_CLIENT_ID,
  WORK_TYPE_META,
  type CaptureSlot,
  type InspectableEntity,
  type SubTaskSortMode,
  type Task,
  type TaskPriority,
  type TaskStatus,
  type TaskSubItem,
  type TaskUpdateDraftRequest,
  type TimeEntry,
  type WorkType,
} from '../types/models';
import { TaskCaptureInspectorModal } from './TaskCaptureControls';

export const EXPAND_SUBTASKS_EVENT = 'cadence:expand-task-subtasks';

export interface ExpandSubTasksEventDetail {
  taskId: string;
  openInlineComposer?: boolean;
  lastSubTaskTitle?: string;
  lastSubTaskNumber?: string;
}

export type TaskQuadMenuRequest =
  | {
      kind?: 'task';
      x: number;
      y: number;
      taskId: string;
      subTaskId?: string;
      directModal?: 'edit' | 'inspectCaptures';
      selectedCopyLines?: string[];
      selectedTargets?: Array<{ taskId: string; subTaskId?: string }>;
      selectionText?: string;
    }
  | {
      kind: 'project';
      x: number;
      y: number;
      projectId: string;
    }
  | {
      kind: 'client';
      x: number;
      y: number;
      clientId: string;
    }
  | {
      kind: 'timeEntry';
      x: number;
      y: number;
      entryId: string;
    };

export interface TaskQuadManualLogPayload {
  projectId: string;
  taskId: string;
  subTaskId?: string;
  description: string;
  billable: boolean;
}

export interface TaskQuadChangeSheetPayload {
  projectId: string;
  taskId: string;
  subTaskId?: string;
}

interface TaskQuadMenuProps {
  request: TaskQuadMenuRequest | null;
  onClose: () => void;
  onInspectItem?: (item: InspectableEntity) => void;
  onLaunchCapture: (payload: { task: Task; subTask?: TaskSubItem; slot: CaptureSlot }) => void;
  onOpenManualLog: (payload: TaskQuadManualLogPayload) => void;
  onExportChangeSheet: (payload: TaskQuadChangeSheetPayload) => void;
  onDraftClientUpdate?: (payload: Omit<TaskUpdateDraftRequest, 'nonce'>) => void;
  onFocusProject?: (projectId: string) => void;
  onOpenProjectLogs?: (projectId: string) => void;
  onOpenAddProject?: (clientId: string) => void;
  onEditTimeEntry?: (entry: TimeEntry) => void;
}

const VIEWPORT_PADDING = 10;
const ESTIMATED_MENU_WIDTH = 480;
const ESTIMATED_MENU_HEIGHT = 390;

const QUICK_STATUS_OPTIONS: ReadonlyArray<{
  status: TaskStatus;
  label: string;
  activeClass: string;
  bracketClass: string;
  dotClass: string;
}> = [
  {
    status: 'todo',
    label: 'To Do',
    activeClass: 'bg-[#293746]/85 border-[#9BB0C6]/45 text-[#F0F5FA] font-semibold',
    bracketClass: 'border-[#F0F5FA]',
    dotClass: 'bg-[#9BB0C6]',
  },
  {
    status: 'in_progress',
    label: 'In Progress',
    activeClass: 'bg-[#42D5F5]/18 border-[#42D5F5]/40 text-[#42D5F5] font-semibold',
    bracketClass: 'border-[#42D5F5]',
    dotClass: 'bg-[#42D5F5]',
  },
  {
    status: 'review',
    label: 'In Review',
    activeClass: 'bg-[#F5B942]/18 border-[#F5B942]/40 text-[#F5B942] font-semibold',
    bracketClass: 'border-[#F5B942]',
    dotClass: 'bg-[#F5B942]',
  },
  {
    status: 'done',
    label: 'Done',
    activeClass: 'bg-[#34D399]/18 border-[#34D399]/40 text-[#34D399] font-semibold',
    bracketClass: 'border-[#34D399]',
    dotClass: 'bg-[#34D399]',
  },
];

const QUICK_PRIORITY_OPTIONS: ReadonlyArray<{
  value: TaskPriority;
  label: string;
  flagClass: string;
  activeClass: string;
  bracketClass: string;
  idleClass: string;
}> = [
  {
    value: 'high',
    label: 'High',
    flagClass: 'text-[#F87171] fill-[#F87171]/35',
    activeClass: 'bg-[#EF4444]/20 border-[#EF4444]/40 text-[#FECACA] font-semibold',
    bracketClass: 'border-[#F87171]',
    idleClass:
      'bg-[#EF4444]/[0.07] border-[#EF4444]/25 text-[#FCA5A5] hover:bg-[#EF4444]/20 hover:border-[#EF4444]/70 hover:text-white',
  },
  {
    value: 'medium',
    label: 'Med',
    flagClass: 'text-[#F5B942] fill-[#F5B942]/35',
    activeClass: 'bg-[#F5B942]/20 border-[#F5B942]/40 text-[#FDE68A] font-semibold',
    bracketClass: 'border-[#F5B942]',
    idleClass:
      'bg-[#F5B942]/[0.07] border-[#F5B942]/25 text-[#FDE68A] hover:bg-[#F5B942]/20 hover:border-[#F5B942]/70 hover:text-white',
  },
  {
    value: 'low',
    label: 'Low',
    flagClass: 'text-[#38BDF8] fill-[#38BDF8]/30',
    activeClass: 'bg-[#38BDF8]/18 border-[#38BDF8]/40 text-[#BAE6FD] font-semibold',
    bracketClass: 'border-[#38BDF8]',
    idleClass:
      'bg-[#38BDF8]/[0.07] border-[#38BDF8]/25 text-[#93C5FD] hover:bg-[#38BDF8]/20 hover:border-[#38BDF8]/70 hover:text-white',
  },
];

function offsetDateKey(daysFromToday: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  return toDateKey(d);
}

const DUE_DATE_PRESETS: ReadonlyArray<{ label: string; offsetDays: number }> = [
  { label: 'Today', offsetDays: 0 },
  { label: 'Tomorrow', offsetDays: 1 },
  { label: '+3 Days', offsetDays: 3 },
  { label: 'Next Week', offsetDays: 7 },
];

const QUICK_TIME_PRESETS: ReadonlyArray<{ label: string; minutes: 15 | 30 | 60 }> = [
  { label: '+15m', minutes: 15 },
  { label: '+30m', minutes: 30 },
  { label: '+1h', minutes: 60 },
];

interface WorkspaceBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function computeClampedPosition(
  anchorX: number,
  anchorY: number,
  width: number,
  height: number,
  bounds: WorkspaceBounds
): { left: number; top: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const wsLeft = bounds.left;
  const wsRight = Math.max(wsLeft, vw - bounds.right);
  const wsTop = bounds.top;
  const wsBottom = Math.max(wsTop, vh - bounds.bottom);
  const wsWidth = wsRight - wsLeft;
  const wsHeight = wsBottom - wsTop;

  const padX = wsWidth >= width + VIEWPORT_PADDING * 2 ? VIEWPORT_PADDING : 0;
  const padY = wsHeight >= height + VIEWPORT_PADDING * 2 ? VIEWPORT_PADDING : 0;

  const minLeft = wsLeft + padX;
  const maxLeft = Math.max(minLeft, wsRight - width - padX);
  const left = Math.min(Math.max(minLeft, Math.round(anchorX - width / 2)), maxLeft);

  const minTop = wsTop + padY;
  const maxTop = Math.max(minTop, wsBottom - height - padY);
  const top = Math.min(Math.max(minTop, Math.round(anchorY - height / 2)), maxTop);

  return { left, top };
}

function computeDimBounds(): WorkspaceBounds {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { left: 0, right: 0, top: 0, bottom: 0 };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = 0;
  let right = 0;
  let top = 0;
  let bottom = 0;

  const mainEl = document.querySelector<HTMLElement>('main');
  if (mainEl) {
    const mr = mainEl.getBoundingClientRect();
    if (mr.width > 0 && mr.height > 0) {
      left = Math.max(left, Math.round(mr.left));
      right = Math.max(right, Math.round(vw - mr.right));
      top = Math.max(top, Math.round(mr.top));
      bottom = Math.max(bottom, Math.round(vh - mr.bottom));
    }
  }

  const leftAside = document.querySelector<HTMLElement>('[data-cadence-sidebar="left"]');
  if (leftAside) {
    const r = leftAside.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.left <= 4) {
      left = Math.max(left, Math.round(r.right));
    }
  }

  const rightAside = document.querySelector<HTMLElement>('[data-cadence-sidebar="right"]');
  if (rightAside) {
    const r = rightAside.getBoundingClientRect();
    // Exclude right sidebar only when docked on the right edge (desktop layout), not when stacked underneath on narrow screens
    if (r.width > 0 && r.height > 0 && r.left > vw * 0.45 && r.top < vh * 0.5) {
      right = Math.max(right, Math.round(vw - r.left));
    }
  }

  const headerEl = document.querySelector<HTMLElement>('[data-cadence-chrome="header"]');
  if (headerEl) {
    const r = headerEl.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh * 0.25) {
      top = Math.max(top, Math.round(r.bottom));
    }
  }

  const footerEl = document.querySelector<HTMLElement>('[data-cadence-chrome="footer"]');
  if (footerEl) {
    const r = footerEl.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.top < vh && r.bottom >= vh - 4) {
      bottom = Math.max(bottom, Math.round(vh - r.top));
    }
  }

  return { left, right, top, bottom };
}

type ActiveModalState =
  | {
      kind: 'edit';
      taskId: string;
      subTaskId?: string;
    }
  | { kind: 'addSubTask'; taskId: string; parentTitle: string }
  | { kind: 'inspectCaptures'; taskId: string; subTaskId?: string }
  | null;

interface EditDraftState {
  title: string;
  issueNumber: string;
  notes: string;
  projectId: string;
  billable: boolean;
  dueDate: string;
}

export function TaskQuadMenu({
  request,
  onClose,
  onInspectItem,
  onLaunchCapture,
  onOpenManualLog,
  onExportChangeSheet,
  onDraftClientUpdate,
  onFocusProject,
  onOpenProjectLogs,
  onOpenAddProject,
  onEditTimeEntry,
}: TaskQuadMenuProps) {
  const {
    settings,
    clients,
    projects,
    tasks,
    timeEntries,
    activeTimer,
    startTimer,
    pauseTimer,
    resumeTimer,
    createTask,
    updateTask,
    updateTaskPriority,
    updateTaskDueDate,
    updateTaskCapture,
    setTaskStatus,
    setTaskSubTaskSortMode,
    toggleTaskArchived,
    deleteTask,
    addSubTask,
    updateSubTask,
    updateSubTaskPriority,
    updateSubTaskCapture,
    setSubTaskStatus,
    deleteSubTask,
    toggleProjectStatus,
    toggleProjectCompleted,
    updateProjectPriority,
    updateProjectDeadline,
    deleteProject,
    toggleClientArchived,
    deleteClient,
    createManualEntry,
    updateEntry,
    toggleEntryArchived,
    deleteEntry,
  } = useWorkspace();

  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 10, top: 10 });
  const [dimBounds, setDimBounds] = useState<{
    left: number;
    right: number;
    top: number;
    bottom: number;
  }>({
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  });
  const [movePickerOpen, setMovePickerOpen] = useState(false);
  const [projectSearch, setProjectSearch] = useState('');
  const [dueDatePickerOpen, setDueDatePickerOpen] = useState(false);
  const [sortSubPickerOpen, setSortSubPickerOpen] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [quadToast, setQuadToast] = useState<{
    id: number;
    tone: 'ok' | 'warn';
    text: string;
  } | null>(null);

  const showQuadToast = useCallback((text: string, tone: 'ok' | 'warn' = 'ok') => {
    setQuadToast({ id: Date.now() + Math.random(), tone, text });
  }, []);

  useEffect(() => {
    if (!quadToast) return;
    const timerId = window.setTimeout(() => setQuadToast(null), 2400);
    return () => window.clearTimeout(timerId);
  }, [quadToast]);

  // Follow-up pop-up modals (persisted independently after the Quad Menu itself closes)
  const [activeModal, setActiveModal] = useState<ActiveModalState>(null);
  const [editDraft, setEditDraft] = useState<EditDraftState>({
    title: '',
    issueNumber: '',
    notes: '',
    projectId: '',
    billable: true,
    dueDate: '',
  });
  const [subTaskDraftTitle, setSubTaskDraftTitle] = useState('');
  const [subTaskDraftNumber, setSubTaskDraftNumber] = useState('');
  const [modalSaving, setModalSaving] = useState(false);

  // Reset transient submenu state whenever a new Quad Menu opens
  useEffect(() => {
    if (!request) return;
    setMovePickerOpen(false);
    setProjectSearch('');
    setDueDatePickerOpen(false);
    setSortSubPickerOpen(false);
    setConfirmingDelete(false);
    setBusyAction(false);
    const bounds = computeDimBounds();
    setDimBounds(bounds);
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const wsW = Math.max(240, vw - bounds.left - bounds.right - VIEWPORT_PADDING * 2);
    const wsH = Math.max(180, vh - bounds.top - bounds.bottom - VIEWPORT_PADDING * 2);
    setPos(
      computeClampedPosition(
        request.x,
        request.y,
        Math.min(ESTIMATED_MENU_WIDTH, wsW),
        Math.min(ESTIMATED_MENU_HEIGHT, wsH),
        bounds
      )
    );
  }, [request]);

  // Measure actual rendered Quad Menu box and clamp strictly inside the main workspace bounds
  useLayoutEffect(() => {
    if (!request || !menuRef.current) return;
    const recalc = () => {
      const bounds = computeDimBounds();
      setDimBounds((prev) =>
        prev.left === bounds.left &&
        prev.right === bounds.right &&
        prev.top === bounds.top &&
        prev.bottom === bounds.bottom
          ? prev
          : bounds
      );
      if (!menuRef.current) return;
      const rect = menuRef.current.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextPos = computeClampedPosition(
          request.x,
          request.y,
          rect.width,
          rect.height,
          bounds
        );
        setPos((prev) =>
          prev.left === nextPos.left && prev.top === nextPos.top ? prev : nextPos
        );
      }
    };
    recalc();
    window.addEventListener('resize', recalc);
    return () => window.removeEventListener('resize', recalc);
  }, [request, dimBounds, movePickerOpen, dueDatePickerOpen, sortSubPickerOpen, confirmingDelete]);

  const menuContainerStyle = useMemo<React.CSSProperties>(() => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const wsWidth = Math.max(240, vw - dimBounds.left - dimBounds.right);
    const wsHeight = Math.max(180, vh - dimBounds.top - dimBounds.bottom);
    const maxWidth = Math.max(240, wsWidth - VIEWPORT_PADDING * 2);
    const maxHeight = Math.max(180, wsHeight - VIEWPORT_PADDING * 2);
    return {
      left: `${pos.left}px`,
      top: `${pos.top}px`,
      width: `${Math.min(488, maxWidth)}px`,
      maxWidth: `${maxWidth}px`,
      maxHeight: `${maxHeight}px`,
    };
  }, [pos.left, pos.top, dimBounds]);

  // Escape closes submenu/delete confirmation first, then the Quad Menu itself
  useEffect(() => {
    if (!request) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (dueDatePickerOpen) {
          setDueDatePickerOpen(false);
          return;
        }
        if (movePickerOpen) {
          setMovePickerOpen(false);
          return;
        }
        if (sortSubPickerOpen) {
          setSortSubPickerOpen(false);
          return;
        }
        if (confirmingDelete) {
          setConfirmingDelete(false);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [request, dueDatePickerOpen, movePickerOpen, sortSubPickerOpen, confirmingDelete, onClose]);

  const isTaskRequest = Boolean(request && (!request.kind || request.kind === 'task'));
  const liveTask = useMemo(
    () =>
      request && (!request.kind || request.kind === 'task')
        ? tasks.find((t) => t.id === request.taskId) || null
        : null,
    [request, tasks]
  );

  const liveSubTask = useMemo(() => {
    if (!liveTask || !request || (request.kind && request.kind !== 'task') || !request.subTaskId) {
      return undefined;
    }
    return (liveTask.subTasks ?? []).find((s) => s.id === request.subTaskId);
  }, [liveTask, request]);

  const liveProject = useMemo(
    () =>
      request?.kind === 'project'
        ? projects.find((p) => p.id === request.projectId) || null
        : null,
    [request, projects]
  );

  const liveClient = useMemo(
    () =>
      request?.kind === 'client'
        ? clients.find((c) => c.id === request.clientId) || null
        : null,
    [request, clients]
  );

  const liveEntry = useMemo(
    () =>
      request?.kind === 'timeEntry'
        ? timeEntries.find((e) => e.id === request.entryId) || null
        : null,
    [request, timeEntries]
  );

  // Close automatically if the target entity disappears, or open a direct follow-up modal if requested
  useEffect(() => {
    if (!request) return;
    if (isTaskRequest) {
      const taskReq = request as Extract<TaskQuadMenuRequest, { taskId: string }>;
      const subId = taskReq.subTaskId;
      if (!liveTask || (subId && !liveSubTask)) {
        onClose();
        return;
      }
      if (taskReq.directModal === 'edit') {
        setEditDraft({
          title: liveSubTask ? liveSubTask.title : liveTask.title,
          issueNumber: (liveSubTask ? liveSubTask.issueNumber : liveTask.issueNumber) || '',
          notes: liveSubTask ? liveSubTask.notes || '' : liveTask.notes || '',
          projectId: liveTask.projectId,
          billable: liveSubTask
            ? (liveSubTask.billable ?? liveTask.billable) !== false
            : liveTask.billable !== false,
          dueDate: liveSubTask ? liveSubTask.dueDate || '' : liveTask.dueDate || '',
        });
        setActiveModal({
          kind: 'edit',
          taskId: liveTask.id,
          subTaskId: liveSubTask?.id,
        });
        onClose();
        return;
      }
      if (taskReq.directModal === 'inspectCaptures') {
        setActiveModal({
          kind: 'inspectCaptures',
          taskId: liveTask.id,
          subTaskId: liveSubTask?.id,
        });
        onClose();
        return;
      }
    } else if (request.kind === 'project' && !liveProject) {
      onClose();
    } else if (request.kind === 'client' && !liveClient) {
      onClose();
    } else if (request.kind === 'timeEntry' && !liveEntry) {
      onClose();
    }
  }, [request, isTaskRequest, liveTask, liveSubTask, liveProject, liveClient, liveEntry, onClose]);

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects]
  );

  const groupedMoveProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    const activeClientMap = new Map(clients.filter((c) => !c.archived).map((c) => [c.id, c.name]));
    const filtered = activeProjects.filter((p) => {
      if (p.clientId && !activeClientMap.has(p.clientId)) {
        const clientRec = clients.find((c) => c.id === p.clientId);
        if (clientRec?.archived) return false;
      }
      if (!q) return true;
      const clientLabel = (p.clientId ? activeClientMap.get(p.clientId) : undefined) || p.client || '';
      return p.name.toLowerCase().includes(q) || clientLabel.toLowerCase().includes(q);
    });

    const groups = new Map<string, typeof filtered>();
    for (const proj of filtered) {
      const groupName =
        (proj.clientId ? activeClientMap.get(proj.clientId) : undefined) ||
        proj.client?.trim() ||
        'General / Unassigned';
      const list = groups.get(groupName);
      if (list) {
        list.push(proj);
      } else {
        groups.set(groupName, [proj]);
      }
    }
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [activeProjects, clients, projectSearch]);

  const handleEditModalSubmit = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      if (!activeModal || activeModal.kind !== 'edit') return;
      const trimmedTitle = editDraft.title.trim();
      if (!trimmedTitle) return;
      const targetTask = tasks.find((t) => t.id === activeModal.taskId);
      if (!targetTask) {
        setActiveModal(null);
        return;
      }

      setModalSaving(true);
      try {
        if (activeModal.subTaskId) {
          await updateSubTask(activeModal.taskId, activeModal.subTaskId, {
            title: trimmedTitle,
            issueNumber: editDraft.issueNumber.trim(),
            notes: editDraft.notes.trim(),
            billable: editDraft.billable,
            dueDate: editDraft.dueDate,
          });
        } else {
          await updateTask(
            targetTask.id,
            {
              projectId: editDraft.projectId || targetTask.projectId,
              issueNumber: editDraft.issueNumber.trim(),
              title: trimmedTitle,
              notes: editDraft.notes.trim(),
              priority: targetTask.priority,
              status: targetTask.status,
              estimatedMinutes: targetTask.estimatedMinutes,
              billable: editDraft.billable,
              dueDate: editDraft.dueDate,
            },
            targetTask.completedAt
          );
        }
        setActiveModal(null);
      } finally {
        setModalSaving(false);
      }
    },
    [activeModal, editDraft, tasks, updateSubTask, updateTask]
  );

  const handleAddSubTaskSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!activeModal || activeModal.kind !== 'addSubTask') return;
      const trimmed = subTaskDraftTitle.trim();
      if (!trimmed) return;
      setModalSaving(true);
      try {
        const cleanedNumber = subTaskDraftNumber.trim() || undefined;
        await addSubTask(activeModal.taskId, trimmed, cleanedNumber);
        window.dispatchEvent(
          new CustomEvent<ExpandSubTasksEventDetail>(EXPAND_SUBTASKS_EVENT, {
            detail: {
              taskId: activeModal.taskId,
              openInlineComposer: true,
              lastSubTaskTitle: trimmed,
              lastSubTaskNumber: cleanedNumber,
            },
          })
        );
        setActiveModal(null);
      } finally {
        setModalSaving(false);
      }
    },
    [activeModal, subTaskDraftTitle, subTaskDraftNumber, addSubTask]
  );

  // Follow-up modal Escape handler (for edit & addSubTask modals)
  useEffect(() => {
    if (!activeModal || activeModal.kind === 'inspectCaptures') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setActiveModal(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeModal]);

  const modalInspectTask = useMemo(() => {
    if (activeModal?.kind !== 'inspectCaptures') return null;
    return tasks.find((t) => t.id === activeModal.taskId) || null;
  }, [activeModal, tasks]);

  const modalInspectSubTask = useMemo(() => {
    if (activeModal?.kind !== 'inspectCaptures' || !modalInspectTask || !activeModal.subTaskId) {
      return undefined;
    }
    return (modalInspectTask.subTasks ?? []).find((s) => s.id === activeModal.subTaskId);
  }, [activeModal, modalInspectTask]);

  // Render the Quad Menu if open (skip flashing when opening a direct modal from quick row icons)
  const isDirectModalRequest = Boolean(
    request && (!request.kind || request.kind === 'task') && request.directModal
  );
  let quadMenuPortal: React.ReactPortal | null = null;
  if (request && liveTask && !isDirectModalRequest) {
    const isSubTask = Boolean(liveSubTask);
    const targetTitle = liveSubTask ? liveSubTask.title : liveTask.title;
    const targetIssueNumber = liveSubTask ? liveSubTask.issueNumber : liveTask.issueNumber;
    const targetNotes = liveSubTask ? liveSubTask.notes || '' : liveTask.notes || '';
    const targetBillable = liveSubTask
      ? (liveSubTask.billable ?? liveTask.billable) !== false
      : liveTask.billable !== false;
    const targetStatus: TaskStatus = liveSubTask
      ? (liveSubTask.status ?? (liveSubTask.completed ? 'done' : 'todo'))
      : liveTask.status;
    const targetPriority: TaskPriority = liveSubTask
      ? (liveSubTask.priority ?? liveTask.priority)
      : liveTask.priority;
    const targetDueDate = liveSubTask ? liveSubTask.dueDate || '' : liveTask.dueDate || '';
    const isTargetArchived = Boolean(liveSubTask ? liveSubTask.archived : liveTask.archived);
    const targetDueMeta = getDeadlineMeta(
      targetDueDate,
      isTargetArchived || targetStatus === 'done'
    );
    const hasBefore = Boolean(liveSubTask ? liveSubTask.beforeImagePath : liveTask.beforeImagePath);
    const hasAfter = Boolean(liveSubTask ? liveSubTask.afterImagePath : liveTask.afterImagePath);
    const hasAnyCapture = hasBefore || hasAfter;
    const currentSubSortMode: SubTaskSortMode = liveTask.subTaskSortMode ?? 'manual';
    const currentSubSortShortLabel =
      SUBTASK_SORT_OPTIONS.find((opt) => opt.value === currentSubSortMode)?.shortLabel ?? 'Manual';

    const parentProject = projects.find((p) => p.id === liveTask.projectId);
    const projectLockReason = getProjectTrackingLockReason(parentProject, clients);

    const isTimerOnTarget = isSubTask
      ? activeTimer?.taskId === liveTask.id && activeTimer?.subTaskId === liveSubTask?.id
      : activeTimer?.taskId === liveTask.id && !activeTimer?.subTaskId;
    const isRunningTarget = Boolean(isTimerOnTarget && activeTimer && !activeTimer.isPaused);
    const isPausedTarget = Boolean(isTimerOnTarget && activeTimer && activeTimer.isPaused);
    const timerBlocked = !isTimerOnTarget && Boolean(projectLockReason);

    const handleTimerToggle = async () => {
      if (timerBlocked || busyAction) return;
      setBusyAction(true);
      try {
        if (isRunningTarget) {
          await pauseTimer();
        } else if (isPausedTarget) {
          await resumeTimer();
        } else {
          await startTimer({
            projectId: liveTask.projectId,
            taskId: liveTask.id,
            subTaskId: liveSubTask?.id,
            description: liveSubTask ? `${liveTask.title} › ${liveSubTask.title}` : liveTask.title,
            workType: 'deep_work',
            billable: targetBillable,
            mode: 'stopwatch',
          });
        }
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleToggleBillable = async () => {
      if (busyAction) return;
      const nextBillable = !targetBillable;
      setBusyAction(true);
      try {
        if (liveSubTask) {
          await updateSubTask(liveTask.id, liveSubTask.id, { billable: nextBillable });
        } else {
          await updateTask(
            liveTask.id,
            {
              projectId: liveTask.projectId,
              issueNumber: liveTask.issueNumber,
              title: liveTask.title,
              notes: liveTask.notes,
              priority: liveTask.priority,
              status: liveTask.status,
              estimatedMinutes: liveTask.estimatedMinutes,
              billable: nextBillable,
              dueDate: liveTask.dueDate,
            },
            liveTask.completedAt
          );
        }
        showQuadToast(nextBillable ? 'Marked Billable ($)' : 'Marked Non-Billable');
      } finally {
        setBusyAction(false);
      }
    };

    const handleMoveToProject = async (targetProjectId: string) => {
      if (isSubTask || targetProjectId === liveTask.projectId || busyAction) {
        onClose();
        return;
      }
      const nextProj = projects.find((p) => p.id === targetProjectId);
      setBusyAction(true);
      try {
        await updateTask(
          liveTask.id,
          {
            projectId: targetProjectId,
            issueNumber: liveTask.issueNumber,
            title: liveTask.title,
            notes: liveTask.notes,
            priority: liveTask.priority,
            status: liveTask.status,
            estimatedMinutes: liveTask.estimatedMinutes,
            billable: liveTask.billable !== false,
            dueDate: liveTask.dueDate,
          },
          liveTask.completedAt
        );
        if (nextProj) {
          showQuadToast(`Moved to ${nextProj.name}`);
        }
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleQuickAddTime = async (minutes: 15 | 30 | 60) => {
      if (projectLockReason || busyAction) return;
      setBusyAction(true);
      try {
        const endDate = new Date();
        const startDate = new Date(endDate.getTime() - minutes * 60_000);
        await createManualEntry({
          projectId: liveTask.projectId,
          taskId: liveTask.id,
          subTaskId: liveSubTask?.id,
          description: liveSubTask ? `${liveTask.title} › ${liveSubTask.title}` : liveTask.title,
          workType: 'deep_work',
          billable: targetBillable,
          dateKey: toDateKey(endDate),
          startTime: startDate.toISOString(),
          endTime: endDate.toISOString(),
          durationSeconds: minutes * 60,
        });
        showQuadToast(minutes === 60 ? 'Logged +1h to today' : `Logged +${minutes}m to today`);
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const effectiveIssueRef = (() => {
      const raw = (targetIssueNumber || liveTask.issueNumber || '').trim();
      if (!raw) return '';
      return raw.startsWith('#') ? raw : `#${raw}`;
    })();

    const formattedCopyTag = effectiveIssueRef
      ? `${effectiveIssueRef} - ${targetTitle}`
      : targetTitle;

    const handleCopyTag = async () => {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(formattedCopyTag);
        } else {
          const ta = document.createElement('textarea');
          ta.value = formattedCopyTag;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
        }
        showQuadToast(`Copied: ${formattedCopyTag}`);
      } catch {
        showQuadToast('Unable to copy tag to clipboard', 'warn');
      }
      onClose();
    };

    const taskReqMeta = request as Extract<TaskQuadMenuRequest, { taskId: string }>;
    const multiCopyLines =
      taskReqMeta.selectedCopyLines && taskReqMeta.selectedCopyLines.length > 1
        ? taskReqMeta.selectedCopyLines
        : null;
    const highlightedText = (taskReqMeta.selectionText || '').trim();
    const copyActionText = highlightedText
      ? highlightedText
      : multiCopyLines
        ? multiCopyLines.join('\n')
        : targetTitle;
    const copyActionLabel = highlightedText
      ? 'Copy Text'
      : multiCopyLines
        ? `Copy (${multiCopyLines.length})`
        : 'Copy';

    const handleCopyAction = async () => {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(copyActionText);
        } else {
          const ta = document.createElement('textarea');
          ta.value = copyActionText;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          document.body.removeChild(ta);
        }
        showQuadToast(
          multiCopyLines && !highlightedText
            ? `Copied ${multiCopyLines.length} selected items`
            : `Copied: ${copyActionText.slice(0, 48)}${copyActionText.length > 48 ? '…' : ''}`
        );
      } catch {
        showQuadToast('Unable to copy to clipboard', 'warn');
      }
      onClose();
    };

    const handlePasteTextIntoNotes = async () => {
      if (busyAction) return;
      setBusyAction(true);
      try {
        if (!navigator.clipboard?.readText) {
          showQuadToast('Clipboard read is not available here — press Ctrl+V in Edit', 'warn');
          return;
        }
        let pasted = '';
        try {
          pasted = (await navigator.clipboard.readText()) || '';
        } catch {
          showQuadToast('Clipboard permission blocked — press Ctrl+V in Edit', 'warn');
          return;
        }
        const trimmed = pasted.trim();
        if (!trimmed) {
          showQuadToast('Clipboard text is empty', 'warn');
          return;
        }
        const nextNotes = targetNotes.trim() ? `${targetNotes.trim()}\n${trimmed}` : trimmed;
        if (liveSubTask) {
          await updateSubTask(liveTask.id, liveSubTask.id, { notes: nextNotes });
        } else {
          await updateTask(
            liveTask.id,
            {
              projectId: liveTask.projectId,
              issueNumber: liveTask.issueNumber,
              title: liveTask.title,
              notes: nextNotes,
              priority: liveTask.priority,
              status: liveTask.status,
              estimatedMinutes: liveTask.estimatedMinutes,
              billable: liveTask.billable !== false,
              dueDate: liveTask.dueDate,
            },
            liveTask.completedAt
          );
        }
        showQuadToast('Pasted clipboard text into notes');
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handlePasteCapture = async (slot: CaptureSlot) => {
      if (busyAction) return;
      setBusyAction(true);
      try {
        const clipRes = await readClipboardCaptureImage();
        if (!clipRes.ok || !clipRes.dataUrl) {
          showQuadToast(
            clipRes.empty
              ? 'No image on clipboard — snip with Win+Shift+S first'
              : clipRes.error || 'Could not read image from clipboard',
            'warn'
          );
          return;
        }

        const backupDir = settings?.jsonBackupPath || '';
        const saved = await saveTaskCaptureImage({
          taskId: liveSubTask ? `${liveTask.id}_${liveSubTask.id}` : liveTask.id,
          slot,
          dataUrl: clipRes.dataUrl,
          backupDir,
        });

        if (!saved.ok || !saved.relativePath) {
          showQuadToast(saved.error || 'Failed to save pasted screenshot', 'warn');
          return;
        }

        const targetObj = liveSubTask ?? liveTask;
        const previousPath =
          slot === 'before' ? targetObj.beforeImagePath : targetObj.afterImagePath;
        const nowIso = new Date().toISOString();
        const patch =
          slot === 'before'
            ? {
                beforeImagePath: saved.relativePath,
                beforeCapturedAt: nowIso,
              }
            : {
                afterImagePath: saved.relativePath,
                afterCapturedAt: nowIso,
              };

        if (liveSubTask) {
          await updateSubTaskCapture(liveTask.id, liveSubTask.id, patch);
        } else {
          await updateTaskCapture(liveTask.id, patch);
        }

        if (previousPath && previousPath !== saved.relativePath) {
          void deleteTaskCaptureFile(previousPath, backupDir);
        }

        showQuadToast(
          slot === 'before'
            ? 'Pasted Before screenshot from clipboard'
            : 'Pasted After screenshot from clipboard'
        );
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleDraftClientUpdate = () => {
      if (!onDraftClientUpdate) return;
      let loggedSeconds = 0;
      for (const entry of timeEntries) {
        if (entry.archived) continue;
        if (entry.taskId !== liveTask.id) continue;
        if (liveSubTask && entry.subTaskId !== liveSubTask.id) continue;
        loggedSeconds += Math.max(0, entry.durationSeconds || 0);
      }
      if (activeTimer && activeTimer.taskId === liveTask.id) {
        const matchesActive = !liveSubTask || activeTimer.subTaskId === liveSubTask.id;
        if (matchesActive) {
          const runningElapsed = activeTimer.isPaused
            ? activeTimer.accumulatedSeconds
            : activeTimer.accumulatedSeconds +
              Math.max(0, Math.floor((Date.now() - activeTimer.startedAtMs) / 1000));
          loggedSeconds += runningElapsed;
        }
      }
      const clientRecord = parentProject?.clientId
        ? clients.find((c) => c.id === parentProject.clientId)
        : undefined;
      onDraftClientUpdate({
        projectId: liveTask.projectId,
        projectName: parentProject?.name || 'Project',
        clientName: clientRecord?.name || parentProject?.client || '',
        taskTitle: targetTitle,
        parentTaskTitle: liveSubTask ? liveTask.title : undefined,
        issueNumber: effectiveIssueRef || undefined,
        status: targetStatus,
        timeSpentLabel: loggedSeconds > 0 ? formatHoursMinutes(loggedSeconds) : '0m',
        notes: targetNotes || undefined,
      });
      onClose();
    };

    const bulkTargets =
      taskReqMeta.selectedTargets && taskReqMeta.selectedTargets.length > 1
        ? taskReqMeta.selectedTargets
        : null;

    const handleQuickStatus = async (nextStatus: TaskStatus) => {
      if (busyAction) return;
      setBusyAction(true);
      try {
        if (bulkTargets) {
          for (const target of bulkTargets) {
            if (target.subTaskId) {
              await setSubTaskStatus(target.taskId, target.subTaskId, nextStatus);
            } else {
              await setTaskStatus(target.taskId, nextStatus);
            }
          }
          const label =
            QUICK_STATUS_OPTIONS.find((o) => o.status === nextStatus)?.label || nextStatus;
          showQuadToast(`Updated ${bulkTargets.length} selected items to ${label}`);
        } else if (liveSubTask) {
          await setSubTaskStatus(liveTask.id, liveSubTask.id, nextStatus);
        } else {
          await setTaskStatus(liveTask.id, nextStatus);
        }
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleQuickPriority = async (nextPriority: TaskPriority) => {
      if (busyAction) return;
      setBusyAction(true);
      try {
        if (bulkTargets) {
          for (const target of bulkTargets) {
            if (target.subTaskId) {
              await updateSubTaskPriority(target.taskId, target.subTaskId, nextPriority);
            } else {
              await updateTaskPriority(target.taskId, nextPriority);
            }
          }
          const label =
            QUICK_PRIORITY_OPTIONS.find((o) => o.value === nextPriority)?.label || nextPriority;
          showQuadToast(`Set ${bulkTargets.length} selected items to ${label} priority`);
        } else if (liveSubTask) {
          await updateSubTaskPriority(liveTask.id, liveSubTask.id, nextPriority);
        } else {
          await updateTaskPriority(liveTask.id, nextPriority);
        }
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleSetDueDate = async (nextDueDate: string) => {
      if (busyAction) return;
      setBusyAction(true);
      try {
        if (liveSubTask) {
          await updateSubTask(liveTask.id, liveSubTask.id, { dueDate: nextDueDate });
        } else {
          await updateTaskDueDate(liveTask.id, nextDueDate);
        }
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleSubTaskSortSelect = async (mode: SubTaskSortMode) => {
      if (isSubTask || busyAction) return;
      setBusyAction(true);
      try {
        await setTaskSubTaskSortMode(liveTask.id, mode);
        window.dispatchEvent(
          new CustomEvent(EXPAND_SUBTASKS_EVENT, { detail: { taskId: liveTask.id } })
        );
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleDuplicate = async () => {
      if (busyAction) return;
      setBusyAction(true);
      try {
        if (liveSubTask) {
          const copyTitle = `${liveSubTask.title} (Copy)`.slice(0, FIELD_LIMITS.TASK_TITLE_MAX);
          const createdId = await addSubTask(liveTask.id, copyTitle, liveSubTask.issueNumber);
          if (createdId) {
            await updateSubTask(liveTask.id, createdId, {
              notes: liveSubTask.notes || '',
              priority: liveSubTask.priority ?? liveTask.priority,
              estimatedMinutes: liveSubTask.estimatedMinutes ?? 0,
              billable: (liveSubTask.billable ?? liveTask.billable) !== false,
              dueDate: liveSubTask.dueDate || '',
              status: 'todo',
            });
          }
        } else {
          const copyTitle = `${liveTask.title} (Copy)`.slice(0, FIELD_LIMITS.TASK_TITLE_MAX);
          await createTask({
            projectId: liveTask.projectId,
            issueNumber: liveTask.issueNumber,
            title: copyTitle,
            notes: liveTask.notes,
            priority: liveTask.priority,
            status: 'todo',
            estimatedMinutes: liveTask.estimatedMinutes,
            billable: liveTask.billable !== false,
            dueDate: liveTask.dueDate,
          });
        }
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleToggleArchive = async () => {
      if (busyAction) return;
      setBusyAction(true);
      try {
        if (liveSubTask) {
          await updateSubTask(liveTask.id, liveSubTask.id, {
            archived: !liveSubTask.archived,
          });
        } else {
          await toggleTaskArchived(liveTask.id, !liveTask.archived);
        }
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleConfirmDelete = async () => {
      if (busyAction) return;
      setBusyAction(true);
      try {
        const backupDir = settings?.jsonBackupPath || '';
        if (liveSubTask) {
          if (liveSubTask.beforeImagePath) {
            void deleteTaskCaptureFile(liveSubTask.beforeImagePath, backupDir);
          }
          if (liveSubTask.afterImagePath) {
            void deleteTaskCaptureFile(liveSubTask.afterImagePath, backupDir);
          }
          await deleteSubTask(liveTask.id, liveSubTask.id);
        } else {
          if (liveTask.beforeImagePath) {
            void deleteTaskCaptureFile(liveTask.beforeImagePath, backupDir);
          }
          if (liveTask.afterImagePath) {
            void deleteTaskCaptureFile(liveTask.afterImagePath, backupDir);
          }
          for (const sub of liveTask.subTasks ?? []) {
            if (sub.beforeImagePath) void deleteTaskCaptureFile(sub.beforeImagePath, backupDir);
            if (sub.afterImagePath) void deleteTaskCaptureFile(sub.afterImagePath, backupDir);
          }
          await deleteTask(liveTask.id);
        }
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const baseActionRowClass =
      'w-full h-7.5 px-2 flex items-center justify-between gap-2 rounded-[4px] border text-[12px] font-medium transition-none text-left whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none';

    quadMenuPortal = createPortal(
      <>
        {/* Subtle dim scrim restricted strictly to the inner center canvas (excludes header, footer, and both sidebars) */}
        <div
          style={{
            left: `${dimBounds.left}px`,
            right: `${dimBounds.right}px`,
            top: `${dimBounds.top}px`,
            bottom: `${dimBounds.bottom}px`,
          }}
          className="fixed z-[93] pointer-events-none bg-[#05080C]/52 dark:bg-[#05080C]/62 backdrop-blur-[4px] no-print"
          aria-hidden="true"
        />

        {/* Full-screen transparent click-outside / right-click-dismiss guard */}
        <div
          className="fixed inset-0 z-[94] bg-transparent no-print"
          onMouseDown={(e) => {
            e.preventDefault();
            onClose();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            onClose();
          }}
          aria-hidden="true"
        />

        {/* 3ds Max 4-Quadrant CAD Context Menu with dedicated non-overlapping center crosshair bar */}
        <div
          ref={menuRef}
          role="menu"
          data-cadence-quad-menu="true"
          aria-label={`Quad menu for ${targetTitle}`}
          style={menuContainerStyle}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-[95] select-none no-print overflow-y-auto cadence-thin-scroll"
        >
          <div className="relative flex flex-col gap-1.5">
            {/* Vertical CAD Crosshair Hairline through the center column gap */}
            <div
              className="pointer-events-none absolute top-2 bottom-2 left-1/2 -translate-x-1/2 w-px bg-gradient-to-b from-transparent via-[#42D5F5]/55 to-transparent z-0"
              aria-hidden="true"
            />

            {/* TOP ROW: Q1 (EDIT) + Q2 (TIMER & STRUCTURE) */}
            <div className="relative z-10 grid grid-cols-2 gap-2 items-end">
              {/* ================================================================
                  TOP-LEFT QUADRANT — EDIT
                 ================================================================ */}
              <section
                aria-label="Edit"
                data-quad-card="true"
                className="group/quad relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#42D5F5]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col overflow-visible"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-px -left-px w-2 h-2 border-t-2 border-l-2 border-[#42D5F5] rounded-tl-[4px]"
                />
                <div className="p-1.5 space-y-1.5 flex-1 flex flex-col justify-end">
                  <div className="space-y-1">
                    {onInspectItem && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          if (liveSubTask) {
                            onInspectItem({
                              kind: 'subTask',
                              id: liveSubTask.id,
                              taskId: liveTask.id,
                            });
                          } else {
                            onInspectItem({ kind: 'task', id: liveTask.id });
                          }
                          onClose();
                        }}
                        className={`${baseActionRowClass} bg-[#2DD4BF]/[0.11] border-[#2DD4BF]/35 text-[#CCFBF1] hover:bg-[#2DD4BF]/25 hover:border-[#2DD4BF]/85 hover:text-white`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Info className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                          <span className="truncate">Details</span>
                        </span>
                      </button>
                    )}

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setEditDraft({
                            title: targetTitle,
                            issueNumber: targetIssueNumber || '',
                            notes: targetNotes,
                            projectId: liveTask.projectId,
                            billable: targetBillable,
                            dueDate: targetDueDate,
                          });
                          setActiveModal({
                            kind: 'edit',
                            taskId: liveTask.id,
                            subTaskId: liveSubTask?.id,
                          });
                          onClose();
                        }}
                        className={`${baseActionRowClass} flex-1 min-w-0 bg-[#42D5F5]/[0.09] border-[#42D5F5]/25 text-[#E0F7FF] hover:bg-[#42D5F5]/22 hover:border-[#42D5F5]/75 hover:text-white`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Pencil className="w-3.5 h-3.5 text-[#42D5F5] shrink-0" />
                          <span className="truncate">Edit Task / Notes</span>
                        </span>
                      </button>

                      <button
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={targetBillable}
                        disabled={busyAction}
                        title={
                          targetBillable
                            ? 'Billable — click to mark Non-Billable'
                            : 'Non-Billable — click to mark Billable'
                        }
                        onClick={() => void handleToggleBillable()}
                        className={`h-7.5 px-2 rounded-[4px] border font-mono text-[10px] font-bold uppercase tracking-wider shrink-0 flex items-center justify-center gap-0.5 transition-none disabled:opacity-40 disabled:pointer-events-none ${
                          targetBillable
                            ? 'text-[#34D399] border-[#34D399]/55 bg-[#34D399]/16 hover:bg-[#34D399]/30 hover:border-[#34D399] hover:text-white'
                            : 'text-[#F5B942] border-[#F5B942]/50 bg-[#F5B942]/14 hover:bg-[#F5B942]/28 hover:border-[#F5B942] hover:text-white'
                        }`}
                      >
                        {targetBillable ? (
                          <>
                            <DollarSign className="w-3 h-3 shrink-0" />
                          </>
                        ) : (
                          <span>NON</span>
                        )}
                      </button>
                    </div>

                    <div>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={busyAction}
                        aria-expanded={dueDatePickerOpen}
                        onClick={() => {
                          setDueDatePickerOpen((open) => {
                            const next = !open;
                            if (next) setMovePickerOpen(false);
                            return next;
                          });
                        }}
                        className={`${baseActionRowClass} ${
                          dueDatePickerOpen
                            ? 'bg-[#F5B942]/22 border-[#F5B942]/75 text-white'
                            : 'bg-[#F5B942]/[0.09] border-[#F5B942]/25 text-[#FEF3C7] hover:bg-[#F5B942]/22 hover:border-[#F5B942]/75 hover:text-white'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Calendar className="w-3.5 h-3.5 text-[#F5B942] shrink-0" />
                          <span className="truncate">Set Due Date</span>
                        </span>
                        <span className="flex items-center gap-1 shrink-0">
                          {targetDueMeta && (
                            <span
                              className={`text-[9.5px] font-mono tabular-nums px-1 rounded-[2px] border ${
                                targetDueMeta.tone === 'overdue'
                                  ? 'text-[#FCA5A5] border-[#EF4444]/55 bg-[#EF4444]/18'
                                  : targetDueMeta.tone === 'soon'
                                    ? 'text-[#FDE68A] border-[#F5B942]/50 bg-[#F5B942]/16'
                                    : targetDueMeta.tone === 'archived'
                                      ? 'text-[#9BB0C6] border-[#647B92]/45 bg-[#647B92]/15'
                                      : 'text-[#7EE8FF] border-[#42D5F5]/45 bg-[#42D5F5]/14'
                              }`}
                            >
                              {targetDueMeta.formattedDate}
                            </span>
                          )}
                          <ChevronRight
                            className={`w-3.5 h-3.5 text-[#F5B942] shrink-0 transition-transform ${
                              dueDatePickerOpen ? 'rotate-90' : ''
                            }`}
                          />
                        </span>
                      </button>

                      {dueDatePickerOpen && (
                        <div className="mt-1 p-1.5 rounded-[4px] bg-[#0B0F14] border border-[#293746] space-y-1.5">
                          <div className="grid grid-cols-2 gap-1">
                            {DUE_DATE_PRESETS.map((preset) => {
                              const presetKey = offsetDateKey(preset.offsetDays);
                              const isCurrent = targetDueDate === presetKey;
                              return (
                                <button
                                  key={preset.label}
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleSetDueDate(presetKey)}
                                  className={`h-6 px-1.5 rounded-[3px] border text-[11px] font-mono transition-none text-center whitespace-nowrap ${
                                    isCurrent
                                      ? 'bg-[#F5B942]/22 border-[#F5B942]/75 text-[#FDE68A] font-semibold'
                                      : 'bg-[#111821] border-[#293746] text-[#CBD5E1] hover:bg-[#151E28] hover:border-[#F5B942]/60 hover:text-white'
                                  }`}
                                >
                                  {preset.label}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex items-center gap-1">
                            <input
                              type="date"
                              aria-label="Choose due date"
                              value={targetDueDate}
                              disabled={busyAction}
                              onChange={(e) => void handleSetDueDate(e.target.value)}
                              className="flex-1 min-w-0 h-6.5 px-1.5 rounded-[3px] bg-[#111821] border border-[#293746] font-mono tabular-nums text-[11px] text-[#F0F5FA] focus:outline-none focus:border-[#42D5F5] [color-scheme:dark]"
                            />
                            {targetDueDate && (
                              <button
                                type="button"
                                disabled={busyAction}
                                title="Clear due date"
                                onClick={() => void handleSetDueDate('')}
                                className="h-6.5 px-1.5 rounded-[3px] border border-[#EF4444]/40 bg-[#EF4444]/12 text-[#FCA5A5] hover:bg-[#EF4444]/25 hover:border-[#EF4444]/80 hover:text-white text-[10.5px] font-mono shrink-0 transition-none"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    <div>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={isSubTask || activeProjects.length === 0 || busyAction}
                        title={
                          isSubTask
                            ? 'Sub-tasks belong to their parent task project'
                            : 'Reassign this task to another client project'
                        }
                        aria-expanded={movePickerOpen}
                        onClick={() => {
                          setMovePickerOpen((open) => {
                            const next = !open;
                            if (next) setDueDatePickerOpen(false);
                            return next;
                          });
                        }}
                        className={`${baseActionRowClass} ${
                          movePickerOpen
                            ? 'bg-[#A78BFA]/22 border-[#A78BFA]/75 text-white'
                            : 'bg-[#A78BFA]/[0.09] border-[#A78BFA]/25 text-[#EDE9FE] hover:bg-[#A78BFA]/22 hover:border-[#A78BFA]/75 hover:text-white'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <FolderInput className="w-3.5 h-3.5 text-[#C4B5FD] shrink-0" />
                          <span className="truncate">Move to Project</span>
                        </span>
                        <ChevronRight
                          className={`w-3.5 h-3.5 text-[#C4B5FD] shrink-0 transition-transform ${
                            movePickerOpen ? 'rotate-90' : ''
                          }`}
                        />
                      </button>

                      {movePickerOpen && !isSubTask && (
                        <div className="mt-1 p-1.5 rounded-[4px] bg-[#0B0F14] border border-[#293746] space-y-1">
                          {activeProjects.length > 5 && (
                            <input
                              type="text"
                              value={projectSearch}
                              onChange={(e) => setProjectSearch(e.target.value)}
                              placeholder="Filter client or project..."
                              autoFocus
                              className="w-full h-6 px-2 rounded-[3px] bg-[#111821] border border-[#293746] text-[11px] text-[#F0F5FA] placeholder:text-[#647B92] focus:outline-none focus:border-[#42D5F5]"
                            />
                          )}
                          <div className="max-h-36 overflow-y-auto cadence-thin-scroll space-y-1">
                            {groupedMoveProjects.length === 0 ? (
                              <p className="px-2 py-1 text-[11px] text-[#647B92]">
                                No matching projects
                              </p>
                            ) : (
                              groupedMoveProjects.map(([clientLabel, clientProjects]) => (
                                <div key={clientLabel} className="space-y-0.5">
                                  <div className="px-1.5 pt-0.5 text-[9px] font-mono uppercase tracking-[0.11em] text-[#647B92] truncate">
                                    {clientLabel}
                                  </div>
                                  {clientProjects.map((proj) => {
                                    const isCurrent = proj.id === liveTask.projectId;
                                    return (
                                      <button
                                        key={proj.id}
                                        type="button"
                                        disabled={busyAction}
                                        onClick={() => void handleMoveToProject(proj.id)}
                                        className={`w-full h-6 px-1.5 rounded-[3px] flex items-center justify-between gap-1.5 text-[11.5px] text-left transition-none ${
                                          isCurrent
                                            ? 'bg-[#42D5F5]/18 text-[#42D5F5]'
                                            : 'text-[#E2EAF3] hover:bg-[#151E28] hover:text-white'
                                        }`}
                                      >
                                        <span className="flex items-center gap-1.5 min-w-0">
                                          <span
                                            className="w-2 h-2 rounded-[2px] shrink-0"
                                            style={{ backgroundColor: proj.color }}
                                            aria-hidden="true"
                                          />
                                          <span className="truncate">{proj.name}</span>
                                        </span>
                                        {isCurrent && (
                                          <Check className="w-3 h-3 shrink-0 text-[#42D5F5]" />
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Change Status Strip */}
                  <div className="pt-1.5 border-t border-[#293746]/80">
                    <div className="grid grid-cols-2 gap-1">
                      {QUICK_STATUS_OPTIONS.map((opt) => {
                        const isCurrent = targetStatus === opt.status;
                        const idleToneClass =
                          opt.status === 'in_progress'
                            ? 'bg-[#42D5F5]/[0.07] border-[#42D5F5]/25 text-[#9EEAFD] hover:bg-[#42D5F5]/20 hover:border-[#42D5F5]/75 hover:text-white'
                            : opt.status === 'review'
                              ? 'bg-[#F5B942]/[0.07] border-[#F5B942]/25 text-[#FDE68A] hover:bg-[#F5B942]/20 hover:border-[#F5B942]/75 hover:text-white'
                              : opt.status === 'done'
                                ? 'bg-[#34D399]/[0.07] border-[#34D399]/25 text-[#A7F3D0] hover:bg-[#34D399]/20 hover:border-[#34D399]/75 hover:text-white'
                                : 'bg-[#94A3B8]/[0.09] border-[#94A3B8]/25 text-[#CBD5E1] hover:bg-[#94A3B8]/22 hover:border-[#CBD5E1]/65 hover:text-white';
                        return (
                          <button
                            key={opt.status}
                            type="button"
                            role="menuitemradio"
                            aria-checked={isCurrent}
                            disabled={busyAction}
                            onClick={() => void handleQuickStatus(opt.status)}
                            className={`relative h-6.5 px-1.5 rounded-[4px] border text-[11px] font-medium flex items-center gap-1.5 transition-none whitespace-nowrap ${
                              isCurrent ? opt.activeClass : idleToneClass
                            }`}
                          >
                            {isCurrent && (
                              <>
                                <span
                                  aria-hidden="true"
                                  className={`pointer-events-none absolute -top-px -left-px w-2.5 h-2.5 border-t-2 border-l-2 rounded-tl-[4px] ${opt.bracketClass}`}
                                />
                                <span
                                  aria-hidden="true"
                                  className={`pointer-events-none absolute -bottom-px -right-px w-2.5 h-2.5 border-b-2 border-r-2 rounded-br-[4px] ${opt.bracketClass}`}
                                />
                              </>
                            )}
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${opt.dotClass}`}
                              aria-hidden="true"
                            />
                            <span className="truncate">{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Change Priority Strip */}
                    <div className="mt-1.5 pt-1.5 border-t border-[#293746]/70 grid grid-cols-3 gap-1">
                      {QUICK_PRIORITY_OPTIONS.map((opt) => {
                        const isCurrent = targetPriority === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="menuitemradio"
                            aria-checked={isCurrent}
                            disabled={busyAction}
                            onClick={() => void handleQuickPriority(opt.value)}
                            className={`relative h-6.5 px-1.5 rounded-[4px] border text-[11px] font-medium flex items-center justify-center gap-1 transition-none whitespace-nowrap ${
                              isCurrent ? opt.activeClass : opt.idleClass
                            }`}
                          >
                            {isCurrent && (
                              <>
                                <span
                                  aria-hidden="true"
                                  className={`pointer-events-none absolute -top-px -left-px w-2.5 h-2.5 border-t-2 border-l-2 rounded-tl-[4px] ${opt.bracketClass}`}
                                />
                                <span
                                  aria-hidden="true"
                                  className={`pointer-events-none absolute -bottom-px -right-px w-2.5 h-2.5 border-b-2 border-r-2 rounded-br-[4px] ${opt.bracketClass}`}
                                />
                              </>
                            )}
                            <Flag
                              className={`w-3 h-3 shrink-0 ${opt.flagClass}`}
                              aria-hidden="true"
                            />
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
                <header className="px-2.5 py-1.5 bg-[#151E28] border-t border-[#293746] flex items-center justify-between gap-2 rounded-b-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#42D5F5]">
                    EDIT
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q1</span>
                </header>
              </section>

              {/* ================================================================
                  TOP-RIGHT QUADRANT — TIMER & STRUCTURE
                 ================================================================ */}
              <section
                aria-label="Timer and Structure"
                data-quad-card="true"
                className="group/quad relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#F5B942]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-px -right-px w-2 h-2 border-t-2 border-r-2 border-[#F5B942] rounded-tr-[4px]"
                />
                <div className="p-1.5 space-y-1 flex-1 flex flex-col justify-end">
                  <button
                    type="button"
                    role="menuitem"
                    disabled={timerBlocked || busyAction}
                    title={
                      timerBlocked
                        ? projectLockReason || 'Tracking locked for this project'
                        : isRunningTarget
                          ? 'Pause active focus timer'
                          : isPausedTarget
                            ? 'Resume paused focus timer'
                            : 'Start Focus Timer on this task'
                    }
                    onClick={() => void handleTimerToggle()}
                    className={`w-full h-7.5 px-2 flex items-center justify-between gap-2 rounded-[4px] border text-[12px] font-semibold transition-none whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none ${
                      isRunningTarget
                        ? 'bg-[#F5B942]/20 border-[#F5B942]/75 text-[#FDE68A] hover:bg-[#F5B942]/30 hover:text-white'
                        : 'bg-[#42D5F5]/18 border-[#42D5F5]/70 text-[#7EE8FF] hover:bg-[#42D5F5]/30 hover:border-[#42D5F5] hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {isRunningTarget ? (
                        <Pause className="w-3.5 h-3.5 text-[#F5B942] shrink-0" />
                      ) : (
                        <Play className="w-3.5 h-3.5 text-[#42D5F5] shrink-0" />
                      )}
                      <span className="truncate">
                        {isRunningTarget
                          ? 'Pause Focus Timer'
                          : isPausedTarget
                            ? 'Resume Focus Timer'
                            : 'Start Focus Timer'}
                      </span>
                    </span>
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        isRunningTarget ? 'bg-[#F5B942] animate-pulse' : 'bg-[#42D5F5]'
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onOpenManualLog({
                        projectId: liveTask.projectId,
                        taskId: liveTask.id,
                        subTaskId: liveSubTask?.id,
                        description: liveSubTask
                          ? `${liveTask.title} › ${liveSubTask.title}`
                          : liveTask.title,
                        billable: targetBillable,
                      });
                      onClose();
                    }}
                    className={`${baseActionRowClass} bg-[#F5B942]/[0.11] border-[#F5B942]/35 text-[#FEF3C7] hover:bg-[#F5B942]/25 hover:border-[#F5B942]/80 hover:text-white`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Clock className="w-3.5 h-3.5 text-[#F5B942] shrink-0" />
                      <span className="truncate">Manual Time Log</span>
                    </span>
                    <span className="text-[9.5px] font-mono uppercase px-1 rounded-[2px] bg-[#F5B942]/18 text-[#FDE68A] border border-[#F5B942]/45 shrink-0">
                      +LOG
                    </span>
                  </button>

                  {/* Quick Add Time Strip (+15m | +30m | +1h) */}
                  <div className="grid grid-cols-3 gap-1">
                    {QUICK_TIME_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        role="menuitem"
                        disabled={Boolean(projectLockReason) || busyAction}
                        title={
                          projectLockReason ||
                          `Log ${preset.label} to today under this ${isSubTask ? 'sub-task' : 'task'}`
                        }
                        onClick={() => void handleQuickAddTime(preset.minutes)}
                        className="h-6.5 px-1.5 rounded-[4px] border border-[#F5B942]/30 bg-[#F5B942]/[0.08] text-[#FDE68A] hover:bg-[#F5B942]/24 hover:border-[#F5B942]/80 hover:text-white font-mono tabular-nums text-[11px] font-semibold flex items-center justify-center transition-none disabled:opacity-40 disabled:pointer-events-none"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  {/* Quick Copy / Paste Clipboard Strip */}
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      role="menuitem"
                      title={
                        highlightedText
                          ? 'Copy highlighted text to clipboard'
                          : multiCopyLines
                            ? `Copy ${multiCopyLines.length} selected items to clipboard`
                            : `Copy "${targetTitle}" to clipboard`
                      }
                      onClick={() => void handleCopyAction()}
                      className="h-6.5 px-2 rounded-[4px] border border-[#42D5F5]/30 bg-[#42D5F5]/[0.08] text-[#E0F7FF] hover:bg-[#42D5F5]/22 hover:border-[#42D5F5]/75 hover:text-white text-[11px] font-medium flex items-center justify-center gap-1.5 transition-none whitespace-nowrap"
                    >
                      <Copy className="w-3 h-3 text-[#42D5F5] shrink-0" />
                      <span className="truncate">{copyActionLabel}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={busyAction}
                      title={`Paste clipboard text into this ${isSubTask ? 'sub-task' : 'task'}'s notes`}
                      onClick={() => void handlePasteTextIntoNotes()}
                      className="h-6.5 px-2 rounded-[4px] border border-[#34D399]/30 bg-[#34D399]/[0.08] text-[#D1FAE5] hover:bg-[#34D399]/22 hover:border-[#34D399]/75 hover:text-white text-[11px] font-medium flex items-center justify-center gap-1.5 transition-none whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none"
                    >
                      <ClipboardPaste className="w-3 h-3 text-[#34D399] shrink-0" />
                      <span className="truncate">Paste</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    title={`Copy "${formattedCopyTag}" to clipboard`}
                    onClick={() => void handleCopyTag()}
                    className={`${baseActionRowClass} bg-[#42D5F5]/[0.08] border-[#42D5F5]/25 text-[#E0F7FF] hover:bg-[#42D5F5]/22 hover:border-[#42D5F5]/75 hover:text-white`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Hash className="w-3.5 h-3.5 text-[#42D5F5] shrink-0" />
                      <span className="truncate">Copy Tag</span>
                    </span>
                    <span className="text-[9.5px] font-mono text-[#7EE8FF] px-1 rounded-[2px] bg-[#42D5F5]/12 border border-[#42D5F5]/35 shrink-0 max-w-[74px] truncate">
                      {effectiveIssueRef || 'TITLE'}
                    </span>
                  </button>

                  {!isSubTask ? (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setSubTaskDraftTitle('');
                          setSubTaskDraftNumber('');
                          setActiveModal({
                            kind: 'addSubTask',
                            taskId: liveTask.id,
                            parentTitle: liveTask.title,
                          });
                          onClose();
                        }}
                        className={`${baseActionRowClass} bg-[#34D399]/[0.09] border-[#34D399]/25 text-[#D1FAE5] hover:bg-[#34D399]/22 hover:border-[#34D399]/75 hover:text-white`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <ListPlus className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                          <span className="truncate">Add Sub-task</span>
                        </span>
                      </button>

                      <div>
                        <button
                          type="button"
                          role="menuitem"
                          aria-expanded={sortSubPickerOpen}
                          onClick={() => setSortSubPickerOpen((open) => !open)}
                          className={`${baseActionRowClass} ${
                            sortSubPickerOpen
                              ? 'bg-[#38BDF8]/22 border-[#38BDF8]/75 text-white'
                              : 'bg-[#38BDF8]/[0.09] border-[#38BDF8]/25 text-[#E0F2FE] hover:bg-[#38BDF8]/22 hover:border-[#38BDF8]/75 hover:text-white'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <ArrowUpDown className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                            <span className="truncate">Sort Sub-tasks</span>
                          </span>
                          <span className="flex items-center gap-1 shrink-0">
                            <span className="text-[9.5px] font-mono text-[#7DD3FC]">
                              {currentSubSortShortLabel}
                            </span>
                            <ChevronRight
                              className={`w-3 h-3 text-[#7DD3FC] transition-transform ${
                                sortSubPickerOpen ? 'rotate-90' : ''
                              }`}
                            />
                          </span>
                        </button>

                        {sortSubPickerOpen && (
                          <div className="mt-1 p-1 rounded-[4px] bg-[#0B0F14] border border-[#293746] grid grid-cols-2 gap-1">
                            {SUBTASK_SORT_OPTIONS.map((opt) => {
                              const active = currentSubSortMode === opt.value;
                              return (
                                <button
                                  key={opt.value}
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleSubTaskSortSelect(opt.value)}
                                  className={`h-6 px-1.5 rounded-[3px] border text-[11px] font-medium flex items-center justify-between gap-1 transition-none whitespace-nowrap ${
                                    active
                                      ? 'bg-[#42D5F5]/20 border-[#42D5F5]/75 text-[#42D5F5]'
                                      : 'bg-[#111821] border-[#293746] text-[#E2EAF3] hover:bg-[#151E28] hover:border-[#42D5F5]/50'
                                  }`}
                                >
                                  <span className="truncate">{opt.shortLabel}</span>
                                  {active && <Check className="w-3 h-3 shrink-0 text-[#42D5F5]" />}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <div
                      title="Sub-tasks support 1 nesting level"
                      className="w-full h-7 px-2 flex items-center justify-between gap-2 rounded-[4px] border border-[#293746]/60 bg-[#0B0F14]/40 text-[11.5px] text-[#647B92] opacity-60 cursor-not-allowed"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <ListPlus className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Add Sub-task</span>
                      </span>
                      <span className="text-[9px] font-mono uppercase">1-LVL</span>
                    </div>
                  )}
                </div>
                <header className="px-2.5 py-1.5 bg-[#151E28] border-t border-[#293746] flex items-center justify-between gap-2 rounded-b-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#F5B942]">
                    TIMER &amp; STRUCTURE
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q2</span>
                </header>
              </section>
            </div>

            {/* DEDICATED CENTER CROSSHAIR BAR (Guaranteed zero overlap with Q1–Q4 options) */}
            <div className="relative z-20 flex items-center justify-center py-0.5 pointer-events-none">
              <div
                className="absolute left-2 right-2 top-1/2 -translate-y-1/2 h-px bg-gradient-to-r from-transparent via-[#42D5F5]/65 to-transparent"
                aria-hidden="true"
              />
              <div
                aria-hidden="true"
                className="relative flex items-center gap-1.5 h-[24px] max-w-[340px] px-2.5 rounded-[4px] bg-[#0B0F14] border border-[#42D5F5]/75 shadow-[0_0_16px_rgba(66,213,245,0.28),0_4px_12px_rgba(0,0,0,0.85)]"
              >
                <Crosshair
                  className={`w-3 h-3 shrink-0 ${
                    bulkTargets
                      ? 'text-[#34D399]'
                      : isSubTask
                        ? 'text-[#F5B942]'
                        : 'text-[#42D5F5]'
                  }`}
                />
                <span
                  className={`text-[9.5px] font-mono font-bold uppercase tracking-[0.12em] shrink-0 ${
                    bulkTargets
                      ? 'text-[#34D399]'
                      : isSubTask
                        ? 'text-[#F5B942]'
                        : 'text-[#42D5F5]'
                  }`}
                >
                  {bulkTargets
                    ? `${bulkTargets.length} SELECTED`
                    : targetIssueNumber
                      ? targetIssueNumber
                      : isSubTask
                        ? 'SUB'
                        : 'TASK'}
                </span>
                <span className="text-[#293746] text-[10px]">|</span>
                <span className="text-[11px] font-mono text-[#F0F5FA] truncate">
                  {targetTitle}
                </span>
              </div>
            </div>

            {/* BOTTOM ROW: Q3 (CAPTURE & QA) + Q4 (EXPORT & MANAGE) */}
            <div className="relative z-10 grid grid-cols-2 gap-2 items-start">
              {/* ================================================================
                  BOTTOM-LEFT QUADRANT — CAPTURE & QA
                 ================================================================ */}
              <section
                aria-label="Capture and QA"
                data-quad-card="true"
                className="group/quad relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#34D399]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-px -left-px w-2 h-2 border-b-2 border-l-2 border-[#34D399] rounded-bl-[4px]"
                />
                <header className="px-2.5 py-1.5 bg-[#151E28] border-b border-[#293746] flex items-center justify-between gap-2 rounded-t-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#34D399]">
                    CAPTURE &amp; QA
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q3</span>
                </header>
                <div className="p-1.5 space-y-1 flex-1 flex flex-col justify-start">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onLaunchCapture({ task: liveTask, subTask: liveSubTask, slot: 'before' });
                        onClose();
                      }}
                      className={`${baseActionRowClass} flex-1 min-w-0 bg-[#F5B942]/[0.09] border-[#F5B942]/25 text-[#FEF3C7] hover:bg-[#F5B942]/22 hover:border-[#F5B942]/75 hover:text-white`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <Camera className="w-3.5 h-3.5 text-[#F5B942] shrink-0" />
                        <span className="truncate">Capture Before</span>
                      </span>
                      {hasBefore && (
                        <span
                          className="text-[9px] font-mono uppercase px-1 rounded-[2px] bg-[#F5B942]/20 text-[#FDE68A] border border-[#F5B942]/50 shrink-0"
                          title="Before capture exists — click to recapture"
                        >
                          SET
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={busyAction}
                      aria-label="Paste Before from clipboard"
                      title="Paste Before screenshot from clipboard (Win+Shift+S / Greenshot)"
                      onClick={() => void handlePasteCapture('before')}
                      className="h-7.5 px-1.5 rounded-[4px] border border-[#F5B942]/35 bg-[#F5B942]/[0.11] text-[#FDE68A] hover:bg-[#F5B942]/26 hover:border-[#F5B942]/85 hover:text-white font-mono text-[10px] font-medium flex items-center gap-1 shrink-0 transition-none disabled:opacity-40 disabled:pointer-events-none"
                    >
                      <ClipboardPaste className="w-3 h-3 text-[#F5B942] shrink-0" />
                      <span>Paste</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onLaunchCapture({ task: liveTask, subTask: liveSubTask, slot: 'after' });
                        onClose();
                      }}
                      className={`${baseActionRowClass} flex-1 min-w-0 bg-[#34D399]/[0.09] border-[#34D399]/25 text-[#D1FAE5] hover:bg-[#34D399]/22 hover:border-[#34D399]/75 hover:text-white`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <Camera className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                        <span className="truncate">Capture After</span>
                      </span>
                      {hasAfter && (
                        <span
                          className="text-[9px] font-mono uppercase px-1 rounded-[2px] bg-[#34D399]/20 text-[#A7F3D0] border border-[#34D399]/50 shrink-0"
                          title="After capture exists — click to recapture"
                        >
                          SET
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={busyAction}
                      aria-label="Paste After from clipboard"
                      title="Paste After screenshot from clipboard (Win+Shift+S / Greenshot)"
                      onClick={() => void handlePasteCapture('after')}
                      className="h-7.5 px-1.5 rounded-[4px] border border-[#34D399]/35 bg-[#34D399]/[0.11] text-[#A7F3D0] hover:bg-[#34D399]/26 hover:border-[#34D399]/85 hover:text-white font-mono text-[10px] font-medium flex items-center gap-1 shrink-0 transition-none disabled:opacity-40 disabled:pointer-events-none"
                    >
                      <ClipboardPaste className="w-3 h-3 text-[#34D399] shrink-0" />
                      <span>Paste</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    disabled={!hasAnyCapture}
                    title={
                      hasAnyCapture
                        ? 'Open capture preview and caption editor'
                        : 'Capture a Before or After image first'
                    }
                    onClick={() => {
                      setActiveModal({
                        kind: 'inspectCaptures',
                        taskId: liveTask.id,
                        subTaskId: liveSubTask?.id,
                      });
                      onClose();
                    }}
                    className={`${baseActionRowClass} bg-[#42D5F5]/[0.09] border-[#42D5F5]/25 text-[#E0F7FF] hover:bg-[#42D5F5]/22 hover:border-[#42D5F5]/75 hover:text-white`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Eye
                        className={`w-3.5 h-3.5 shrink-0 ${
                          hasAnyCapture ? 'text-[#42D5F5]' : 'text-[#647B92]'
                        }`}
                      />
                      <span className="truncate">View / Edit Captures</span>
                    </span>
                    {hasAnyCapture && (
                      <span className="text-[9.5px] font-mono tabular-nums text-[#42D5F5] shrink-0">
                        {(hasBefore ? 1 : 0) + (hasAfter ? 1 : 0)}/2
                      </span>
                    )}
                  </button>
                </div>
              </section>

              {/* ================================================================
                  BOTTOM-RIGHT QUADRANT — EXPORT & MANAGE
                 ================================================================ */}
              <section
                aria-label="Export and Manage"
                data-quad-card="true"
                className="group/quad relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#C084FC]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-px -right-px w-2 h-2 border-b-2 border-r-2 border-[#C084FC] rounded-br-[4px]"
                />
                <header className="px-2.5 py-1.5 bg-[#151E28] border-b border-[#293746] flex items-center justify-between gap-2 rounded-t-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#C084FC]">
                    EXPORT &amp; MANAGE
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q4</span>
                </header>
                <div className="p-1.5 space-y-1 flex-1 flex flex-col justify-start">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onExportChangeSheet({
                        projectId: liveTask.projectId,
                        taskId: liveTask.id,
                        subTaskId: liveSubTask?.id,
                      });
                      onClose();
                    }}
                    className={`${baseActionRowClass} bg-[#38BDF8]/[0.09] border-[#38BDF8]/25 text-[#E0F2FE] hover:bg-[#38BDF8]/22 hover:border-[#38BDF8]/75 hover:text-white`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <FileDown className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                      <span className="truncate">Export Change Sheet PDF</span>
                    </span>
                  </button>

                  {onDraftClientUpdate && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleDraftClientUpdate}
                      className={`${baseActionRowClass} bg-[#42D5F5]/[0.10] border-[#42D5F5]/30 text-[#E0F7FF] hover:bg-[#42D5F5]/24 hover:border-[#42D5F5]/80 hover:text-white`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Mail className="w-3.5 h-3.5 text-[#42D5F5] shrink-0" />
                        <span className="truncate">Draft Client Update</span>
                      </span>
                      <span className="text-[9px] font-mono uppercase px-1 rounded-[2px] bg-[#42D5F5]/14 text-[#7EE8FF] border border-[#42D5F5]/40 shrink-0">
                        MAIL
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    disabled={busyAction}
                    onClick={() => void handleDuplicate()}
                    className={`${baseActionRowClass} bg-[#A78BFA]/[0.09] border-[#A78BFA]/25 text-[#EDE9FE] hover:bg-[#A78BFA]/22 hover:border-[#A78BFA]/75 hover:text-white`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Copy className="w-3.5 h-3.5 text-[#C4B5FD] shrink-0" />
                      <span className="truncate">Duplicate</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    disabled={busyAction}
                    onClick={() => void handleToggleArchive()}
                    className={`${baseActionRowClass} ${
                      isTargetArchived
                        ? 'bg-[#34D399]/[0.11] border-[#34D399]/35 text-[#D1FAE5] hover:bg-[#34D399]/24 hover:border-[#34D399]/80 hover:text-white'
                        : 'bg-[#F97316]/[0.10] border-[#F97316]/30 text-[#FFEDD5] hover:bg-[#F97316]/24 hover:border-[#F97316]/80 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {isTargetArchived ? (
                        <ArchiveRestore className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                      ) : (
                        <Archive className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
                      )}
                      <span className="truncate">
                        {isTargetArchived ? 'Unarchive' : 'Archive'}
                      </span>
                    </span>
                    {isTargetArchived && (
                      <span className="text-[9.5px] font-mono uppercase px-1 rounded-[2px] bg-[#34D399]/18 text-[#A7F3D0] border border-[#34D399]/45 shrink-0">
                        RESTORE
                      </span>
                    )}
                  </button>

                  {!confirmingDelete ? (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={busyAction}
                      onClick={() => setConfirmingDelete(true)}
                      className={`${baseActionRowClass} bg-[#EF4444]/[0.10] border-[#EF4444]/30 text-[#FECACA] hover:bg-[#EF4444]/25 hover:text-white hover:border-[#EF4444]/80`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Trash2 className="w-3.5 h-3.5 text-[#F87171] shrink-0" />
                        <span className="truncate">Delete</span>
                      </span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleConfirmDelete()}
                        className="flex-1 h-7.5 px-2 rounded-[4px] bg-[#EF4444]/25 border border-[#EF4444]/80 text-[#FEE2E2] hover:bg-[#EF4444] hover:text-white text-[11.5px] font-semibold transition-none whitespace-nowrap"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => setConfirmingDelete(false)}
                        className="h-7.5 px-2 rounded-[4px] bg-[#0B0F14] border border-[#293746] text-[#CBD5E1] hover:text-white text-[11.5px] font-medium transition-none whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </section>
            </div>
          </div>
        </div>
      </>,
      document.body
    );
  } else if (request?.kind === 'project' && liveProject) {
    const isArchived = liveProject.status === 'archived';
    const isCompleted = Boolean(liveProject.completed);
    const isMisc = Boolean(liveProject.isSystemMisc);
    const lockReason = getProjectTrackingLockReason(liveProject, clients);
    const isTimerOnProject = activeTimer?.projectId === liveProject.id && !activeTimer?.taskId;
    const isRunningProject = Boolean(isTimerOnProject && activeTimer && !activeTimer.isPaused);
    const isPausedProject = Boolean(isTimerOnProject && activeTimer && activeTimer.isPaused);
    const timerBlocked = !isTimerOnProject && Boolean(lockReason);
    const baseActionRowClass =
      'w-full h-7.5 px-2 flex items-center justify-between gap-2 rounded-[4px] border text-[12px] font-medium transition-none text-left whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none';

    const handleProjectTimerToggle = async () => {
      if (timerBlocked || busyAction) return;
      setBusyAction(true);
      try {
        if (isRunningProject) {
          await pauseTimer();
        } else if (isPausedProject) {
          await resumeTimer();
        } else {
          await startTimer({
            projectId: liveProject.id,
            taskId: '',
            description: liveProject.name,
            workType: 'deep_work',
            billable: !isMisc,
            mode: 'stopwatch',
          });
        }
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleProjectPriority = async (priority: TaskPriority) => {
      if (busyAction) return;
      setBusyAction(true);
      try {
        await updateProjectPriority(liveProject.id, priority);
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleProjectCompleteToggle = async () => {
      if (isMisc || busyAction) return;
      setBusyAction(true);
      try {
        await toggleProjectCompleted(liveProject.id, !isCompleted);
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const projectDeadline = liveProject.deadline || '';
    const projectDeadlineMeta = getDeadlineMeta(projectDeadline, isArchived || isCompleted);

    const handleProjectDeadline = async (nextDate: string) => {
      if (isMisc || busyAction) return;
      setBusyAction(true);
      try {
        await updateProjectDeadline(liveProject.id, nextDate);
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleProjectArchiveToggle = async () => {
      if (isMisc || busyAction) return;
      setBusyAction(true);
      try {
        await toggleProjectStatus(liveProject.id, isArchived ? 'active' : 'archived');
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleProjectDelete = async () => {
      if (isMisc || busyAction) return;
      setBusyAction(true);
      try {
        await deleteProject(liveProject.id);
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    quadMenuPortal = createPortal(
      <>
        <div
          style={{
            left: `${dimBounds.left}px`,
            right: `${dimBounds.right}px`,
            top: `${dimBounds.top}px`,
            bottom: `${dimBounds.bottom}px`,
          }}
          className="fixed z-[93] pointer-events-none bg-[#05080C]/52 dark:bg-[#05080C]/62 backdrop-blur-[4px] no-print"
          aria-hidden="true"
        />
        <div
          className="fixed inset-0 z-[94] bg-transparent no-print"
          onMouseDown={(e) => {
            e.preventDefault();
            onClose();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            onClose();
          }}
          aria-hidden="true"
        />
        <div
          ref={menuRef}
          role="menu"
          data-cadence-quad-menu="true"
          aria-label={`Quad menu for project ${liveProject.name}`}
          style={menuContainerStyle}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-[95] select-none no-print overflow-y-auto cadence-thin-scroll"
        >
          <div className="relative flex flex-col gap-1.5">
            <div
              className="pointer-events-none absolute top-2 bottom-2 left-1/2 -translate-x-1/2 w-px bg-gradient-to-b from-transparent via-[#42D5F5]/55 to-transparent z-0"
              aria-hidden="true"
            />
            <div className="relative z-10 grid grid-cols-2 gap-2 items-end">
              {/* Q1: EDIT */}
              <section
                aria-label="Edit project"
                data-quad-card="true"
                className="relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#42D5F5]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-px -left-px w-2 h-2 border-t-2 border-l-2 border-[#42D5F5] rounded-tl-[4px]"
                />
                <div className="p-1.5 space-y-1.5 flex-1 flex flex-col justify-end">
                  <div className="space-y-1">
                    {onInspectItem && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onInspectItem({ kind: 'project', id: liveProject.id });
                          onClose();
                        }}
                        className={`${baseActionRowClass} bg-[#2DD4BF]/[0.11] border-[#2DD4BF]/35 text-[#CCFBF1] hover:bg-[#2DD4BF]/25 hover:border-[#2DD4BF]/85 hover:text-white`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Info className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                          <span className="truncate">Details / Edit</span>
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      disabled={isMisc || busyAction}
                      onClick={() => void handleProjectCompleteToggle()}
                      className={`${baseActionRowClass} ${
                        isCompleted
                          ? 'bg-[#38BDF8]/[0.10] border-[#38BDF8]/30 text-[#E0F2FE] hover:bg-[#38BDF8]/24 hover:border-[#38BDF8]/80 hover:text-white'
                          : 'bg-[#34D399]/[0.10] border-[#34D399]/30 text-[#D1FAE5] hover:bg-[#34D399]/24 hover:border-[#34D399]/80 hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <CheckCircle2
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isCompleted ? 'text-[#38BDF8]' : 'text-[#34D399]'
                          }`}
                        />
                        <span className="truncate">
                          {isCompleted ? 'Reopen Project' : 'Mark Completed'}
                        </span>
                      </span>
                    </button>
                    <div>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={isMisc || busyAction}
                        aria-expanded={dueDatePickerOpen}
                        onClick={() => setDueDatePickerOpen((open) => !open)}
                        className={`${baseActionRowClass} ${
                          dueDatePickerOpen
                            ? 'bg-[#F5B942]/22 border-[#F5B942]/75 text-white'
                            : 'bg-[#F5B942]/[0.09] border-[#F5B942]/25 text-[#FEF3C7] hover:bg-[#F5B942]/22 hover:border-[#F5B942]/75 hover:text-white'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Calendar className="w-3.5 h-3.5 text-[#F5B942] shrink-0" />
                          <span className="truncate">Set Due Date</span>
                        </span>
                        <span className="flex items-center gap-1 shrink-0">
                          {projectDeadlineMeta && (
                            <span
                              className={`text-[9.5px] font-mono tabular-nums px-1 rounded-[2px] border ${
                                projectDeadlineMeta.tone === 'overdue'
                                  ? 'text-[#FCA5A5] border-[#EF4444]/55 bg-[#EF4444]/18'
                                  : projectDeadlineMeta.tone === 'soon'
                                    ? 'text-[#FDE68A] border-[#F5B942]/50 bg-[#F5B942]/16'
                                    : projectDeadlineMeta.tone === 'archived'
                                      ? 'text-[#9BB0C6] border-[#647B92]/45 bg-[#647B92]/15'
                                      : 'text-[#7EE8FF] border-[#42D5F5]/45 bg-[#42D5F5]/14'
                              }`}
                            >
                              {projectDeadlineMeta.formattedDate}
                            </span>
                          )}
                          <ChevronRight
                            className={`w-3.5 h-3.5 text-[#F5B942] shrink-0 transition-transform ${
                              dueDatePickerOpen ? 'rotate-90' : ''
                            }`}
                          />
                        </span>
                      </button>

                      {dueDatePickerOpen && !isMisc && (
                        <div className="mt-1 p-1.5 rounded-[4px] bg-[#0B0F14] border border-[#293746] space-y-1.5">
                          <div className="grid grid-cols-2 gap-1">
                            {DUE_DATE_PRESETS.map((preset) => {
                              const presetKey = offsetDateKey(preset.offsetDays);
                              const isCurrent = projectDeadline === presetKey;
                              return (
                                <button
                                  key={preset.label}
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleProjectDeadline(presetKey)}
                                  className={`h-6 px-1.5 rounded-[3px] border text-[11px] font-mono transition-none text-center whitespace-nowrap ${
                                    isCurrent
                                      ? 'bg-[#F5B942]/22 border-[#F5B942]/75 text-[#FDE68A] font-semibold'
                                      : 'bg-[#111821] border-[#293746] text-[#CBD5E1] hover:bg-[#151E28] hover:border-[#F5B942]/60 hover:text-white'
                                  }`}
                                >
                                  {preset.label}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex items-center gap-1">
                            <input
                              type="date"
                              aria-label="Choose project due date"
                              value={projectDeadline}
                              disabled={busyAction}
                              onChange={(e) => void handleProjectDeadline(e.target.value)}
                              className="flex-1 min-w-0 h-6.5 px-1.5 rounded-[3px] bg-[#111821] border border-[#293746] font-mono tabular-nums text-[11px] text-[#F0F5FA] focus:outline-none focus:border-[#42D5F5] [color-scheme:dark]"
                            />
                            {projectDeadline && (
                              <button
                                type="button"
                                disabled={busyAction}
                                title="Clear due date"
                                onClick={() => void handleProjectDeadline('')}
                                className="h-6.5 px-1.5 rounded-[3px] border border-[#EF4444]/40 bg-[#EF4444]/12 text-[#FCA5A5] hover:bg-[#EF4444]/25 hover:border-[#EF4444]/80 hover:text-white text-[10.5px] font-mono shrink-0 transition-none"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="pt-1.5 border-t border-[#293746]/80">
                    <div className="grid grid-cols-3 gap-1">
                      {QUICK_PRIORITY_OPTIONS.map((opt) => {
                        const isCurrent = (liveProject.priority ?? 'medium') === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="menuitemradio"
                            aria-checked={isCurrent}
                            disabled={busyAction}
                            onClick={() => void handleProjectPriority(opt.value)}
                            className={`relative h-6.5 px-1.5 rounded-[4px] border text-[11px] font-medium flex items-center justify-center gap-1 transition-none whitespace-nowrap ${
                              isCurrent ? opt.activeClass : opt.idleClass
                            }`}
                          >
                            {isCurrent && (
                              <>
                                <span
                                  aria-hidden="true"
                                  className={`pointer-events-none absolute -top-px -left-px w-2.5 h-2.5 border-t-2 border-l-2 rounded-tl-[4px] ${opt.bracketClass}`}
                                />
                                <span
                                  aria-hidden="true"
                                  className={`pointer-events-none absolute -bottom-px -right-px w-2.5 h-2.5 border-b-2 border-r-2 rounded-br-[4px] ${opt.bracketClass}`}
                                />
                              </>
                            )}
                            <Flag
                              className={`w-3 h-3 shrink-0 ${opt.flagClass}`}
                              aria-hidden="true"
                            />
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
                <header className="px-2.5 py-1.5 bg-[#151E28] border-t border-[#293746] flex items-center justify-between gap-2 rounded-b-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#42D5F5]">
                    EDIT
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q1</span>
                </header>
              </section>

              {/* Q2: TIMER & FOCUS */}
              <section
                aria-label="Project timer and focus"
                data-quad-card="true"
                className="relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#F5B942]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-px -right-px w-2 h-2 border-t-2 border-r-2 border-[#F5B942] rounded-tr-[4px]"
                />
                <div className="p-1.5 space-y-1 flex-1 flex flex-col justify-end">
                  <button
                    type="button"
                    role="menuitem"
                    disabled={timerBlocked || busyAction}
                    title={timerBlocked ? lockReason || 'Tracking locked' : undefined}
                    onClick={() => void handleProjectTimerToggle()}
                    className={`w-full h-7.5 px-2 flex items-center justify-between gap-2 rounded-[4px] border text-[12px] font-semibold transition-none whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none ${
                      isRunningProject
                        ? 'bg-[#F5B942]/20 border-[#F5B942]/75 text-[#FDE68A] hover:bg-[#F5B942]/30 hover:text-white'
                        : 'bg-[#42D5F5]/18 border-[#42D5F5]/70 text-[#7EE8FF] hover:bg-[#42D5F5]/30 hover:border-[#42D5F5] hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {isRunningProject ? (
                        <Pause className="w-3.5 h-3.5 text-[#F5B942] shrink-0" />
                      ) : (
                        <Play className="w-3.5 h-3.5 text-[#42D5F5] shrink-0" />
                      )}
                      <span className="truncate">
                        {isRunningProject
                          ? 'Pause Timer'
                          : isPausedProject
                            ? 'Resume Timer'
                            : 'Start Quick Timer'}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onOpenManualLog({
                        projectId: liveProject.id,
                        taskId: '',
                        description: liveProject.name,
                        billable: !isMisc,
                      });
                      onClose();
                    }}
                    className={`${baseActionRowClass} bg-[#F5B942]/[0.11] border-[#F5B942]/35 text-[#FEF3C7] hover:bg-[#F5B942]/25 hover:border-[#F5B942]/80 hover:text-white`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Clock className="w-3.5 h-3.5 text-[#F5B942] shrink-0" />
                      <span className="truncate">Manual Time Log</span>
                    </span>
                    <span className="text-[9.5px] font-mono uppercase px-1 rounded-[2px] bg-[#F5B942]/18 text-[#FDE68A] border border-[#F5B942]/45 shrink-0">
                      +LOG
                    </span>
                  </button>
                  {onFocusProject && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onFocusProject(liveProject.id);
                        onClose();
                      }}
                      className={`${baseActionRowClass} bg-[#34D399]/[0.09] border-[#34D399]/25 text-[#D1FAE5] hover:bg-[#34D399]/22 hover:border-[#34D399]/75 hover:text-white`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Target className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                        <span className="truncate">Open in Focus</span>
                      </span>
                    </button>
                  )}
                </div>
                <header className="px-2.5 py-1.5 bg-[#151E28] border-t border-[#293746] flex items-center justify-between gap-2 rounded-b-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#F5B942]">
                    TIMER &amp; FOCUS
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q2</span>
                </header>
              </section>
            </div>

            {/* Center Crosshair Bar */}
            <div className="relative z-20 flex items-center justify-center py-0.5 pointer-events-none">
              <div
                className="absolute left-2 right-2 top-1/2 -translate-y-1/2 h-px bg-gradient-to-r from-transparent via-[#42D5F5]/65 to-transparent"
                aria-hidden="true"
              />
              <div
                aria-hidden="true"
                className="relative flex items-center gap-1.5 h-[24px] max-w-[340px] px-2.5 rounded-[4px] bg-[#0B0F14] border border-[#42D5F5]/75 shadow-[0_0_16px_rgba(66,213,245,0.28),0_4px_12px_rgba(0,0,0,0.85)]"
              >
                <span
                  className="w-2 h-2 rounded-[2px] shrink-0"
                  style={{ backgroundColor: liveProject.color }}
                />
                <span className="text-[9.5px] font-mono font-bold uppercase tracking-[0.12em] text-[#42D5F5] shrink-0">
                  PROJ
                </span>
                <span className="text-[#293746] text-[10px]">|</span>
                <span className="text-[11px] font-mono text-[#F0F5FA] truncate">
                  {liveProject.name}
                </span>
              </div>
            </div>

            <div className="relative z-10 grid grid-cols-2 gap-2 items-start">
              {/* Q3: VIEWS & EXPORT */}
              <section
                aria-label="Project views and export"
                data-quad-card="true"
                className="relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#34D399]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-px -left-px w-2 h-2 border-b-2 border-l-2 border-[#34D399] rounded-bl-[4px]"
                />
                <header className="px-2.5 py-1.5 bg-[#151E28] border-b border-[#293746] flex items-center justify-between gap-2 rounded-t-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#34D399]">
                    VIEWS &amp; EXPORT
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q3</span>
                </header>
                <div className="p-1.5 space-y-1 flex-1 flex flex-col justify-start">
                  {onOpenProjectLogs && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onOpenProjectLogs(liveProject.id);
                        onClose();
                      }}
                      className={`${baseActionRowClass} bg-[#42D5F5]/[0.09] border-[#42D5F5]/25 text-[#E0F7FF] hover:bg-[#42D5F5]/22 hover:border-[#42D5F5]/75 hover:text-white`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <History className="w-3.5 h-3.5 text-[#42D5F5] shrink-0" />
                        <span className="truncate">View Time Logs</span>
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onExportChangeSheet({ projectId: liveProject.id, taskId: '' });
                      onClose();
                    }}
                    className={`${baseActionRowClass} bg-[#38BDF8]/[0.09] border-[#38BDF8]/25 text-[#E0F2FE] hover:bg-[#38BDF8]/22 hover:border-[#38BDF8]/75 hover:text-white`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <FileDown className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                      <span className="truncate">Export Change Sheet PDF</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      void navigator.clipboard?.writeText(liveProject.name);
                      onClose();
                    }}
                    className={`${baseActionRowClass} bg-[#A78BFA]/[0.09] border-[#A78BFA]/25 text-[#EDE9FE] hover:bg-[#A78BFA]/22 hover:border-[#A78BFA]/75 hover:text-white`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Copy className="w-3.5 h-3.5 text-[#C4B5FD] shrink-0" />
                      <span className="truncate">Copy Project Name</span>
                    </span>
                  </button>
                </div>
              </section>

              {/* Q4: MANAGE */}
              <section
                aria-label="Manage project"
                data-quad-card="true"
                className="relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#C084FC]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-px -right-px w-2 h-2 border-b-2 border-r-2 border-[#C084FC] rounded-br-[4px]"
                />
                <header className="px-2.5 py-1.5 bg-[#151E28] border-b border-[#293746] flex items-center justify-between gap-2 rounded-t-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#C084FC]">
                    MANAGE
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q4</span>
                </header>
                <div className="p-1.5 space-y-1 flex-1 flex flex-col justify-start">
                  <button
                    type="button"
                    role="menuitem"
                    disabled={isMisc || busyAction}
                    onClick={() => void handleProjectArchiveToggle()}
                    className={`${baseActionRowClass} ${
                      isArchived
                        ? 'bg-[#34D399]/[0.11] border-[#34D399]/35 text-[#D1FAE5] hover:bg-[#34D399]/24 hover:border-[#34D399]/80 hover:text-white'
                        : 'bg-[#F97316]/[0.10] border-[#F97316]/30 text-[#FFEDD5] hover:bg-[#F97316]/24 hover:border-[#F97316]/80 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {isArchived ? (
                        <ArchiveRestore className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                      ) : (
                        <Archive className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
                      )}
                      <span className="truncate">{isArchived ? 'Unarchive' : 'Archive'}</span>
                    </span>
                    {isArchived && (
                      <span className="text-[9.5px] font-mono uppercase px-1 rounded-[2px] bg-[#34D399]/18 text-[#A7F3D0] border border-[#34D399]/45 shrink-0">
                        RESTORE
                      </span>
                    )}
                  </button>

                  {!confirmingDelete ? (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={isMisc || busyAction}
                      onClick={() => setConfirmingDelete(true)}
                      className={`${baseActionRowClass} bg-[#EF4444]/[0.10] border-[#EF4444]/30 text-[#FECACA] hover:bg-[#EF4444]/25 hover:text-white hover:border-[#EF4444]/80`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Trash2 className="w-3.5 h-3.5 text-[#F87171] shrink-0" />
                        <span className="truncate">Delete Project</span>
                      </span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleProjectDelete()}
                        className="flex-1 h-7.5 px-2 rounded-[4px] bg-[#EF4444]/25 border border-[#EF4444]/80 text-[#FEE2E2] hover:bg-[#EF4444] hover:text-white text-[11.5px] font-semibold transition-none whitespace-nowrap"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => setConfirmingDelete(false)}
                        className="h-7.5 px-2 rounded-[4px] bg-[#0B0F14] border border-[#293746] text-[#CBD5E1] hover:text-white text-[11.5px] font-medium transition-none whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </section>
            </div>
          </div>
        </div>
      </>,
      document.body
    );
  } else if (request?.kind === 'client' && liveClient) {
    const isArchived = Boolean(liveClient.archived);
    const isMiscClient = liveClient.id === SYSTEM_MISC_CLIENT_ID;
    const baseActionRowClass =
      'w-full h-7.5 px-2 flex items-center justify-between gap-2 rounded-[4px] border text-[12px] font-medium transition-none text-left whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none';

    const handleClientArchiveToggle = async () => {
      if (isMiscClient || busyAction) return;
      setBusyAction(true);
      try {
        await toggleClientArchived(liveClient.id, !isArchived);
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleClientDelete = async () => {
      if (isMiscClient || busyAction) return;
      setBusyAction(true);
      try {
        await deleteClient(liveClient.id);
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    quadMenuPortal = createPortal(
      <>
        <div
          style={{
            left: `${dimBounds.left}px`,
            right: `${dimBounds.right}px`,
            top: `${dimBounds.top}px`,
            bottom: `${dimBounds.bottom}px`,
          }}
          className="fixed z-[93] pointer-events-none bg-[#05080C]/52 dark:bg-[#05080C]/62 backdrop-blur-[4px] no-print"
          aria-hidden="true"
        />
        <div
          className="fixed inset-0 z-[94] bg-transparent no-print"
          onMouseDown={(e) => {
            e.preventDefault();
            onClose();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            onClose();
          }}
          aria-hidden="true"
        />
        <div
          ref={menuRef}
          role="menu"
          data-cadence-quad-menu="true"
          aria-label={`Quad menu for client ${liveClient.name}`}
          style={menuContainerStyle}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-[95] select-none no-print overflow-y-auto cadence-thin-scroll"
        >
          <div className="relative flex flex-col gap-1.5">
            <div
              className="pointer-events-none absolute top-2 bottom-2 left-1/2 -translate-x-1/2 w-px bg-gradient-to-b from-transparent via-[#42D5F5]/55 to-transparent z-0"
              aria-hidden="true"
            />
            <div className="relative z-10 grid grid-cols-2 gap-2 items-end">
              {/* Q1: EDIT */}
              <section
                aria-label="Edit client"
                data-quad-card="true"
                className="relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#42D5F5]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-px -left-px w-2 h-2 border-t-2 border-l-2 border-[#42D5F5] rounded-tl-[4px]"
                />
                <div className="p-1.5 space-y-1 flex-1 flex flex-col justify-end">
                  {onInspectItem && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onInspectItem({ kind: 'client', id: liveClient.id });
                        onClose();
                      }}
                      className={`${baseActionRowClass} bg-[#2DD4BF]/[0.11] border-[#2DD4BF]/35 text-[#CCFBF1] hover:bg-[#2DD4BF]/25 hover:border-[#2DD4BF]/85 hover:text-white`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Info className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                        <span className="truncate">Details / Edit</span>
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      void navigator.clipboard?.writeText(liveClient.name);
                      onClose();
                    }}
                    className={`${baseActionRowClass} bg-[#A78BFA]/[0.09] border-[#A78BFA]/25 text-[#EDE9FE] hover:bg-[#A78BFA]/22 hover:border-[#A78BFA]/75 hover:text-white`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Copy className="w-3.5 h-3.5 text-[#C4B5FD] shrink-0" />
                      <span className="truncate">Copy Client Name</span>
                    </span>
                  </button>
                </div>
                <header className="px-2.5 py-1.5 bg-[#151E28] border-t border-[#293746] flex items-center justify-between gap-2 rounded-b-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#42D5F5]">
                    EDIT
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q1</span>
                </header>
              </section>

              {/* Q2: STRUCTURE */}
              <section
                aria-label="Client structure"
                data-quad-card="true"
                className="relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#F5B942]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-px -right-px w-2 h-2 border-t-2 border-r-2 border-[#F5B942] rounded-tr-[4px]"
                />
                <div className="p-1.5 space-y-1 flex-1 flex flex-col justify-end">
                  {onOpenAddProject && (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={isArchived}
                      onClick={() => {
                        onOpenAddProject(liveClient.id);
                        onClose();
                      }}
                      className={`${baseActionRowClass} bg-[#34D399]/[0.10] border-[#34D399]/30 text-[#D1FAE5] hover:bg-[#34D399]/24 hover:border-[#34D399]/80 hover:text-white`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <FolderPlus className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                        <span className="truncate">Add Project</span>
                      </span>
                    </button>
                  )}
                </div>
                <header className="px-2.5 py-1.5 bg-[#151E28] border-t border-[#293746] flex items-center justify-between gap-2 rounded-b-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#F5B942]">
                    STRUCTURE
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q2</span>
                </header>
              </section>
            </div>

            {/* Center Crosshair Bar */}
            <div className="relative z-20 flex items-center justify-center py-0.5 pointer-events-none">
              <div
                className="absolute left-2 right-2 top-1/2 -translate-y-1/2 h-px bg-gradient-to-r from-transparent via-[#42D5F5]/65 to-transparent"
                aria-hidden="true"
              />
              <div
                aria-hidden="true"
                className="relative flex items-center gap-1.5 h-[24px] max-w-[340px] px-2.5 rounded-[4px] bg-[#0B0F14] border border-[#42D5F5]/75 shadow-[0_0_16px_rgba(66,213,245,0.28),0_4px_12px_rgba(0,0,0,0.85)]"
              >
                <Crosshair className="w-3 h-3 shrink-0 text-[#42D5F5]" />
                <span className="text-[9.5px] font-mono font-bold uppercase tracking-[0.12em] text-[#42D5F5] shrink-0">
                  CLIENT
                </span>
                <span className="text-[#293746] text-[10px]">|</span>
                <span className="text-[11px] font-mono text-[#F0F5FA] truncate">
                  {liveClient.name}
                </span>
              </div>
            </div>

            <div className="relative z-10 grid grid-cols-2 gap-2 items-start">
              {/* Q3: ARCHIVE */}
              <section
                aria-label="Archive client"
                data-quad-card="true"
                className="relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#34D399]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-px -left-px w-2 h-2 border-b-2 border-l-2 border-[#34D399] rounded-bl-[4px]"
                />
                <header className="px-2.5 py-1.5 bg-[#151E28] border-b border-[#293746] flex items-center justify-between gap-2 rounded-t-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#34D399]">
                    ARCHIVE
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q3</span>
                </header>
                <div className="p-1.5 space-y-1 flex-1 flex flex-col justify-start">
                  <button
                    type="button"
                    role="menuitem"
                    disabled={isMiscClient || busyAction}
                    onClick={() => void handleClientArchiveToggle()}
                    className={`${baseActionRowClass} ${
                      isArchived
                        ? 'bg-[#34D399]/[0.11] border-[#34D399]/35 text-[#D1FAE5] hover:bg-[#34D399]/24 hover:border-[#34D399]/80 hover:text-white'
                        : 'bg-[#F97316]/[0.10] border-[#F97316]/30 text-[#FFEDD5] hover:bg-[#F97316]/24 hover:border-[#F97316]/80 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {isArchived ? (
                        <ArchiveRestore className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                      ) : (
                        <Archive className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
                      )}
                      <span className="truncate">{isArchived ? 'Unarchive' : 'Archive'}</span>
                    </span>
                    {isArchived && (
                      <span className="text-[9.5px] font-mono uppercase px-1 rounded-[2px] bg-[#34D399]/18 text-[#A7F3D0] border border-[#34D399]/45 shrink-0">
                        RESTORE
                      </span>
                    )}
                  </button>
                </div>
              </section>

              {/* Q4: MANAGE */}
              <section
                aria-label="Manage client"
                data-quad-card="true"
                className="relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#C084FC]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-px -right-px w-2 h-2 border-b-2 border-r-2 border-[#C084FC] rounded-br-[4px]"
                />
                <header className="px-2.5 py-1.5 bg-[#151E28] border-b border-[#293746] flex items-center justify-between gap-2 rounded-t-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#C084FC]">
                    MANAGE
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q4</span>
                </header>
                <div className="p-1.5 space-y-1 flex-1 flex flex-col justify-start">
                  {!confirmingDelete ? (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={isMiscClient || busyAction}
                      onClick={() => setConfirmingDelete(true)}
                      className={`${baseActionRowClass} bg-[#EF4444]/[0.10] border-[#EF4444]/30 text-[#FECACA] hover:bg-[#EF4444]/25 hover:text-white hover:border-[#EF4444]/80`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Trash2 className="w-3.5 h-3.5 text-[#F87171] shrink-0" />
                        <span className="truncate">Delete Client</span>
                      </span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleClientDelete()}
                        className="flex-1 h-7.5 px-2 rounded-[4px] bg-[#EF4444]/25 border border-[#EF4444]/80 text-[#FEE2E2] hover:bg-[#EF4444] hover:text-white text-[11.5px] font-semibold transition-none whitespace-nowrap"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => setConfirmingDelete(false)}
                        className="h-7.5 px-2 rounded-[4px] bg-[#0B0F14] border border-[#293746] text-[#CBD5E1] hover:text-white text-[11.5px] font-medium transition-none whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </section>
            </div>
          </div>
        </div>
      </>,
      document.body
    );
  } else if (request?.kind === 'timeEntry' && liveEntry) {
    const isArchived = Boolean(liveEntry.archived);
    const entryProject = projects.find((p) => p.id === liveEntry.projectId);
    const entryTask = liveEntry.taskId ? tasks.find((t) => t.id === liveEntry.taskId) : undefined;
    const lockReason = getProjectTrackingLockReason(entryProject, clients);
    const entryLabel = liveEntry.description || entryTask?.title || 'Working session';
    const baseActionRowClass =
      'w-full h-7.5 px-2 flex items-center justify-between gap-2 rounded-[4px] border text-[12px] font-medium transition-none text-left whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none';

    const handleEntryBillableToggle = async () => {
      if (busyAction) return;
      setBusyAction(true);
      try {
        await updateEntry(liveEntry.id, {
          projectId: liveEntry.projectId,
          taskId: liveEntry.taskId,
          subTaskId: liveEntry.subTaskId,
          description: liveEntry.description,
          workType: liveEntry.workType,
          billable: !liveEntry.billable,
          dateKey: liveEntry.dateKey,
          startTime: liveEntry.startTime,
          endTime: liveEntry.endTime,
          durationSeconds: liveEntry.durationSeconds,
        });
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleEntryWorkType = async (nextType: WorkType) => {
      if (busyAction || liveEntry.workType === nextType) {
        onClose();
        return;
      }
      setBusyAction(true);
      try {
        await updateEntry(liveEntry.id, {
          projectId: liveEntry.projectId,
          taskId: liveEntry.taskId,
          subTaskId: liveEntry.subTaskId,
          description: liveEntry.description,
          workType: nextType,
          billable: liveEntry.billable,
          dateKey: liveEntry.dateKey,
          startTime: liveEntry.startTime,
          endTime: liveEntry.endTime,
          durationSeconds: liveEntry.durationSeconds,
        });
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleContinueSession = async () => {
      if (lockReason || busyAction) return;
      setBusyAction(true);
      try {
        await startTimer({
          projectId: liveEntry.projectId,
          taskId: liveEntry.taskId,
          subTaskId: liveEntry.subTaskId,
          description: liveEntry.description || entryTask?.title || 'Working session',
          workType: liveEntry.workType,
          billable: liveEntry.billable,
          mode: 'stopwatch',
        });
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleDuplicateEntry = async () => {
      if (busyAction) return;
      setBusyAction(true);
      try {
        await createManualEntry({
          projectId: liveEntry.projectId,
          taskId: liveEntry.taskId,
          subTaskId: liveEntry.subTaskId,
          description: liveEntry.description,
          workType: liveEntry.workType,
          billable: liveEntry.billable,
          dateKey: liveEntry.dateKey,
          startTime: liveEntry.startTime,
          endTime: liveEntry.endTime,
          durationSeconds: liveEntry.durationSeconds,
        });
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleEntryArchiveToggle = async () => {
      if (busyAction) return;
      setBusyAction(true);
      try {
        await toggleEntryArchived(liveEntry.id, !isArchived);
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleEntryDelete = async () => {
      if (busyAction) return;
      setBusyAction(true);
      try {
        await deleteEntry(liveEntry.id);
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    quadMenuPortal = createPortal(
      <>
        <div
          style={{
            left: `${dimBounds.left}px`,
            right: `${dimBounds.right}px`,
            top: `${dimBounds.top}px`,
            bottom: `${dimBounds.bottom}px`,
          }}
          className="fixed z-[93] pointer-events-none bg-[#05080C]/52 dark:bg-[#05080C]/62 backdrop-blur-[4px] no-print"
          aria-hidden="true"
        />
        <div
          className="fixed inset-0 z-[94] bg-transparent no-print"
          onMouseDown={(e) => {
            e.preventDefault();
            onClose();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            onClose();
          }}
          aria-hidden="true"
        />
        <div
          ref={menuRef}
          role="menu"
          data-cadence-quad-menu="true"
          aria-label={`Quad menu for time log ${entryLabel}`}
          style={menuContainerStyle}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-[95] select-none no-print overflow-y-auto cadence-thin-scroll"
        >
          <div className="relative flex flex-col gap-1.5">
            <div
              className="pointer-events-none absolute top-2 bottom-2 left-1/2 -translate-x-1/2 w-px bg-gradient-to-b from-transparent via-[#42D5F5]/55 to-transparent z-0"
              aria-hidden="true"
            />
            <div className="relative z-10 grid grid-cols-2 gap-2 items-end">
              {/* Q1: EDIT */}
              <section
                aria-label="Edit time log"
                data-quad-card="true"
                className="relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#42D5F5]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-px -left-px w-2 h-2 border-t-2 border-l-2 border-[#42D5F5] rounded-tl-[4px]"
                />
                <div className="p-1.5 space-y-1 flex-1 flex flex-col justify-end">
                  {onInspectItem && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onInspectItem({ kind: 'timeEntry', id: liveEntry.id });
                        onClose();
                      }}
                      className={`${baseActionRowClass} bg-[#2DD4BF]/[0.11] border-[#2DD4BF]/35 text-[#CCFBF1] hover:bg-[#2DD4BF]/25 hover:border-[#2DD4BF]/85 hover:text-white`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Info className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                        <span className="truncate">Details</span>
                      </span>
                    </button>
                  )}
                  {onEditTimeEntry && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onEditTimeEntry(liveEntry);
                        onClose();
                      }}
                      className={`${baseActionRowClass} bg-[#42D5F5]/[0.09] border-[#42D5F5]/25 text-[#E0F7FF] hover:bg-[#42D5F5]/22 hover:border-[#42D5F5]/75 hover:text-white`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Pencil className="w-3.5 h-3.5 text-[#42D5F5] shrink-0" />
                        <span className="truncate">Edit Time Log</span>
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={busyAction}
                    onClick={() => void handleEntryBillableToggle()}
                    className={`${baseActionRowClass} ${
                      liveEntry.billable
                        ? 'bg-[#34D399]/[0.10] border-[#34D399]/30 text-[#D1FAE5] hover:bg-[#34D399]/24 hover:border-[#34D399]/80 hover:text-white'
                        : 'bg-[#F5B942]/[0.10] border-[#F5B942]/30 text-[#FEF3C7] hover:bg-[#F5B942]/24 hover:border-[#F5B942]/80 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <DollarSign
                        className={`w-3.5 h-3.5 shrink-0 ${
                          liveEntry.billable ? 'text-[#34D399]' : 'text-[#F5B942]'
                        }`}
                      />
                      <span className="truncate">
                        {liveEntry.billable ? 'Mark Non-Billable' : 'Mark Billable'}
                      </span>
                    </span>
                    <span
                      className={`text-[9.5px] font-mono px-1 rounded-[2px] border shrink-0 ${
                        liveEntry.billable
                          ? 'text-[#34D399] border-[#34D399]/45 bg-[#34D399]/12'
                          : 'text-[#F5B942] border-[#F5B942]/45 bg-[#F5B942]/12'
                      }`}
                    >
                      {liveEntry.billable ? 'BILL' : 'NON'}
                    </span>
                  </button>
                </div>
                <header className="px-2.5 py-1.5 bg-[#151E28] border-t border-[#293746] flex items-center justify-between gap-2 rounded-b-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#42D5F5]">
                    EDIT
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q1</span>
                </header>
              </section>

              {/* Q2: TIMER & CATEGORY */}
              <section
                aria-label="Timer and category"
                data-quad-card="true"
                className="relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#F5B942]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-px -right-px w-2 h-2 border-t-2 border-r-2 border-[#F5B942] rounded-tr-[4px]"
                />
                <div className="p-1.5 space-y-1.5 flex-1 flex flex-col justify-end">
                  <button
                    type="button"
                    role="menuitem"
                    disabled={Boolean(lockReason) || busyAction}
                    title={lockReason || 'Start a new timer continuing this session'}
                    onClick={() => void handleContinueSession()}
                    className="w-full h-7.5 px-2 flex items-center justify-between gap-2 rounded-[4px] border bg-[#42D5F5]/18 border-[#42D5F5]/70 text-[#7EE8FF] hover:bg-[#42D5F5]/30 hover:border-[#42D5F5] hover:text-white text-[12px] font-semibold transition-none whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Play className="w-3.5 h-3.5 text-[#42D5F5] shrink-0" />
                      <span className="truncate">Continue Session</span>
                    </span>
                  </button>
                  <div className="pt-1.5 border-t border-[#293746]/80">
                    <div className="grid grid-cols-2 gap-1">
                      {(Object.keys(WORK_TYPE_META) as WorkType[]).map((key) => {
                        const isCurrent = liveEntry.workType === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            role="menuitemradio"
                            aria-checked={isCurrent}
                            disabled={busyAction}
                            onClick={() => void handleEntryWorkType(key)}
                            className={`relative h-6.5 px-1.5 rounded-[4px] border text-[11px] font-medium flex items-center gap-1.5 transition-none whitespace-nowrap ${
                              isCurrent
                                ? 'bg-[#42D5F5]/18 border-[#42D5F5]/40 text-[#42D5F5] font-semibold'
                                : 'bg-[#151E28] border-[#293746] text-[#CBD5E1] hover:border-[#42D5F5]/55 hover:text-white'
                            }`}
                          >
                            {isCurrent && (
                              <>
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute -top-px -left-px w-2.5 h-2.5 border-t-2 border-l-2 border-[#42D5F5] rounded-tl-[4px]"
                                />
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute -bottom-px -right-px w-2.5 h-2.5 border-b-2 border-r-2 border-[#42D5F5] rounded-br-[4px]"
                                />
                              </>
                            )}
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: WORK_TYPE_META[key].color }}
                            />
                            <span className="truncate">{WORK_TYPE_META[key].shortLabel}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
                <header className="px-2.5 py-1.5 bg-[#151E28] border-t border-[#293746] flex items-center justify-between gap-2 rounded-b-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#F5B942]">
                    TIMER &amp; CATEGORY
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q2</span>
                </header>
              </section>
            </div>

            {/* Center Crosshair Bar */}
            <div className="relative z-20 flex items-center justify-center py-0.5 pointer-events-none">
              <div
                className="absolute left-2 right-2 top-1/2 -translate-y-1/2 h-px bg-gradient-to-r from-transparent via-[#42D5F5]/65 to-transparent"
                aria-hidden="true"
              />
              <div
                aria-hidden="true"
                className="relative flex items-center gap-1.5 h-[24px] max-w-[340px] px-2.5 rounded-[4px] bg-[#0B0F14] border border-[#42D5F5]/75 shadow-[0_0_16px_rgba(66,213,245,0.28),0_4px_12px_rgba(0,0,0,0.85)]"
              >
                <Clock className="w-3 h-3 shrink-0 text-[#F5B942]" />
                <span className="text-[9.5px] font-mono font-bold uppercase tracking-[0.12em] text-[#F5B942] shrink-0">
                  LOG
                </span>
                <span className="text-[#293746] text-[10px]">|</span>
                <span className="text-[11px] font-mono text-[#F0F5FA] truncate">
                  {entryLabel}
                </span>
              </div>
            </div>

            <div className="relative z-10 grid grid-cols-2 gap-2 items-start">
              {/* Q3: LINKS & CONTEXT */}
              <section
                aria-label="Linked context"
                data-quad-card="true"
                className="relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#34D399]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-px -left-px w-2 h-2 border-b-2 border-l-2 border-[#34D399] rounded-bl-[4px]"
                />
                <header className="px-2.5 py-1.5 bg-[#151E28] border-b border-[#293746] flex items-center justify-between gap-2 rounded-t-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#34D399]">
                    CONTEXT
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q3</span>
                </header>
                <div className="p-1.5 space-y-1 flex-1 flex flex-col justify-start">
                  {onFocusProject && entryProject && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onFocusProject(entryProject.id);
                        onClose();
                      }}
                      className={`${baseActionRowClass} bg-[#34D399]/[0.09] border-[#34D399]/25 text-[#D1FAE5] hover:bg-[#34D399]/22 hover:border-[#34D399]/75 hover:text-white`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Target className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                        <span className="truncate">Focus Project</span>
                      </span>
                    </button>
                  )}
                  {onInspectItem && entryProject && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onInspectItem({ kind: 'project', id: entryProject.id });
                        onClose();
                      }}
                      className={`${baseActionRowClass} bg-[#38BDF8]/[0.09] border-[#38BDF8]/25 text-[#E0F2FE] hover:bg-[#38BDF8]/22 hover:border-[#38BDF8]/75 hover:text-white`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Eye className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                        <span className="truncate">Project Details</span>
                      </span>
                    </button>
                  )}
                  {onInspectItem && entryTask && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onInspectItem({ kind: 'task', id: entryTask.id });
                        onClose();
                      }}
                      className={`${baseActionRowClass} bg-[#A78BFA]/[0.09] border-[#A78BFA]/25 text-[#EDE9FE] hover:bg-[#A78BFA]/22 hover:border-[#A78BFA]/75 hover:text-white`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Info className="w-3.5 h-3.5 text-[#C4B5FD] shrink-0" />
                        <span className="truncate">Task Details</span>
                      </span>
                    </button>
                  )}
                </div>
              </section>

              {/* Q4: MANAGE */}
              <section
                aria-label="Manage time log"
                data-quad-card="true"
                className="relative w-full min-w-0 rounded-[18px] bg-[#111821]/96 backdrop-blur-md border border-[#293746] hover:border-[#C084FC]/75 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-px -right-px w-2 h-2 border-b-2 border-r-2 border-[#C084FC] rounded-br-[4px]"
                />
                <header className="px-2.5 py-1.5 bg-[#151E28] border-b border-[#293746] flex items-center justify-between gap-2 rounded-t-[3px]">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#C084FC]">
                    MANAGE
                  </span>
                  <span className="text-[9.5px] font-mono text-[#647B92]">Q4</span>
                </header>
                <div className="p-1.5 space-y-1 flex-1 flex flex-col justify-start">
                  <button
                    type="button"
                    role="menuitem"
                    disabled={busyAction}
                    onClick={() => void handleDuplicateEntry()}
                    className={`${baseActionRowClass} bg-[#A78BFA]/[0.09] border-[#A78BFA]/25 text-[#EDE9FE] hover:bg-[#A78BFA]/22 hover:border-[#A78BFA]/75 hover:text-white`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Copy className="w-3.5 h-3.5 text-[#C4B5FD] shrink-0" />
                      <span className="truncate">Duplicate Entry</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    disabled={busyAction}
                    onClick={() => void handleEntryArchiveToggle()}
                    className={`${baseActionRowClass} ${
                      isArchived
                        ? 'bg-[#34D399]/[0.11] border-[#34D399]/35 text-[#D1FAE5] hover:bg-[#34D399]/24 hover:border-[#34D399]/80 hover:text-white'
                        : 'bg-[#F97316]/[0.10] border-[#F97316]/30 text-[#FFEDD5] hover:bg-[#F97316]/24 hover:border-[#F97316]/80 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {isArchived ? (
                        <ArchiveRestore className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                      ) : (
                        <Archive className="w-3.5 h-3.5 text-[#FB923C] shrink-0" />
                      )}
                      <span className="truncate">{isArchived ? 'Unarchive' : 'Archive'}</span>
                    </span>
                    {isArchived && (
                      <span className="text-[9.5px] font-mono uppercase px-1 rounded-[2px] bg-[#34D399]/18 text-[#A7F3D0] border border-[#34D399]/45 shrink-0">
                        RESTORE
                      </span>
                    )}
                  </button>

                  {!confirmingDelete ? (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={busyAction}
                      onClick={() => setConfirmingDelete(true)}
                      className={`${baseActionRowClass} bg-[#EF4444]/[0.10] border-[#EF4444]/30 text-[#FECACA] hover:bg-[#EF4444]/25 hover:text-white hover:border-[#EF4444]/80`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Trash2 className="w-3.5 h-3.5 text-[#F87171] shrink-0" />
                        <span className="truncate">Delete Entry</span>
                      </span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleEntryDelete()}
                        className="flex-1 h-7.5 px-2 rounded-[4px] bg-[#EF4444]/25 border border-[#EF4444]/80 text-[#FEE2E2] hover:bg-[#EF4444] hover:text-white text-[11.5px] font-semibold transition-none whitespace-nowrap"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => setConfirmingDelete(false)}
                        className="h-7.5 px-2 rounded-[4px] bg-[#0B0F14] border border-[#293746] text-[#CBD5E1] hover:text-white text-[11.5px] font-medium transition-none whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </section>
            </div>
          </div>
        </div>
      </>,
      document.body
    );
  }

  // Render focused keyboard-friendly pop-up modals for Edit / Add Sub-task / View & Edit Captures
  let followUpModal: React.ReactPortal | React.ReactNode = null;
  if (activeModal?.kind === 'edit') {
    const isSub = Boolean(activeModal.subTaskId);
    const parentProjectName =
      projects.find((p) => p.id === editDraft.projectId)?.name || 'Parent Project';

    followUpModal = createPortal(
      <div
        className="fixed inset-0 z-[96] flex items-center justify-center bg-[#0B0F14]/75 backdrop-blur-xs p-4 no-print"
        role="dialog"
        aria-modal="true"
        aria-label={isSub ? 'Edit sub-task and notes' : 'Edit task and notes'}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setActiveModal(null);
        }}
      >
        <form
          onSubmit={(e) => void handleEditModalSubmit(e)}
          className="w-full max-w-md rounded-[4px] border border-[#293746] bg-[#111821] text-[#F0F5FA] shadow-[0_24px_60px_-14px_rgba(0,0,0,0.85)] overflow-hidden"
        >
          <div className="px-4 py-3 bg-[#151E28] border-b border-[#293746] flex items-center justify-between">
            <span className="text-[11px] font-mono font-semibold uppercase tracking-[0.14em] text-[#42D5F5]">
              {isSub ? 'EDIT SUB-TASK & NOTES' : 'EDIT TASK & NOTES'}
            </span>
            <button
              type="button"
              onClick={() => setActiveModal(null)}
              aria-label="Close edit dialog"
              className="p-1 rounded-[4px] text-[#9BB0C6] hover:text-[#F0F5FA] hover:bg-[#0B0F14]/70"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="p-4 space-y-3">
            {/* Issue Number + Title row */}
            <div className="grid grid-cols-[110px_1fr] gap-2.5">
              <div>
                <label className="block text-[10px] font-mono uppercase tracking-[0.12em] text-[#9BB0C6] mb-1">
                  Issue / #
                </label>
                <input
                  type="text"
                  value={editDraft.issueNumber}
                  maxLength={FIELD_LIMITS.TASK_ISSUE_NUMBER_MAX}
                  onChange={(e) =>
                    setEditDraft((prev) => ({ ...prev, issueNumber: e.target.value }))
                  }
                  placeholder="#970"
                  className="w-full h-9 px-2.5 rounded-[4px] bg-[#0B0F14] border border-[#293746] font-mono text-[12.5px] text-[#F0F5FA] placeholder:text-[#647B92] focus:outline-none focus:border-[#42D5F5]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase tracking-[0.12em] text-[#9BB0C6] mb-1">
                  Title
                </label>
                <input
                  type="text"
                  autoFocus
                  value={editDraft.title}
                  maxLength={FIELD_LIMITS.TASK_TITLE_MAX}
                  onChange={(e) =>
                    setEditDraft((prev) => ({ ...prev, title: e.target.value }))
                  }
                  placeholder="Task title..."
                  className="w-full h-9 px-3 rounded-[4px] bg-[#0B0F14] border border-[#293746] text-[13.5px] text-[#F0F5FA] placeholder:text-[#647B92] focus:outline-none focus:border-[#42D5F5]"
                />
              </div>
            </div>

            {/* Notes */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[10px] font-mono uppercase tracking-[0.12em] text-[#9BB0C6]">
                  Notes
                </label>
                <span className="text-[10px] font-mono text-[#647B92]">
                  Ctrl+Enter to save
                </span>
              </div>
              <textarea
                rows={3}
                value={editDraft.notes}
                maxLength={FIELD_LIMITS.TASK_NOTES_MAX}
                onChange={(e) =>
                  setEditDraft((prev) => ({ ...prev, notes: e.target.value }))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    void handleEditModalSubmit();
                  }
                }}
                placeholder="Optional note preview shown beneath title..."
                className="w-full px-3 py-2 rounded-[4px] bg-[#0B0F14] border border-[#293746] text-[12.5px] leading-relaxed text-[#F0F5FA] placeholder:text-[#647B92] focus:outline-none focus:border-[#42D5F5] resize-none"
              />
            </div>

            {/* Project + Billable row */}
            <div className="grid grid-cols-[1fr_auto] gap-2.5 items-end">
              <div>
                <label className="block text-[10px] font-mono uppercase tracking-[0.12em] text-[#9BB0C6] mb-1">
                  Project
                </label>
                {isSub ? (
                  <div className="h-9 px-2.5 rounded-[4px] bg-[#0B0F14]/60 border border-[#293746]/80 flex items-center text-[12.5px] text-[#9BB0C6] truncate">
                    {parentProjectName}
                  </div>
                ) : (
                  <select
                    aria-label="Task project"
                    value={editDraft.projectId}
                    onChange={(e) =>
                      setEditDraft((prev) => ({ ...prev, projectId: e.target.value }))
                    }
                    className="w-full h-9 px-2.5 rounded-[4px] bg-[#0B0F14] border border-[#293746] text-[12.5px] text-[#F0F5FA] focus:outline-none focus:border-[#42D5F5]"
                  >
                    {activeProjects.map((proj) => (
                      <option key={proj.id} value={proj.id} className="bg-[#111821]">
                        {proj.client ? `${proj.client} · ` : ''}
                        {proj.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <span className="block text-[10px] font-mono uppercase tracking-[0.12em] text-[#9BB0C6] mb-1">
                  Billing
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={editDraft.billable}
                  onClick={() =>
                    setEditDraft((prev) => ({ ...prev, billable: !prev.billable }))
                  }
                  className={`h-9 px-3 rounded-[4px] border font-mono text-[11.5px] font-semibold uppercase tracking-wider flex items-center gap-1.5 transition-none ${
                    editDraft.billable
                      ? 'bg-[#34D399]/14 border-[#34D399]/60 text-[#34D399]'
                      : 'bg-[#0B0F14] border-[#293746] text-[#9BB0C6]'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      editDraft.billable ? 'bg-[#34D399]' : 'bg-[#647B92]'
                    }`}
                  />
                  <span>{editDraft.billable ? 'Billable' : 'Non-Bill'}</span>
                </button>
              </div>
            </div>

            {/* Due Date row */}
            <div>
              <label className="block text-[10px] font-mono uppercase tracking-[0.12em] text-[#9BB0C6] mb-1">
                Due Date
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  aria-label="Due date"
                  value={editDraft.dueDate}
                  onChange={(e) =>
                    setEditDraft((prev) => ({ ...prev, dueDate: e.target.value }))
                  }
                  className="flex-1 h-9 px-2.5 rounded-[4px] bg-[#0B0F14] border border-[#293746] font-mono tabular-nums text-[12.5px] text-[#F0F5FA] focus:outline-none focus:border-[#42D5F5] [color-scheme:dark]"
                />
                {editDraft.dueDate && (
                  <button
                    type="button"
                    onClick={() => setEditDraft((prev) => ({ ...prev, dueDate: '' }))}
                    className="h-9 px-2.5 rounded-[4px] border border-[#293746] bg-[#151E28] text-[11.5px] font-mono text-[#9BB0C6] hover:text-[#FCA5A5] hover:border-[#EF4444]/60"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="pt-1 flex items-center justify-between gap-2 border-t border-[#293746]/80">
              <span className="text-[10.5px] font-mono text-[#647B92]">
                Enter Save · Esc Cancel
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveModal(null)}
                  className="h-8 px-3 rounded-[4px] border border-[#293746] bg-[#151E28] text-[12px] font-medium text-[#9BB0C6] hover:text-[#F0F5FA]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={modalSaving || !editDraft.title.trim()}
                  className="h-8 px-3.5 rounded-[4px] bg-[#42D5F5]/20 border border-[#42D5F5]/70 text-[#42D5F5] hover:bg-[#42D5F5] hover:text-[#0B0F14] text-[12px] font-semibold disabled:opacity-40"
                >
                  Save Changes
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>,
      document.body
    );
  } else if (activeModal?.kind === 'addSubTask') {
    followUpModal = createPortal(
      <div
        className="fixed inset-0 z-[96] flex items-center justify-center bg-[#0B0F14]/75 backdrop-blur-xs p-4 no-print"
        role="dialog"
        aria-modal="true"
        aria-label="Add sub-task"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setActiveModal(null);
        }}
      >
        <form
          onSubmit={(e) => void handleAddSubTaskSubmit(e)}
          className="w-full max-w-md rounded-[4px] border border-[#293746] bg-[#111821] text-[#F0F5FA] shadow-[0_24px_60px_-14px_rgba(0,0,0,0.85)] overflow-hidden"
        >
          <div className="px-4 py-3 bg-[#151E28] border-b border-[#293746] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="block text-[11px] font-mono font-semibold uppercase tracking-[0.14em] text-[#42D5F5]">
                ADD SUB-TASK
              </span>
              <span className="block text-[11.5px] text-[#9BB0C6] truncate mt-0.5">
                Parent: {activeModal.parentTitle}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveModal(null)}
              aria-label="Close add sub-task dialog"
              className="p-1 rounded-[4px] text-[#9BB0C6] hover:text-[#F0F5FA] hover:bg-[#0B0F14]/70 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="p-4 space-y-3">
            <div className="grid grid-cols-[100px_1fr] gap-2.5">
              <div>
                <label className="block text-[10px] font-mono uppercase tracking-[0.12em] text-[#9BB0C6] mb-1">
                  # Optional
                </label>
                <input
                  type="text"
                  value={subTaskDraftNumber}
                  maxLength={FIELD_LIMITS.TASK_ISSUE_NUMBER_MAX}
                  onChange={(e) => setSubTaskDraftNumber(e.target.value)}
                  placeholder="01.1"
                  className="w-full h-9 px-2.5 rounded-[4px] bg-[#0B0F14] border border-[#293746] font-mono text-[12.5px] text-[#F0F5FA] placeholder:text-[#647B92] focus:outline-none focus:border-[#42D5F5]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono uppercase tracking-[0.12em] text-[#9BB0C6] mb-1">
                  Sub-task Title
                </label>
                <input
                  type="text"
                  autoFocus
                  value={subTaskDraftTitle}
                  maxLength={FIELD_LIMITS.TASK_TITLE_MAX}
                  onChange={(e) => setSubTaskDraftTitle(e.target.value)}
                  placeholder="Sub-task title..."
                  className="w-full h-9 px-3 rounded-[4px] bg-[#0B0F14] border border-[#293746] text-[13.5px] text-[#F0F5FA] placeholder:text-[#647B92] focus:outline-none focus:border-[#42D5F5]"
                />
              </div>
            </div>
            <div className="pt-1 flex items-center justify-between gap-2 border-t border-[#293746]/80">
              <span className="text-[10.5px] font-mono text-[#647B92]">
                Enter Add · Esc Cancel
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveModal(null)}
                  className="h-8 px-3 rounded-[4px] border border-[#293746] bg-[#151E28] text-[12px] font-medium text-[#9BB0C6] hover:text-[#F0F5FA]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={modalSaving || !subTaskDraftTitle.trim()}
                  className="h-8 px-3.5 rounded-[4px] bg-[#42D5F5]/20 border border-[#42D5F5]/70 text-[#42D5F5] hover:bg-[#42D5F5] hover:text-[#0B0F14] text-[12px] font-semibold disabled:opacity-40"
                >
                  Add Sub-task
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>,
      document.body
    );
  } else if (activeModal?.kind === 'inspectCaptures' && modalInspectTask) {
    followUpModal = (
      <TaskCaptureInspectorModal
        task={modalInspectTask}
        subTask={modalInspectSubTask}
        onClose={() => setActiveModal(null)}
      />
    );
  }

  const toastPortal = quadToast
    ? createPortal(
        <div
          key={quadToast.id}
          role="status"
          aria-live="polite"
          className={`fixed bottom-11 right-4 z-[98] max-w-sm px-3 py-1.5 rounded-[4px] border font-mono text-[11.5px] shadow-[0_12px_30px_-8px_rgba(0,0,0,0.85)] flex items-center gap-2 pointer-events-none no-print ${
            quadToast.tone === 'warn'
              ? 'bg-[#151E28]/96 border-[#F5B942]/65 text-[#FDE68A]'
              : 'bg-[#111821]/96 border-[#42D5F5]/65 text-[#E0F7FF]'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              quadToast.tone === 'warn' ? 'bg-[#F5B942]' : 'bg-[#34D399]'
            }`}
            aria-hidden="true"
          />
          <span className="truncate">{quadToast.text}</span>
        </div>,
        document.body
      )
    : null;

  return (
    <>
      {quadMenuPortal}
      {followUpModal}
      {toastPortal}
    </>
  );
}
