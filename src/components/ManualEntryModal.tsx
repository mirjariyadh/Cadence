import React, { useEffect, useMemo, useState } from 'react';
import { Clock, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  formatHoursMinutes,
  formatShortDate,
  formatTimeRange,
  toDateKey,
} from '../lib/formatters';
import {
  FIELD_LIMITS,
  WORK_TYPE_META,
  type TimeEntry,
  type WorkType,
} from '../types/models';

interface ManualEntryModalProps {
  open: boolean;
  editingEntry: TimeEntry | null;
  defaultProjectId?: string;
  defaultTaskId?: string;
  defaultSubTaskId?: string;
  defaultDescription?: string;
  defaultBillable?: boolean;
  onClose: () => void;
}

export function ManualEntryModal({
  open,
  editingEntry,
  defaultProjectId,
  defaultTaskId,
  defaultSubTaskId,
  defaultDescription,
  defaultBillable,
  onClose,
}: ManualEntryModalProps) {
  const { projects, tasks, timeEntries, createManualEntry, updateEntry, deleteEntry } =
    useWorkspace();

  const activeProjects = projects.filter((p) => p.status === 'active');
  const selectableProjects = editingEntry
    ? projects
    : activeProjects.length > 0
      ? activeProjects
      : projects;

  // Main form state (used for standalone editingEntry OR Add Manual Time Log)
  const [projectId, setProjectId] = useState('');
  const [taskId, setTaskId] = useState('');
  const [subTaskId, setSubTaskId] = useState('');
  const [dateKey, setDateKey] = useState(toDateKey(new Date()));
  const [startTimeStr, setStartTimeStr] = useState('09:00');
  const [hours, setHours] = useState('');
  const [minutes, setMinutes] = useState('');
  const [workType, setWorkType] = useState<WorkType>('deep_work');
  const [billable, setBillable] = useState(true);
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [saving, setSaving] = useState(false);

  // Inline Logged Time Entry editor state (matches Details/Settings modal pattern)
  const [editingLoggedEntryId, setEditingLoggedEntryId] = useState<string | null>(null);
  const [editRowHours, setEditRowHours] = useState('0');
  const [editRowMinutes, setEditRowMinutes] = useState('30');
  const [editRowDateKey, setEditRowDateKey] = useState(toDateKey(new Date()));
  const [editRowStartClock, setEditRowStartClock] = useState('09:00');
  const [editRowWorkType, setEditRowWorkType] = useState<WorkType>('deep_work');
  const [editRowNote, setEditRowNote] = useState('');
  const [editRowBillable, setEditRowBillable] = useState(true);
  const [savingRowEdit, setSavingRowEdit] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError('');
    setFeedback('');
    setEditingLoggedEntryId(null);
    if (editingEntry) {
      setProjectId(editingEntry.projectId);
      setTaskId(editingEntry.taskId);
      setSubTaskId(editingEntry.subTaskId || '');
      setDateKey(editingEntry.dateKey);
      const start = new Date(editingEntry.startTime);
      if (!Number.isNaN(start.getTime())) {
        const hh = String(start.getHours()).padStart(2, '0');
        const mm = String(start.getMinutes()).padStart(2, '0');
        setStartTimeStr(`${hh}:${mm}`);
      } else {
        setStartTimeStr('09:00');
      }
      const totalMins = Math.max(1, Math.round(editingEntry.durationSeconds / 60));
      setHours(String(Math.floor(totalMins / 60)));
      setMinutes(String(totalMins % 60));
      setWorkType(editingEntry.workType);
      setBillable(editingEntry.billable);
      setDescription(editingEntry.description);
    } else {
      const defaultIsActive = activeProjects.some((p) => p.id === defaultProjectId);
      const defaultExists = projects.some((p) => p.id === defaultProjectId);
      const initialProject =
        (defaultIsActive
          ? defaultProjectId
          : defaultTaskId && defaultExists
            ? defaultProjectId
            : '') ||
        activeProjects[0]?.id ||
        projects[0]?.id ||
        '';
      setProjectId(initialProject);
      setTaskId(defaultTaskId || '');
      setSubTaskId(defaultSubTaskId || '');
      setDateKey(toDateKey(new Date()));
      setStartTimeStr('09:00');
      setHours('');
      setMinutes('');
      setWorkType('deep_work');
      setBillable(defaultBillable !== undefined ? defaultBillable : true);
      setDescription('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    editingEntry,
    defaultProjectId,
    defaultTaskId,
    defaultSubTaskId,
    defaultDescription,
    defaultBillable,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (editingLoggedEntryId) {
          setEditingLoggedEntryId(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, editingLoggedEntryId, onClose]);

  const projectTasks = useMemo(
    () => tasks.filter((t) => t.projectId === projectId),
    [tasks, projectId]
  );
  const selectedTask = useMemo(
    () => projectTasks.find((t) => t.id === taskId) || null,
    [projectTasks, taskId]
  );
  const availableSubTasks = selectedTask?.subTasks ?? [];

  const subTaskTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const sub of availableSubTasks) {
      map.set(sub.id, sub.title);
    }
    return map;
  }, [availableSubTasks]);

  // Logged time entries scoped to the currently selected task (and sub-task if picked)
  const loggedEntriesForTarget = useMemo(() => {
    if (!taskId) return [];
    return timeEntries
      .filter((entry) => {
        if (entry.archived) return false;
        if (entry.taskId !== taskId) return false;
        if (subTaskId && entry.subTaskId !== subTaskId) return false;
        return true;
      })
      .sort((a, b) => b.startTime.localeCompare(a.startTime));
  }, [timeEntries, taskId, subTaskId]);

  const { totalLoggedSeconds, parentDirectSeconds, parentSubTaskSeconds } = useMemo(() => {
    let direct = 0;
    let sub = 0;
    for (const entry of loggedEntriesForTarget) {
      if (entry.subTaskId) sub += entry.durationSeconds;
      else direct += entry.durationSeconds;
    }
    return {
      totalLoggedSeconds: direct + sub,
      parentDirectSeconds: direct,
      parentSubTaskSeconds: sub,
    };
  }, [loggedEntriesForTarget]);

  if (!open) return null;

  const buildTimestampRange = (dKey: string, clockStr: string, totalSeconds: number) => {
    const safeDateKey = /^\d{4}-\d{2}-\d{2}$/.test(dKey) ? dKey : toDateKey(new Date());
    const [y, m, d] = safeDateKey.split('-').map(Number);
    const [hh, mm] = clockStr.split(':').map(Number);
    const start = new Date(y, m - 1, d, Number.isFinite(hh) ? hh : 9, Number.isFinite(mm) ? mm : 0, 0, 0);
    const end = new Date(start.getTime() + totalSeconds * 1000);
    return { safeDateKey, startIso: start.toISOString(), endIso: end.toISOString() };
  };

  const handleStartEditRow = (entry: TimeEntry) => {
    setError('');
    setFeedback('');
    setEditingLoggedEntryId(entry.id);
    const totalMins = Math.max(1, Math.round(entry.durationSeconds / 60));
    setEditRowHours(String(Math.floor(totalMins / 60)));
    setEditRowMinutes(String(totalMins % 60));
    setEditRowDateKey(entry.dateKey);
    const start = new Date(entry.startTime);
    if (!Number.isNaN(start.getTime())) {
      setEditRowStartClock(
        `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`
      );
    } else {
      setEditRowStartClock('09:00');
    }
    setEditRowWorkType(entry.workType);
    setEditRowNote(entry.description || '');
    setEditRowBillable(entry.billable);
  };

  const handleSaveRowEdit = async () => {
    if (!editingLoggedEntryId) return;
    const target = loggedEntriesForTarget.find((e) => e.id === editingLoggedEntryId);
    if (!target) {
      setEditingLoggedEntryId(null);
      return;
    }
    const hrs = Math.max(0, Number(editRowHours) || 0);
    const mins = Math.max(0, Number(editRowMinutes) || 0);
    const totalSeconds = Math.round(hrs * 3600 + mins * 60);
    if (totalSeconds < 60 || totalSeconds > FIELD_LIMITS.MAX_DURATION_SECONDS) {
      setError('Duration must be between 1 minute and 24 hours.');
      return;
    }

    setSavingRowEdit(true);
    setError('');
    setFeedback('');
    try {
      const { safeDateKey, startIso, endIso } = buildTimestampRange(
        editRowDateKey,
        editRowStartClock,
        totalSeconds
      );
      await updateEntry(target.id, {
        projectId: target.projectId,
        taskId: target.taskId,
        subTaskId: target.subTaskId,
        description: editRowNote.trim() || target.description || 'Logged working session',
        workType: editRowWorkType,
        billable: editRowBillable,
        dateKey: safeDateKey,
        startTime: startIso,
        endTime: endIso,
        durationSeconds: totalSeconds,
      });
      setEditingLoggedEntryId(null);
      setFeedback(
        `Updated log to ${formatHoursMinutes(totalSeconds)} (${formatShortDate(safeDateKey)}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update time log.');
    } finally {
      setSavingRowEdit(false);
    }
  };

  const handleDeleteRow = async (entryId: string) => {
    setError('');
    setFeedback('');
    try {
      await deleteEntry(entryId);
      if (editingLoggedEntryId === entryId) {
        setEditingLoggedEntryId(null);
      }
      setFeedback('Deleted time log.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete time log.');
    }
  };

  const createCurrentLogEntry = async (): Promise<boolean> => {
    setError('');
    setFeedback('');
    if (!projectId) {
      setError('Select a project before logging hours.');
      return false;
    }

    const totalSeconds = Math.round((Number(hours) || 0) * 3600 + (Number(minutes) || 0) * 60);
    if (totalSeconds < 60 || totalSeconds > FIELD_LIMITS.MAX_DURATION_SECONDS) {
      setError('Duration must be between 1 minute and 24 hours.');
      return false;
    }

    const { safeDateKey, startIso, endIso } = buildTimestampRange(
      dateKey,
      startTimeStr,
      totalSeconds
    );

    setSaving(true);
    try {
      const validSubTaskId =
        taskId && subTaskId && availableSubTasks.some((s) => s.id === subTaskId) ? subTaskId : '';
      const fallbackDesc =
        description.trim() ||
        defaultDescription?.trim() ||
        (selectedTask
          ? validSubTaskId && subTaskTitleMap.get(validSubTaskId)
            ? `${selectedTask.title} › ${subTaskTitleMap.get(validSubTaskId)}`
            : selectedTask.title
          : 'Logged working session');
      const payload = {
        projectId,
        taskId,
        subTaskId: validSubTaskId || undefined,
        description: fallbackDesc,
        workType,
        billable,
        dateKey: safeDateKey,
        startTime: startIso,
        endTime: endIso,
        durationSeconds: totalSeconds,
      };
      if (editingEntry) {
        await updateEntry(editingEntry.id, payload);
      } else {
        await createManualEntry(payload);
        setHours('');
        setMinutes('');
        setDescription('');
        setFeedback(
          `Added ${formatHoursMinutes(totalSeconds)} log (${formatShortDate(safeDateKey)}).`
        );
      }
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save time entry.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleAddLogStayOpen = async () => {
    await createCurrentLogEntry();
  };

  const handleFormSaveAndClose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingLoggedEntryId) {
      await handleSaveRowEdit();
      return;
    }
    if (!editingEntry) {
      const draftTotalSeconds = Math.round((Number(hours) || 0) * 3600 + (Number(minutes) || 0) * 60);
      if (draftTotalSeconds <= 0) {
        onClose();
        return;
      }
    }
    const ok = await createCurrentLogEntry();
    if (ok) {
      onClose();
    }
  };

  const inputClass =
    'w-full px-2.5 py-2 text-[13px] bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] placeholder:text-slate-400 dark:placeholder:text-[#64748B] border border-slate-300 dark:border-[#293746] rounded-[4px] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]';

  return (
    <div
      className="fixed inset-0 z-[96] flex items-center justify-center bg-slate-900/45 dark:bg-[#0B0F14]/75 backdrop-blur-xs p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="manual-entry-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white dark:bg-[#111821] border border-slate-200 dark:border-[#293746] rounded-[4px] shadow-[0_24px_60px_-14px_rgba(0,0,0,0.85)] overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-[#151E28] border-b border-slate-200 dark:border-[#293746] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Clock className="w-4 h-4 text-sky-500 dark:text-[#42D5F5] shrink-0" />
            <h2
              id="manual-entry-title"
              className="text-[12px] font-mono font-semibold uppercase tracking-[0.13em] text-slate-900 dark:text-[#42D5F5] truncate"
            >
              {editingEntry ? 'Edit Time Entry' : 'Manual Time Log'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 dark:text-[#9BB0C6] hover:text-slate-700 dark:hover:text-white rounded-[4px]"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <form
          onSubmit={(e) => void handleFormSaveAndClose(e)}
          className="overflow-y-auto cadence-thin-scroll flex-1 p-5 space-y-4"
        >
          {error && (
            <div className="p-2.5 rounded-[4px] bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-[12.5px] text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Target Project / Task / Sub-task Selectors */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="entry-project"
                className="block text-[11.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6] mb-1"
              >
                Project
              </label>
              <select
                id="entry-project"
                value={projectId}
                onChange={(e) => {
                  setProjectId(e.target.value);
                  setTaskId('');
                  setSubTaskId('');
                  setEditingLoggedEntryId(null);
                }}
                className={inputClass}
                required
              >
                <option value="">Select project...</option>
                {selectableProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.status === 'archived' ? ' (Archived)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="entry-task"
                className="block text-[11.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6] mb-1"
              >
                Linked Task
              </label>
              <select
                id="entry-task"
                value={taskId}
                onChange={(e) => {
                  setTaskId(e.target.value);
                  setSubTaskId('');
                  setEditingLoggedEntryId(null);
                }}
                disabled={!projectId}
                className={`${inputClass} disabled:bg-slate-50 dark:disabled:bg-[#0B0F14]/50 disabled:text-slate-400`}
              >
                <option value="">No specific task</option>
                {projectTasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {availableSubTasks.length > 0 && (
            <div>
              <label
                htmlFor="entry-subtask"
                className="block text-[11.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6] mb-1"
              >
                Linked Sub-task
              </label>
              <select
                id="entry-subtask"
                value={subTaskId}
                onChange={(e) => {
                  setSubTaskId(e.target.value);
                  setEditingLoggedEntryId(null);
                }}
                className={inputClass}
              >
                <option value="">Parent task directly (show all task logs)</option>
                {availableSubTasks.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.issueNumber ? `${sub.issueNumber} · ` : ''}
                    {sub.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Add Manual Time Log & Logged Time Entries Card (Matches Details/Settings Layout) */}
          <div className="rounded-[4px] border border-slate-200 dark:border-[#293746] bg-slate-50/70 dark:bg-[#0B0F14]/75 p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-sky-500 dark:text-[#42D5F5] shrink-0" />
                <span className="text-[13.5px] font-medium text-slate-900 dark:text-[#F0F5FA]">
                  {editingEntry ? 'Edit Time Entry' : 'Add Manual Time Log'}
                </span>
              </div>
              {taskId && !editingEntry && (
                <span className="text-[12px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]">
                  Logged:{' '}
                  <span className="text-sky-600 dark:text-[#42D5F5] font-semibold">
                    {formatHoursMinutes(totalLoggedSeconds)}
                  </span>
                  {!subTaskId && parentSubTaskSeconds > 0
                    ? ` (Main: ${
                        parentDirectSeconds > 0 ? formatHoursMinutes(parentDirectSeconds) : '0m'
                      } + Sub: ${formatHoursMinutes(parentSubTaskSeconds)})`
                    : ''}
                  {loggedEntriesForTarget.length > 0
                    ? ` · ${loggedEntriesForTarget.length} ${
                        loggedEntriesForTarget.length === 1 ? 'log' : 'logs'
                      }`
                    : ''}
                </span>
              )}
            </div>

            {/* Duration Presets */}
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
                    (Number(hours) || 0) === Number(preset.h) &&
                    (Number(minutes) || 0) === Number(preset.m) &&
                    (hours !== '' || minutes !== '');
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setHours(preset.h);
                        setMinutes(preset.m);
                        setFeedback('');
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

            {/* 4-Column Compact Hour / Minute / Date / Start Time Row */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="relative">
                <input
                  id="entry-duration-hours"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={24}
                  placeholder="0"
                  aria-label="Manual log hours"
                  value={hours}
                  onChange={(e) => {
                    setHours(e.target.value);
                    setFeedback('');
                  }}
                  className={`${inputClass} pl-3 pr-10 font-mono tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`}
                />
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11.5px] font-mono text-slate-400 dark:text-[#64748B]">
                  hrs
                </span>
              </div>
              <div className="relative">
                <input
                  id="entry-duration-minutes"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={59}
                  placeholder="0"
                  aria-label="Manual log minutes"
                  value={minutes}
                  onChange={(e) => {
                    setMinutes(e.target.value);
                    setFeedback('');
                  }}
                  className={`${inputClass} pl-3 pr-10 font-mono tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`}
                />
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11.5px] font-mono text-slate-400 dark:text-[#64748B]">
                  min
                </span>
              </div>
              <div>
                <input
                  id="entry-date"
                  type="date"
                  aria-label="Manual log date"
                  value={dateKey}
                  onChange={(e) => setDateKey(e.target.value)}
                  className={`${inputClass} font-mono tabular-nums`}
                  required
                />
              </div>
              <div>
                <input
                  id="entry-start"
                  type="time"
                  aria-label="Manual log start time"
                  value={startTimeStr}
                  onChange={(e) => setStartTimeStr(e.target.value)}
                  className={`${inputClass} font-mono tabular-nums`}
                  required
                />
              </div>
            </div>

            {/* Category + Session Note + Add Log / Billable */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
              <div className="sm:col-span-4">
                <select
                  id="entry-worktype"
                  aria-label="Manual log work category"
                  value={workType}
                  onChange={(e) => setWorkType(e.target.value as WorkType)}
                  className={inputClass}
                >
                  {(Object.keys(WORK_TYPE_META) as WorkType[]).map((key) => (
                    <option key={key} value={key}>
                      {WORK_TYPE_META[key].shortLabel}
                    </option>
                  ))}
                </select>
              </div>
              <div className={editingEntry ? 'sm:col-span-8' : 'sm:col-span-5'}>
                <input
                  id="entry-desc"
                  type="text"
                  maxLength={FIELD_LIMITS.ENTRY_DESCRIPTION_MAX}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Session note (optional)"
                  aria-label="Manual log description"
                  className={inputClass}
                />
              </div>
              {!editingEntry && (
                <div className="sm:col-span-3">
                  <button
                    type="button"
                    disabled={saving || savingRowEdit}
                    onClick={() => void handleAddLogStayOpen()}
                    className="w-full h-[38px] inline-flex items-center justify-center gap-1.5 rounded-[4px] border border-sky-500/60 dark:border-[#42D5F5]/65 bg-sky-600/12 dark:bg-[#42D5F5]/14 hover:bg-sky-600/20 dark:hover:bg-[#42D5F5]/25 disabled:opacity-50 px-3 text-[12.5px] font-semibold text-sky-700 dark:text-[#42D5F5] transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{saving ? 'Adding...' : 'Add Log'}</span>
                  </button>
                </div>
              )}
            </div>

            <label className="inline-flex items-center gap-2 cursor-pointer select-none text-[12.5px] text-slate-600 dark:text-[#CBD5E1]">
              <input
                type="checkbox"
                checked={billable}
                onChange={(e) => setBillable(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 dark:border-[#293746] text-sky-500 focus:ring-sky-500"
              />
              <span>Billable working hours</span>
            </label>

            {feedback && (
              <p className="text-[12px] font-medium text-emerald-600 dark:text-[#34D399]">
                {feedback}
              </p>
            )}

            {/* Logged Time Entries List with Inline Edit / Save / Delete (Matches Details/Settings) */}
            {!editingEntry && taskId && (
              <div className="pt-3 border-t border-slate-200 dark:border-[#293746] space-y-2">
                <div className="text-[12px] font-medium text-slate-500 dark:text-[#9BB0C6]">
                  Logged Time Entries ({loggedEntriesForTarget.length})
                </div>

                {loggedEntriesForTarget.length === 0 ? (
                  <p className="py-3 text-center text-[12px] text-slate-400 dark:text-[#64748B] rounded-[4px] border border-dashed border-slate-200 dark:border-[#293746]">
                    No logged time entries for this {subTaskId ? 'sub-task' : 'task'} yet.
                  </p>
                ) : (
                  <div className="space-y-1.5 max-h-56 overflow-y-auto cadence-thin-scroll pr-0.5">
                    {loggedEntriesForTarget.map((entry) => {
                      const isEditingThisEntry = editingLoggedEntryId === entry.id;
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
                                  value={editRowHours}
                                  onChange={(e) => setEditRowHours(e.target.value)}
                                  aria-label="Edit log hours"
                                  className="w-full rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] pl-2.5 pr-8 py-1.5 text-[12.5px] font-mono tabular-nums text-slate-900 dark:text-[#F0F5FA] focus:border-sky-500 dark:focus:border-[#42D5F5] focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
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
                                  value={editRowMinutes}
                                  onChange={(e) => setEditRowMinutes(e.target.value)}
                                  aria-label="Edit log minutes"
                                  className="w-full rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] pl-2.5 pr-8 py-1.5 text-[12.5px] font-mono tabular-nums text-slate-900 dark:text-[#F0F5FA] focus:border-sky-500 dark:focus:border-[#42D5F5] focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                />
                                <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] font-mono text-slate-400 dark:text-[#64748B]">
                                  min
                                </span>
                              </div>
                              <input
                                type="date"
                                value={editRowDateKey}
                                onChange={(e) => setEditRowDateKey(e.target.value)}
                                aria-label="Edit log date"
                                className="w-full rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] px-2 py-1.5 text-[12px] font-mono tabular-nums text-slate-900 dark:text-[#F0F5FA] focus:border-sky-500 dark:focus:border-[#42D5F5] focus:outline-none"
                              />
                              <input
                                type="time"
                                value={editRowStartClock}
                                onChange={(e) => setEditRowStartClock(e.target.value)}
                                aria-label="Edit log start time"
                                className="w-full rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] px-2 py-1.5 text-[12px] font-mono tabular-nums text-slate-900 dark:text-[#F0F5FA] focus:border-sky-500 dark:focus:border-[#42D5F5] focus:outline-none"
                              />
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                value={editRowWorkType}
                                onChange={(e) => setEditRowWorkType(e.target.value as WorkType)}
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
                                value={editRowNote}
                                onChange={(e) => setEditRowNote(e.target.value)}
                                placeholder="Session note"
                                aria-label="Edit log description"
                                className="flex-1 min-w-[120px] rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] px-2.5 py-1.5 text-[12px] text-slate-900 dark:text-[#F0F5FA] focus:border-sky-500 dark:focus:border-[#42D5F5] focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={savingRowEdit}
                                onClick={() => void handleSaveRowEdit()}
                                className="px-3 py-1.5 rounded-[4px] bg-sky-600 dark:bg-[#42D5F5] hover:bg-sky-700 dark:hover:bg-[#6BE0FA] disabled:opacity-50 text-[12px] font-semibold text-white dark:text-[#0B0F14] transition-colors"
                              >
                                {savingRowEdit ? 'Saving...' : 'Save'}
                              </button>
                              <button
                                type="button"
                                disabled={savingRowEdit}
                                onClick={() => setEditingLoggedEntryId(null)}
                                className="px-2.5 py-1.5 rounded-[4px] border border-slate-300 dark:border-[#293746] text-[12px] text-slate-600 dark:text-[#CBD5E1] hover:bg-slate-100 dark:hover:bg-[#151E28] transition-colors"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        );
                      }

                      const entrySubTitle =
                        !subTaskId && entry.subTaskId
                          ? subTaskTitleMap.get(entry.subTaskId) || 'Sub-task'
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
                              onClick={() => handleStartEditRow(entry)}
                              title="Edit this time log"
                              aria-label="Edit time log"
                              className="p-1 rounded-[4px] text-slate-400 dark:text-[#9BB0C6] hover:text-sky-600 dark:hover:text-[#42D5F5] hover:bg-slate-100 dark:hover:bg-[#111821] transition-colors"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteRow(entry.id)}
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
                )}
              </div>
            )}
          </div>

          {/* Modal Footer */}
          <div className="pt-2 border-t border-slate-100 dark:border-[#293746] flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="h-8.5 px-3.5 text-[13px] font-medium text-slate-700 dark:text-[#CBD5E1] border border-slate-300 dark:border-[#293746] hover:bg-slate-100 dark:hover:bg-[#151E28] rounded-[4px] transition-colors whitespace-nowrap"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving || savingRowEdit}
              className="h-8.5 px-4 text-[13px] font-semibold text-white dark:text-[#0B0F14] bg-sky-600 dark:bg-[#42D5F5] hover:bg-sky-700 dark:hover:bg-[#6BE0FA] disabled:opacity-50 rounded-[4px] transition-colors whitespace-nowrap"
            >
              {saving || savingRowEdit
                ? 'Saving...'
                : editingEntry
                  ? 'Save'
                  : editingLoggedEntryId
                    ? 'Save Edit'
                    : 'Save & Close'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
