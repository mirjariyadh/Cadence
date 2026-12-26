import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  Copy,
  ImagePlus,
  Loader2,
  NotebookPen,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  createScratchpadNoteRecord,
  deleteScratchpadImageFile,
  deleteScratchpadNoteFromFirestore,
  deleteScratchpadNoteLocally,
  getStoredScratchpadNotes,
  loadScratchpadImageDataUrl,
  pullScratchpadNotesFromFirestore,
  pushScratchpadNoteToFirestore,
  saveScratchpadImageDataUrl,
  saveStoredScratchpadNotes,
  SCRATCHPAD_UPDATED_EVENT,
  type ScratchpadNote,
} from '../lib/scratchpadService';
import { pickString, readTabState, writeTabState } from '../lib/tabStateStorage';

const SCRATCHPAD_UI_STATE_KEY = 'cadence_scratchpad_ui_v1';

interface EngineeringScratchpadViewProps {
  selectedProjectId: string | 'all';
}

function readBlobAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read dropped/pasted image.'));
    reader.readAsDataURL(file);
  });
}

function formatNoteTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

interface ScratchpadCardImageProps {
  imagePath: string;
  backupDir?: string;
  alt: string;
  onOpenLightbox: (dataUrl: string) => void;
}

function ScratchpadCardImage({
  imagePath,
  backupDir,
  alt,
  onOpenLightbox,
}: ScratchpadCardImageProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void loadScratchpadImageDataUrl(imagePath, backupDir).then((url) => {
      if (!cancelled) {
        setDataUrl(url);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [imagePath, backupDir]);

  if (loading) {
    return (
      <div className="h-36 rounded-[4px] border border-slate-200 dark:border-[#293746] bg-slate-100 dark:bg-[#0B0F14] flex items-center justify-center">
        <Loader2 className="w-4 h-4 animate-spin text-sky-500 dark:text-[#42D5F5]" />
      </div>
    );
  }

  if (!dataUrl) {
    return (
      <div className="h-24 rounded-[4px] border border-dashed border-slate-300 dark:border-[#293746] bg-slate-100/70 dark:bg-[#0B0F14] flex items-center justify-center text-[11.5px] text-slate-500 dark:text-slate-400 px-3 text-center">
        Local image stored on original device ({imagePath})
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onOpenLightbox(dataUrl)}
      className="block w-full overflow-hidden rounded-[4px] border border-slate-200 dark:border-[#293746] bg-[#0B0F14] group focus-visible:outline-2 focus-visible:outline-[#42D5F5]"
    >
      <img
        src={dataUrl}
        alt={alt}
        referrerPolicy="no-referrer"
        className="w-full max-h-52 object-cover group-hover:scale-[1.01] transition-transform duration-150"
      />
    </button>
  );
}

export function EngineeringScratchpadView({
  selectedProjectId,
}: EngineeringScratchpadViewProps) {
  const { projects, clients, settings, createTask } = useWorkspace();
  const backupDir = (settings.jsonBackupPath || '').trim() || undefined;

  const savedUi = useMemo(() => readTabState(SCRATCHPAD_UI_STATE_KEY), []);
  const [filterProjectId, setFilterProjectId] = useState<string>(() =>
    pickString(savedUi?.filterProjectId, 'all', 128)
  );
  const [searchQuery, setSearchQuery] = useState<string>(() =>
    pickString(savedUi?.searchQuery, '', 120)
  );
  const [notes, setNotes] = useState<ScratchpadNote[]>(() => getStoredScratchpadNotes());
  const [isDragOver, setIsDragOver] = useState(false);
  const [savingImage, setSavingImage] = useState(false);
  const [lightbox, setLightbox] = useState<{ title: string; dataUrl: string } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const firestoreSyncTimersRef = useRef<Map<string, number>>(new Map());

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects]
  );

  const projectMap = useMemo(() => {
    const map = new Map<string, { name: string; client: string; color: string }>();
    for (const p of projects) {
      const clientObj = p.clientId ? clients.find((c) => c.id === p.clientId) : undefined;
      map.set(p.id, {
        name: p.name,
        client: clientObj?.name || p.client || '',
        color: p.color,
      });
    }
    return map;
  }, [projects, clients]);

  useEffect(() => {
    writeTabState(SCRATCHPAD_UI_STATE_KEY, { filterProjectId, searchQuery });
  }, [filterProjectId, searchQuery]);

  // Listen to external updates (e.g., Insert into Scratchpad from Quick Chat Refiner)
  useEffect(() => {
    const refresh = () => setNotes(getStoredScratchpadNotes());
    window.addEventListener(SCRATCHPAD_UPDATED_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(SCRATCHPAD_UPDATED_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  // Event-driven lightweight Firestore metadata pull when opening the Scratchpad
  useEffect(() => {
    let active = true;
    void pullScratchpadNotesFromFirestore().then((merged) => {
      if (active && merged) {
        setNotes(merged);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Close lightbox on Escape
  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightbox]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      for (const timer of firestoreSyncTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  const scheduleFirestorePush = useCallback((note: ScratchpadNote) => {
    const prev = firestoreSyncTimersRef.current.get(note.id);
    if (prev !== undefined) window.clearTimeout(prev);
    const id = window.setTimeout(() => {
      void pushScratchpadNoteToFirestore(note);
      firestoreSyncTimersRef.current.delete(note.id);
    }, 700);
    firestoreSyncTimersRef.current.set(note.id, id);
  }, []);

  const defaultNewNoteProjectId = useMemo(() => {
    if (filterProjectId !== 'all' && filterProjectId !== 'general') return filterProjectId;
    if (selectedProjectId !== 'all') return selectedProjectId;
    return '';
  }, [filterProjectId, selectedProjectId]);

  const handleCreateEmptyNote = useCallback(() => {
    const note = createScratchpadNoteRecord({
      title: 'Quick Note',
      content: '',
      projectId: defaultNewNoteProjectId,
    });
    setNotes((prev) => {
      const next = [note, ...prev];
      saveStoredScratchpadNotes(next, { silent: true });
      return next;
    });
    void pushScratchpadNoteToFirestore(note);
  }, [defaultNewNoteProjectId]);

  const handleIngestImageBlob = useCallback(
    async (file: Blob, labelHint?: string) => {
      if (!file.type.startsWith('image/')) {
        showToast('Only image files can be pasted or dropped');
        return;
      }
      setSavingImage(true);
      try {
        const dataUrl = await readBlobAsDataUrl(file);
        const tempNote = createScratchpadNoteRecord({
          title: labelHint || 'Screenshot Note',
          content: '',
          projectId: defaultNewNoteProjectId,
        });
        const res = await saveScratchpadImageDataUrl({
          noteId: tempNote.id,
          dataUrl,
          backupDir,
        });
        if (!res.ok || !res.relativePath) {
          showToast(res.error || 'Could not save image');
          return;
        }
        const finalNote: ScratchpadNote = {
          ...tempNote,
          imagePath: res.relativePath,
          imageWidth: res.width,
          imageHeight: res.height,
        };
        setNotes((prev) => {
          const next = [finalNote, ...prev];
          saveStoredScratchpadNotes(next, { silent: true });
          return next;
        });
        void pushScratchpadNoteToFirestore(finalNote);
        showToast('Screenshot saved locally');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to save pasted image');
      } finally {
        setSavingImage(false);
      }
    },
    [backupDir, defaultNewNoteProjectId, showToast]
  );

  // Frictionless Ctrl+V anywhere on the Scratchpad view
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            void handleIngestImageBlob(blob, 'Pasted Screenshot');
            return;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [handleIngestImageBlob]);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const files = Array.from(e.dataTransfer.files || []).filter((f) =>
      f.type.startsWith('image/')
    );
    if (files.length === 0) return;
    for (const file of files.slice(0, 4)) {
      const baseTitle = file.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 80) || 'Dropped Image';
      void handleIngestImageBlob(file, baseTitle);
    }
  };

  const handleUpdateNote = useCallback(
    (id: string, patch: Partial<Pick<ScratchpadNote, 'title' | 'content' | 'projectId' | 'pinned'>>) => {
      setNotes((prev) => {
        const next = prev.map((n) => {
          if (n.id !== id) return n;
          const updated: ScratchpadNote = {
            ...n,
            ...patch,
            updatedAt: new Date().toISOString(),
          };
          scheduleFirestorePush(updated);
          return updated;
        });
        saveStoredScratchpadNotes(next, { silent: true });
        return next;
      });
    },
    [scheduleFirestorePush]
  );

  const handleDeleteNote = useCallback(
    (note: ScratchpadNote) => {
      setNotes(deleteScratchpadNoteLocally(note.id));
      void deleteScratchpadNoteFromFirestore(note.id);
      if (note.imagePath) {
        void deleteScratchpadImageFile(note.imagePath, backupDir);
      }
      showToast('Note deleted');
    },
    [backupDir, showToast]
  );

  const handleCopyText = useCallback(
    async (note: ScratchpadNote) => {
      const text = [note.title.trim(), note.content.trim()].filter(Boolean).join('\n\n');
      try {
        await navigator.clipboard.writeText(text || note.title);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = text || note.title;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand('copy');
        } finally {
          document.body.removeChild(ta);
        }
      }
      showToast('Copied text');
    },
    [showToast]
  );

  const handleConvertToTask = useCallback(
    async (note: ScratchpadNote) => {
      const targetProjectId =
        note.projectId && projectMap.has(note.projectId)
          ? note.projectId
          : selectedProjectId !== 'all' && projectMap.has(selectedProjectId)
            ? selectedProjectId
            : activeProjects[0]?.id;
      if (!targetProjectId) {
        showToast('Create a project first to convert this note into a task');
        return;
      }
      const title = (note.title.trim() || note.content.trim().split('\n')[0] || 'Scratchpad Task').slice(
        0,
        160
      );
      await createTask({
        projectId: targetProjectId,
        title,
        notes: note.content.trim().slice(0, 1000),
        priority: 'medium',
        status: 'todo',
        estimatedMinutes: 0,
        dueDate: '',
        billable: true,
      });
      const projName = projectMap.get(targetProjectId)?.name || 'project';
      showToast(`Added task to ${projName}`);
    },
    [projectMap, selectedProjectId, activeProjects, createTask, showToast]
  );

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notes
      .filter((n) => {
        if (filterProjectId === 'general' && n.projectId) return false;
        if (
          filterProjectId !== 'all' &&
          filterProjectId !== 'general' &&
          n.projectId !== filterProjectId
        ) {
          return false;
        }
        if (!q) return true;
        const projName = n.projectId ? projectMap.get(n.projectId)?.name || '' : '';
        return (
          n.title.toLowerCase().includes(q) ||
          n.content.toLowerCase().includes(q) ||
          projName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [notes, filterProjectId, searchQuery, projectMap]);

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragOver) setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDragOver(false);
        }
      }}
      onDrop={handleDrop}
      className={`space-y-4 rounded-[4px] transition-colors ${
        isDragOver ? 'ring-2 ring-sky-500/60 dark:ring-[#42D5F5]/60 bg-sky-50/40 dark:bg-[#42D5F5]/5' : ''
      }`}
    >
      {/* Toolbar + Project Filter Strip */}
      <div className="rounded-[4px] border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#111821] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <NotebookPen className="w-4 h-4 text-sky-600 dark:text-[#42D5F5] shrink-0" />
            <h2 className="text-[15px] font-semibold text-slate-900 dark:text-white tracking-tight">
              Engineering Scratchpad
            </h2>
            <span className="font-mono text-[11px] tabular-nums text-slate-400">
              {filteredNotes.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search notes..."
                className="h-8 pl-8 pr-3 w-44 sm:w-52 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-slate-50 dark:bg-[#0B0F14] text-[12.5px] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
              />
            </div>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="h-8 px-2.5 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#151E28] text-slate-700 dark:text-slate-200 hover:border-sky-500/45 dark:hover:border-[#42D5F5]/45 text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <ImagePlus className="w-3.5 h-3.5 text-sky-600 dark:text-[#42D5F5]" />
              <span>Add Image</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                for (const file of files.slice(0, 4)) {
                  const baseTitle =
                    file.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 80) || 'Screenshot Note';
                  void handleIngestImageBlob(file, baseTitle);
                }
                e.target.value = '';
              }}
              className="sr-only"
            />

            <button
              type="button"
              onClick={handleCreateEmptyNote}
              className="h-8 px-3 rounded-[4px] bg-sky-600 hover:bg-sky-700 dark:bg-[#42D5F5] dark:hover:bg-[#67E8F9] text-white dark:text-[#08121B] text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>New Note</span>
            </button>
          </div>
        </div>

        {/* Project Filter Bar + Paste Hint */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-[#293746]">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setFilterProjectId('all')}
              className={`h-7 px-2.5 rounded-[4px] text-[11.5px] font-medium border transition-colors whitespace-nowrap ${
                filterProjectId === 'all'
                  ? 'bg-sky-500/10 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border-sky-500/40 dark:border-[#42D5F5]/45'
                  : 'bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#293746] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setFilterProjectId('general')}
              className={`h-7 px-2.5 rounded-[4px] text-[11.5px] font-medium border transition-colors whitespace-nowrap ${
                filterProjectId === 'general'
                  ? 'bg-sky-500/10 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border-sky-500/40 dark:border-[#42D5F5]/45'
                  : 'bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#293746] hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              General
            </button>
            {activeProjects.slice(0, 8).map((proj) => {
              const active = filterProjectId === proj.id;
              return (
                <button
                  key={proj.id}
                  type="button"
                  onClick={() => setFilterProjectId(proj.id)}
                  className={`h-7 px-2.5 rounded-[4px] text-[11.5px] font-medium border transition-colors whitespace-nowrap max-w-[160px] truncate ${
                    active
                      ? 'bg-sky-500/10 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border-sky-500/40 dark:border-[#42D5F5]/45'
                      : 'bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#293746] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {proj.name}
                </button>
              );
            })}
          </div>

          <span className="text-[11.5px] font-mono text-slate-500 dark:text-[#B4BDC8] whitespace-nowrap">
            {savingImage ? 'Saving screenshot...' : 'Press Ctrl+V anywhere here to paste screenshot'}
          </span>
        </div>
      </div>

      {/* Drop Zone Hint when empty or dragging */}
      {isDragOver && (
        <div className="rounded-[4px] border border-dashed border-sky-500 dark:border-[#42D5F5] bg-sky-500/10 dark:bg-[#42D5F5]/10 px-4 py-6 text-center text-[13px] font-medium text-sky-700 dark:text-[#42D5F5] flex items-center justify-center gap-2">
          <Upload className="w-4 h-4" />
          <span>Drop image files to save them to CadenceData/scratchpad/</span>
        </div>
      )}

      {/* Pinboard Card Grid */}
      {filteredNotes.length === 0 ? (
        <div className="rounded-[4px] border border-dashed border-slate-300 dark:border-[#293746] bg-white/70 dark:bg-[#111821] py-14 px-6 text-center space-y-2">
          <NotebookPen className="w-6 h-6 text-slate-400 mx-auto" />
          <p className="text-[14px] font-medium text-slate-800 dark:text-slate-100">
            No scratchpad notes yet
          </p>
          <p className="text-[12.5px] text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Click <strong>New Note</strong>, drag an image here, or press <strong>Ctrl+V</strong> after taking a screenshot with Win + Shift + S.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5 items-start">
          {filteredNotes.map((note) => {
            return (
              <article
                key={note.id}
                className={`rounded-[4px] border bg-white dark:bg-[#151E28] overflow-hidden flex flex-col ${
                  note.pinned
                    ? 'border-amber-500/45 dark:border-[#F5B942]/45'
                    : 'border-slate-200 dark:border-[#293746]'
                }`}
              >
                {/* Header: editable title + Pin badge */}
                <div className="px-3.5 py-2.5 border-b border-slate-200/70 dark:border-[#293746] flex items-center gap-2">
                  <input
                    type="text"
                    value={note.title}
                    onChange={(e) => handleUpdateNote(note.id, { title: e.target.value })}
                    placeholder="Note title..."
                    aria-label="Note title"
                    className="flex-1 min-w-0 bg-transparent text-[13.5px] font-semibold text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleUpdateNote(note.id, { pinned: !note.pinned })}
                    title={note.pinned ? 'Unpin note' : 'Pin note'}
                    aria-label={note.pinned ? 'Unpin note' : 'Pin note'}
                    className={`p-1 rounded-[4px] transition-colors shrink-0 ${
                      note.pinned
                        ? 'text-amber-600 dark:text-[#F5B942] bg-amber-500/12'
                        : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-100'
                    }`}
                  >
                    {note.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                  </button>
                </div>

                {/* Body: optional image thumbnail + editable content */}
                <div className="p-3.5 space-y-2.5">
                  {note.imagePath && (
                    <ScratchpadCardImage
                      imagePath={note.imagePath}
                      backupDir={backupDir}
                      alt={note.title || 'Scratchpad screenshot'}
                      onOpenLightbox={(url) =>
                        setLightbox({ title: note.title || 'Screenshot', dataUrl: url })
                      }
                    />
                  )}
                  <textarea
                    rows={note.imagePath ? 3 : 5}
                    value={note.content}
                    onChange={(e) => handleUpdateNote(note.id, { content: e.target.value })}
                    placeholder="Jot down dimensions, redline details, RFI questions, or quick specs..."
                    aria-label="Note content"
                    className="w-full bg-transparent text-[12.5px] leading-relaxed text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none resize-y"
                  />
                </div>

                {/* Metadata row: Project tag selector + timestamp */}
                <div className="px-3.5 py-2 border-t border-slate-200/70 dark:border-[#293746] flex items-center justify-between gap-2 text-[11px]">
                  <select
                    aria-label="Project tag"
                    value={note.projectId}
                    onChange={(e) => handleUpdateNote(note.id, { projectId: e.target.value })}
                    className="max-w-[165px] h-6 px-1.5 rounded-[4px] border border-slate-200 dark:border-[#293746] bg-slate-50 dark:bg-[#111821] text-[11px] font-medium text-slate-700 dark:text-[#42D5F5] focus:outline-none"
                  >
                    <option value="">General</option>
                    {activeProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <span className="font-mono tabular-nums text-slate-400 shrink-0">
                    {formatNoteTimestamp(note.updatedAt)}
                  </span>
                </div>

                {/* Card Actions */}
                <div className="px-3 py-2 border-t border-slate-200/70 dark:border-[#293746] bg-slate-50/70 dark:bg-[#111821] flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleCopyText(note)}
                      className="h-7 px-2 rounded-[4px] border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#151E28] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500/45 dark:hover:border-[#42D5F5]/45 inline-flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleConvertToTask(note)}
                      className="h-7 px-2 rounded-[4px] border border-sky-500/30 dark:border-[#42D5F5]/35 bg-sky-500/10 dark:bg-[#42D5F5]/10 text-[11px] font-medium text-sky-700 dark:text-[#42D5F5] hover:bg-sky-500/15 dark:hover:bg-[#42D5F5]/18 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <CheckSquare className="w-3 h-3" />
                      <span>Convert to Task</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteNote(note)}
                    aria-label="Delete note"
                    className="h-7 w-7 rounded-[4px] border border-transparent text-slate-400 hover:text-rose-500 hover:border-rose-400/40 hover:bg-rose-500/10 inline-flex items-center justify-center transition-colors shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Full-Size Screenshot Lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0B0F14]/90 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setLightbox(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={lightbox.title}
            className="max-w-5xl max-h-[92vh] w-full flex flex-col rounded-[4px] border border-[#293746] bg-[#111821] overflow-hidden shadow-2xl"
          >
            <div className="px-4 py-2.5 bg-[#151E28] border-b border-[#293746] flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-slate-100 truncate">
                {lightbox.title}
              </span>
              <button
                type="button"
                onClick={() => setLightbox(null)}
                aria-label="Close image preview"
                className="h-7 w-7 rounded-[4px] border border-[#293746] bg-[#111821] text-slate-300 hover:text-white inline-flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 p-4 bg-[#0B0F14] flex items-center justify-center overflow-auto">
              <img
                src={lightbox.dataUrl}
                alt={lightbox.title}
                referrerPolicy="no-referrer"
                className="max-h-[78vh] max-w-full object-contain rounded-[4px] border border-[#293746]"
              />
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-12 right-5 z-50 px-3.5 py-2 rounded-[4px] border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#111821] shadow-lg text-[12.5px] font-medium text-slate-900 dark:text-slate-100 flex items-center gap-2"
        >
          <Check className="w-3.5 h-3.5 text-emerald-500 dark:text-[#34D399]" />
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
}
