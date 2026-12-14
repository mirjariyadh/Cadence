import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  Check,
  Expand,
  ImageOff,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  CAPTURE_IMAGE_UPDATED_EVENT,
  deleteTaskCaptureFile,
  formatCaptureTimestamp,
  loadTaskCaptureDataUrl,
} from '../lib/captureService';
import { FIELD_LIMITS, type CaptureSlot, type Task } from '../types/models';
import { ScreenCaptureModal } from './ScreenCaptureModal';

function useCaptureThumbnail(imagePath?: string, backupDir?: string): {
  dataUrl: string | null;
  loading: boolean;
} {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(imagePath));
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (!imagePath || !detail || detail === imagePath) {
        setReloadTick((n) => n + 1);
      }
    };
    window.addEventListener(CAPTURE_IMAGE_UPDATED_EVENT, onUpdate);
    return () => window.removeEventListener(CAPTURE_IMAGE_UPDATED_EVENT, onUpdate);
  }, [imagePath]);

  useEffect(() => {
    let active = true;
    if (!imagePath) {
      setDataUrl(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void loadTaskCaptureDataUrl(imagePath, backupDir).then((url) => {
      if (!active) return;
      setDataUrl(url);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [imagePath, backupDir, reloadTick]);

  return { dataUrl, loading };
}

interface CaptureLightboxProps {
  task: Task;
  slot: CaptureSlot;
  imagePath: string;
  caption?: string;
  capturedAt?: string;
  dataUrl: string | null;
  onClose: () => void;
  onRecapture: () => void;
  onSaveCaption: (nextCaption: string) => Promise<void>;
  onRemove: () => Promise<void>;
}

function CaptureLightbox({
  task,
  slot,
  imagePath,
  caption,
  capturedAt,
  dataUrl,
  onClose,
  onRecapture,
  onSaveCaption,
  onRemove,
}: CaptureLightboxProps) {
  const [editingCaption, setEditingCaption] = useState(false);
  const [captionDraft, setCaptionDraft] = useState(caption || '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setCaptionDraft(caption || '');
  }, [caption]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSaveCaption = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onSaveCaption(captionDraft.trim());
      setEditingCaption(false);
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setBusy(true);
    try {
      await onRemove();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const isBefore = slot === 'before';

  return createPortal(
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/90 backdrop-blur-xs p-3 sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="w-full max-w-5xl rounded-xl border border-slate-700/90 bg-[#0F131C] text-slate-100 shadow-2xl shadow-black/80 flex flex-col max-h-[92vh] overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/[0.08] bg-[#121722]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`text-[12px] font-semibold tracking-wide uppercase ${
                  isBefore ? 'text-amber-300' : 'text-emerald-300'
                }`}
              >
                {isBefore ? 'Before Change' : 'After Change'}
              </span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className="text-[14px] font-semibold text-slate-100 truncate max-w-[360px]">
                {task.title}
              </span>
            </div>
            <div className="mt-0.5 text-[12px] text-slate-400 font-mono tabular-nums">
              {capturedAt ? formatCaptureTimestamp(capturedAt) : 'Timestamp unavailable'} · {imagePath}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRecapture}
              className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[12.5px] font-medium text-slate-200 transition-colors whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Recapture</span>
            </button>
            <button
              type="button"
              onClick={() => setEditingCaption((v) => !v)}
              className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[12.5px] font-medium text-slate-200 transition-colors whitespace-nowrap"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Edit Caption</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRemove()}
              className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-red-950/40 hover:bg-red-900/50 text-[12.5px] font-medium text-red-300 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remove</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close full image preview"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Full Resolution Image Area */}
        <div className="flex-1 overflow-auto bg-slate-950 p-4 flex items-center justify-center min-h-[300px]">
          {dataUrl ? (
            <img
              src={dataUrl}
              alt={`${isBefore ? 'Before' : 'After'} capture for ${task.title}`}
              referrerPolicy="no-referrer"
              className="max-w-full max-h-[68vh] object-contain rounded-md border border-white/[0.08]"
            />
          ) : (
            <div className="py-12 text-center space-y-2 text-slate-400">
              <ImageOff className="w-8 h-8 mx-auto text-slate-500" />
              <p className="text-sm font-medium text-slate-300">Capture file not found on this device</p>
              <p className="text-[12px] font-mono text-slate-500">{imagePath}</p>
            </div>
          )}
        </div>

        {/* Caption Bar / Inline Editor */}
        <div className="px-5 py-3.5 border-t border-white/[0.08] bg-[#121722]">
          {editingCaption ? (
            <form onSubmit={(e) => void handleSaveCaption(e)} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                maxLength={FIELD_LIMITS.CAPTURE_CAPTION_MAX}
                value={captionDraft}
                onChange={(e) => setCaptionDraft(e.target.value)}
                placeholder={
                  isBefore
                    ? 'Before: describe existing issue or condition...'
                    : 'After: describe completed fix or verification...'
                }
                autoFocus
                className="flex-1 min-w-[220px] h-9 px-3 text-sm rounded-lg border border-slate-700 bg-slate-950 text-slate-100 focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                disabled={busy}
                className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-sm font-medium text-white whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save Caption</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCaptionDraft(caption || '');
                  setEditingCaption(false);
                }}
                className="h-9 px-3 rounded-lg border border-slate-700 text-sm text-slate-300 hover:bg-slate-800 whitespace-nowrap"
              >
                Cancel
              </button>
            </form>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <p className="text-[13.5px] text-slate-200 leading-relaxed">
                {caption ? (
                  caption
                ) : (
                  <span className="text-slate-500 italic">No caption added yet. Click &ldquo;Edit Caption&rdquo; to add notes.</span>
                )}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

interface TaskCaptureControlsProps {
  task: Task;
  isActive?: boolean;
  variant?: 'inline' | 'modal';
}

export function TaskCaptureControls({
  task,
  isActive = false,
  variant = 'inline',
}: TaskCaptureControlsProps) {
  const { settings, updateTaskCapture } = useWorkspace();
  const backupDir = settings?.jsonBackupPath || '';

  const beforeThumb = useCaptureThumbnail(task.beforeImagePath, backupDir);
  const afterThumb = useCaptureThumbnail(task.afterImagePath, backupDir);

  const [captureModalSlot, setCaptureModalSlot] = useState<CaptureSlot | null>(null);
  const [lightboxSlot, setLightboxSlot] = useState<CaptureSlot | null>(null);
  const [inlineEditSlot, setInlineEditSlot] = useState<CaptureSlot | null>(null);
  const [inlineCaptionVal, setInlineCaptionVal] = useState('');

  const handleSaveCaption = async (slot: CaptureSlot, nextCaption: string) => {
    if (slot === 'before') {
      await updateTaskCapture(task.id, { beforeCaption: nextCaption || null });
    } else {
      await updateTaskCapture(task.id, { afterCaption: nextCaption || null });
    }
  };

  const handleRemoveCapture = async (slot: CaptureSlot) => {
    const pathToDelete = slot === 'before' ? task.beforeImagePath : task.afterImagePath;
    if (slot === 'before') {
      await updateTaskCapture(task.id, {
        beforeImagePath: null,
        beforeCaption: null,
        beforeCapturedAt: null,
      });
    } else {
      await updateTaskCapture(task.id, {
        afterImagePath: null,
        afterCaption: null,
        afterCapturedAt: null,
      });
    }
    if (pathToDelete) {
      void deleteTaskCaptureFile(pathToDelete, backupDir);
    }
  };

  const openCaptureModal = (slot: CaptureSlot, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setLightboxSlot(null);
    setCaptureModalSlot(slot);
  };

  const hasBefore = Boolean(task.beforeImagePath);
  const hasAfter = Boolean(task.afterImagePath);

  if (variant === 'modal') {
    const renderSlotCard = (
      slot: CaptureSlot,
      label: string,
      imagePath: string | undefined,
      caption: string | undefined,
      capturedAt: string | undefined,
      thumb: { dataUrl: string | null; loading: boolean }
    ) => {
      const isBefore = slot === 'before';
      const isEditingThis = inlineEditSlot === slot;

      return (
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 overflow-hidden flex flex-col">
          <div className="px-3.5 py-2.5 border-b border-slate-800/90 flex items-center justify-between gap-2 bg-slate-900/60">
            <div className="min-w-0">
              <span
                className={`text-[12px] font-semibold uppercase tracking-wide ${
                  isBefore ? 'text-amber-300' : 'text-emerald-300'
                }`}
              >
                {label}
              </span>
              {capturedAt && (
                <span className="ml-2 text-[11.5px] font-mono tabular-nums text-slate-400">
                  {formatCaptureTimestamp(capturedAt)}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={(e) => openCaptureModal(slot, e)}
              className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[12px] font-medium text-slate-200 transition-colors whitespace-nowrap"
            >
              <Camera className="w-3 h-3" />
              <span>{imagePath ? 'Recapture' : `Capture ${isBefore ? 'Before' : 'After'}`}</span>
            </button>
          </div>

          {imagePath ? (
            <>
              <button
                type="button"
                onClick={() => setLightboxSlot(slot)}
                className="group relative aspect-video w-full bg-slate-950 overflow-hidden flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                title="Click to view full resolution"
              >
                {thumb.dataUrl ? (
                  <img
                    src={thumb.dataUrl}
                    alt={`${label} for ${task.title}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain group-hover:scale-[1.02] transition-transform duration-150"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center gap-1.5 text-slate-500 text-xs p-4">
                    <ImageOff className="w-5 h-5" />
                    <span>{thumb.loading ? 'Loading preview...' : 'Image file unavailable'}</span>
                  </div>
                )}
                <span className="absolute bottom-2 right-2 px-2 py-1 rounded-md bg-slate-950/85 border border-white/10 text-[11px] font-medium text-slate-200 inline-flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                  <Expand className="w-3 h-3" />
                  <span>View Full</span>
                </span>
              </button>

              <div className="p-3 border-t border-slate-800/80 space-y-2.5">
                {isEditingThis ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      maxLength={FIELD_LIMITS.CAPTURE_CAPTION_MAX}
                      value={inlineCaptionVal}
                      onChange={(e) => setInlineCaptionVal(e.target.value)}
                      placeholder="Add caption..."
                      autoFocus
                      className="flex-1 min-w-0 h-8 px-2.5 text-[12.5px] rounded-md border border-slate-700 bg-slate-950 text-slate-100 focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        await handleSaveCaption(slot, inlineCaptionVal.trim());
                        setInlineEditSlot(null);
                      }}
                      className="h-8 px-2.5 rounded-md bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setInlineEditSlot(null)}
                      className="h-8 px-2 rounded-md border border-slate-700 text-xs text-slate-400 hover:text-slate-200"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <p className="text-[12.5px] text-slate-300 leading-snug break-words">
                    {caption || <span className="text-slate-500 italic">No caption</span>}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 text-[12px]">
                  <button
                    type="button"
                    onClick={() => setLightboxSlot(slot)}
                    className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300 font-medium"
                  >
                    <Expand className="w-3 h-3" />
                    <span>View Full</span>
                  </button>
                  <span className="text-slate-700" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => {
                      setInlineCaptionVal(caption || '');
                      setInlineEditSlot(slot);
                    }}
                    className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Edit Caption</span>
                  </button>
                  <span className="text-slate-700" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => void handleRemoveCapture(slot)}
                    className="inline-flex items-center gap-1 text-red-400 hover:text-red-300"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="py-8 px-4 text-center space-y-2">
              <p className="text-[12.5px] text-slate-400">
                No {isBefore ? 'before' : 'after'} screenshot captured yet.
              </p>
              <button
                type="button"
                onClick={(e) => openCaptureModal(slot, e)}
                className={`h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border text-[12.5px] font-medium transition-colors ${
                  isBefore
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                }`}
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Capture {isBefore ? 'Before' : 'After'}</span>
              </button>
            </div>
          )}
        </div>
      );
    };

    return (
      <div className="space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div className="text-[12.5px] font-medium text-slate-300">
            Before &amp; After Screen Captures
          </div>
          <span className="text-[11.5px] text-slate-500">
            Stored in captures/ folder · Ready for PDF Change Sheet
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {renderSlotCard(
            'before',
            'Before Change',
            task.beforeImagePath,
            task.beforeCaption,
            task.beforeCapturedAt,
            beforeThumb
          )}
          {renderSlotCard(
            'after',
            'After Change',
            task.afterImagePath,
            task.afterCaption,
            task.afterCapturedAt,
            afterThumb
          )}
        </div>

        {captureModalSlot && (
          <ScreenCaptureModal
            open
            task={task}
            slot={captureModalSlot}
            onClose={() => setCaptureModalSlot(null)}
          />
        )}

        {lightboxSlot && (
          <CaptureLightbox
            task={task}
            slot={lightboxSlot}
            imagePath={
              (lightboxSlot === 'before' ? task.beforeImagePath : task.afterImagePath) || ''
            }
            caption={lightboxSlot === 'before' ? task.beforeCaption : task.afterCaption}
            capturedAt={
              lightboxSlot === 'before' ? task.beforeCapturedAt : task.afterCapturedAt
            }
            dataUrl={lightboxSlot === 'before' ? beforeThumb.dataUrl : afterThumb.dataUrl}
            onClose={() => setLightboxSlot(null)}
            onRecapture={() => openCaptureModal(lightboxSlot)}
            onSaveCaption={(next) => handleSaveCaption(lightboxSlot, next)}
            onRemove={() => handleRemoveCapture(lightboxSlot)}
          />
        )}
      </div>
    );
  }

  // Inline compact variant inside To-Do list items
  return (
    <div
      className="mt-2 flex flex-wrap items-center gap-2"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Compact Capture Before & Capture After Action Buttons */}
      <button
        type="button"
        onClick={(e) => openCaptureModal('before', e)}
        title={hasBefore ? 'Recapture Before screenshot' : 'Capture Before screenshot'}
        className={`h-7 px-2 inline-flex items-center gap-1.5 rounded-md border text-[12px] font-medium transition-colors whitespace-nowrap ${
          isActive
            ? 'border-amber-500/45 bg-amber-500/12 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
            : hasBefore
              ? 'border-amber-500/30 bg-amber-500/[0.06] text-amber-700 dark:text-amber-300 hover:bg-amber-500/15'
              : 'border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#141720] text-slate-600 dark:text-slate-300 hover:border-amber-500/40 hover:text-amber-700 dark:hover:text-amber-300'
        }`}
      >
        <Camera className="w-3 h-3 shrink-0" />
        <span>Capture Before</span>
      </button>

      <button
        type="button"
        onClick={(e) => openCaptureModal('after', e)}
        title={hasAfter ? 'Recapture After screenshot' : 'Capture After screenshot'}
        className={`h-7 px-2 inline-flex items-center gap-1.5 rounded-md border text-[12px] font-medium transition-colors whitespace-nowrap ${
          isActive
            ? 'border-emerald-500/45 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
            : hasAfter
              ? 'border-emerald-500/30 bg-emerald-500/[0.06] text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15'
              : 'border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#141720] text-slate-600 dark:text-slate-300 hover:border-emerald-500/40 hover:text-emerald-700 dark:hover:text-emerald-300'
        }`}
      >
        <Camera className="w-3 h-3 shrink-0" />
        <span>Capture After</span>
      </button>

      {/* Clickable Preview Thumbnails (Before & After) */}
      {hasBefore && (
        <div className="inline-flex items-center gap-1.5 pl-1 pr-1.5 py-0.5 rounded-md border border-slate-200/90 dark:border-white/[0.1] bg-slate-50 dark:bg-[#121621]">
          <button
            type="button"
            onClick={() => setLightboxSlot('before')}
            title={
              task.beforeCaption
                ? `Before: ${task.beforeCaption} (click to view full, edit caption, recapture, or remove)`
                : 'View Before capture'
            }
            className="inline-flex items-center gap-1.5 group focus-visible:outline-none"
          >
            <span className="w-11 h-7 rounded-xs overflow-hidden bg-slate-900 border border-white/10 flex items-center justify-center shrink-0">
              {beforeThumb.dataUrl ? (
                <img
                  src={beforeThumb.dataUrl}
                  alt={`Before thumbnail for ${task.title}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                />
              ) : (
                <ImageOff className="w-3 h-3 text-slate-500" />
              )}
            </span>
            <span className="text-[11.5px] font-medium text-amber-700 dark:text-amber-300 whitespace-nowrap">
              Before
            </span>
          </button>
          <button
            type="button"
            onClick={() => void handleRemoveCapture('before')}
            aria-label="Remove Before capture"
            title="Remove Before capture"
            className="p-0.5 text-slate-400 hover:text-red-500 dark:hover:text-red-400 transition-colors"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {hasAfter && (
        <div className="inline-flex items-center gap-1.5 pl-1 pr-1.5 py-0.5 rounded-md border border-slate-200/90 dark:border-white/[0.1] bg-slate-50 dark:bg-[#121621]">
          <button
            type="button"
            onClick={() => setLightboxSlot('after')}
            title={
              task.afterCaption
                ? `After: ${task.afterCaption} (click to view full, edit caption, recapture, or remove)`
                : 'View After capture'
            }
            className="inline-flex items-center gap-1.5 group focus-visible:outline-none"
          >
            <span className="w-11 h-7 rounded-xs overflow-hidden bg-slate-900 border border-white/10 flex items-center justify-center shrink-0">
              {afterThumb.dataUrl ? (
                <img
                  src={afterThumb.dataUrl}
                  alt={`After thumbnail for ${task.title}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                />
              ) : (
                <ImageOff className="w-3 h-3 text-slate-500" />
              )}
            </span>
            <span className="text-[11.5px] font-medium text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
              After
            </span>
          </button>
          <button
            type="button"
            onClick={() => void handleRemoveCapture('after')}
            aria-label="Remove After capture"
            title="Remove After capture"
            className="p-0.5 text-slate-400 hover:text-red-500 dark:hover:text-red-400 transition-colors"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {captureModalSlot && (
        <ScreenCaptureModal
          open
          task={task}
          slot={captureModalSlot}
          onClose={() => setCaptureModalSlot(null)}
        />
      )}

      {lightboxSlot && (
        <CaptureLightbox
          task={task}
          slot={lightboxSlot}
          imagePath={
            (lightboxSlot === 'before' ? task.beforeImagePath : task.afterImagePath) || ''
          }
          caption={lightboxSlot === 'before' ? task.beforeCaption : task.afterCaption}
          capturedAt={
            lightboxSlot === 'before' ? task.beforeCapturedAt : task.afterCapturedAt
          }
          dataUrl={lightboxSlot === 'before' ? beforeThumb.dataUrl : afterThumb.dataUrl}
          onClose={() => setLightboxSlot(null)}
          onRecapture={() => openCaptureModal(lightboxSlot)}
          onSaveCaption={(next) => handleSaveCaption(lightboxSlot, next)}
          onRemove={() => handleRemoveCapture(lightboxSlot)}
        />
      )}
    </div>
  );
}
