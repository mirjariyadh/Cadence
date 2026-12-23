import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  FolderKanban,
  Layers,
  Pencil,
  Plus,
  Receipt,
  Tag,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatMatchKeywords, parseMatchKeywords } from '../lib/autoTrackerUtils';
import { deleteTaskCaptureFile } from '../lib/captureService';
import {
  ALL_BDT_BANKS,
  ALL_BDT_CATEGORIES,
  createFinanceId,
  deleteBdtTransaction,
  FINANCE_DATA_UPDATED_EVENT,
  formatBdt,
  getStoredBdtTransactions,
  toggleBdtTransactionArchived,
  updateBdtTransaction,
  type BdtBankName,
  type BdtTransaction,
  type BdtTransactionSplit,
  type BdtTransactionType,
} from '../lib/financeService';
import {
  formatDecimalHours,
  formatHoursMinutes,
  formatShortDate,
  formatTimeRange,
  toDateKey,
} from '../lib/formatters';
import {
  CLIENT_TIME_ZONE_OPTIONS,
  getClientLocalTimeInfo,
  stepTimeZoneByHours,
} from '../lib/productivityUtils';
import {
  FIELD_LIMITS,
  PROJECT_PALETTE,
  SYSTEM_MISC_PROJECT_ID,
  WORK_TYPE_META,
  type BillingType,
  type InspectableEntity,
  type TaskPriority,
  type TaskStatus,
  type WorkType,
} from '../types/models';
import { TaskCaptureControls } from './TaskCaptureControls';

interface ItemDetailsModalProps {
  item: InspectableEntity | null;
  onClose: () => void;
  onAfterDelete?: (item: InspectableEntity) => void;
}

function formatTimestamp(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function toLocalTimeInput(iso?: string): string {
  if (!iso) return '09:00';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '09:00';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function ItemDetailsModal({ item, onClose, onAfterDelete }: ItemDetailsModalProps) {
  const {
    settings,
    clients,
    projects,
    tasks,
    timeEntries,
    updateClient,
    toggleClientArchived,
    deleteClient,
    updateProject,
    toggleProjectStatus,
    toggleProjectCompleted,
    deleteProject,
    updateTask,
    toggleTaskArchived,
    deleteTask,
    updateSubTask,
    deleteSubTask,
    createManualEntry,
    updateEntry,
    toggleEntryArchived,
    deleteEntry,
  } = useWorkspace();

  const [bdtTransactions, setBdtTransactions] = useState<BdtTransaction[]>(() =>
    getStoredBdtTransactions()
  );
  const [isEditing, setIsEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Keep finance list synced if modal is open
  useEffect(() => {
    const refresh = () => setBdtTransactions(getStoredBdtTransactions());
    refresh();
    window.addEventListener(FINANCE_DATA_UPDATED_EVENT, refresh);
    return () => window.removeEventListener(FINANCE_DATA_UPDATED_EVENT, refresh);
  }, [item]);

  // Reset modal mode whenever inspected item changes
  useEffect(() => {
    setIsEditing(false);
    setConfirmingDelete(false);
    setErrorMsg('');
    setSaving(false);
  }, [item?.kind, item?.id]);

  // Close on Escape
  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onClose]);

  const resolvedClient = useMemo(
    () => (item?.kind === 'client' ? clients.find((c) => c.id === item.id) || null : null),
    [item, clients]
  );
  const resolvedProject = useMemo(
    () => (item?.kind === 'project' ? projects.find((p) => p.id === item.id) || null : null),
    [item, projects]
  );
  const resolvedTask = useMemo(
    () => (item?.kind === 'task' ? tasks.find((t) => t.id === item.id) || null : null),
    [item, tasks]
  );
  const resolvedSubTaskParent = useMemo(
    () => (item?.kind === 'subTask' ? tasks.find((t) => t.id === item.taskId) || null : null),
    [item, tasks]
  );
  const resolvedSubTask = useMemo(
    () =>
      item?.kind === 'subTask' && resolvedSubTaskParent
        ? (resolvedSubTaskParent.subTasks ?? []).find((s) => s.id === item.id) || null
        : null,
    [item, resolvedSubTaskParent]
  );
  const resolvedEntry = useMemo(
    () => (item?.kind === 'timeEntry' ? timeEntries.find((e) => e.id === item.id) || null : null),
    [item, timeEntries]
  );
  const resolvedTx = useMemo(
    () =>
      item?.kind === 'financeEntry'
        ? bdtTransactions.find((tx) => tx.id === item.id) || null
        : null,
    [item, bdtTransactions]
  );

  // --- Edit form states ---
  // Client
  const [clientName, setClientName] = useState('');
  const [clientTz, setClientTz] = useState('');
  const [clientCap, setClientCap] = useState('');
  const [clientContextNote, setClientContextNote] = useState('');

  // Project
  const [projName, setProjName] = useState('');
  const [projClientId, setProjClientId] = useState('');
  const [projClientName, setProjClientName] = useState('');
  const [projColor, setProjColor] = useState<string>(PROJECT_PALETTE[0]);
  const [projBillingType, setProjBillingType] = useState<BillingType>('hourly');
  const [projRate, setProjRate] = useState('0');
  const [projFixed, setProjFixed] = useState('0');
  const [projBudget, setProjBudget] = useState('0');
  const [projWeeklyCap, setProjWeeklyCap] = useState('');
  const [projDeadline, setProjDeadline] = useState('');
  const [projPriority, setProjPriority] = useState<TaskPriority>('medium');
  const [projCompleted, setProjCompleted] = useState(false);
  const [projKeywords, setProjKeywords] = useState('');

  // Task
  const [taskTitle, setTaskTitle] = useState('');
  const [taskProjectId, setTaskProjectId] = useState('');
  const [taskNotes, setTaskNotes] = useState('');
  const [taskStatus, setTaskStatus] = useState<TaskStatus>('todo');
  const [taskPriority, setTaskPriority] = useState<TaskPriority>('medium');
  const [taskEstMin, setTaskEstMin] = useState('0');
  const [taskBillable, setTaskBillable] = useState(true);
  const [taskDueDate, setTaskDueDate] = useState('');
  // Manual time log inside Task edit
  const [taskLogHours, setTaskLogHours] = useState('');
  const [taskLogMinutes, setTaskLogMinutes] = useState('');
  const [taskLogDateKey, setTaskLogDateKey] = useState(() => toDateKey(new Date()));
  const [taskLogStartClock, setTaskLogStartClock] = useState(() =>
    toLocalTimeInput(new Date().toISOString())
  );
  const [taskLogWorkType, setTaskLogWorkType] = useState<WorkType>('deep_work');
  const [taskLogNote, setTaskLogNote] = useState('');
  const [taskLogFeedback, setTaskLogFeedback] = useState('');
  const [addingTaskLog, setAddingTaskLog] = useState(false);
  // Inline editing an existing logged entry on this task
  const [editingTaskEntryId, setEditingTaskEntryId] = useState<string | null>(null);
  const [editTaskEntryHours, setEditTaskEntryHours] = useState('0');
  const [editTaskEntryMinutes, setEditTaskEntryMinutes] = useState('0');
  const [editTaskEntryDateKey, setEditTaskEntryDateKey] = useState('');
  const [editTaskEntryStartClock, setEditTaskEntryStartClock] = useState('09:00');
  const [editTaskEntryWorkType, setEditTaskEntryWorkType] = useState<WorkType>('deep_work');
  const [editTaskEntryNote, setEditTaskEntryNote] = useState('');
  const [savingTaskEntryEdit, setSavingTaskEntryEdit] = useState(false);

  // TimeEntry
  const [entryProjectId, setEntryProjectId] = useState('');
  const [entryTaskId, setEntryTaskId] = useState('');
  const [entryDesc, setEntryDesc] = useState('');
  const [entryWorkType, setEntryWorkType] = useState<WorkType>('deep_work');
  const [entryBillable, setEntryBillable] = useState(true);
  const [entryDateKey, setEntryDateKey] = useState('');
  const [entryStartClock, setEntryStartClock] = useState('09:00');
  const [entryDurationMin, setEntryDurationMin] = useState('30');

  // FinanceEntry
  const [txDesc, setTxDesc] = useState('');
  const [txDate, setTxDate] = useState('');
  const [txBank, setTxBank] = useState<BdtBankName>('Prime Bank');
  const [txType, setTxType] = useState<BdtTransactionType>('Debit');
  const [txCategory, setTxCategory] = useState('Other');
  const [txAmount, setTxAmount] = useState('');
  const [txIdField, setTxIdField] = useState('');
  const [txSplits, setTxSplits] = useState<BdtTransactionSplit[]>([]);
  const [newSplitDesc, setNewSplitDesc] = useState('');
  const [newSplitCat, setNewSplitCat] = useState('Living');
  const [newSplitAmt, setNewSplitAmt] = useState('');

  // Populate edit state when entering edit mode or switching items
  const hydrateEditFields = () => {
    setErrorMsg('');
    if (resolvedClient) {
      setClientName(resolvedClient.name);
      setClientTz(resolvedClient.timeZone || '');
      setClientCap(resolvedClient.weeklyHourCap ? String(resolvedClient.weeklyHourCap) : '');
      setClientContextNote(resolvedClient.contextNote || '');
    } else if (resolvedProject) {
      setProjName(resolvedProject.name);
      setProjClientId(resolvedProject.clientId || '');
      setProjClientName(resolvedProject.client || '');
      setProjColor(resolvedProject.color || PROJECT_PALETTE[0]);
      setProjBillingType(resolvedProject.billingType || 'hourly');
      setProjRate(String(resolvedProject.hourlyRate ?? 0));
      setProjFixed(String(resolvedProject.fixedAmount ?? 0));
      setProjBudget(String(resolvedProject.budgetHours ?? 0));
      setProjWeeklyCap(resolvedProject.weeklyHourCap ? String(resolvedProject.weeklyHourCap) : '');
      setProjDeadline(resolvedProject.deadline || '');
      setProjPriority(resolvedProject.priority || 'medium');
      setProjCompleted(Boolean(resolvedProject.completed));
      setProjKeywords(formatMatchKeywords(resolvedProject.matchKeywords));
    } else if (resolvedTask) {
      setTaskTitle(resolvedTask.title);
      setTaskProjectId(resolvedTask.projectId);
      setTaskNotes(resolvedTask.notes || '');
      setTaskStatus(resolvedTask.status);
      setTaskPriority(resolvedTask.priority);
      setTaskEstMin(String(resolvedTask.estimatedMinutes ?? 0));
      setTaskBillable(resolvedTask.billable !== false);
      setTaskDueDate(resolvedTask.dueDate || '');
      setTaskLogHours('');
      setTaskLogMinutes('');
      setTaskLogDateKey(toDateKey(new Date()));
      setTaskLogStartClock(toLocalTimeInput(new Date().toISOString()));
      setTaskLogWorkType('deep_work');
      setTaskLogNote('');
      setTaskLogFeedback('');
      setEditingTaskEntryId(null);
    } else if (resolvedSubTask && resolvedSubTaskParent) {
      setTaskTitle(resolvedSubTask.title);
      setTaskProjectId(resolvedSubTaskParent.projectId);
      setTaskNotes(resolvedSubTask.notes || '');
      setTaskStatus(resolvedSubTask.status ?? (resolvedSubTask.completed ? 'done' : 'todo'));
      setTaskPriority(resolvedSubTask.priority ?? resolvedSubTaskParent.priority);
      setTaskEstMin(String(resolvedSubTask.estimatedMinutes ?? 0));
      setTaskBillable(
        resolvedSubTask.billable !== undefined
          ? resolvedSubTask.billable
          : resolvedSubTaskParent.billable !== false
      );
      setTaskDueDate(resolvedSubTask.dueDate || '');
      setTaskLogHours('');
      setTaskLogMinutes('');
      setTaskLogDateKey(toDateKey(new Date()));
      setTaskLogStartClock(toLocalTimeInput(new Date().toISOString()));
      setTaskLogWorkType('deep_work');
      setTaskLogNote('');
      setTaskLogFeedback('');
      setEditingTaskEntryId(null);
    } else if (resolvedEntry) {
      setEntryProjectId(resolvedEntry.projectId);
      setEntryTaskId(resolvedEntry.taskId || '');
      setEntryDesc(resolvedEntry.description || '');
      setEntryWorkType(resolvedEntry.workType);
      setEntryBillable(Boolean(resolvedEntry.billable));
      setEntryDateKey(resolvedEntry.dateKey);
      setEntryStartClock(toLocalTimeInput(resolvedEntry.startTime));
      setEntryDurationMin(String(Math.max(1, Math.round(resolvedEntry.durationSeconds / 60))));
    } else if (resolvedTx) {
      setTxDesc(resolvedTx.description);
      setTxDate(resolvedTx.date);
      setTxBank(resolvedTx.bank);
      setTxType(resolvedTx.type);
      setTxCategory(resolvedTx.category);
      setTxAmount(String(resolvedTx.amount));
      setTxIdField(resolvedTx.transactionId);
      setTxSplits(resolvedTx.splits ? resolvedTx.splits.map((s) => ({ ...s })) : []);
      setNewSplitDesc('');
      setNewSplitCat('Living');
      setNewSplitAmt('');
    }
  };

  if (!item) return null;

  const exists = Boolean(
    resolvedClient ||
      resolvedProject ||
      resolvedTask ||
      (resolvedSubTask && resolvedSubTaskParent) ||
      resolvedEntry ||
      resolvedTx
  );

  if (!exists) {
    return null;
  }

  const isArchived = Boolean(
    resolvedClient?.archived ||
      resolvedProject?.status === 'archived' ||
      resolvedTask?.archived ||
      resolvedSubTask?.archived ||
      resolvedEntry?.archived ||
      resolvedTx?.archived
  );

  const isProtectedMisc = Boolean(
    resolvedProject?.isSystemMisc || resolvedProject?.id === SYSTEM_MISC_PROJECT_ID
  );

  const kindMeta = {
    client: { label: 'Client Details', icon: User },
    project: { label: 'Project Details', icon: FolderKanban },
    task: { label: 'To-Do Details', icon: Layers },
    subTask: { label: 'Sub-To-Do Details', icon: Layers },
    timeEntry: { label: 'Time Log Details', icon: Clock },
    financeEntry: { label: 'Finance Entry Details', icon: Receipt },
  }[item.kind];

  const KindIcon = kindMeta.icon;

  const handleEnterEdit = () => {
    hydrateEditFields();
    setConfirmingDelete(false);
    setIsEditing(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSaving(true);
    try {
      if (resolvedClient) {
        if (!clientName.trim()) {
          setErrorMsg('Client name is required.');
          setSaving(false);
          return;
        }
        const capNum = clientCap.trim() ? Number(clientCap) : null;
        await updateClient(resolvedClient.id, {
          name: clientName.trim(),
          timeZone: clientTz,
          weeklyHourCap: capNum !== null && Number.isFinite(capNum) && capNum > 0 ? capNum : null,
          contextNote: clientContextNote.trim() || null,
        });
      } else if (resolvedProject) {
        if (!projName.trim()) {
          setErrorMsg('Project name is required.');
          setSaving(false);
          return;
        }
        const selectedClientObj = clients.find((c) => c.id === projClientId);
        const capNum = projWeeklyCap.trim() ? Number(projWeeklyCap) : 0;
        await updateProject(resolvedProject.id, {
          name: projName.trim(),
          clientId: selectedClientObj?.id || projClientId || undefined,
          client: selectedClientObj?.name || projClientName.trim() || resolvedProject.client,
          color: projColor,
          billingType: projBillingType,
          hourlyRate: Number(projRate) || 0,
          fixedAmount: Number(projFixed) || 0,
          budgetHours: Number(projBudget) || 0,
          weeklyHourCap: Number.isFinite(capNum) && capNum > 0 ? capNum : 0,
          matchKeywords: parseMatchKeywords(projKeywords),
          deadline: projDeadline,
          priority: projPriority,
          completed: projCompleted,
        });
      } else if (resolvedTask) {
        if (!taskTitle.trim()) {
          setErrorMsg('Task title is required.');
          setSaving(false);
          return;
        }
        const pendingHours = Math.max(0, Math.floor(Number(taskLogHours) || 0));
        const pendingMinutes = Math.max(0, Math.floor(Number(taskLogMinutes) || 0));
        const pendingLogSeconds = pendingHours * 3600 + pendingMinutes * 60;
        if (pendingLogSeconds > FIELD_LIMITS.MAX_DURATION_SECONDS) {
          setErrorMsg('Manual log duration cannot exceed 24 hours per entry.');
          setSaving(false);
          return;
        }
        const resolvedProjectId = taskProjectId || resolvedTask.projectId;
        await updateTask(
          resolvedTask.id,
          {
            projectId: resolvedProjectId,
            title: taskTitle.trim(),
            notes: taskNotes,
            priority: taskPriority,
            status: taskStatus,
            estimatedMinutes: Math.max(0, Math.round(Number(taskEstMin) || 0)),
            billable: taskBillable,
            dueDate: taskDueDate,
          },
          resolvedTask.completedAt
        );
        if (pendingLogSeconds >= 60) {
          const safeDateKey = taskLogDateKey || toDateKey(new Date());
          const [y, m, d] = safeDateKey.split('-').map(Number);
          const [hh, mm] = (taskLogStartClock || '09:00').split(':').map(Number);
          const startDt = new Date(
            y,
            (m || 1) - 1,
            d || 1,
            Number.isFinite(hh) ? hh : 9,
            Number.isFinite(mm) ? mm : 0,
            0,
            0
          );
          const safeStart = Number.isNaN(startDt.getTime()) ? new Date() : startDt;
          const safeEnd = new Date(safeStart.getTime() + pendingLogSeconds * 1000);
          await createManualEntry({
            projectId: resolvedProjectId,
            taskId: resolvedTask.id,
            description: taskLogNote.trim() || taskTitle.trim() || resolvedTask.title,
            workType: taskLogWorkType,
            billable: taskBillable,
            dateKey: safeDateKey,
            startTime: safeStart.toISOString(),
            endTime: safeEnd.toISOString(),
            durationSeconds: pendingLogSeconds,
          });
          setTaskLogHours('');
          setTaskLogMinutes('');
          setTaskLogNote('');
        }
      } else if (resolvedSubTask && resolvedSubTaskParent) {
        if (!taskTitle.trim()) {
          setErrorMsg('Sub-task title is required.');
          setSaving(false);
          return;
        }
        const pendingHours = Math.max(0, Math.floor(Number(taskLogHours) || 0));
        const pendingMinutes = Math.max(0, Math.floor(Number(taskLogMinutes) || 0));
        const pendingLogSeconds = pendingHours * 3600 + pendingMinutes * 60;
        if (pendingLogSeconds > FIELD_LIMITS.MAX_DURATION_SECONDS) {
          setErrorMsg('Manual log duration cannot exceed 24 hours per entry.');
          setSaving(false);
          return;
        }
        await updateSubTask(resolvedSubTaskParent.id, resolvedSubTask.id, {
          title: taskTitle.trim(),
          notes: taskNotes,
          status: taskStatus,
          priority: taskPriority,
          estimatedMinutes: Math.max(0, Math.round(Number(taskEstMin) || 0)),
          billable: taskBillable,
          dueDate: taskDueDate,
        });
        if (pendingLogSeconds >= 60) {
          const safeDateKey = taskLogDateKey || toDateKey(new Date());
          const [y, m, d] = safeDateKey.split('-').map(Number);
          const [hh, mm] = (taskLogStartClock || '09:00').split(':').map(Number);
          const startDt = new Date(
            y,
            (m || 1) - 1,
            d || 1,
            Number.isFinite(hh) ? hh : 9,
            Number.isFinite(mm) ? mm : 0,
            0,
            0
          );
          const safeStart = Number.isNaN(startDt.getTime()) ? new Date() : startDt;
          const safeEnd = new Date(safeStart.getTime() + pendingLogSeconds * 1000);
          await createManualEntry({
            projectId: resolvedSubTaskParent.projectId,
            taskId: resolvedSubTaskParent.id,
            subTaskId: resolvedSubTask.id,
            description:
              taskLogNote.trim() || `${resolvedSubTaskParent.title} › ${taskTitle.trim()}`,
            workType: taskLogWorkType,
            billable: taskBillable,
            dateKey: safeDateKey,
            startTime: safeStart.toISOString(),
            endTime: safeEnd.toISOString(),
            durationSeconds: pendingLogSeconds,
          });
          setTaskLogHours('');
          setTaskLogMinutes('');
          setTaskLogNote('');
        }
      } else if (resolvedEntry) {
        const mins = Math.max(1, Math.round(Number(entryDurationMin) || 0));
        const durationSeconds = mins * 60;
        const startDt = new Date(`${entryDateKey}T${entryStartClock || '09:00'}:00`);
        const safeStart = Number.isNaN(startDt.getTime()) ? new Date(resolvedEntry.startTime) : startDt;
        const safeEnd = new Date(safeStart.getTime() + durationSeconds * 1000);
        await updateEntry(resolvedEntry.id, {
          projectId: entryProjectId || resolvedEntry.projectId,
          taskId: entryTaskId,
          subTaskId:
            entryTaskId === resolvedEntry.taskId ? resolvedEntry.subTaskId : undefined,
          description: entryDesc.trim() || 'Focused work session',
          workType: entryWorkType,
          billable: entryBillable,
          dateKey: entryDateKey || resolvedEntry.dateKey,
          startTime: safeStart.toISOString(),
          endTime: safeEnd.toISOString(),
          durationSeconds,
        });
      } else if (resolvedTx) {
        const amt = Number(txAmount);
        if (!Number.isFinite(amt) || amt <= 0) {
          setErrorMsg('Enter a valid positive BDT amount.');
          setSaving(false);
          return;
        }
        updateBdtTransaction(resolvedTx.id, {
          description: txDesc.trim() || `${txBank} ${txType}`,
          date: txDate,
          bank: txBank,
          type: txType,
          category: txCategory,
          amount: amt,
          transactionId: txIdField.trim() || resolvedTx.transactionId,
          splits: txSplits,
        });
      }
      setIsEditing(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleArchive = async () => {
    setConfirmingDelete(false);
    setSaving(true);
    try {
      if (resolvedClient) {
        await toggleClientArchived(resolvedClient.id, !resolvedClient.archived);
      } else if (resolvedProject) {
        await toggleProjectStatus(
          resolvedProject.id,
          resolvedProject.status === 'archived' ? 'active' : 'archived'
        );
      } else if (resolvedTask) {
        await toggleTaskArchived(resolvedTask.id, !resolvedTask.archived);
      } else if (resolvedSubTask && resolvedSubTaskParent) {
        await updateSubTask(resolvedSubTaskParent.id, resolvedSubTask.id, {
          archived: !resolvedSubTask.archived,
        });
      } else if (resolvedEntry) {
        await toggleEntryArchived(resolvedEntry.id, !resolvedEntry.archived);
      } else if (resolvedTx) {
        toggleBdtTransactionArchived(resolvedTx.id, !resolvedTx.archived);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggleProjectCompleted = async () => {
    if (!resolvedProject) return;
    setConfirmingDelete(false);
    setSaving(true);
    try {
      await toggleProjectCompleted(resolvedProject.id, !resolvedProject.completed);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    setSaving(true);
    try {
      if (resolvedClient) {
        await deleteClient(resolvedClient.id);
      } else if (resolvedProject) {
        await deleteProject(resolvedProject.id);
      } else if (resolvedTask) {
        await deleteTask(resolvedTask.id);
      } else if (resolvedSubTask && resolvedSubTaskParent) {
        const backupDir = settings?.jsonBackupPath || '';
        await deleteSubTask(resolvedSubTaskParent.id, resolvedSubTask.id);
        if (resolvedSubTask.beforeImagePath) {
          void deleteTaskCaptureFile(resolvedSubTask.beforeImagePath, backupDir);
        }
        if (resolvedSubTask.afterImagePath) {
          void deleteTaskCaptureFile(resolvedSubTask.afterImagePath, backupDir);
        }
      } else if (resolvedEntry) {
        await deleteEntry(resolvedEntry.id);
      } else if (resolvedTx) {
        deleteBdtTransaction(resolvedTx.id);
      }
      onAfterDelete?.(item);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  // Computed metrics for Inspect Mode
  const clientProjects = resolvedClient
    ? projects.filter(
        (p) =>
          p.clientId === resolvedClient.id ||
          p.client.trim().toLowerCase() === resolvedClient.name.trim().toLowerCase()
      )
    : [];
  const clientTotalSeconds = resolvedClient
    ? timeEntries
        .filter((e) => !e.archived && clientProjects.some((p) => p.id === e.projectId))
        .reduce((sum, e) => sum + e.durationSeconds, 0)
    : 0;
  const clientTzInfo = resolvedClient ? getClientLocalTimeInfo(resolvedClient.timeZone) : null;

  const projectTotalSeconds = resolvedProject
    ? timeEntries
        .filter((e) => !e.archived && e.projectId === resolvedProject.id)
        .reduce((sum, e) => sum + e.durationSeconds, 0)
    : 0;
  const projectOpenTasksCount = resolvedProject
    ? tasks.filter(
        (t) => t.projectId === resolvedProject.id && !t.archived && t.status !== 'done'
      ).length
    : 0;

  const activeTaskForMeta = resolvedTask ?? resolvedSubTaskParent;
  const taskProject = activeTaskForMeta
    ? projects.find((p) => p.id === activeTaskForMeta.projectId) || null
    : null;
  const taskEntries =
    resolvedSubTask && resolvedSubTaskParent
      ? timeEntries.filter(
          (e) =>
            !e.archived &&
            e.taskId === resolvedSubTaskParent.id &&
            e.subTaskId === resolvedSubTask.id
        )
      : resolvedTask
        ? timeEntries.filter((e) => !e.archived && e.taskId === resolvedTask.id)
        : [];
  const parentDirectSeconds = resolvedTask
    ? taskEntries
        .filter((e) => !e.subTaskId)
        .reduce((sum, e) => sum + e.durationSeconds, 0)
    : 0;
  const parentSubTaskSeconds = resolvedTask
    ? taskEntries
        .filter((e) => Boolean(e.subTaskId))
        .reduce((sum, e) => sum + e.durationSeconds, 0)
    : 0;
  const taskLoggedSeconds = resolvedTask
    ? parentDirectSeconds + parentSubTaskSeconds
    : taskEntries.reduce((sum, e) => sum + e.durationSeconds, 0);
  const subTaskTitleMap = resolvedTask
    ? new Map((resolvedTask.subTasks ?? []).map((s) => [s.id, s.title]))
    : null;

  const handleAddTaskManualLog = async () => {
    if (!activeTaskForMeta) return;
    setErrorMsg('');
    setTaskLogFeedback('');
    const hrs = Math.max(0, Math.floor(Number(taskLogHours) || 0));
    const mins = Math.max(0, Math.floor(Number(taskLogMinutes) || 0));
    const totalSeconds = hrs * 3600 + mins * 60;
    if (totalSeconds < 60) {
      setErrorMsg('Enter at least 1 minute to add a manual time log.');
      return;
    }
    if (totalSeconds > FIELD_LIMITS.MAX_DURATION_SECONDS) {
      setErrorMsg('Manual log duration cannot exceed 24 hours per entry.');
      return;
    }

    const safeDateKey = taskLogDateKey || toDateKey(new Date());
    const [y, m, d] = safeDateKey.split('-').map(Number);
    const [hh, mm] = (taskLogStartClock || '09:00').split(':').map(Number);
    const startDt = new Date(
      y,
      (m || 1) - 1,
      d || 1,
      Number.isFinite(hh) ? hh : 9,
      Number.isFinite(mm) ? mm : 0,
      0,
      0
    );
    const safeStart = Number.isNaN(startDt.getTime()) ? new Date() : startDt;
    const safeEnd = new Date(safeStart.getTime() + totalSeconds * 1000);

    setAddingTaskLog(true);
    try {
      const defaultDesc = resolvedSubTask
        ? `${activeTaskForMeta.title} › ${taskTitle.trim() || resolvedSubTask.title}`
        : taskTitle.trim() || activeTaskForMeta.title;
      await createManualEntry({
        projectId: taskProjectId || activeTaskForMeta.projectId,
        taskId: activeTaskForMeta.id,
        subTaskId: resolvedSubTask?.id,
        description: taskLogNote.trim() || defaultDesc,
        workType: taskLogWorkType,
        billable: taskBillable,
        dateKey: safeDateKey,
        startTime: safeStart.toISOString(),
        endTime: safeEnd.toISOString(),
        durationSeconds: totalSeconds,
      });
      setTaskLogHours('');
      setTaskLogMinutes('');
      setTaskLogNote('');
      setTaskLogFeedback(
        `Added ${formatHoursMinutes(totalSeconds)} log (${formatShortDate(safeDateKey)}).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to add manual time log.');
    } finally {
      setAddingTaskLog(false);
    }
  };

  const handleStartEditTaskEntry = (entryId: string) => {
    const target = taskEntries.find((e) => e.id === entryId);
    if (!target) return;
    setErrorMsg('');
    setTaskLogFeedback('');
    const totalMins = Math.max(1, Math.round(target.durationSeconds / 60));
    setEditingTaskEntryId(target.id);
    setEditTaskEntryHours(String(Math.floor(totalMins / 60)));
    setEditTaskEntryMinutes(String(totalMins % 60));
    setEditTaskEntryDateKey(target.dateKey);
    setEditTaskEntryStartClock(toLocalTimeInput(target.startTime));
    setEditTaskEntryWorkType(target.workType);
    setEditTaskEntryNote(target.description || '');
  };

  const handleSaveTaskEntryEdit = async () => {
    if (!activeTaskForMeta || !editingTaskEntryId) return;
    const target = taskEntries.find((e) => e.id === editingTaskEntryId);
    if (!target) {
      setEditingTaskEntryId(null);
      return;
    }
    setErrorMsg('');
    const hrs = Math.max(0, Math.floor(Number(editTaskEntryHours) || 0));
    const mins = Math.max(0, Math.floor(Number(editTaskEntryMinutes) || 0));
    const totalSeconds = hrs * 3600 + mins * 60;
    if (totalSeconds < 60) {
      setErrorMsg('Logged duration must be at least 1 minute.');
      return;
    }
    if (totalSeconds > FIELD_LIMITS.MAX_DURATION_SECONDS) {
      setErrorMsg('Logged duration cannot exceed 24 hours per entry.');
      return;
    }

    const safeDateKey = editTaskEntryDateKey || target.dateKey || toDateKey(new Date());
    const [y, m, d] = safeDateKey.split('-').map(Number);
    const [hh, mm] = (editTaskEntryStartClock || '09:00').split(':').map(Number);
    const startDt = new Date(
      y,
      (m || 1) - 1,
      d || 1,
      Number.isFinite(hh) ? hh : 9,
      Number.isFinite(mm) ? mm : 0,
      0,
      0
    );
    const safeStart = Number.isNaN(startDt.getTime()) ? new Date(target.startTime) : startDt;
    const safeEnd = new Date(safeStart.getTime() + totalSeconds * 1000);

    setSavingTaskEntryEdit(true);
    try {
      await updateEntry(target.id, {
        projectId: taskProjectId || target.projectId,
        taskId: activeTaskForMeta.id,
        subTaskId: resolvedSubTask ? resolvedSubTask.id : target.subTaskId,
        description: editTaskEntryNote.trim() || taskTitle.trim() || activeTaskForMeta.title,
        workType: editTaskEntryWorkType,
        billable: target.billable,
        dateKey: safeDateKey,
        startTime: safeStart.toISOString(),
        endTime: safeEnd.toISOString(),
        durationSeconds: totalSeconds,
      });
      setEditingTaskEntryId(null);
      setTaskLogFeedback(
        `Updated log to ${formatHoursMinutes(totalSeconds)} (${formatShortDate(safeDateKey)}).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update time log.');
    } finally {
      setSavingTaskEntryEdit(false);
    }
  };

  const handleDeleteTaskEntry = async (entryId: string) => {
    setErrorMsg('');
    try {
      await deleteEntry(entryId);
      if (editingTaskEntryId === entryId) setEditingTaskEntryId(null);
      setTaskLogFeedback('Deleted time log.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete time log.');
    }
  };

  const entryProject = resolvedEntry
    ? projects.find((p) => p.id === resolvedEntry.projectId) || null
    : null;
  const entryTask = resolvedEntry?.taskId
    ? tasks.find((t) => t.id === resolvedEntry.taskId) || null
    : null;

  const projectTasksForEntryEdit = tasks.filter(
    (t) => t.projectId === entryProjectId && !t.archived
  );

  const handleAddSplitInEdit = () => {
    const amt = Number(newSplitAmt);
    if (!Number.isFinite(amt) || amt <= 0) return;
    setTxSplits((prev) => [
      ...prev,
      {
        id: createFinanceId('spl'),
        description: newSplitDesc.trim() || 'Expense item',
        category: newSplitCat,
        amount: Math.round(amt * 100) / 100,
      },
    ]);
    setNewSplitDesc('');
    setNewSplitAmt('');
  };

  const inputClass =
    'w-full px-2.5 py-2 text-[13px] bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] placeholder:text-slate-400 dark:placeholder:text-[#64748B] border border-slate-300 dark:border-[#293746] rounded-[4px] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]';
  const compactInputClass =
    'w-full px-2.5 py-1.5 text-[12.5px] bg-slate-50 dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] placeholder:text-slate-400 dark:placeholder:text-[#64748B] border border-slate-300 dark:border-[#293746] rounded-[4px] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]';
  const labelClass =
    'block text-[11.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6] mb-1';
  const sectionCardClass =
    'rounded-[4px] border border-slate-200 dark:border-[#293746] bg-slate-50/70 dark:bg-[#0B0F14]/75 p-4';
  const statCardClass =
    'rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-white dark:bg-[#151E28] px-3 py-2.5';
  const primaryBtnClass =
    'h-8.5 px-4 inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold text-white dark:text-[#0B0F14] bg-sky-600 dark:bg-[#42D5F5] hover:bg-sky-700 dark:hover:bg-[#6BE0FA] disabled:opacity-50 rounded-[4px] transition-colors whitespace-nowrap';
  const secondaryBtnClass =
    'h-8.5 px-3.5 inline-flex items-center justify-center gap-1.5 text-[13px] font-medium text-slate-700 dark:text-[#CBD5E1] border border-slate-300 dark:border-[#293746] hover:bg-slate-100 dark:hover:bg-[#151E28] disabled:opacity-50 rounded-[4px] transition-colors whitespace-nowrap';
  const dangerOutlineBtnClass =
    'h-8.5 px-3.5 inline-flex items-center justify-center gap-1.5 text-[13px] font-medium text-rose-600 dark:text-[#F87171] border border-rose-300 dark:border-rose-900/70 hover:bg-rose-50 dark:hover:bg-rose-950/50 disabled:opacity-50 rounded-[4px] transition-colors whitespace-nowrap';

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/45 dark:bg-[#0B0F14]/75 backdrop-blur-xs p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="item-details-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-[#111821] border border-slate-200 dark:border-[#293746] rounded-[4px] shadow-[0_24px_60px_-14px_rgba(0,0,0,0.85)] overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-[#151E28] border-b border-slate-200 dark:border-[#293746] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <KindIcon className="w-4 h-4 text-sky-500 dark:text-[#42D5F5] shrink-0" />
            <h2
              id="item-details-title"
              className="text-[12px] font-mono font-semibold uppercase tracking-[0.13em] text-slate-900 dark:text-[#42D5F5] truncate"
            >
              {isEditing ? `Edit ${kindMeta.label.replace(' Details', '')}` : kindMeta.label}
            </h2>
            {resolvedProject?.completed && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[3px] border border-emerald-500/35 bg-emerald-500/10 text-[10.5px] font-mono font-medium uppercase tracking-wider text-emerald-700 dark:text-[#34D399] shrink-0">
                <CheckCircle2 className="w-3 h-3" />
                Completed
              </span>
            )}
            {isArchived && (
              <span className="px-1.5 py-0.5 rounded-[3px] border border-amber-500/35 bg-amber-500/10 text-[10.5px] font-mono font-medium uppercase tracking-wider text-amber-700 dark:text-[#F5B942] shrink-0">
                Archived
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 dark:text-[#9BB0C6] hover:text-slate-700 dark:hover:text-white rounded-[4px] transition-colors"
            title="Close"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <form
          id="cadence-item-details-form"
          onSubmit={handleSave}
          className="overflow-y-auto cadence-thin-scroll flex-1 p-5 space-y-4"
        >
          {errorMsg && (
            <div className="p-2.5 rounded-[4px] bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-[12.5px] text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}

          {/* ================= CLIENT ================= */}
          {resolvedClient && !isEditing && (
            <div className="space-y-4">
              <div>
                <div className={labelClass}>Client Name</div>
                <div className="text-[16px] font-semibold text-slate-900 dark:text-[#F0F5FA] break-words">
                  {resolvedClient.name}
                </div>
              </div>
              <div className={`${sectionCardClass} grid grid-cols-1 sm:grid-cols-2 gap-2.5`}>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Time Zone &amp; Local Time
                  </div>
                  <div className="mt-1 text-[13px] font-medium text-slate-900 dark:text-[#F0F5FA] font-mono tabular-nums">
                    {clientTzInfo ? (
                      <span className="inline-flex items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            clientTzInfo.isBusinessHours ? 'bg-emerald-500 dark:bg-[#34D399]' : 'bg-amber-500 dark:bg-[#F5B942]'
                          }`}
                        />
                        {clientTzInfo.formattedTime}
                      </span>
                    ) : (
                      'Not set'
                    )}
                  </div>
                  {clientTzInfo && (
                    <div className="mt-0.5 text-[11.5px] text-slate-500 dark:text-[#9BB0C6]">
                      {clientTzInfo.statusLabel}
                    </div>
                  )}
                </div>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Weekly Hour Cap
                  </div>
                  <div className="mt-1 text-[13px] font-medium text-slate-900 dark:text-[#F0F5FA] font-mono tabular-nums">
                    {resolvedClient.weeklyHourCap ? `${resolvedClient.weeklyHourCap}h / week` : 'No cap set'}
                  </div>
                </div>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Projects
                  </div>
                  <div className="mt-1 text-[13px] font-medium text-slate-900 dark:text-[#F0F5FA] font-mono tabular-nums">
                    {clientProjects.length} total ({clientProjects.filter((p) => p.status === 'active').length} active)
                  </div>
                </div>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Total Logged Hours
                  </div>
                  <div className="mt-1 text-[13px] font-semibold text-sky-600 dark:text-[#42D5F5] font-mono tabular-nums">
                    {formatDecimalHours(clientTotalSeconds, 2)} ({formatHoursMinutes(clientTotalSeconds)})
                  </div>
                </div>
              </div>
              {resolvedClient.contextNote && (
                <div className={sectionCardClass}>
                  <div className="text-[11.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Client Context Note (Used by AI Replies)
                  </div>
                  <p className="mt-1.5 text-[13px] text-slate-700 dark:text-[#CBD5E1] whitespace-pre-wrap leading-relaxed">
                    {resolvedClient.contextNote}
                  </p>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 pt-2.5 border-t border-slate-200 dark:border-[#293746] text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]">
                <div>Created: {formatTimestamp(resolvedClient.createdAt)}</div>
                <div>Updated: {formatTimestamp(resolvedClient.updatedAt)}</div>
              </div>
            </div>
          )}

          {resolvedClient && isEditing && (
            <div className="space-y-4">
              <div>
                <label className={labelClass}>Client Name</label>
                <input
                  type="text"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  className={inputClass}
                  required
                />
              </div>

              <div>
                <label className={labelClass}>Time Zone (UTC Offset or IANA)</label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setClientTz((prev) => stepTimeZoneByHours(prev, -1))}
                    className="h-[38px] px-3 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] hover:border-sky-500/60 dark:hover:border-[#42D5F5]/60 text-[12.5px] font-mono text-slate-700 dark:text-[#CBD5E1] tabular-nums transition-colors"
                  >
                    -1h
                  </button>
                  <select
                    value={clientTz}
                    onChange={(e) => setClientTz(e.target.value)}
                    className={`${inputClass} flex-1`}
                  >
                    <option value="">Not set</option>
                    {clientTz &&
                      !CLIENT_TIME_ZONE_OPTIONS.some((opt) => opt.value === clientTz) && (
                        <option value={clientTz}>{clientTz}</option>
                      )}
                    {CLIENT_TIME_ZONE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setClientTz((prev) => stepTimeZoneByHours(prev, 1))}
                    className="h-[38px] px-3 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] hover:border-sky-500/60 dark:hover:border-[#42D5F5]/60 text-[12.5px] font-mono text-slate-700 dark:text-[#CBD5E1] tabular-nums transition-colors"
                  >
                    +1h
                  </button>
                </div>
              </div>

              <div>
                <label className={labelClass}>Weekly Hour Cap (optional)</label>
                <input
                  type="number"
                  min={0}
                  max={168}
                  step="0.5"
                  value={clientCap}
                  onChange={(e) => setClientCap(e.target.value)}
                  placeholder="e.g. 20"
                  className={`${inputClass} font-mono tabular-nums`}
                />
              </div>

              <div>
                <label className={labelClass}>
                  Context Note (optional — used for AI email &amp; chat drafts)
                </label>
                <textarea
                  rows={3}
                  maxLength={1200}
                  value={clientContextNote}
                  onChange={(e) => setClientContextNote(e.target.value)}
                  placeholder="e.g. Prefers short direct updates, BIM coordination in Revit 2024, contact name is Alex..."
                  className={`${inputClass} resize-y`}
                />
              </div>
            </div>
          )}

          {/* ================= PROJECT ================= */}
          {resolvedProject && !isEditing && (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5">
                <span
                  className="w-3 h-3 rounded-full mt-1.5 shrink-0"
                  style={{ backgroundColor: resolvedProject.color }}
                />
                <div className="min-w-0">
                  <div className="text-[11.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>{resolvedProject.client || 'Unassigned Client'}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        resolvedProject.completed
                          ? 'text-emerald-600 dark:text-[#34D399] font-semibold'
                          : 'text-sky-600 dark:text-[#42D5F5] font-semibold'
                      }
                    >
                      {resolvedProject.completed ? 'Completed' : 'Running'}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[16px] font-semibold text-slate-900 dark:text-[#F0F5FA] break-words">
                    {resolvedProject.name}
                  </div>
                </div>
              </div>

              <div className={`${sectionCardClass} grid grid-cols-1 sm:grid-cols-2 gap-2.5`}>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Logged Hours &amp; Tasks
                  </div>
                  <div className="mt-1 text-[13px] font-mono tabular-nums text-slate-900 dark:text-[#F0F5FA]">
                    <span className="font-semibold text-sky-600 dark:text-[#42D5F5]">
                      {formatDecimalHours(projectTotalSeconds, 2)}
                    </span>{' '}
                    logged · {projectOpenTasksCount} open to-do
                    {projectOpenTasksCount === 1 ? '' : 's'}
                  </div>
                </div>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Billing &amp; Budget
                  </div>
                  <div className="mt-1 text-[13px] font-medium font-mono tabular-nums text-slate-900 dark:text-[#F0F5FA]">
                    {resolvedProject.billingType === 'fixed'
                      ? `Fixed $${resolvedProject.fixedAmount.toLocaleString()}`
                      : `$${resolvedProject.hourlyRate}/hr`}
                    {resolvedProject.budgetHours > 0 ? ` · ${resolvedProject.budgetHours}h budget` : ''}
                  </div>
                </div>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Priority &amp; Weekly Cap
                  </div>
                  <div className="mt-1 text-[13px] font-medium text-slate-900 dark:text-[#F0F5FA] tabular-nums flex flex-wrap items-center gap-x-2">
                    <span
                      className={
                        resolvedProject.priority === 'high'
                          ? 'text-amber-600 dark:text-[#F5B942] font-semibold'
                          : resolvedProject.priority === 'low'
                            ? 'text-slate-500 dark:text-[#9BB0C6]'
                            : 'text-slate-900 dark:text-[#F0F5FA]'
                      }
                    >
                      {resolvedProject.priority === 'high'
                        ? 'High Priority'
                        : resolvedProject.priority === 'low'
                          ? 'Low Priority'
                          : 'Medium Priority'}
                    </span>
                    <span className="text-slate-400 dark:text-[#64748B]" aria-hidden="true">·</span>
                    <span className="font-mono">
                      {resolvedProject.weeklyHourCap
                        ? `${resolvedProject.weeklyHourCap}h / week`
                        : 'No cap'}
                    </span>
                  </div>
                </div>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Deadline &amp; Completion
                  </div>
                  <div className="mt-1 text-[13px] font-medium font-mono tabular-nums text-slate-900 dark:text-[#F0F5FA]">
                    {resolvedProject.deadline ? formatShortDate(resolvedProject.deadline) : 'No deadline'}
                    {resolvedProject.completed && resolvedProject.completedAt
                      ? ` · Done ${formatShortDate(resolvedProject.completedAt.slice(0, 10))}`
                      : ''}
                  </div>
                </div>
              </div>

              {/* Window Match Keywords */}
              <div className={sectionCardClass}>
                <div className="flex items-center gap-1.5 text-[11.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                  <Tag className="w-3.5 h-3.5 text-sky-500 dark:text-[#42D5F5]" />
                  Window Match Keywords (Auto-Display Tracker)
                </div>
                {resolvedProject.matchKeywords && resolvedProject.matchKeywords.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {resolvedProject.matchKeywords.map((kw) => (
                      <span
                        key={kw}
                        className="px-2 py-0.5 rounded-[4px] bg-white dark:bg-[#151E28] border border-slate-200 dark:border-[#293746] text-[12px] font-mono text-slate-700 dark:text-[#CBD5E1]"
                      >
                        {kw}
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="mt-1.5 text-[13px] text-slate-500 dark:text-[#9BB0C6]">
                    Matching project name only (&ldquo;{resolvedProject.name}&rdquo;). Edit to add comma-separated keywords like Revit file names or client codes.
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2.5 border-t border-slate-200 dark:border-[#293746] text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]">
                <div>Last Activity: {formatTimestamp(resolvedProject.lastActivityAt)}</div>
                <div>Created: {formatTimestamp(resolvedProject.createdAt)}</div>
                <div>Updated: {formatTimestamp(resolvedProject.updatedAt)}</div>
              </div>
            </div>
          )}

          {resolvedProject && isEditing && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelClass}>Project Name</label>
                  <input
                    type="text"
                    value={projName}
                    onChange={(e) => setProjName(e.target.value)}
                    className={inputClass}
                    required
                  />
                </div>
                <div>
                  <label className={labelClass}>Client</label>
                  <select
                    value={projClientId}
                    onChange={(e) => {
                      setProjClientId(e.target.value);
                      const found = clients.find((c) => c.id === e.target.value);
                      if (found) setProjClientName(found.name);
                    }}
                    className={inputClass}
                  >
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.archived ? ' (Archived)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className={labelClass}>Window Match Keywords (comma-separated)</label>
                <input
                  type="text"
                  value={projKeywords}
                  onChange={(e) => setProjKeywords(e.target.value)}
                  placeholder="e.g. Meridian, LTHW, Revit, Level 2"
                  className={inputClass}
                />
                <p className="mt-1 text-[11.5px] text-slate-500 dark:text-[#9BB0C6]">
                  Matches any visible window title across your displays (in addition to the project name).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className={labelClass}>Billing Type</label>
                  <select
                    value={projBillingType}
                    onChange={(e) => setProjBillingType(e.target.value as BillingType)}
                    className={inputClass}
                  >
                    <option value="hourly">Hourly</option>
                    <option value="fixed">Fixed Price</option>
                  </select>
                </div>
                {projBillingType === 'hourly' ? (
                  <div>
                    <label className={labelClass}>Hourly Rate (USD)</label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={projRate}
                      onChange={(e) => setProjRate(e.target.value)}
                      className={`${inputClass} font-mono tabular-nums`}
                    />
                  </div>
                ) : (
                  <div>
                    <label className={labelClass}>Fixed Amount (USD)</label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={projFixed}
                      onChange={(e) => setProjFixed(e.target.value)}
                      className={`${inputClass} font-mono tabular-nums`}
                    />
                  </div>
                )}
                <div>
                  <label className={labelClass}>Budget Hours</label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={projBudget}
                    onChange={(e) => setProjBudget(e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className={labelClass}>Priority</label>
                  <select
                    value={projPriority}
                    onChange={(e) => setProjPriority(e.target.value as TaskPriority)}
                    className={inputClass}
                  >
                    <option value="high">High Priority (Focus)</option>
                    <option value="medium">Medium Priority</option>
                    <option value="low">Low Priority</option>
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Weekly Hour Cap</label>
                  <input
                    type="number"
                    min={0}
                    max={168}
                    step="0.5"
                    value={projWeeklyCap}
                    onChange={(e) => setProjWeeklyCap(e.target.value)}
                    placeholder="Optional (e.g. 20)"
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelClass}>Deadline</label>
                  <input
                    type="date"
                    value={projDeadline}
                    onChange={(e) => setProjDeadline(e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </div>
              </div>

              {!isProtectedMisc && (
                <label className={`flex items-start gap-2.5 ${sectionCardClass} cursor-pointer hover:border-sky-500/50 dark:hover:border-[#42D5F5]/50 transition-colors`}>
                  <input
                    type="checkbox"
                    checked={projCompleted}
                    onChange={(e) => setProjCompleted(e.target.checked)}
                    className="mt-0.5 w-3.5 h-3.5 rounded border-slate-300 dark:border-[#293746] text-emerald-500 focus:ring-emerald-500"
                  />
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-slate-900 dark:text-[#F0F5FA]">
                      Mark project as completed
                    </div>
                    <p className="text-[12px] text-slate-500 dark:text-[#9BB0C6] mt-0.5">
                      Tick when this project is successfully finished. Leave unticked while it is currently running. (Independent of Archive.)
                    </p>
                  </div>
                </label>
              )}

              <div>
                <label className={labelClass}>Project Color</label>
                <div className="flex flex-wrap gap-2">
                  {PROJECT_PALETTE.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setProjColor(c)}
                      className={`w-6.5 h-6.5 rounded-[4px] border-2 transition-transform ${
                        projColor === c
                          ? 'border-slate-900 dark:border-white scale-110'
                          : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ================= TASK & SUB-TASK ================= */}
          {(resolvedTask || (resolvedSubTask && resolvedSubTaskParent)) && !isEditing && (() => {
            const isSub = Boolean(resolvedSubTask && resolvedSubTaskParent);
            const displayTitle = isSub ? resolvedSubTask!.title : resolvedTask!.title;
            const displayStatus: TaskStatus = isSub
              ? (resolvedSubTask!.status ?? (resolvedSubTask!.completed ? 'done' : 'todo'))
              : resolvedTask!.status;
            const displayPriority: TaskPriority = isSub
              ? (resolvedSubTask!.priority ?? resolvedSubTaskParent!.priority)
              : resolvedTask!.priority;
            const displayEstMin = isSub
              ? (resolvedSubTask!.estimatedMinutes ?? 0)
              : resolvedTask!.estimatedMinutes;
            const displayBillable = isSub
              ? (resolvedSubTask!.billable !== undefined
                  ? resolvedSubTask!.billable
                  : resolvedSubTaskParent!.billable !== false)
              : resolvedTask!.billable !== false;
            const displayDueDate = isSub ? resolvedSubTask!.dueDate : resolvedTask!.dueDate;
            const displayNotes = isSub ? resolvedSubTask!.notes : resolvedTask!.notes;
            const displayCreatedAt = isSub ? resolvedSubTask!.createdAt : resolvedTask!.createdAt;
            const displayCompletedAt = isSub
              ? resolvedSubTask!.completedAt
              : resolvedTask!.completedAt;
            const displayUpdatedAt = isSub ? resolvedSubTask!.updatedAt : resolvedTask!.updatedAt;

            return (
              <div className="space-y-4">
                {/* Context & Title Strip (mirrors ManualEntryModal top selectors) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className={labelClass}>Project</div>
                    <div className="px-2.5 py-2 text-[13px] bg-slate-50 dark:bg-[#151E28] text-slate-800 dark:text-[#F0F5FA] border border-slate-200 dark:border-[#293746] rounded-[4px] truncate">
                      {taskProject ? `${taskProject.client} · ${taskProject.name}` : 'Unassigned Project'}
                    </div>
                  </div>
                  <div>
                    <div className={labelClass}>
                      {isSub ? 'Parent To-Do' : 'To-Do Title'}
                    </div>
                    <div className="px-2.5 py-2 text-[13px] font-medium bg-slate-50 dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] border border-slate-200 dark:border-[#293746] rounded-[4px] truncate">
                      {isSub && resolvedSubTaskParent ? resolvedSubTaskParent.title : displayTitle}
                    </div>
                  </div>
                </div>

                {isSub && (
                  <div>
                    <div className={labelClass}>Sub-To-Do Title</div>
                    <div className="px-2.5 py-2 text-[13px] font-medium bg-slate-50 dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] border border-slate-200 dark:border-[#293746] rounded-[4px] break-words">
                      {displayTitle}
                    </div>
                  </div>
                )}

                {/* Grouped Summary Card (matches ManualEntryModal central card) */}
                <div className={`${sectionCardClass} space-y-3.5`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Layers className="w-4 h-4 text-sky-500 dark:text-[#42D5F5] shrink-0" />
                      <span className="text-[13.5px] font-medium text-slate-900 dark:text-[#F0F5FA]">
                        {isSub ? 'Sub-To-Do Summary' : 'To-Do Summary'}
                      </span>
                    </div>
                    <span className="text-[12px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]">
                      Logged:{' '}
                      <span className="text-sky-600 dark:text-[#42D5F5] font-semibold">
                        {formatHoursMinutes(taskLoggedSeconds)}
                      </span>
                      {!isSub && parentSubTaskSeconds > 0
                        ? ` (Main: ${
                            parentDirectSeconds > 0 ? formatHoursMinutes(parentDirectSeconds) : '0m'
                          } + Sub: ${formatHoursMinutes(parentSubTaskSeconds)})`
                        : ''}
                      {taskEntries.length > 0
                        ? ` · ${taskEntries.length} ${taskEntries.length === 1 ? 'log' : 'logs'}`
                        : ''}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className={statCardClass}>
                      <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                        Status
                      </div>
                      <div
                        className={`mt-1 text-[13px] font-medium capitalize ${
                          displayStatus === 'done'
                            ? 'text-emerald-600 dark:text-[#34D399]'
                            : displayStatus === 'in_progress'
                              ? 'text-sky-600 dark:text-[#42D5F5]'
                              : 'text-slate-900 dark:text-[#F0F5FA]'
                        }`}
                      >
                        {displayStatus.replace('_', ' ')}
                      </div>
                    </div>
                    <div className={statCardClass}>
                      <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                        Priority
                      </div>
                      <div
                        className={`mt-1 text-[13px] font-medium capitalize ${
                          displayPriority === 'high'
                            ? 'text-amber-600 dark:text-[#F5B942]'
                            : displayPriority === 'low'
                              ? 'text-slate-500 dark:text-[#9BB0C6]'
                              : 'text-slate-900 dark:text-[#F0F5FA]'
                        }`}
                      >
                        {displayPriority}
                      </div>
                    </div>
                    <div className={statCardClass}>
                      <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                        Logged / Est.
                      </div>
                      <div className="mt-1 text-[13px] font-mono font-semibold tabular-nums text-sky-600 dark:text-[#42D5F5]">
                        {formatHoursMinutes(taskLoggedSeconds)}
                        {displayEstMin > 0 && (
                          <span className="font-normal text-slate-500 dark:text-[#9BB0C6]">
                            {' '}
                            / {formatHoursMinutes(displayEstMin * 60)}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className={statCardClass}>
                      <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                        Billing &amp; Due
                      </div>
                      <div className="mt-1 text-[13px] font-medium text-slate-900 dark:text-[#F0F5FA] tabular-nums">
                        {displayBillable ? 'Billable' : 'Non-billable'}
                        {displayDueDate ? ` · ${formatShortDate(displayDueDate)}` : ''}
                      </div>
                    </div>
                  </div>

                  {/* Notes block inside summary card */}
                  <div className="pt-3 border-t border-slate-200 dark:border-[#293746]">
                    <div className="text-[11.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6] mb-1.5">
                      Notes
                    </div>
                    <div className="rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-white dark:bg-[#151E28] px-3 py-2.5">
                      <p className="text-[13px] text-slate-700 dark:text-[#CBD5E1] leading-[1.55] whitespace-pre-wrap">
                        {displayNotes?.trim() || (
                          <span className="text-slate-400 dark:text-[#64748B] italic">
                            {isSub
                              ? 'No notes added for this sub-to-do.'
                              : 'No notes added for this to-do.'}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Before & After Captures Card */}
                <div className={sectionCardClass}>
                  {isSub && resolvedSubTaskParent && resolvedSubTask ? (
                    <TaskCaptureControls
                      task={resolvedSubTaskParent}
                      subTask={resolvedSubTask}
                      variant="modal"
                    />
                  ) : (
                    <TaskCaptureControls task={resolvedTask!} variant="modal" />
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2.5 border-t border-slate-200 dark:border-[#293746] text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]">
                  <div>Created: {formatTimestamp(displayCreatedAt)}</div>
                  <div>Completed: {formatTimestamp(displayCompletedAt)}</div>
                  <div>Updated: {formatTimestamp(displayUpdatedAt)}</div>
                </div>
              </div>
            );
          })()}

          {(resolvedTask || (resolvedSubTask && resolvedSubTaskParent)) && isEditing && (
            <div className="space-y-4">
              <div>
                <label className={labelClass}>
                  {resolvedSubTask ? 'Sub-To-Do Title' : 'Task Title'}
                </label>
                <input
                  type="text"
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  className={inputClass}
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {resolvedSubTask && resolvedSubTaskParent ? (
                  <div>
                    <label className={labelClass}>Parent To-Do</label>
                    <div className="w-full px-2.5 py-2 text-[13px] bg-slate-50 dark:bg-[#0B0F14]/50 text-slate-500 dark:text-[#9BB0C6] border border-slate-200 dark:border-[#293746] rounded-[4px] truncate">
                      {resolvedSubTaskParent.title}
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className={labelClass}>Project</label>
                    <select
                      value={taskProjectId}
                      onChange={(e) => setTaskProjectId(e.target.value)}
                      className={inputClass}
                    >
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.client} · {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className={labelClass}>Status</label>
                  <select
                    value={taskStatus}
                    onChange={(e) => setTaskStatus(e.target.value as TaskStatus)}
                    className={inputClass}
                  >
                    <option value="todo">To Do</option>
                    <option value="in_progress">In Progress</option>
                    <option value="review">In Review</option>
                    <option value="done">Done</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className={labelClass}>Priority</label>
                  <select
                    value={taskPriority}
                    onChange={(e) => setTaskPriority(e.target.value as TaskPriority)}
                    className={inputClass}
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Estimate (minutes)</label>
                  <input
                    type="number"
                    min={0}
                    value={taskEstMin}
                    onChange={(e) => setTaskEstMin(e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelClass}>Due Date</label>
                  <input
                    type="date"
                    value={taskDueDate}
                    onChange={(e) => setTaskDueDate(e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer select-none text-[12.5px] text-slate-600 dark:text-[#CBD5E1]">
                <input
                  type="checkbox"
                  checked={taskBillable}
                  onChange={(e) => setTaskBillable(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 dark:border-[#293746] text-sky-500 focus:ring-sky-500"
                />
                <span>Billable to client</span>
              </label>

              <div>
                <label className={labelClass}>Notes</label>
                <textarea
                  rows={4}
                  value={taskNotes}
                  onChange={(e) => setTaskNotes(e.target.value)}
                  className={`${inputClass} leading-[1.55]`}
                />
              </div>

              {/* Add Manual Time Log & Logged Time Entries Card (Identical to ManualEntryModal) */}
              <div className={`${sectionCardClass} space-y-3.5`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-sky-500 dark:text-[#42D5F5] shrink-0" />
                    <span className="text-[13.5px] font-medium text-slate-900 dark:text-[#F0F5FA]">
                      Add Manual Time Log
                    </span>
                  </div>
                  <span className="text-[12px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]">
                    Logged:{' '}
                    <span className="text-sky-600 dark:text-[#42D5F5] font-semibold">
                      {formatHoursMinutes(taskLoggedSeconds)}
                    </span>
                    {resolvedTask && parentSubTaskSeconds > 0
                      ? ` (Main: ${
                          parentDirectSeconds > 0 ? formatHoursMinutes(parentDirectSeconds) : '0m'
                        } + Sub: ${formatHoursMinutes(parentSubTaskSeconds)})`
                      : ''}
                    {taskEntries.length > 0
                      ? ` · ${taskEntries.length} ${taskEntries.length === 1 ? 'log' : 'logs'}`
                      : ''}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] text-slate-500 dark:text-[#9BB0C6]">Duration</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[
                      { label: '15m', h: '0', m: '15' },
                      { label: '30m', h: '0', m: '30' },
                      { label: '1h', h: '1', m: '0' },
                      { label: '2h', h: '2', m: '0' },
                      { label: '4h', h: '4', m: '0' },
                    ].map((preset) => {
                      const active =
                        (Number(taskLogHours) || 0) === Number(preset.h) &&
                        (Number(taskLogMinutes) || 0) === Number(preset.m) &&
                        (taskLogHours !== '' || taskLogMinutes !== '');
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            setTaskLogHours(preset.h);
                            setTaskLogMinutes(preset.m);
                            setTaskLogFeedback('');
                          }}
                          className={`px-2 py-0.5 text-[12px] font-mono tabular-nums rounded-[4px] border transition-colors ${
                            active
                              ? 'border-sky-500/70 dark:border-[#42D5F5]/75 bg-sky-500/15 dark:bg-[#42D5F5]/18 text-sky-700 dark:text-[#42D5F5]'
                              : 'border-slate-300 dark:border-[#293746] bg-white dark:bg-[#151E28] text-slate-600 dark:text-[#CBD5E1] hover:border-slate-400 dark:hover:border-[#42D5F5]/50'
                          }`}
                        >
                          +{preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="relative">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={24}
                      placeholder="0"
                      aria-label="Manual log hours"
                      value={taskLogHours}
                      onChange={(e) => {
                        setTaskLogHours(e.target.value);
                        setTaskLogFeedback('');
                      }}
                      className={`${inputClass} pl-3 pr-10 font-mono tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`}
                    />
                    <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11.5px] font-mono text-slate-400 dark:text-[#64748B]">
                      hrs
                    </span>
                  </div>
                  <div className="relative">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={59}
                      placeholder="0"
                      aria-label="Manual log minutes"
                      value={taskLogMinutes}
                      onChange={(e) => {
                        setTaskLogMinutes(e.target.value);
                        setTaskLogFeedback('');
                      }}
                      className={`${inputClass} pl-3 pr-10 font-mono tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`}
                    />
                    <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11.5px] font-mono text-slate-400 dark:text-[#64748B]">
                      min
                    </span>
                  </div>
                  <div>
                    <input
                      type="date"
                      aria-label="Manual log date"
                      value={taskLogDateKey}
                      onChange={(e) => setTaskLogDateKey(e.target.value)}
                      className={`${inputClass} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <input
                      type="time"
                      aria-label="Manual log start time"
                      value={taskLogStartClock}
                      onChange={(e) => setTaskLogStartClock(e.target.value)}
                      className={`${inputClass} font-mono tabular-nums`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                  <div className="sm:col-span-4">
                    <select
                      aria-label="Manual log work category"
                      value={taskLogWorkType}
                      onChange={(e) => setTaskLogWorkType(e.target.value as WorkType)}
                      className={inputClass}
                    >
                      {(Object.keys(WORK_TYPE_META) as WorkType[]).map((key) => (
                        <option key={key} value={key}>
                          {WORK_TYPE_META[key].shortLabel}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-5">
                    <input
                      type="text"
                      maxLength={FIELD_LIMITS.ENTRY_DESCRIPTION_MAX}
                      value={taskLogNote}
                      onChange={(e) => setTaskLogNote(e.target.value)}
                      placeholder="Session note (optional)"
                      aria-label="Manual log description"
                      className={inputClass}
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <button
                      type="button"
                      disabled={addingTaskLog || saving}
                      onClick={() => void handleAddTaskManualLog()}
                      className="w-full h-[38px] inline-flex items-center justify-center gap-1.5 rounded-[4px] border border-sky-500/60 dark:border-[#42D5F5]/65 bg-sky-600/12 dark:bg-[#42D5F5]/14 hover:bg-sky-600/20 dark:hover:bg-[#42D5F5]/25 disabled:opacity-50 px-3 text-[12.5px] font-semibold text-sky-700 dark:text-[#42D5F5] transition-colors whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{addingTaskLog ? 'Adding...' : 'Add Log'}</span>
                    </button>
                  </div>
                </div>

                {taskLogFeedback && (
                  <p className="text-[12px] font-medium text-emerald-600 dark:text-[#34D399]">
                    {taskLogFeedback}
                  </p>
                )}

                {taskEntries.length > 0 && (
                  <div className="pt-3 border-t border-slate-200 dark:border-[#293746] space-y-2">
                    <div className="text-[12px] font-medium text-slate-500 dark:text-[#9BB0C6]">
                      Logged Time Entries ({taskEntries.length})
                    </div>
                    <div className="space-y-1.5 max-h-56 overflow-y-auto cadence-thin-scroll pr-0.5">
                      {taskEntries.map((entry) => {
                        const isEditingThisEntry = editingTaskEntryId === entry.id;
                        if (isEditingThisEntry) {
                          return (
                            <div
                              key={entry.id}
                              className="rounded-[4px] border border-sky-500/60 dark:border-[#42D5F5]/65 bg-white dark:bg-[#111821] p-2.5 space-y-2"
                            >
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                <div className="relative">
                                  <input
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    max={24}
                                    value={editTaskEntryHours}
                                    onChange={(e) => setEditTaskEntryHours(e.target.value)}
                                    aria-label="Edit log hours"
                                    className={`${compactInputClass} pr-8 font-mono tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`}
                                  />
                                  <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] font-mono text-slate-400 dark:text-[#64748B]">
                                    hrs
                                  </span>
                                </div>
                                <div className="relative">
                                  <input
                                    type="number"
                                    inputMode="numeric"
                                    min={0}
                                    max={59}
                                    value={editTaskEntryMinutes}
                                    onChange={(e) => setEditTaskEntryMinutes(e.target.value)}
                                    aria-label="Edit log minutes"
                                    className={`${compactInputClass} pr-8 font-mono tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`}
                                  />
                                  <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] font-mono text-slate-400 dark:text-[#64748B]">
                                    min
                                  </span>
                                </div>
                                <input
                                  type="date"
                                  value={editTaskEntryDateKey}
                                  onChange={(e) => setEditTaskEntryDateKey(e.target.value)}
                                  aria-label="Edit log date"
                                  className={`${compactInputClass} px-2 text-[12px] font-mono tabular-nums`}
                                />
                                <input
                                  type="time"
                                  value={editTaskEntryStartClock}
                                  onChange={(e) => setEditTaskEntryStartClock(e.target.value)}
                                  aria-label="Edit log start time"
                                  className={`${compactInputClass} px-2 text-[12px] font-mono tabular-nums`}
                                />
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <select
                                  value={editTaskEntryWorkType}
                                  onChange={(e) =>
                                    setEditTaskEntryWorkType(e.target.value as WorkType)
                                  }
                                  aria-label="Edit log work category"
                                  className="rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] px-2 py-1.5 text-[12px] text-slate-900 dark:text-[#F0F5FA] focus:border-sky-500 dark:focus:border-[#42D5F5] focus:outline-none"
                                >
                                  {(Object.keys(WORK_TYPE_META) as WorkType[]).map((key) => (
                                    <option key={key} value={key}>
                                      {WORK_TYPE_META[key].shortLabel}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="text"
                                  maxLength={FIELD_LIMITS.ENTRY_DESCRIPTION_MAX}
                                  value={editTaskEntryNote}
                                  onChange={(e) => setEditTaskEntryNote(e.target.value)}
                                  placeholder="Session note"
                                  aria-label="Edit log description"
                                  className="flex-1 min-w-[120px] rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] px-2.5 py-1.5 text-[12px] text-slate-900 dark:text-[#F0F5FA] focus:border-sky-500 dark:focus:border-[#42D5F5] focus:outline-none"
                                />
                                <button
                                  type="button"
                                  disabled={savingTaskEntryEdit}
                                  onClick={() => void handleSaveTaskEntryEdit()}
                                  className="px-3 py-1.5 rounded-[4px] bg-sky-600 dark:bg-[#42D5F5] hover:bg-sky-700 dark:hover:bg-[#6BE0FA] disabled:opacity-50 text-[12px] font-semibold text-white dark:text-[#0B0F14] transition-colors"
                                >
                                  {savingTaskEntryEdit ? 'Saving...' : 'Save'}
                                </button>
                                <button
                                  type="button"
                                  disabled={savingTaskEntryEdit}
                                  onClick={() => setEditingTaskEntryId(null)}
                                  className="px-2.5 py-1.5 rounded-[4px] border border-slate-300 dark:border-[#293746] text-[12px] text-slate-600 dark:text-[#CBD5E1] hover:bg-slate-100 dark:hover:bg-[#151E28] transition-colors"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          );
                        }

                        const entrySubTitle =
                          resolvedTask && entry.subTaskId
                            ? subTaskTitleMap?.get(entry.subTaskId) || 'Sub-task'
                            : null;

                        return (
                          <div
                            key={entry.id}
                            className="flex items-center justify-between gap-2 rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-white dark:bg-[#151E28] px-3 py-2"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[12.5px] text-slate-800 dark:text-[#F0F5FA] truncate">
                                  {entry.description || 'Logged working session'}
                                </span>
                                {entrySubTitle && (
                                  <span
                                    title={`Tracked on sub-task: ${entrySubTitle}`}
                                    className="px-1.5 py-0.2 rounded-[3px] text-[10px] font-mono border border-sky-500/35 bg-sky-500/10 text-sky-700 dark:text-[#42D5F5] shrink-0 max-w-[140px] truncate"
                                  >
                                    Sub: {entrySubTitle}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6] truncate">
                                {formatShortDate(entry.dateKey)} ·{' '}
                                {formatTimeRange(entry.startTime, entry.endTime)} ·{' '}
                                {WORK_TYPE_META[entry.workType].shortLabel}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-[12.5px] font-mono tabular-nums font-semibold text-slate-900 dark:text-[#F0F5FA]">
                                {formatHoursMinutes(entry.durationSeconds)}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleStartEditTaskEntry(entry.id)}
                                title="Edit this time log"
                                aria-label="Edit time log"
                                className="p-1 rounded-[4px] text-slate-400 dark:text-[#9BB0C6] hover:text-sky-600 dark:hover:text-[#42D5F5] hover:bg-slate-100 dark:hover:bg-[#111821] transition-colors"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteTaskEntry(entry.id)}
                                title="Delete this time log"
                                aria-label="Delete time log"
                                className="p-1 rounded-[4px] text-slate-400 dark:text-[#9BB0C6] hover:text-rose-600 dark:hover:text-[#F87171] hover:bg-slate-100 dark:hover:bg-[#111821] transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================= TIME ENTRY ================= */}
          {resolvedEntry && !isEditing && (
            <div className="space-y-4">
              <div>
                <div className={labelClass}>
                  {entryProject ? `${entryProject.client} · ${entryProject.name}` : 'Unknown Project'}
                  {entryTask ? ` › ${entryTask.title}` : ''}
                </div>
                <div className="text-[16px] font-semibold text-slate-900 dark:text-[#F0F5FA] break-words">
                  {resolvedEntry.description || 'Focused work session'}
                </div>
              </div>

              <div className={`${sectionCardClass} grid grid-cols-2 sm:grid-cols-4 gap-2.5`}>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Duration
                  </div>
                  <div className="mt-1 text-[14px] font-mono font-semibold text-sky-600 dark:text-[#42D5F5] tabular-nums">
                    {formatHoursMinutes(resolvedEntry.durationSeconds)}
                  </div>
                </div>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Date
                  </div>
                  <div className="mt-1 text-[13px] font-mono font-medium text-slate-900 dark:text-[#F0F5FA] tabular-nums">
                    {formatShortDate(resolvedEntry.dateKey)}
                  </div>
                </div>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Time Range
                  </div>
                  <div className="mt-1 text-[13px] font-mono font-medium text-slate-900 dark:text-[#F0F5FA] tabular-nums">
                    {formatTimeRange(resolvedEntry.startTime, resolvedEntry.endTime)}
                  </div>
                </div>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Category &amp; Billing
                  </div>
                  <div className="mt-1 text-[13px] font-medium text-slate-900 dark:text-[#F0F5FA]">
                    {WORK_TYPE_META[resolvedEntry.workType].shortLabel} ·{' '}
                    {resolvedEntry.billable ? 'Billable' : 'Non-billable'}
                  </div>
                </div>
              </div>

              {resolvedEntry.activity && (
                <div className={sectionCardClass}>
                  <div className="text-[11.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Recorded Activity Metrics
                  </div>
                  <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[13px] font-mono text-slate-800 dark:text-[#CBD5E1] tabular-nums">
                    <div>Moves: {resolvedEntry.activity.mouseMoves.toLocaleString()}</div>
                    <div>Clicks: {resolvedEntry.activity.mouseClicks.toLocaleString()}</div>
                    <div>Keys: {resolvedEntry.activity.keyPresses.toLocaleString()}</div>
                    <div>
                      Active:{' '}
                      {resolvedEntry.durationSeconds > 0
                        ? `${Math.min(
                            100,
                            Math.round(
                              (resolvedEntry.activity.activeSeconds / resolvedEntry.durationSeconds) *
                                100
                            )
                          )}%`
                        : '—'}
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 pt-2.5 border-t border-slate-200 dark:border-[#293746] text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]">
                <div>Created: {formatTimestamp(resolvedEntry.createdAt)}</div>
                <div>Updated: {formatTimestamp(resolvedEntry.updatedAt)}</div>
              </div>
            </div>
          )}

          {resolvedEntry && isEditing && (
            <div className="space-y-4">
              <div>
                <label className={labelClass}>Session Description</label>
                <input
                  type="text"
                  value={entryDesc}
                  onChange={(e) => setEntryDesc(e.target.value)}
                  className={inputClass}
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelClass}>Project</label>
                  <select
                    value={entryProjectId}
                    onChange={(e) => {
                      setEntryProjectId(e.target.value);
                      setEntryTaskId('');
                    }}
                    className={inputClass}
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.client} · {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Linked To-Do</label>
                  <select
                    value={entryTaskId}
                    onChange={(e) => setEntryTaskId(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">General / Unassigned</option>
                    {projectTasksForEntryEdit.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className={labelClass}>Date</label>
                  <input
                    type="date"
                    value={entryDateKey}
                    onChange={(e) => setEntryDateKey(e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelClass}>Start Time</label>
                  <input
                    type="time"
                    value={entryStartClock}
                    onChange={(e) => setEntryStartClock(e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelClass}>Duration (minutes)</label>
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    value={entryDurationMin}
                    onChange={(e) => setEntryDurationMin(e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div>
                  <label className={labelClass}>Work Category</label>
                  <select
                    value={entryWorkType}
                    onChange={(e) => setEntryWorkType(e.target.value as WorkType)}
                    className={inputClass}
                  >
                    {(Object.keys(WORK_TYPE_META) as WorkType[]).map((wt) => (
                      <option key={wt} value={wt}>
                        {WORK_TYPE_META[wt].label}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="inline-flex items-center gap-2 cursor-pointer select-none text-[12.5px] text-slate-600 dark:text-[#CBD5E1] pt-4">
                  <input
                    type="checkbox"
                    checked={entryBillable}
                    onChange={(e) => setEntryBillable(e.target.checked)}
                    className="w-3.5 h-3.5 rounded border-slate-300 dark:border-[#293746] text-sky-500 focus:ring-sky-500"
                  />
                  <span>Billable session</span>
                </label>
              </div>
            </div>
          )}

          {/* ================= FINANCE ENTRY ================= */}
          {resolvedTx && !isEditing && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className={labelClass}>
                    {resolvedTx.bank} · {resolvedTx.source === 'imap' ? 'Bank Email' : 'Manual Entry'} · ID: {resolvedTx.transactionId}
                  </div>
                  <div className="text-[16px] font-semibold text-slate-900 dark:text-[#F0F5FA] break-words">
                    {resolvedTx.description}
                  </div>
                </div>
                <div
                  className={`text-[18px] font-mono font-semibold tabular-nums shrink-0 ${
                    resolvedTx.type === 'Credit'
                      ? 'text-emerald-600 dark:text-[#34D399]'
                      : resolvedTx.type === 'Transfer'
                        ? 'text-slate-600 dark:text-[#CBD5E1]'
                        : 'text-rose-600 dark:text-[#F87171]'
                  }`}
                >
                  {resolvedTx.type === 'Credit' ? '+' : resolvedTx.type === 'Debit' ? '-' : ''}
                  {formatBdt(resolvedTx.amount, true)}
                </div>
              </div>

              <div className={`${sectionCardClass} grid grid-cols-2 sm:grid-cols-4 gap-2.5`}>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6] flex items-center gap-1">
                    <Calendar className="w-3 h-3" /> Date
                  </div>
                  <div className="mt-1 text-[13px] font-mono font-medium text-slate-900 dark:text-[#F0F5FA] tabular-nums">
                    {resolvedTx.date}
                  </div>
                </div>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Bank
                  </div>
                  <div className="mt-1 text-[13px] font-medium text-slate-900 dark:text-[#F0F5FA]">
                    {resolvedTx.bank}
                  </div>
                </div>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Type
                  </div>
                  <div className="mt-1 text-[13px] font-medium text-slate-900 dark:text-[#F0F5FA]">
                    {resolvedTx.type}
                  </div>
                </div>
                <div className={statCardClass}>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Category
                  </div>
                  <div className="mt-1 text-[13px] font-medium text-slate-900 dark:text-[#F0F5FA]">
                    {resolvedTx.category}
                  </div>
                </div>
              </div>

              {resolvedTx.splits && resolvedTx.splits.length > 0 && (
                <div className={`${sectionCardClass} space-y-2.5`}>
                  <div className="flex items-center justify-between text-[11.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    <span>Expense Breakdown Splits ({resolvedTx.splits.length})</span>
                    <span className="tabular-nums">
                      Allocated:{' '}
                      {formatBdt(
                        resolvedTx.splits.reduce((s, sp) => s + sp.amount, 0),
                        true
                      )}
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {resolvedTx.splits.map((sp) => (
                      <div
                        key={sp.id}
                        className="flex items-center justify-between gap-3 px-3 py-2 rounded-[4px] bg-white dark:bg-[#151E28] border border-slate-200/90 dark:border-[#293746] text-[13px]"
                      >
                        <div className="min-w-0 truncate text-slate-800 dark:text-[#F0F5FA]">
                          {sp.description}
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="text-[11.5px] font-mono text-slate-500 dark:text-[#9BB0C6]">
                            {sp.category}
                          </span>
                          <span className="font-mono font-semibold text-slate-900 dark:text-[#F0F5FA] tabular-nums">
                            {formatBdt(sp.amount, true)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 pt-2.5 border-t border-slate-200 dark:border-[#293746] text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]">
                <div>Created: {formatTimestamp(resolvedTx.createdAt)}</div>
                <div>Updated: {formatTimestamp(resolvedTx.updatedAt)}</div>
              </div>
            </div>
          )}

          {resolvedTx && isEditing && (
            <div className="space-y-4">
              <div>
                <label className={labelClass}>Description</label>
                <input
                  type="text"
                  value={txDesc}
                  onChange={(e) => setTxDesc(e.target.value)}
                  className={inputClass}
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className={labelClass}>Date</label>
                  <input
                    type="date"
                    value={txDate}
                    onChange={(e) => setTxDate(e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label className={labelClass}>Bank</label>
                  <select
                    value={txBank}
                    onChange={(e) => setTxBank(e.target.value as BdtBankName)}
                    className={inputClass}
                  >
                    {ALL_BDT_BANKS.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Amount (BDT)</label>
                  <input
                    type="number"
                    min={0.01}
                    step="any"
                    value={txAmount}
                    onChange={(e) => setTxAmount(e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className={labelClass}>Type</label>
                  <select
                    value={txType}
                    onChange={(e) => setTxType(e.target.value as BdtTransactionType)}
                    className={inputClass}
                  >
                    <option value="Debit">Debit</option>
                    <option value="Credit">Credit</option>
                    <option value="Transfer">Transfer</option>
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Category</label>
                  <select
                    value={txCategory}
                    onChange={(e) => setTxCategory(e.target.value)}
                    className={inputClass}
                  >
                    {ALL_BDT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Transaction ID</label>
                  <input
                    type="text"
                    value={txIdField}
                    onChange={(e) => setTxIdField(e.target.value)}
                    className={`${inputClass} font-mono tabular-nums`}
                  />
                </div>
              </div>

              {/* Expense Breakdown Splits Editor */}
              <div className={`${sectionCardClass} space-y-3`}>
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
                    Expense Breakdown Splits
                  </span>
                  <span className="text-[12px] font-mono text-slate-500 dark:text-[#9BB0C6] tabular-nums">
                    Split total:{' '}
                    <span className="text-sky-600 dark:text-[#42D5F5] font-semibold">
                      {formatBdt(
                        txSplits.reduce((sum, sp) => sum + (Number(sp.amount) || 0), 0),
                        true
                      )}
                    </span>
                  </span>
                </div>

                {txSplits.length > 0 && (
                  <div className="space-y-2">
                    {txSplits.map((sp, idx) => (
                      <div key={sp.id} className="grid grid-cols-12 gap-2 items-center">
                        <input
                          type="text"
                          value={sp.description}
                          onChange={(e) =>
                            setTxSplits((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, description: e.target.value } : row
                              )
                            )
                          }
                          className={`col-span-5 ${compactInputClass}`}
                          placeholder="Item"
                        />
                        <select
                          value={sp.category}
                          onChange={(e) =>
                            setTxSplits((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, category: e.target.value } : row
                              )
                            )
                          }
                          className={`col-span-3 ${compactInputClass}`}
                        >
                          {ALL_BDT_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={0.01}
                          step="any"
                          value={sp.amount}
                          onChange={(e) =>
                            setTxSplits((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, amount: Number(e.target.value) || 0 } : row
                              )
                            )
                          }
                          className={`col-span-3 ${compactInputClass} font-mono tabular-nums`}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setTxSplits((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="col-span-1 p-1.5 rounded-[4px] text-slate-400 dark:text-[#9BB0C6] hover:text-rose-600 dark:hover:text-[#F87171] hover:bg-slate-100 dark:hover:bg-[#151E28] flex items-center justify-center transition-colors"
                          title="Remove split item"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-12 gap-2 items-center pt-2.5 border-t border-slate-200 dark:border-[#293746]">
                  <input
                    type="text"
                    value={newSplitDesc}
                    onChange={(e) => setNewSplitDesc(e.target.value)}
                    placeholder="Add split item..."
                    className={`col-span-5 ${compactInputClass}`}
                  />
                  <select
                    value={newSplitCat}
                    onChange={(e) => setNewSplitCat(e.target.value)}
                    className={`col-span-3 ${compactInputClass}`}
                  >
                    {ALL_BDT_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={0.01}
                    step="any"
                    value={newSplitAmt}
                    onChange={(e) => setNewSplitAmt(e.target.value)}
                    placeholder="BDT"
                    className={`col-span-3 ${compactInputClass} font-mono tabular-nums`}
                  />
                  <button
                    type="button"
                    onClick={handleAddSplitInEdit}
                    className="col-span-1 h-[34px] rounded-[4px] border border-sky-500/60 dark:border-[#42D5F5]/65 bg-sky-600/12 dark:bg-[#42D5F5]/14 hover:bg-sky-600/20 dark:hover:bg-[#42D5F5]/25 text-sky-700 dark:text-[#42D5F5] flex items-center justify-center transition-colors"
                    title="Add breakdown item"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </form>

        {/* Footer Action Bar (matches ManualEntryModal) */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-[#293746] bg-slate-50/80 dark:bg-[#151E28]/70 shrink-0">
          {confirmingDelete ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-[13px] text-rose-700 dark:text-rose-200">
                Permanently delete this {kindMeta.label.replace(' Details', '').toLowerCase()}? This cannot be undone.
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmingDelete(false)}
                  className={secondaryBtnClass}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleConfirmDelete}
                  className="h-8.5 px-4 rounded-[4px] bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-[13px] font-semibold text-white transition-colors whitespace-nowrap"
                >
                  {saving ? 'Deleting...' : 'Confirm Delete'}
                </button>
              </div>
            </div>
          ) : isEditing ? (
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setIsEditing(false);
                  setErrorMsg('');
                }}
                className={secondaryBtnClass}
              >
                Cancel
              </button>
              <button
                type="submit"
                form="cadence-item-details-form"
                disabled={saving}
                className={primaryBtnClass}
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleEnterEdit}
                  className={primaryBtnClass}
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Edit
                </button>
                {resolvedProject && !isProtectedMisc && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleToggleProjectCompleted}
                    title={
                      resolvedProject.completed
                        ? 'Untick to mark project as currently running'
                        : 'Tick to mark project as successfully completed'
                    }
                    className={`h-8.5 px-3.5 inline-flex items-center gap-1.5 rounded-[4px] border text-[13px] font-medium transition-colors whitespace-nowrap ${
                      resolvedProject.completed
                        ? 'border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-[#34D399] hover:bg-emerald-500/20'
                        : 'border-slate-300 dark:border-[#293746] text-slate-700 dark:text-[#CBD5E1] hover:bg-slate-100 dark:hover:bg-[#151E28]'
                    }`}
                  >
                    {resolvedProject.completed ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-[#34D399]" />
                        Completed
                      </>
                    ) : (
                      <>
                        <Circle className="w-3.5 h-3.5 text-slate-400 dark:text-[#9BB0C6]" />
                        Mark Complete
                      </>
                    )}
                  </button>
                )}
                {!isProtectedMisc && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleToggleArchive}
                    className={secondaryBtnClass}
                  >
                    {isArchived ? (
                      <>
                        <ArchiveRestore className="w-3.5 h-3.5 text-emerald-600 dark:text-[#34D399]" />
                        Unarchive
                      </>
                    ) : (
                      <>
                        <Archive className="w-3.5 h-3.5 text-amber-600 dark:text-[#F5B942]" />
                        Archive
                      </>
                    )}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {!isProtectedMisc && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setConfirmingDelete(true)}
                    className={dangerOutlineBtnClass}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className={secondaryBtnClass}
                >
                  Close
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
