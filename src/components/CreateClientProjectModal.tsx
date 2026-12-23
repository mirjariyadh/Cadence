import React, { useEffect, useMemo, useState } from 'react';
import { FolderKanban, User, X } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { parseMatchKeywords } from '../lib/autoTrackerUtils';
import {
  CLIENT_TIME_ZONE_OPTIONS,
  getClientLocalTimeInfo,
  stepTimeZoneByHours,
} from '../lib/productivityUtils';
import {
  FIELD_LIMITS,
  PROJECT_PALETTE,
  type BillingType,
  type TaskPriority,
} from '../types/models';

export type CreateEntityModalState =
  | { kind: 'client' }
  | { kind: 'project'; clientId?: string | null }
  | null;

interface CreateClientProjectModalProps {
  modal: CreateEntityModalState;
  onClose: () => void;
  onClientCreated?: (clientId: string) => void;
  onProjectCreated?: (projectId: string, clientId?: string) => void;
}

export function CreateClientProjectModal({
  modal,
  onClose,
  onClientCreated,
  onProjectCreated,
}: CreateClientProjectModalProps) {
  const { settings, clients, projects, createClient, createProject } = useWorkspace();

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Client fields
  const [clientName, setClientName] = useState('');
  const [clientTz, setClientTz] = useState('');
  const [clientCap, setClientCap] = useState('');
  const [clientContextNote, setClientContextNote] = useState('');

  // Project fields
  const [projName, setProjName] = useState('');
  const [projClientId, setProjClientId] = useState('');
  const [projColor, setProjColor] = useState<string>(PROJECT_PALETTE[0]);
  const [projBillingType, setProjBillingType] = useState<BillingType>('fixed');
  const [projRate, setProjRate] = useState(String(settings.defaultHourlyRate || 0));
  const [projFixed, setProjFixed] = useState('1500');
  const [projBudget, setProjBudget] = useState('0');
  const [projWeeklyCap, setProjWeeklyCap] = useState('');
  const [projDeadline, setProjDeadline] = useState('');
  const [projPriority, setProjPriority] = useState<TaskPriority>('medium');
  const [projKeywords, setProjKeywords] = useState('');

  const activeClients = useMemo(() => clients.filter((c) => !c.archived), [clients]);

  // Reset fields whenever modal opens or switches mode
  useEffect(() => {
    if (!modal) return;
    setErrorMsg('');
    setSaving(false);

    if (modal.kind === 'client') {
      setClientName('');
      setClientTz('');
      setClientCap('');
      setClientContextNote('');
    } else {
      const nextColor = PROJECT_PALETTE[projects.length % PROJECT_PALETTE.length];
      setProjName('');
      setProjClientId(modal.clientId || '');
      setProjColor(nextColor);
      setProjBillingType('fixed');
      setProjRate(String(settings.defaultHourlyRate || 0));
      setProjFixed('1500');
      setProjBudget('0');
      setProjWeeklyCap('');
      setProjDeadline('');
      setProjPriority('medium');
      setProjKeywords('');
    }
  }, [modal, projects.length, settings.defaultHourlyRate]);

  // Close on Escape
  useEffect(() => {
    if (!modal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modal, onClose]);

  if (!modal) return null;

  const isClient = modal.kind === 'client';
  const HeaderIcon = isClient ? User : FolderKanban;
  const tzPreview = clientTz ? getClientLocalTimeInfo(clientTz) : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSaving(true);

    try {
      if (isClient) {
        const cleaned = clientName.trim();
        if (!cleaned) {
          setErrorMsg('Client name is required.');
          setSaving(false);
          return;
        }
        const parsedCap = clientCap.trim() ? Number(clientCap) : NaN;
        const weeklyHourCap =
          Number.isFinite(parsedCap) && parsedCap > 0 ? Math.min(168, parsedCap) : undefined;

        const clientId = await createClient(cleaned, {
          timeZone: clientTz || undefined,
          weeklyHourCap,
          contextNote: clientContextNote.trim() || undefined,
        });
        onClientCreated?.(clientId);
        onClose();
      } else {
        const cleaned = projName.trim();
        if (!cleaned) {
          setErrorMsg('Project name is required.');
          setSaving(false);
          return;
        }
        const selectedClientObj = clients.find((c) => c.id === projClientId);
        const parsedCap = projWeeklyCap.trim() ? Number(projWeeklyCap) : NaN;
        const weeklyHourCap =
          Number.isFinite(parsedCap) && parsedCap > 0 ? Math.min(168, parsedCap) : undefined;

        const projectId = await createProject({
          name: cleaned,
          client: selectedClientObj?.name || 'Personal',
          clientId: selectedClientObj?.id || undefined,
          color: projColor,
          billingType: projBillingType,
          hourlyRate: projBillingType === 'hourly' ? Math.max(0, Number(projRate) || 0) : 0,
          fixedAmount: projBillingType === 'fixed' ? Math.max(0, Number(projFixed) || 0) : 0,
          budgetHours: Math.max(0, Number(projBudget) || 0),
          weeklyHourCap,
          matchKeywords: parseMatchKeywords(projKeywords),
          deadline: projDeadline,
          priority: projPriority,
        });
        onProjectCreated?.(projectId, selectedClientObj?.id);
        onClose();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl rounded-xl border border-slate-700/90 bg-slate-900 shadow-2xl shadow-black/60 flex flex-col max-h-[88vh] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-800 bg-slate-900/95">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center text-blue-400 shrink-0">
              <HeaderIcon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[16px] font-semibold text-slate-100 truncate">
                {isClient ? 'Add Client' : 'Add Project'}
              </h2>
              <p className="text-[12.5px] text-slate-400">
                {isClient
                  ? 'Create a client to organize projects, track local business hours, and set a weekly cap.'
                  : 'Set up project details, billing, weekly cap, and auto-tracker window keywords.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
            title="Close"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form
          id="cadence-create-entity-form"
          onSubmit={(e) => void handleSubmit(e)}
          className="flex-1 overflow-y-auto px-6 py-5 space-y-5"
        >
          {errorMsg && (
            <div className="rounded-lg border border-red-800/80 bg-red-950/50 px-4 py-2.5 text-[14px] text-red-200">
              {errorMsg}
            </div>
          )}

          {isClient ? (
            <div className="space-y-4">
              <div>
                <label className="block text-[14px] font-medium text-slate-200 mb-1.5">
                  Client Name
                </label>
                <input
                  type="text"
                  autoFocus
                  maxLength={FIELD_LIMITS.PROJECT_CLIENT_MAX}
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="e.g. Northstar Engineering, Meridian Group"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-[14px] text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-[14px] font-medium text-slate-200 mb-1.5">
                  Time Zone (UTC Offset or IANA)
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setClientTz((prev) => stepTimeZoneByHours(prev, -1))}
                    className="px-3 py-2.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-[14px] text-slate-100 font-medium tabular-nums"
                  >
                    -1h
                  </button>
                  <select
                    value={clientTz}
                    onChange={(e) => setClientTz(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-[14px] text-slate-100 focus:border-blue-500 focus:outline-none"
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
                    className="px-3 py-2.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-[14px] text-slate-100 font-medium tabular-nums"
                  >
                    +1h
                  </button>
                </div>
                {tzPreview && (
                  <div className="mt-2 flex items-center justify-between text-[12.5px] text-slate-400 tabular-nums">
                    <span className="inline-flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          tzPreview.isBusinessHours ? 'bg-emerald-400' : 'bg-amber-400'
                        }`}
                      />
                      <span className="text-slate-200 font-medium">{tzPreview.formattedTime}</span>
                      <span>· {tzPreview.statusLabel}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setClientTz('')}
                      className="text-slate-400 hover:text-slate-100 transition-colors"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[14px] font-medium text-slate-200 mb-1.5">
                  Weekly Hour Cap (optional)
                </label>
                <input
                  type="number"
                  min={0}
                  max={168}
                  step="0.5"
                  value={clientCap}
                  onChange={(e) => setClientCap(e.target.value)}
                  placeholder="e.g. 20"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-[14px] text-slate-100 placeholder:text-slate-500 tabular-nums focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[14px] font-medium text-slate-200 mb-1.5">
                  Client Context Note (for AI Replies — optional)
                </label>
                <textarea
                  rows={3}
                  maxLength={1200}
                  value={clientContextNote}
                  onChange={(e) => setClientContextNote(e.target.value)}
                  placeholder="e.g. Prefers concise updates, Revit 2024 standards, deliverables due Fridays..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-[14px] text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none resize-y"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[14px] font-medium text-slate-200 mb-1.5">
                    Project Name
                  </label>
                  <input
                    type="text"
                    autoFocus
                    maxLength={FIELD_LIMITS.PROJECT_NAME_MAX}
                    value={projName}
                    onChange={(e) => setProjName(e.target.value)}
                    placeholder="e.g. Tower B Mechanical Coordination"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-[14px] text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[14px] font-medium text-slate-200 mb-1.5">
                    Client
                  </label>
                  <select
                    value={projClientId}
                    onChange={(e) => setProjClientId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-[14px] text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="">Personal (Unassigned)</option>
                    {activeClients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[14px] font-medium text-slate-200 mb-1.5">
                  Window Match Keywords (comma-separated)
                </label>
                <input
                  type="text"
                  value={projKeywords}
                  onChange={(e) => setProjKeywords(e.target.value)}
                  placeholder="e.g. Meridian, LTHW, Revit, Level 2"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-[14px] text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                />
                <p className="mt-1 text-[12.5px] text-slate-400">
                  Matches any visible window title across your displays (in addition to the project name).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-[14px] font-medium text-slate-200 mb-1.5">
                    Billing Type
                  </label>
                  <select
                    value={projBillingType}
                    onChange={(e) => setProjBillingType(e.target.value as BillingType)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-[14px] text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="fixed">Fixed Price</option>
                    <option value="hourly">Hourly</option>
                  </select>
                </div>
                {projBillingType === 'hourly' ? (
                  <div>
                    <label className="block text-[14px] font-medium text-slate-200 mb-1.5">
                      Hourly Rate (USD)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={projRate}
                      onChange={(e) => setProjRate(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-[14px] text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-[14px] font-medium text-slate-200 mb-1.5">
                      Fixed Amount (USD)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={projFixed}
                      onChange={(e) => setProjFixed(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-[14px] text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-[14px] font-medium text-slate-200 mb-1.5">
                    Budget Hours
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={projBudget}
                    onChange={(e) => setProjBudget(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-[14px] text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-[14px] font-medium text-slate-200 mb-1.5">
                    Priority
                  </label>
                  <select
                    value={projPriority}
                    onChange={(e) => setProjPriority(e.target.value as TaskPriority)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-[14px] text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="high">High Priority (Focus)</option>
                    <option value="medium">Medium Priority</option>
                    <option value="low">Low Priority</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[14px] font-medium text-slate-200 mb-1.5">
                    Weekly Hour Cap
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={168}
                    step="0.5"
                    value={projWeeklyCap}
                    onChange={(e) => setProjWeeklyCap(e.target.value)}
                    placeholder="Optional (e.g. 20)"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-[14px] text-slate-100 placeholder:text-slate-500 tabular-nums focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[14px] font-medium text-slate-200 mb-1.5">
                    Deadline
                  </label>
                  <input
                    type="date"
                    value={projDeadline}
                    onChange={(e) => setProjDeadline(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-[14px] text-slate-100 tabular-nums focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[14px] font-medium text-slate-200 mb-1.5">
                  Project Color
                </label>
                <div className="flex flex-wrap gap-2">
                  {PROJECT_PALETTE.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setProjColor(c)}
                      aria-label={`Select project color ${c}`}
                      className={`w-7 h-7 rounded-full border-2 transition-transform ${
                        projColor === c ? 'border-white scale-110' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}
        </form>

        {/* Footer Action Bar */}
        <div className="px-6 py-4 border-t border-slate-800 bg-slate-950/60">
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-700 text-[14px] font-medium text-slate-200 hover:bg-slate-800 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="cadence-create-entity-form"
              disabled={saving || (isClient ? !clientName.trim() : !projName.trim())}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-[14px] font-medium text-white transition-colors"
            >
              {saving ? 'Saving...' : isClient ? 'Add Client' : 'Create Project'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
