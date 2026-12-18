import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  Check,
  ChevronRight,
  Clock,
  Copy,
  Crosshair,
  DollarSign,
  Eye,
  FileDown,
  FileText,
  FolderInput,
  ListPlus,
  Pause,
  Pencil,
  Play,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { getProjectTrackingLockReason } from '../lib/autoTrackerUtils';
import { deleteTaskCaptureFile } from '../lib/captureService';
import {
  FIELD_LIMITS,
  type CaptureSlot,
  type InspectableEntity,
  type Task,
  type TaskStatus,
  type TaskSubItem,
} from '../types/models';
import { TaskCaptureInspectorModal } from './TaskCaptureControls';

export const EXPAND_SUBTASKS_EVENT = 'cadence:expand-task-subtasks';

export interface TaskQuadMenuRequest {
  x: number;
  y: number;
  taskId: string;
  subTaskId?: string;
}

export interface TaskQuadManualLogPayload {
  projectId: string;
  taskId: string;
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
  onInspectItem: (item: InspectableEntity) => void;
  onLaunchCapture: (payload: { task: Task; subTask?: TaskSubItem; slot: CaptureSlot }) => void;
  onOpenManualLog: (payload: TaskQuadManualLogPayload) => void;
  onExportChangeSheet: (payload: TaskQuadChangeSheetPayload) => void;
}

const VIEWPORT_PADDING = 10;
const ESTIMATED_MENU_WIDTH = 472;
const ESTIMATED_MENU_HEIGHT = 342;

const QUICK_STATUS_OPTIONS: ReadonlyArray<{
  status: TaskStatus;
  label: string;
  activeClass: string;
  dotClass: string;
}> = [
  {
    status: 'todo',
    label: 'To Do',
    activeClass: 'bg-[#293746]/80 border-[#9BB0C6]/70 text-[#F0F5FA]',
    dotClass: 'bg-[#9BB0C6]',
  },
  {
    status: 'in_progress',
    label: 'In Progress',
    activeClass: 'bg-[#42D5F5]/16 border-[#42D5F5]/75 text-[#42D5F5]',
    dotClass: 'bg-[#42D5F5]',
  },
  {
    status: 'review',
    label: 'In Review',
    activeClass: 'bg-[#F5B942]/16 border-[#F5B942]/75 text-[#F5B942]',
    dotClass: 'bg-[#F5B942]',
  },
  {
    status: 'done',
    label: 'Done',
    activeClass: 'bg-[#34D399]/16 border-[#34D399]/75 text-[#34D399]',
    dotClass: 'bg-[#34D399]',
  },
];

function computeClampedPosition(
  anchorX: number,
  anchorY: number,
  width: number,
  height: number
): { left: number; top: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const maxLeft = Math.max(VIEWPORT_PADDING, vw - width - VIEWPORT_PADDING);
  const maxTop = Math.max(VIEWPORT_PADDING, vh - height - VIEWPORT_PADDING);
  const left = Math.min(Math.max(VIEWPORT_PADDING, Math.round(anchorX - width / 2)), maxLeft);
  const top = Math.min(Math.max(VIEWPORT_PADDING, Math.round(anchorY - height / 2)), maxTop);
  return { left, top };
}

function computeDimBounds(): { left: number; right: number; top: number; bottom: number } {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { left: 0, right: 0, top: 0, bottom: 0 };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = 0;
  let right = 0;
  let top = 0;
  let bottom = 0;

  const leftAside = document.querySelector<HTMLElement>('[data-cadence-sidebar="left"]');
  if (leftAside) {
    const r = leftAside.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.left <= 4) {
      left = Math.max(0, Math.round(r.right));
    }
  }

  const rightAside = document.querySelector<HTMLElement>('[data-cadence-sidebar="right"]');
  if (rightAside) {
    const r = rightAside.getBoundingClientRect();
    // Exclude right sidebar only when docked on the right edge (desktop layout), not when stacked underneath on narrow screens
    if (r.width > 0 && r.height > 0 && r.left > vw * 0.45 && r.top < vh * 0.5) {
      right = Math.max(0, Math.round(vw - r.left));
    }
  }

  const headerEl = document.querySelector<HTMLElement>('[data-cadence-chrome="header"]');
  if (headerEl) {
    const r = headerEl.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh * 0.25) {
      top = Math.max(0, Math.round(r.bottom));
    }
  }

  const footerEl = document.querySelector<HTMLElement>('[data-cadence-chrome="footer"]');
  if (footerEl) {
    const r = footerEl.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && r.top < vh && r.bottom >= vh - 4) {
      bottom = Math.max(0, Math.round(vh - r.top));
    }
  }

  return { left, right, top, bottom };
}

type ActiveModalState =
  | { kind: 'rename'; taskId: string; subTaskId?: string; initialTitle: string }
  | { kind: 'addSubTask'; taskId: string; parentTitle: string }
  | { kind: 'inspectCaptures'; taskId: string; subTaskId?: string }
  | null;

export function TaskQuadMenu({
  request,
  onClose,
  onInspectItem,
  onLaunchCapture,
  onOpenManualLog,
  onExportChangeSheet,
}: TaskQuadMenuProps) {
  const {
    settings,
    clients,
    projects,
    tasks,
    activeTimer,
    startTimer,
    pauseTimer,
    resumeTimer,
    createTask,
    updateTask,
    updateTaskTitle,
    updateTaskBillable,
    setTaskStatus,
    deleteTask,
    addSubTask,
    updateSubTask,
    updateSubTaskTitle,
    setSubTaskStatus,
    deleteSubTask,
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
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  // Follow-up inline modals (persisted independently after the Quad Menu itself closes)
  const [activeModal, setActiveModal] = useState<ActiveModalState>(null);
  const [modalInputValue, setModalInputValue] = useState('');
  const [modalSaving, setModalSaving] = useState(false);

  // Reset transient submenu state whenever a new Quad Menu opens
  useEffect(() => {
    if (!request) return;
    setMovePickerOpen(false);
    setProjectSearch('');
    setConfirmingDelete(false);
    setBusyAction(false);
    setDimBounds(computeDimBounds());
    setPos(computeClampedPosition(request.x, request.y, ESTIMATED_MENU_WIDTH, ESTIMATED_MENU_HEIGHT));
  }, [request]);

  // Measure actual rendered Quad Menu box and clamp precisely inside the viewport
  useLayoutEffect(() => {
    if (!request || !menuRef.current) return;
    const recalc = () => {
      setDimBounds(computeDimBounds());
      if (!menuRef.current) return;
      const rect = menuRef.current.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setPos(computeClampedPosition(request.x, request.y, rect.width, rect.height));
      }
    };
    recalc();
    window.addEventListener('resize', recalc);
    return () => window.removeEventListener('resize', recalc);
  }, [request, movePickerOpen, confirmingDelete]);

  // Escape closes submenu/delete confirmation first, then the Quad Menu itself
  useEffect(() => {
    if (!request) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (movePickerOpen) {
          setMovePickerOpen(false);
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
  }, [request, movePickerOpen, confirmingDelete, onClose]);

  const liveTask = useMemo(
    () => (request ? tasks.find((t) => t.id === request.taskId) || null : null),
    [request, tasks]
  );

  const liveSubTask = useMemo(() => {
    if (!liveTask || !request?.subTaskId) return undefined;
    return (liveTask.subTasks ?? []).find((s) => s.id === request.subTaskId);
  }, [liveTask, request?.subTaskId]);

  // Close automatically if the target task/sub-task disappears
  useEffect(() => {
    if (request && (!liveTask || (request.subTaskId && !liveSubTask))) {
      onClose();
    }
  }, [request, liveTask, liveSubTask, onClose]);

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects]
  );

  const filteredMoveProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    if (!q) return activeProjects;
    return activeProjects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.client || '').toLowerCase().includes(q)
    );
  }, [activeProjects, projectSearch]);

  const handleRenameSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!activeModal || activeModal.kind !== 'rename') return;
      const trimmed = modalInputValue.trim();
      if (!trimmed) return;
      setModalSaving(true);
      try {
        if (activeModal.subTaskId) {
          await updateSubTaskTitle(activeModal.taskId, activeModal.subTaskId, trimmed);
        } else {
          await updateTaskTitle(activeModal.taskId, trimmed);
        }
        setActiveModal(null);
      } finally {
        setModalSaving(false);
      }
    },
    [activeModal, modalInputValue, updateSubTaskTitle, updateTaskTitle]
  );

  const handleAddSubTaskSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!activeModal || activeModal.kind !== 'addSubTask') return;
      const trimmed = modalInputValue.trim();
      if (!trimmed) return;
      setModalSaving(true);
      try {
        await addSubTask(activeModal.taskId, trimmed);
        window.dispatchEvent(
          new CustomEvent(EXPAND_SUBTASKS_EVENT, { detail: { taskId: activeModal.taskId } })
        );
        setActiveModal(null);
      } finally {
        setModalSaving(false);
      }
    },
    [activeModal, modalInputValue, addSubTask]
  );

  // Follow-up modal Escape handler (for rename & addSubTask modals)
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

  // Render the Quad Menu if open
  let quadMenuPortal: React.ReactPortal | null = null;
  if (request && liveTask) {
    const isSubTask = Boolean(liveSubTask);
    const targetTitle = liveSubTask ? liveSubTask.title : liveTask.title;
    const targetBillable = liveSubTask
      ? (liveSubTask.billable ?? liveTask.billable) !== false
      : liveTask.billable !== false;
    const targetStatus: TaskStatus = liveSubTask
      ? (liveSubTask.status ?? (liveSubTask.completed ? 'done' : 'todo'))
      : liveTask.status;
    const hasBefore = Boolean(liveSubTask ? liveSubTask.beforeImagePath : liveTask.beforeImagePath);
    const hasAfter = Boolean(liveSubTask ? liveSubTask.afterImagePath : liveTask.afterImagePath);
    const hasAnyCapture = hasBefore || hasAfter;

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
      setBusyAction(true);
      try {
        if (liveSubTask) {
          await updateSubTask(liveTask.id, liveSubTask.id, { billable: !targetBillable });
        } else {
          await updateTaskBillable(liveTask.id, !targetBillable);
        }
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleMoveToProject = async (targetProjectId: string) => {
      if (isSubTask || targetProjectId === liveTask.projectId || busyAction) {
        onClose();
        return;
      }
      setBusyAction(true);
      try {
        await updateTask(
          liveTask.id,
          {
            projectId: targetProjectId,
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
        onClose();
      } finally {
        setBusyAction(false);
      }
    };

    const handleQuickStatus = async (nextStatus: TaskStatus) => {
      if (busyAction) return;
      setBusyAction(true);
      try {
        if (liveSubTask) {
          await setSubTaskStatus(liveTask.id, liveSubTask.id, nextStatus);
        } else {
          await setTaskStatus(liveTask.id, nextStatus);
        }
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
          const createdId = await addSubTask(liveTask.id, copyTitle);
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

    const actionRowClass =
      'w-full h-7 px-2 flex items-center justify-between gap-2 rounded-[4px] border border-transparent text-[12px] font-medium text-[#D8E3EE] hover:bg-[#151E28] hover:text-[#F0F5FA] hover:border-[#42D5F5]/40 transition-none text-left whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none';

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
          className="fixed z-[93] pointer-events-none bg-[#0B0F14]/28 dark:bg-[#0B0F14]/38 backdrop-blur-[1px] no-print"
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

        {/* 3ds Max 4-Quadrant CAD Context Menu */}
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Quad menu for ${targetTitle}`}
          style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-[95] select-none no-print max-w-[calc(100vw-20px)]"
        >
          <div className="relative grid grid-cols-2 gap-[6px]">
            {/* Precision CAD Crosshair Hairlines through the 6px center gap */}
            <div
              className="pointer-events-none absolute left-2 right-2 top-1/2 -translate-y-1/2 h-px bg-gradient-to-r from-transparent via-[#42D5F5]/50 to-transparent z-10"
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute top-2 bottom-2 left-1/2 -translate-x-1/2 w-px bg-gradient-to-b from-transparent via-[#42D5F5]/50 to-transparent z-10"
              aria-hidden="true"
            />

            {/* Center Crosshair Hub showing Task Tag & Snippet */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-20 flex items-center gap-1.5 h-[22px] max-w-[238px] px-2 rounded-[4px] bg-[#0B0F14]/96 border border-[#42D5F5]/65 shadow-[0_0_18px_rgba(66,213,245,0.28),0_4px_14px_rgba(0,0,0,0.85)]"
            >
              <Crosshair
                className={`w-3 h-3 shrink-0 ${isSubTask ? 'text-[#F5B942]' : 'text-[#42D5F5]'}`}
              />
              <span
                className={`text-[9.5px] font-mono font-bold uppercase tracking-[0.12em] shrink-0 ${
                  isSubTask ? 'text-[#F5B942]' : 'text-[#42D5F5]'
                }`}
              >
                {isSubTask ? 'SUB' : 'TASK'}
              </span>
              <span className="text-[#293746] text-[10px]">|</span>
              <span className="text-[11px] font-mono text-[#F0F5FA] truncate">
                {targetTitle}
              </span>
            </div>

            {/* ================================================================
                TOP-LEFT QUADRANT — TASK EDIT
               ================================================================ */}
            <section
              aria-label="Task Edit"
              className="group/quad relative w-[232px] max-w-[46vw] rounded-[4px] bg-[#111821]/95 backdrop-blur-md border border-[#293746] hover:border-[#42D5F5]/65 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col overflow-visible"
            >
              {/* Subtle cyan corner tick (top-left) */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -top-px -left-px w-2 h-2 border-t-2 border-l-2 border-[#42D5F5]/60 group-hover/quad:border-[#42D5F5] rounded-tl-[4px]"
              />
              <header className="px-2.5 py-1.5 bg-[#151E28] border-b border-[#293746] flex items-center justify-between gap-2 rounded-t-[3px]">
                <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#9BB0C6] group-hover/quad:text-[#42D5F5]">
                  TASK EDIT
                </span>
                <span className="text-[9.5px] font-mono text-[#647B92]">Q1</span>
              </header>

              <div className="p-1.5 pb-3.5 space-y-0.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setModalInputValue(targetTitle);
                    setActiveModal({
                      kind: 'rename',
                      taskId: liveTask.id,
                      subTaskId: liveSubTask?.id,
                      initialTitle: targetTitle,
                    });
                    onClose();
                  }}
                  className={actionRowClass}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Pencil className="w-3.5 h-3.5 text-[#9BB0C6] shrink-0" />
                    <span className="truncate">Rename Task</span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onInspectItem(
                      liveSubTask
                        ? { kind: 'subTask', id: liveSubTask.id, taskId: liveTask.id }
                        : { kind: 'task', id: liveTask.id }
                    );
                    onClose();
                  }}
                  className={actionRowClass}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <FileText className="w-3.5 h-3.5 text-[#9BB0C6] shrink-0" />
                    <span className="truncate">Edit Details &amp; Notes</span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  disabled={busyAction}
                  onClick={() => void handleToggleBillable()}
                  className={actionRowClass}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <DollarSign
                      className={`w-3.5 h-3.5 shrink-0 ${
                        targetBillable ? 'text-[#34D399]' : 'text-[#9BB0C6]'
                      }`}
                    />
                    <span className="truncate">
                      {targetBillable ? 'Set Non-Billable' : 'Set Billable'}
                    </span>
                  </span>
                  <span
                    className={`text-[9.5px] font-mono uppercase px-1 py-0.2 rounded-[2px] border shrink-0 ${
                      targetBillable
                        ? 'text-[#34D399] border-[#34D399]/40 bg-[#34D399]/10'
                        : 'text-[#9BB0C6] border-[#293746] bg-[#0B0F14]/60'
                    }`}
                  >
                    {targetBillable ? 'BILL' : 'NON'}
                  </span>
                </button>

                <div>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={isSubTask || activeProjects.length === 0}
                    title={
                      isSubTask
                        ? 'Sub-tasks belong to their parent task project'
                        : 'Move this task to another project'
                    }
                    aria-expanded={movePickerOpen}
                    onClick={() => setMovePickerOpen((open) => !open)}
                    className={`${actionRowClass} ${
                      movePickerOpen
                        ? 'bg-[#151E28] border-[#42D5F5]/55 text-[#42D5F5]'
                        : ''
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <FolderInput className="w-3.5 h-3.5 text-[#9BB0C6] shrink-0" />
                      <span className="truncate">Move to Project...</span>
                    </span>
                    <ChevronRight
                      className={`w-3.5 h-3.5 text-[#9BB0C6] shrink-0 transition-transform ${
                        movePickerOpen ? 'rotate-90 text-[#42D5F5]' : ''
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
                          placeholder="Filter projects..."
                          autoFocus
                          className="w-full h-6 px-2 rounded-[3px] bg-[#111821] border border-[#293746] text-[11px] text-[#F0F5FA] placeholder:text-[#647B92] focus:outline-none focus:border-[#42D5F5]"
                        />
                      )}
                      <div className="max-h-32 overflow-y-auto cadence-thin-scroll space-y-0.5">
                        {filteredMoveProjects.length === 0 ? (
                          <p className="px-2 py-1 text-[11px] text-[#647B92]">No matching projects</p>
                        ) : (
                          filteredMoveProjects.map((proj) => {
                            const isCurrent = proj.id === liveTask.projectId;
                            return (
                              <button
                                key={proj.id}
                                type="button"
                                onClick={() => void handleMoveToProject(proj.id)}
                                className={`w-full h-6.5 px-1.5 rounded-[3px] flex items-center justify-between gap-1.5 text-[11.5px] text-left transition-none ${
                                  isCurrent
                                    ? 'bg-[#42D5F5]/14 text-[#42D5F5]'
                                    : 'text-[#D8E3EE] hover:bg-[#151E28] hover:text-[#F0F5FA]'
                                }`}
                              >
                                <span className="flex items-center gap-1.5 min-w-0">
                                  <span
                                    className="w-2 h-2 rounded-[2px] shrink-0"
                                    style={{ backgroundColor: proj.color }}
                                    aria-hidden="true"
                                  />
                                  <span className="truncate">
                                    {proj.client ? `${proj.client} · ` : ''}
                                    {proj.name}
                                  </span>
                                </span>
                                {isCurrent && <Check className="w-3 h-3 shrink-0 text-[#42D5F5]" />}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* ================================================================
                TOP-RIGHT QUADRANT — TIMER & STATUS
               ================================================================ */}
            <section
              aria-label="Timer and Status"
              className="group/quad relative w-[232px] max-w-[46vw] rounded-[4px] bg-[#111821]/95 backdrop-blur-md border border-[#293746] hover:border-[#42D5F5]/65 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
            >
              {/* Subtle cyan corner tick (top-right) */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -top-px -right-px w-2 h-2 border-t-2 border-r-2 border-[#42D5F5]/60 group-hover/quad:border-[#42D5F5] rounded-tr-[4px]"
              />
              <header className="px-2.5 py-1.5 bg-[#151E28] border-b border-[#293746] flex items-center justify-between gap-2 rounded-t-[3px]">
                <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#9BB0C6] group-hover/quad:text-[#42D5F5]">
                  TIMER &amp; STATUS
                </span>
                <span className="text-[9.5px] font-mono text-[#647B92]">Q2</span>
              </header>

              <div className="p-1.5 pb-3.5 space-y-1.5 flex-1 flex flex-col justify-between">
                <div className="space-y-0.5">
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
                        ? 'bg-[#F5B942]/15 border-[#F5B942]/65 text-[#F5B942] hover:bg-[#F5B942]/24'
                        : 'bg-[#42D5F5]/14 border-[#42D5F5]/55 text-[#42D5F5] hover:bg-[#42D5F5]/24 hover:border-[#42D5F5]'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {isRunningTarget ? (
                        <Pause className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Play className="w-3.5 h-3.5 shrink-0" />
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

                  {!isSubTask ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setModalInputValue('');
                        setActiveModal({
                          kind: 'addSubTask',
                          taskId: liveTask.id,
                          parentTitle: liveTask.title,
                        });
                        onClose();
                      }}
                      className={actionRowClass}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <ListPlus className="w-3.5 h-3.5 text-[#9BB0C6] shrink-0" />
                        <span className="truncate">Add Sub-task</span>
                      </span>
                    </button>
                  ) : (
                    <div
                      title="Only 1 level of sub-tasks is supported"
                      className="w-full h-7 px-2 flex items-center justify-between gap-2 rounded-[4px] text-[11.5px] text-[#647B92] opacity-55 cursor-not-allowed"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <ListPlus className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Add Sub-task</span>
                      </span>
                      <span className="text-[9px] font-mono uppercase">1-LVL</span>
                    </div>
                  )}
                </div>

                {/* Quick Status Strip */}
                <div className="pt-1 border-t border-[#293746]/80">
                  <div className="grid grid-cols-2 gap-1">
                    {QUICK_STATUS_OPTIONS.map((opt) => {
                      const isCurrent = targetStatus === opt.status;
                      return (
                        <button
                          key={opt.status}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isCurrent}
                          disabled={busyAction}
                          onClick={() => void handleQuickStatus(opt.status)}
                          className={`h-6.5 px-1.5 rounded-[4px] border text-[11px] font-medium flex items-center gap-1.5 transition-none whitespace-nowrap ${
                            isCurrent
                              ? opt.activeClass
                              : 'bg-[#0B0F14]/70 border-[#293746] text-[#9BB0C6] hover:bg-[#151E28] hover:text-[#F0F5FA] hover:border-[#42D5F5]/45'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${opt.dotClass}`}
                            aria-hidden="true"
                          />
                          <span className="truncate">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            {/* ================================================================
                BOTTOM-LEFT QUADRANT — CAPTURE & QA
               ================================================================ */}
            <section
              aria-label="Capture and QA"
              className="group/quad relative w-[232px] max-w-[46vw] rounded-[4px] bg-[#111821]/95 backdrop-blur-md border border-[#293746] hover:border-[#42D5F5]/65 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
            >
              {/* Subtle cyan corner tick (bottom-left) */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-px -left-px w-2 h-2 border-b-2 border-l-2 border-[#42D5F5]/60 group-hover/quad:border-[#42D5F5] rounded-bl-[4px]"
              />
              <div className="p-1.5 pt-3.5 space-y-0.5 flex-1">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onLaunchCapture({ task: liveTask, subTask: liveSubTask, slot: 'before' });
                    onClose();
                  }}
                  className={actionRowClass}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Camera className="w-3.5 h-3.5 text-[#F5B942] shrink-0" />
                    <span className="truncate">Capture Before</span>
                  </span>
                  {hasBefore && (
                    <span
                      className="text-[9.5px] font-mono uppercase px-1 rounded-[2px] bg-[#F5B942]/15 text-[#F5B942] border border-[#F5B942]/40 shrink-0"
                      title="Before capture exists — click to recapture"
                    >
                      SET
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onLaunchCapture({ task: liveTask, subTask: liveSubTask, slot: 'after' });
                    onClose();
                  }}
                  className={actionRowClass}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Camera className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                    <span className="truncate">Capture After</span>
                  </span>
                  {hasAfter && (
                    <span
                      className="text-[9.5px] font-mono uppercase px-1 rounded-[2px] bg-[#34D399]/15 text-[#34D399] border border-[#34D399]/40 shrink-0"
                      title="After capture exists — click to recapture"
                    >
                      SET
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  role="menuitem"
                  disabled={!hasAnyCapture}
                  title={
                    hasAnyCapture
                      ? 'Open full-resolution Before & After capture inspector'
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
                  className={actionRowClass}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Eye
                      className={`w-3.5 h-3.5 shrink-0 ${
                        hasAnyCapture ? 'text-[#42D5F5]' : 'text-[#647B92]'
                      }`}
                    />
                    <span className="truncate">Inspect Captures</span>
                  </span>
                  {hasAnyCapture && (
                    <span className="text-[9.5px] font-mono tabular-nums text-[#42D5F5] shrink-0">
                      {(hasBefore ? 1 : 0) + (hasAfter ? 1 : 0)}/2
                    </span>
                  )}
                </button>
              </div>

              <footer className="px-2.5 py-1.5 bg-[#151E28] border-t border-[#293746] flex items-center justify-between gap-2 rounded-b-[3px]">
                <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#9BB0C6] group-hover/quad:text-[#42D5F5]">
                  CAPTURE &amp; QA
                </span>
                <span className="text-[9.5px] font-mono text-[#647B92]">Q3</span>
              </footer>
            </section>

            {/* ================================================================
                BOTTOM-RIGHT QUADRANT — EXPORT & ACTIONS
               ================================================================ */}
            <section
              aria-label="Export and Actions"
              className="group/quad relative w-[232px] max-w-[46vw] rounded-[4px] bg-[#111821]/95 backdrop-blur-md border border-[#293746] hover:border-[#42D5F5]/65 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.85)] flex flex-col"
            >
              {/* Subtle cyan corner tick (bottom-right) */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-px -right-px w-2 h-2 border-b-2 border-r-2 border-[#42D5F5]/60 group-hover/quad:border-[#42D5F5] rounded-br-[4px]"
              />
              <div className="p-1.5 pt-3.5 space-y-0.5 flex-1">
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
                  className={actionRowClass}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <FileDown className="w-3.5 h-3.5 text-[#42D5F5] shrink-0" />
                    <span className="truncate">Export Change Sheet PDF</span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onOpenManualLog({
                      projectId: liveTask.projectId,
                      taskId: liveTask.id,
                      description: liveSubTask
                        ? `${liveTask.title} › ${liveSubTask.title}`
                        : liveTask.title,
                      billable: targetBillable,
                    });
                    onClose();
                  }}
                  className={actionRowClass}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Clock className="w-3.5 h-3.5 text-[#9BB0C6] shrink-0" />
                    <span className="truncate">Manual Time Log</span>
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  disabled={busyAction}
                  onClick={() => void handleDuplicate()}
                  className={actionRowClass}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Copy className="w-3.5 h-3.5 text-[#9BB0C6] shrink-0" />
                    <span className="truncate">
                      {isSubTask ? 'Duplicate Sub-task' : 'Duplicate Task'}
                    </span>
                  </span>
                </button>

                {!confirmingDelete ? (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={busyAction}
                    onClick={() => setConfirmingDelete(true)}
                    className="w-full h-7 px-2 flex items-center justify-between gap-2 rounded-[4px] border border-transparent text-[12px] font-medium text-[#9BB0C6] hover:bg-[#EF4444]/14 hover:text-[#EF4444] hover:border-[#EF4444]/45 transition-none text-left whitespace-nowrap disabled:opacity-40"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">
                        {isSubTask ? 'Delete Sub-task' : 'Delete Task'}
                      </span>
                    </span>
                  </button>
                ) : (
                  <div className="flex items-center gap-1 pt-0.5">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleConfirmDelete()}
                      className="flex-1 h-7 px-2 rounded-[4px] bg-[#EF4444]/20 border border-[#EF4444]/70 text-[#FCA5A5] hover:bg-[#EF4444] hover:text-white text-[11.5px] font-semibold transition-none whitespace-nowrap"
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => setConfirmingDelete(false)}
                      className="h-7 px-2 rounded-[4px] bg-[#0B0F14] border border-[#293746] text-[#9BB0C6] hover:text-[#F0F5FA] text-[11.5px] font-medium transition-none whitespace-nowrap"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              <footer className="px-2.5 py-1.5 bg-[#151E28] border-t border-[#293746] flex items-center justify-between gap-2 rounded-b-[3px]">
                <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.13em] text-[#9BB0C6] group-hover/quad:text-[#42D5F5]">
                  EXPORT &amp; ACTIONS
                </span>
                <span className="text-[9.5px] font-mono text-[#647B92]">Q4</span>
              </footer>
            </section>
          </div>
        </div>
      </>,
      document.body
    );
  }

  // Render inline CAD modals for Rename / Add Sub-task / Inspect Captures
  let followUpModal: React.ReactPortal | React.ReactNode = null;
  if (activeModal?.kind === 'rename') {
    followUpModal = createPortal(
      <div
        className="fixed inset-0 z-[96] flex items-center justify-center bg-[#0B0F14]/75 backdrop-blur-xs p-4 no-print"
        role="dialog"
        aria-modal="true"
        aria-label="Rename task"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setActiveModal(null);
        }}
      >
        <form
          onSubmit={(e) => void handleRenameSubmit(e)}
          className="w-full max-w-md rounded-[4px] border border-[#293746] bg-[#111821] text-[#F0F5FA] shadow-[0_24px_60px_-14px_rgba(0,0,0,0.85)] overflow-hidden"
        >
          <div className="px-4 py-3 bg-[#151E28] border-b border-[#293746] flex items-center justify-between">
            <span className="text-[11px] font-mono font-semibold uppercase tracking-[0.14em] text-[#42D5F5]">
              {activeModal.subTaskId ? 'RENAME SUB-TASK' : 'RENAME TASK'}
            </span>
            <button
              type="button"
              onClick={() => setActiveModal(null)}
              aria-label="Close rename dialog"
              className="p-1 rounded-[4px] text-[#9BB0C6] hover:text-[#F0F5FA] hover:bg-[#0B0F14]/70"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="p-4 space-y-3">
            <input
              type="text"
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              value={modalInputValue}
              maxLength={FIELD_LIMITS.TASK_TITLE_MAX}
              onChange={(e) => setModalInputValue(e.target.value)}
              placeholder="Enter task title..."
              className="w-full h-9 px-3 rounded-[4px] bg-[#0B0F14] border border-[#293746] text-[13.5px] text-[#F0F5FA] placeholder:text-[#647B92] focus:outline-none focus:border-[#42D5F5]"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="h-8 px-3 rounded-[4px] border border-[#293746] bg-[#151E28] text-[12px] font-medium text-[#9BB0C6] hover:text-[#F0F5FA]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={modalSaving || !modalInputValue.trim()}
                className="h-8 px-3.5 rounded-[4px] bg-[#42D5F5]/20 border border-[#42D5F5]/70 text-[#42D5F5] hover:bg-[#42D5F5] hover:text-[#0B0F14] text-[12px] font-semibold disabled:opacity-40"
              >
                Save Name
              </button>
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
            <input
              type="text"
              autoFocus
              value={modalInputValue}
              maxLength={FIELD_LIMITS.TASK_TITLE_MAX}
              onChange={(e) => setModalInputValue(e.target.value)}
              placeholder="Sub-task title..."
              className="w-full h-9 px-3 rounded-[4px] bg-[#0B0F14] border border-[#293746] text-[13.5px] text-[#F0F5FA] placeholder:text-[#647B92] focus:outline-none focus:border-[#42D5F5]"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="h-8 px-3 rounded-[4px] border border-[#293746] bg-[#151E28] text-[12px] font-medium text-[#9BB0C6] hover:text-[#F0F5FA]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={modalSaving || !modalInputValue.trim()}
                className="h-8 px-3.5 rounded-[4px] bg-[#42D5F5]/20 border border-[#42D5F5]/70 text-[#42D5F5] hover:bg-[#42D5F5] hover:text-[#0B0F14] text-[12px] font-semibold disabled:opacity-40"
              >
                Add Sub-task
              </button>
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

  return (
    <>
      {quadMenuPortal}
      {followUpModal}
    </>
  );
}
