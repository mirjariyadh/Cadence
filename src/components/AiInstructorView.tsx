import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  Camera,
  Check,
  Copy,
  History,
  ImagePlus,
  Loader2,
  Pencil,
  RotateCcw,
  Sparkles,
  TerminalSquare,
  Trash2,
  X,
} from 'lucide-react';
import {
  AI_INSTRUCTOR_HISTORY_KEY,
  AI_INSTRUCTOR_TAGS,
  AI_INSTRUCTOR_TARGETS,
  AI_INSTRUCTOR_UPDATED_EVENT,
  ALLOWED_AI_INSTRUCTOR_IMAGE_TYPES,
  BIM_SOFTWARE_OPTIONS,
  BIM_SOFTWARE_VERSION_OPTIONS,
  BIM_UNITS_OPTIONS,
  DEFAULT_BIM_CONTEXT,
  MAX_AI_INSTRUCTOR_IMAGES,
  addAiInstructorHistoryItem,
  clearAiInstructorHistory,
  generateInstructorPrompt,
  getBimContextLabels,
  getStoredAiInstructorHistory,
  removeAiInstructorHistoryItem,
  sanitizeBimContext,
  type AiInstructorHistoryItem,
  type AiInstructorImageAttachment,
  type AiInstructorOutputLang,
  type AiInstructorTag,
  type AiInstructorTarget,
  type BimContextConfig,
} from '../lib/aiInstructorService';
import {
  captureBrowserScreenFrame,
  isDesktopRegionSnipSupported,
  startDesktopRegionSnip,
} from '../lib/captureService';
import {
  copyImageToClipboard,
  copyPromptAndImageToClipboard,
} from '../lib/clipboardImage';
import { GeminiEmailError, getStoredGeminiApiKey } from '../lib/geminiEmailService';
import { pickEnum, pickString, readTabState, writeTabState } from '../lib/tabStateStorage';
import {
  ScreenshotMarkupModal,
  type ScreenshotMarkupSaveResult,
} from './ScreenshotMarkupModal';

const TAB_STATE_KEY = 'cadence_ai_instructor_tab_state_v1';
const VALID_TARGET_IDS: readonly AiInstructorTarget[] = [
  'claude_mcp_bim',
  'antigravity_coding',
  'general_ai',
];
const VALID_OUTPUT_LANGS: readonly AiInstructorOutputLang[] = ['en', 'bn'];
const VALID_TAG_IDS = new Set<string>(AI_INSTRUCTOR_TAGS.map((t) => t.id));
const MAX_IMAGE_RAW_BYTES = 12 * 1024 * 1024; // 12 MB hard limit per file
const COMPRESS_ABOVE_BYTES = 4 * 1024 * 1024; // Keep screenshots under 4 MB pixel-sharp

const QUICK_INSERT_PILLS: ReadonlyArray<{ label: string; snippet: string }> = [
  { label: 'ID From', snippet: 'ID From: ' },
  { label: 'ID To', snippet: 'ID To: ' },
  { label: 'Element ID', snippet: 'Element ID: ' },
  { label: 'Level', snippet: 'Level: ' },
  { label: 'View', snippet: 'View: ' },
  { label: 'Grid', snippet: 'Grid: ' },
  { label: 'Family / Type', snippet: 'Family/Type: ' },
  { label: 'Offset / Elev', snippet: 'Offset/Elev: ' },
  { label: 'Workset', snippet: 'Workset: ' },
  { label: 'Clash ID', snippet: 'Clash ID: ' },
];

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read image data.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
}

async function compressLargeImageToJpeg(
  dataUrl: string,
  maxDimension = 2200,
  quality = 0.88
): Promise<{ mimeType: 'image/jpeg'; data: string; sizeBytes: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width > maxDimension || height > maxDimension) {
        const scale = Math.min(maxDimension / width, maxDimension / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const outUrl = canvas.toDataURL('image/jpeg', quality);
      const commaIdx = outUrl.indexOf(',');
      if (commaIdx < 0) {
        resolve(null);
        return;
      }
      const base64 = outUrl.slice(commaIdx + 1);
      resolve({
        mimeType: 'image/jpeg',
        data: base64,
        sizeBytes: Math.round((base64.length * 3) / 4),
      });
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function fileToImageAttachment(file: File): Promise<AiInstructorImageAttachment> {
  const mime = (file.type || '').toLowerCase();
  if (!ALLOWED_AI_INSTRUCTOR_IMAGE_TYPES.has(mime)) {
    throw new Error('Only PNG, JPG, JPEG, or WebP images are supported.');
  }
  if (file.size > MAX_IMAGE_RAW_BYTES) {
    throw new Error(`"${file.name}" exceeds the 12 MB limit.`);
  }

  const dataUrl = await readFileAsDataUrl(file);
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) {
    throw new Error('Could not decode attached image.');
  }

  if (file.size > COMPRESS_ABOVE_BYTES) {
    const compressed = await compressLargeImageToJpeg(dataUrl);
    if (compressed) {
      return {
        id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: file.name || 'screenshot.jpg',
        mimeType: compressed.mimeType,
        data: compressed.data,
        sizeBytes: compressed.sizeBytes,
      };
    }
  }

  const rawBase64 = dataUrl.slice(commaIdx + 1);
  return {
    id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name:
      file.name && file.name.trim()
        ? file.name.trim()
        : `screenshot.${mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png'}`,
    mimeType: mime as 'image/png' | 'image/jpeg' | 'image/webp',
    data: rawBase64,
    sizeBytes: file.size || Math.round((rawBase64.length * 3) / 4),
  };
}

interface AiInstructorViewProps {
  onOpenSettings: () => void;
}

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function getTargetShortLabel(target: AiInstructorTarget): string {
  return AI_INSTRUCTOR_TARGETS.find((t) => t.id === target)?.shortLabel || target;
}

export function AiInstructorView({ onOpenSettings }: AiInstructorViewProps) {
  const savedState = readTabState(TAB_STATE_KEY);

  const [target, setTarget] = useState<AiInstructorTarget>(() =>
    pickEnum(savedState?.target, VALID_TARGET_IDS, 'claude_mcp_bim')
  );
  const [selectedTags, setSelectedTags] = useState<AiInstructorTag[]>(() => {
    const raw = savedState?.selectedTags;
    if (!Array.isArray(raw)) return ['revit_modeling'];
    return raw.filter(
      (id): id is AiInstructorTag => typeof id === 'string' && VALID_TAG_IDS.has(id)
    );
  });
  const [bimContext, setBimContext] = useState<BimContextConfig>(() =>
    savedState?.bimContext ? sanitizeBimContext(savedState.bimContext) : { ...DEFAULT_BIM_CONTEXT }
  );
  const [inputText, setInputText] = useState<string>(() =>
    pickString(savedState?.inputText, '', 4000)
  );
  const [outputPrompt, setOutputPrompt] = useState<string>(() =>
    pickString(savedState?.outputPrompt, '', 8000)
  );
  const [outputPromptBn, setOutputPromptBn] = useState<string>(() =>
    pickString(savedState?.outputPromptBn, '', 8000)
  );
  const [outputLang, setOutputLang] = useState<AiInstructorOutputLang>(() =>
    pickEnum(savedState?.outputLang, VALID_OUTPUT_LANGS, 'en')
  );
  const [outputTarget, setOutputTarget] = useState<AiInstructorTarget>(() =>
    pickEnum(savedState?.outputTarget, VALID_TARGET_IDS, 'claude_mcp_bim')
  );
  const [outputTags, setOutputTags] = useState<AiInstructorTag[]>(() => {
    const raw = savedState?.outputTags;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (id): id is AiInstructorTag => typeof id === 'string' && VALID_TAG_IDS.has(id)
    );
  });
  const [outputBimContext, setOutputBimContext] = useState<BimContextConfig>(() =>
    savedState?.outputBimContext
      ? sanitizeBimContext(savedState.outputBimContext)
      : { ...DEFAULT_BIM_CONTEXT }
  );

  const [history, setHistory] = useState<AiInstructorHistoryItem[]>(() =>
    getStoredAiInstructorHistory()
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsApiKey, setNeedsApiKey] = useState<boolean>(() => !getStoredGeminiApiKey());
  const [toast, setToast] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showChatPasteBar, setShowChatPasteBar] = useState<boolean>(false);
  const [monospaceOutput, setMonospaceOutput] = useState<boolean>(true);
  const [attachedImages, setAttachedImages] = useState<AiInstructorImageAttachment[]>([]);
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const [isCapturingScreen, setIsCapturingScreen] = useState(false);
  const [markupSession, setMarkupSession] = useState<{
    dataUrl: string;
    editingId: string | null;
    title: string;
  } | null>(null);
  const dragDepthRef = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const handleInsertQuickPill = (snippet: string) => {
    const el = textareaRef.current;
    const maxLen = 4000;

    if (!el) {
      setInputText((prev) => {
        const sep = prev.length === 0 || /\s$/.test(prev) ? '' : ' ';
        const next = `${prev}${sep}${snippet}`;
        return next.length <= maxLen ? next : prev;
      });
      return;
    }

    const start = el.selectionStart ?? inputText.length;
    const end = el.selectionEnd ?? inputText.length;
    const before = inputText.slice(0, start);
    const after = inputText.slice(end);

    const needsLeadingSpace =
      before.length > 0 && !/\s$/.test(before) && !before.endsWith('(');
    const insertText = `${needsLeadingSpace ? ' ' : ''}${snippet}`;
    const candidate = `${before}${insertText}${after}`;
    if (candidate.length > maxLen) return;

    const nextCursor = before.length + insertText.length;
    setInputText(candidate);
    requestAnimationFrame(() => {
      const targetEl = textareaRef.current;
      if (targetEl) {
        targetEl.focus();
        targetEl.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  useEffect(() => {
    writeTabState(TAB_STATE_KEY, {
      target,
      selectedTags,
      bimContext,
      inputText,
      outputPrompt,
      outputPromptBn,
      outputLang,
      outputTarget,
      outputTags,
      outputBimContext,
    });
  }, [
    target,
    selectedTags,
    bimContext,
    inputText,
    outputPrompt,
    outputPromptBn,
    outputLang,
    outputTarget,
    outputTags,
    outputBimContext,
  ]);

  useEffect(() => {
    const syncHistory = () => setHistory(getStoredAiInstructorHistory());
    const syncKey = () => setNeedsApiKey(!getStoredGeminiApiKey());
    const onStorage = (e: StorageEvent) => {
      if (e.key === AI_INSTRUCTOR_HISTORY_KEY) syncHistory();
    };
    window.addEventListener(AI_INSTRUCTOR_UPDATED_EVENT, syncHistory);
    window.addEventListener('cadence:email-settings-updated', syncKey);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(AI_INSTRUCTOR_UPDATED_EVENT, syncHistory);
      window.removeEventListener('cadence:email-settings-updated', syncKey);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const showToast = useCallback((message: string, key?: string) => {
    setToast(message);
    if (key) setCopiedId(key);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
      if (key) setCopiedId((prev) => (prev === key ? null : prev));
    }, 1800);
  }, []);

  const addImageFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const imageFiles = files.filter((f) =>
        ALLOWED_AI_INSTRUCTOR_IMAGE_TYPES.has((f.type || '').toLowerCase())
      );
      if (imageFiles.length === 0) {
        setErrorMsg('Only PNG, JPG, JPEG, or WebP images can be attached.');
        return;
      }

      const remainingSlots = MAX_AI_INSTRUCTOR_IMAGES - attachedImages.length;
      if (remainingSlots <= 0) {
        setErrorMsg(`You can attach up to ${MAX_AI_INSTRUCTOR_IMAGES} images per prompt.`);
        return;
      }

      const toProcess = imageFiles.slice(0, remainingSlots);
      const added: AiInstructorImageAttachment[] = [];
      let lastIssue: string | null = null;

      for (const file of toProcess) {
        try {
          added.push(await fileToImageAttachment(file));
        } catch (err) {
          lastIssue = err instanceof Error ? err.message : 'Could not attach image.';
        }
      }

      if (added.length > 0) {
        setAttachedImages((prev) => [...prev, ...added].slice(0, MAX_AI_INSTRUCTOR_IMAGES));
        setErrorMsg(
          imageFiles.length > remainingSlots
            ? `Added ${added.length} image(s). Maximum is ${MAX_AI_INSTRUCTOR_IMAGES} per prompt.`
            : lastIssue
        );
        if (imageFiles.length <= remainingSlots && !lastIssue) {
          showToast(
            added.length === 1 ? 'Image attached' : `${added.length} images attached`
          );
        }
      } else if (lastIssue) {
        setErrorMsg(lastIssue);
      }
    },
    [attachedImages.length, showToast]
  );

  const removeAttachedImage = (id: string) => {
    setAttachedImages((prev) => prev.filter((img) => img.id !== id));
    setMarkupSession((prev) => (prev?.editingId === id ? null : prev));
  };

  const handleCaptureScreenshot = async () => {
    if (isCapturingScreen) return;
    if (attachedImages.length >= MAX_AI_INSTRUCTOR_IMAGES) {
      setErrorMsg(`You can keep up to ${MAX_AI_INSTRUCTOR_IMAGES} screenshots per prompt.`);
      return;
    }

    setErrorMsg(null);
    setIsCapturingScreen(true);

    try {
      let dataUrl: string | undefined;
      if (isDesktopRegionSnipSupported()) {
        const res = await startDesktopRegionSnip();
        if (res.canceled) return;
        if (!res.ok || !res.dataUrl) {
          setErrorMsg(
            res.error ||
              'Screenshot capture failed. You can also press Win+Shift+S and paste with Ctrl+V.'
          );
          return;
        }
        dataUrl = res.dataUrl;
      } else {
        const res = await captureBrowserScreenFrame();
        if (!res.ok || !res.dataUrl) {
          const msg = res.error || '';
          if (!/cancel|denied|abort|dismiss/i.test(msg)) {
            setErrorMsg(
              msg || 'Screen capture is unavailable here. Press Win+Shift+S and paste with Ctrl+V.'
            );
          }
          return;
        }
        dataUrl = res.dataUrl;
      }

      setMarkupSession({
        dataUrl,
        editingId: null,
        title: 'Screenshot Markup',
      });
    } finally {
      setIsCapturingScreen(false);
    }
  };

  const handleSaveMarkup = (result: ScreenshotMarkupSaveResult) => {
    const editingId = markupSession?.editingId || null;
    setMarkupSession(null);

    if (editingId) {
      setAttachedImages((prev) =>
        prev.map((img) =>
          img.id === editingId
            ? {
                ...img,
                mimeType: result.mimeType,
                data: result.data,
                sizeBytes: result.sizeBytes,
              }
            : img
        )
      );
      showToast('Markup updated');
      return;
    }

    const newItem: AiInstructorImageAttachment = {
      id: `shot_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: result.name || `screenshot-${attachedImages.length + 1}.png`,
      mimeType: result.mimeType,
      data: result.data,
      sizeBytes: result.sizeBytes,
    };
    setAttachedImages((prev) => [...prev, newItem].slice(0, MAX_AI_INSTRUCTOR_IMAGES));
    showToast('Screenshot ready');
  };

  const handlePaste = (e: ClipboardEvent<HTMLElement>) => {
    const items = e.clipboardData?.items;
    if (!items || items.length === 0) return;
    const pastedImages: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) pastedImages.push(file);
      }
    }
    if (pastedImages.length > 0) {
      e.preventDefault();
      if (attachedImages.length >= MAX_AI_INSTRUCTOR_IMAGES) {
        setErrorMsg(`You can keep up to ${MAX_AI_INSTRUCTOR_IMAGES} screenshots per prompt.`);
        return;
      }
      if (pastedImages.length === 1) {
        void fileToImageAttachment(pastedImages[0])
          .then((att) => {
            setErrorMsg(null);
            setMarkupSession({
              dataUrl: `data:${att.mimeType};base64,${att.data}`,
              editingId: null,
              title: 'Markup Pasted Screenshot',
            });
          })
          .catch((err) => {
            setErrorMsg(err instanceof Error ? err.message : 'Could not read pasted screenshot.');
          });
        return;
      }
      void addImageFiles(pastedImages);
    }
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingImage(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingImage(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingImage(false);
    void addImageFiles(Array.from(e.dataTransfer.files));
  };

  const toggleTag = (tagId: AiInstructorTag) => {
    setSelectedTags((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId]
    );
  };

  const handleGenerate = async () => {
    if ((!inputText.trim() && attachedImages.length === 0) || isGenerating) return;
    setErrorMsg(null);
    setIsGenerating(true);

    const imageCount = attachedImages.length;

    try {
      const { promptEn, promptBn } = await generateInstructorPrompt({
        target,
        tags: selectedTags,
        bimContext,
        input: inputText,
        images: attachedImages,
      });
      setOutputPrompt(promptEn);
      setOutputPromptBn(promptBn);
      setOutputTarget(target);
      setOutputTags(selectedTags);
      setOutputBimContext(bimContext);
      setNeedsApiKey(false);
      const updated = addAiInstructorHistoryItem({
        target,
        tags: selectedTags,
        bimContext,
        input: inputText,
        prompt: promptEn,
        promptBn,
        ...(imageCount > 0 ? { imageCount } : {}),
      });
      setHistory(updated);
    } catch (err) {
      if (err instanceof GeminiEmailError) {
        if (err.code === 'MISSING_API_KEY' || err.code === 'INVALID_KEY') {
          setNeedsApiKey(true);
        }
        setErrorMsg(err.message);
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : 'Could not translate prompt. Please try again.'
        );
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const copyText = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  };

  const activeOutputPrompt = outputLang === 'bn' ? outputPromptBn : outputPrompt;

  const handleCopyPrompt = async () => {
    if (!activeOutputPrompt.trim()) return;
    if (await copyText(activeOutputPrompt)) {
      setShowChatPasteBar(false);
      showToast(outputLang === 'bn' ? 'Copied (বাংলা)' : 'Copied', 'main');
    }
  };

  const handleCopyScreenshot = async (img: AiInstructorImageAttachment, index: number) => {
    const ok = await copyImageToClipboard(img.mimeType, img.data);
    if (ok) {
      showToast(`Screenshot #${index + 1} copied`, `img_${img.id}`);
    } else {
      setErrorMsg('Could not copy screenshot to clipboard in this browser.');
    }
  };

  const handleCopyPromptWithScreenshot = async () => {
    if (!activeOutputPrompt.trim() || attachedImages.length === 0) return;
    const primary = attachedImages[0];
    const res = await copyPromptAndImageToClipboard(
      activeOutputPrompt,
      primary.mimeType,
      primary.data
    );
    if (res.mode === 'both') {
      setShowChatPasteBar(true);
      showToast(
        attachedImages.length > 1
          ? 'Prompt + Screenshot #1 copied'
          : 'Prompt + Screenshot copied',
        'both'
      );
    } else if (res.mode === 'text-only') {
      setShowChatPasteBar(false);
      showToast('Prompt copied (click Copy on image)', 'both');
    } else {
      setErrorMsg('Could not copy prompt and screenshot to clipboard.');
    }
  };

  const handleCopyAndSave = async () => {
    if (!activeOutputPrompt.trim() || !outputPrompt.trim()) return;
    const updated = addAiInstructorHistoryItem({
      target: outputTarget,
      tags: outputTags,
      bimContext: outputBimContext,
      input: inputText,
      prompt: outputPrompt,
      promptBn: outputPromptBn,
      ...(attachedImages.length > 0 ? { imageCount: attachedImages.length } : {}),
    });
    setHistory(updated);
    const ok = await copyText(activeOutputPrompt);
    showToast(ok ? 'Copied & Saved' : 'Saved to History', 'save');
  };

  const handleReuseHistory = (item: AiInstructorHistoryItem) => {
    setTarget(item.target);
    setSelectedTags(item.tags);
    if (item.bimContext) {
      setBimContext(sanitizeBimContext(item.bimContext));
      setOutputBimContext(sanitizeBimContext(item.bimContext));
    }
    setInputText(item.input);
    setOutputPrompt(item.prompt);
    setOutputPromptBn(item.promptBn || '');
    setOutputTarget(item.target);
    setOutputTags(item.tags);
    setErrorMsg(null);
  };

  const handleClearInput = () => {
    setInputText('');
    setOutputPrompt('');
    setOutputPromptBn('');
    setAttachedImages([]);
    setMarkupSession(null);
    setErrorMsg(null);
  };

  const activeBimLabels = getBimContextLabels(bimContext);

  return (
    <div className="space-y-5 text-slate-900 dark:text-[#F0F5FA]">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.14em] text-sky-600 dark:text-[#42D5F5]">
            <TerminalSquare className="w-3.5 h-3.5 shrink-0" />
            <span>Tools · BIM / CAD Prompt Compiler</span>
          </div>
          <h1 className="text-[22px] sm:text-[25px] font-semibold tracking-tight mt-0.5 text-slate-900 dark:text-[#F0F5FA]">
            AI Instructor
          </h1>
          <p className="text-[13px] text-slate-500 dark:text-[#9BB0C6] mt-0.5">
            Translate Banglish or Bangla BIM/Revit instructions into direct, execution-ready English and Bangla prompts with your active units and software context.
          </p>
        </div>

        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[4px] border border-emerald-400/50 bg-emerald-50 dark:bg-[#34D399]/12 text-emerald-700 dark:text-[#34D399] font-mono text-[11.5px] font-medium shrink-0"
          >
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{toast}</span>
          </div>
        )}
      </div>

      {/* API Key Notice */}
      {needsApiKey && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-[4px] border border-amber-300 dark:border-[#F5B942]/45 bg-amber-50/80 dark:bg-[#F5B942]/10 text-amber-900 dark:text-[#F5B942] text-[12.5px]">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Add your Gemini API key in Settings to generate translated prompts.
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="h-7 px-3 rounded-[4px] border border-amber-400/70 dark:border-[#F5B942]/50 bg-white/80 dark:bg-[#151E28] text-[11.5px] font-medium hover:bg-amber-100/70 dark:hover:bg-[#F5B942]/15 transition-colors whitespace-nowrap shrink-0"
          >
            Open Settings
          </button>
        </div>
      )}

      {/* Main Two-Column Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Target Selector + BIM Discipline Chips + BIM Context + Banglish Input */}
        <section
          onPaste={handlePaste}
          className="lg:col-span-6 rounded-[4px] bg-white dark:bg-[#111821] border border-slate-200/90 dark:border-[#293746] p-4 sm:p-5 space-y-4"
        >
          {/* Target AI Pills */}
          <div className="space-y-2">
            <p className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-slate-500 dark:text-[#9BB0C6]">
              Target AI
            </p>
            <div className="flex flex-wrap gap-1.5">
              {AI_INSTRUCTOR_TARGETS.map((item) => {
                const active = target === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTarget(item.id)}
                    className={`h-8 px-3 rounded-[4px] border text-[12px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-sky-50 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border-sky-400/80 dark:border-[#42D5F5]/60'
                        : 'bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-[#9BB0C6] border-slate-200/90 dark:border-[#293746] hover:text-slate-900 dark:hover:text-[#F0F5FA] hover:border-slate-300 dark:hover:border-[#42D5F5]/35'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 6 BIM-Focused Discipline Chips */}
          <div className="space-y-2">
            <p className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-slate-500 dark:text-[#9BB0C6]">
              BIM Discipline
            </p>
            <div className="flex flex-wrap gap-1.5">
              {AI_INSTRUCTOR_TAGS.map((tag) => {
                const active = selectedTags.includes(tag.id);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => toggleTag(tag.id)}
                    className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[4px] border text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-emerald-50 dark:bg-[#34D399]/14 text-emerald-700 dark:text-[#34D399] border-emerald-400/70 dark:border-[#34D399]/55'
                        : 'bg-white dark:bg-[#0B0F14]/70 text-slate-600 dark:text-[#9BB0C6] border-slate-200/80 dark:border-[#293746] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        active
                          ? 'bg-emerald-500 dark:bg-[#34D399]'
                          : 'bg-slate-300 dark:bg-[#293746]'
                      }`}
                    />
                    <span>{tag.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Compact BIM Context Bar (Units | Software) */}
          <div className="rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50/80 dark:bg-[#151E28] px-3 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-sky-600 dark:text-[#42D5F5]">
                BIM Context
              </p>
              <span className="font-mono tabular-nums text-[10.5px] text-slate-500 dark:text-[#9BB0C6] truncate">
                {activeBimLabels.softwareLabel} · {activeBimLabels.unitsLabel}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              {/* Units */}
              <div className="inline-flex items-center gap-1 flex-wrap">
                <span className="font-mono text-[10px] uppercase text-slate-400 dark:text-[#6E8298] mr-0.5">
                  Units
                </span>
                <div className="inline-flex items-center p-0.5 rounded-[4px] border border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]">
                  {BIM_UNITS_OPTIONS.map((opt) => {
                    const active = bimContext.units === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBimContext((prev) => ({ ...prev, units: opt.id }))}
                        className={`h-6 px-2 rounded-[3px] font-mono tabular-nums text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-sky-50 dark:bg-[#42D5F5]/16 text-sky-700 dark:text-[#42D5F5]'
                            : 'text-slate-500 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Software & Version */}
              <div className="inline-flex items-center gap-1.5 flex-wrap">
                <span className="font-mono text-[10px] uppercase text-slate-400 dark:text-[#6E8298] mr-0.5">
                  Software
                </span>
                <div className="inline-flex items-center p-0.5 rounded-[4px] border border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]">
                  {BIM_SOFTWARE_OPTIONS.map((opt) => {
                    const active = bimContext.software === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBimContext((prev) => ({ ...prev, software: opt.id }))}
                        className={`h-6 px-2 rounded-[3px] font-mono tabular-nums text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-emerald-50 dark:bg-[#34D399]/16 text-emerald-700 dark:text-[#34D399]'
                            : 'text-slate-500 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                {bimContext.software && (
                  <div
                    role="group"
                    aria-label={`${BIM_SOFTWARE_OPTIONS.find((o) => o.id === bimContext.software)?.label || 'Software'} version`}
                    className="inline-flex items-center p-0.5 rounded-[4px] border border-amber-300/70 dark:border-[#F5B942]/35 bg-white dark:bg-[#0B0F14]"
                  >
                    {BIM_SOFTWARE_VERSION_OPTIONS.map((ver) => {
                      const active = bimContext.softwareVersion === ver;
                      return (
                        <button
                          key={ver}
                          type="button"
                          onClick={() =>
                            setBimContext((prev) => ({ ...prev, softwareVersion: ver }))
                          }
                          className={`h-6 px-1.5 rounded-[3px] font-mono tabular-nums text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-amber-50 dark:bg-[#F5B942]/18 text-amber-800 dark:text-[#F5B942]'
                              : 'text-slate-500 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                          }`}
                        >
                          {ver}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Input Textarea + Image Attachments */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="ai-instructor-input"
                className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-slate-500 dark:text-[#9BB0C6]"
              >
                Banglish / Bangla Instruction
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCaptureScreenshot()}
                  disabled={isCapturingScreen || attachedImages.length >= MAX_AI_INSTRUCTOR_IMAGES}
                  className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-[4px] border border-sky-400/50 dark:border-[#42D5F5]/45 bg-sky-50/70 dark:bg-[#42D5F5]/10 text-[11px] font-medium text-sky-700 dark:text-[#42D5F5] hover:bg-sky-100/80 dark:hover:bg-[#42D5F5]/18 transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
                  title="Capture screen & annotate with arrows, boxes, text, or crop"
                >
                  {isCapturingScreen ? (
                    <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  ) : (
                    <Camera className="w-3 h-3 shrink-0" />
                  )}
                  <span>{isCapturingScreen ? 'Capturing...' : 'Screenshot'}</span>
                  {attachedImages.length > 0 && (
                    <span className="font-mono tabular-nums text-[10px]">
                      {attachedImages.length}/{MAX_AI_INSTRUCTOR_IMAGES}
                    </span>
                  )}
                </button>
                <span className="font-mono tabular-nums text-[10.5px] text-slate-400 dark:text-[#6E8298]">
                  {inputText.length}/4000
                </span>
              </div>
            </div>

            {/* Quick-Insert BIM Reference Pills */}
            <div
              role="group"
              aria-label="Quick insert BIM reference labels"
              className="flex flex-wrap items-center gap-1.5"
            >
              <span className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-slate-400 dark:text-[#6E8298] pr-0.5 select-none">
                Insert:
              </span>
              {QUICK_INSERT_PILLS.map((pill) => (
                <button
                  key={pill.label}
                  type="button"
                  onClick={() => handleInsertQuickPill(pill.snippet)}
                  title={`Insert "${pill.snippet}" at cursor`}
                  className="inline-flex items-center h-6 px-2 rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] font-mono text-[10.5px] text-slate-600 dark:text-[#9BB0C6] hover:border-sky-400 dark:hover:border-[#42D5F5]/60 hover:bg-sky-50/70 dark:hover:bg-[#42D5F5]/10 hover:text-sky-700 dark:hover:text-[#42D5F5] active:scale-[0.98] transition-colors whitespace-nowrap"
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div
              onDragEnter={handleDragEnter}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className="relative"
            >
              <textarea
                ref={textareaRef}
                id="ai-instructor-input"
                rows={7}
                maxLength={4000}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    e.preventDefault();
                    void handleGenerate();
                  }
                }}
                placeholder='e.g. "ei revit model er floor plan e link kora pdf file dekhe sokol wall o grid model kore dao"'
                className={`w-full rounded-[4px] border bg-slate-50/70 dark:bg-[#0B0F14] px-3.5 py-2.5 text-[13px] leading-relaxed text-slate-900 dark:text-[#F0F5FA] placeholder:text-slate-400 dark:placeholder:text-[#6E8298] focus:outline-none resize-y transition-colors ${
                  isDraggingImage
                    ? 'border-dashed border-sky-500 dark:border-[#42D5F5]'
                    : 'border-slate-200/90 dark:border-[#293746] focus:border-sky-500 dark:focus:border-[#42D5F5]'
                }`}
              />

              {isDraggingImage && (
                <div className="pointer-events-none absolute inset-0 rounded-[4px] border-2 border-dashed border-sky-500 dark:border-[#42D5F5] bg-sky-50/90 dark:bg-[#0B0F14]/88 flex flex-col items-center justify-center gap-1.5 text-sky-700 dark:text-[#42D5F5]">
                  <ImagePlus className="w-6 h-6" />
                  <span className="font-mono text-[11.5px] font-medium">
                    Drop screenshot(s) here ({attachedImages.length}/{MAX_AI_INSTRUCTOR_IMAGES})
                  </span>
                </div>
              )}
            </div>

            {/* Subtle Screenshot / Markup Hint */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-slate-400 dark:text-[#6E8298]">
              <span>Click Screenshot or press Ctrl+V to capture &amp; markup (max {MAX_AI_INSTRUCTOR_IMAGES})</span>
              {attachedImages.length > 0 && (
                <div className="inline-flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyScreenshot(attachedImages[0], 0)}
                    className="inline-flex items-center gap-1 text-sky-600 dark:text-[#42D5F5] hover:underline transition-colors"
                  >
                    <Copy className="w-2.5 h-2.5" />
                    <span>Copy Image{attachedImages.length > 1 ? ' #1' : ''}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachedImages([]);
                      setMarkupSession(null);
                    }}
                    className="text-slate-500 dark:text-[#9BB0C6] hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                  >
                    Remove all
                  </button>
                </div>
              )}
            </div>

            {/* Horizontal Screenshot Thumbnails (Click any to Markup / Crop) */}
            {attachedImages.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {attachedImages.map((img, idx) => (
                  <div
                    key={img.id}
                    className="group relative w-[96px] h-[72px] rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-100 dark:bg-[#151E28] overflow-hidden shrink-0 hover:border-sky-400 dark:hover:border-[#42D5F5]/70 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setMarkupSession({
                          dataUrl: `data:${img.mimeType};base64,${img.data}`,
                          editingId: img.id,
                          title: `Markup Screenshot #${idx + 1}`,
                        })
                      }
                      className="block w-full h-full cursor-pointer focus:outline-none"
                      title={`Click to markup / crop (${formatFileSize(img.sizeBytes)})`}
                    >
                      <img
                        src={`data:${img.mimeType};base64,${img.data}`}
                        alt={img.name}
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute inset-0 bg-[#0B0F14]/0 group-hover:bg-[#0B0F14]/45 transition-colors flex items-center justify-center">
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[3px] bg-[#0B0F14]/88 border border-[#42D5F5]/60 text-[9.5px] font-mono text-[#42D5F5] opacity-0 group-hover:opacity-100 transition-opacity">
                          <Pencil className="w-2.5 h-2.5" />
                          Markup
                        </span>
                      </span>
                    </button>
                    <span className="pointer-events-none absolute bottom-1 left-1 px-1 py-0.5 rounded-[2px] bg-[#0B0F14]/80 font-mono tabular-nums text-[9px] text-[#F0F5FA]">
                      #{idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleCopyScreenshot(img, idx);
                      }}
                      title={`Copy Screenshot #${idx + 1} to clipboard`}
                      aria-label={`Copy Screenshot #${idx + 1}`}
                      className="absolute bottom-1 right-1 inline-flex items-center gap-0.5 h-5 px-1.5 rounded-[3px] bg-[#0B0F14]/90 border border-[#293746] text-[9px] font-mono text-[#F0F5FA] hover:border-[#42D5F5] hover:text-[#42D5F5] transition-colors"
                    >
                      {copiedId === `img_${img.id}` ? (
                        <Check className="w-2.5 h-2.5 text-[#34D399]" />
                      ) : (
                        <Copy className="w-2.5 h-2.5" />
                      )}
                      <span>Copy</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeAttachedImage(img.id)}
                      aria-label={`Remove ${img.name}`}
                      className="absolute top-1 right-1 w-4.5 h-4.5 rounded-[3px] bg-[#0B0F14]/85 border border-[#293746] text-[#F0F5FA] hover:bg-rose-600 hover:border-rose-500 flex items-center justify-center opacity-90 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="rounded-[4px] border border-rose-300 dark:border-rose-500/45 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {/* Action Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleGenerate()}
                disabled={isGenerating || (!inputText.trim() && attachedImages.length === 0)}
                className="inline-flex items-center gap-2 h-9 px-4 rounded-[4px] bg-sky-600 hover:bg-sky-700 dark:bg-[#42D5F5] dark:hover:bg-[#5DE0FA] text-white dark:text-[#0B0F14] font-semibold text-[12.5px] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isGenerating ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Sparkles className="w-4 h-4 shrink-0" />
                )}
                <span>{isGenerating ? 'Translating...' : 'Generate Prompt'}</span>
              </button>

              {(inputText || outputPrompt || attachedImages.length > 0) && (
                <button
                  type="button"
                  onClick={handleClearInput}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-white dark:bg-[#151E28] text-[12px] font-medium text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA] transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            <span className="font-mono text-[10.5px] text-slate-400 dark:text-[#6E8298]">
              Ctrl + Enter to generate
            </span>
          </div>
        </section>

        {/* Right: Copy-Ready Bilingual Prompt Output */}
        <section className="lg:col-span-6 rounded-[4px] bg-white dark:bg-[#111821] border border-slate-200/90 dark:border-[#293746] p-4 sm:p-5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <p className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-slate-500 dark:text-[#9BB0C6]">
                Execution-Ready Prompt
              </p>
              {outputPrompt && (
                <span className="px-1.5 py-0.5 rounded-[3px] border border-sky-200/80 dark:border-[#42D5F5]/40 bg-sky-50/70 dark:bg-[#42D5F5]/10 text-sky-700 dark:text-[#42D5F5] font-mono text-[10px]">
                  {getTargetShortLabel(outputTarget)}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Language Toggle: English | বাংলা */}
              <div
                role="tablist"
                aria-label="Prompt output language"
                className="inline-flex items-center p-0.5 rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#0B0F14]"
              >
                {([
                  { id: 'en', label: 'English' },
                  { id: 'bn', label: 'বাংলা' },
                ] as const).map((lang) => {
                  const active = outputLang === lang.id;
                  return (
                    <button
                      key={lang.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setOutputLang(lang.id)}
                      className={`h-6 px-2.5 rounded-[3px] text-[11px] font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-sky-50 dark:bg-[#42D5F5]/18 text-sky-700 dark:text-[#42D5F5]'
                          : 'text-slate-500 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                      }`}
                    >
                      {lang.label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setMonospaceOutput((prev) => !prev)}
                className="h-7 px-2 rounded-[4px] border border-slate-200/80 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] font-mono text-[10.5px] text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA] transition-colors"
                title="Toggle monospace / sans font"
              >
                {monospaceOutput ? 'MONO' : 'SANS'}
              </button>
              <button
                type="button"
                disabled={!activeOutputPrompt.trim()}
                onClick={() => void handleCopyPrompt()}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-[11.5px] font-medium text-slate-700 dark:text-[#F0F5FA] hover:border-sky-400 dark:hover:border-[#42D5F5]/60 hover:text-sky-700 dark:hover:text-[#42D5F5] transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {copiedId === 'main' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500 dark:text-[#34D399]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>Copy Prompt</span>
              </button>
              <button
                type="button"
                disabled={!activeOutputPrompt.trim() || attachedImages.length === 0}
                onClick={() => void handleCopyPromptWithScreenshot()}
                title={
                  attachedImages.length === 0
                    ? 'Take or paste a screenshot first to copy prompt + image together'
                    : attachedImages.length > 1
                      ? 'Copy active prompt + Screenshot #1 together (or click Copy on any thumbnail)'
                      : 'Copy active prompt + screenshot together to clipboard'
                }
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[4px] border border-sky-400/60 dark:border-[#42D5F5]/50 bg-sky-50/80 dark:bg-[#42D5F5]/12 text-[11.5px] font-medium text-sky-700 dark:text-[#42D5F5] hover:bg-sky-100/80 dark:hover:bg-[#42D5F5]/20 transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {copiedId === 'both' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500 dark:text-[#34D399]" />
                ) : (
                  <Camera className="w-3.5 h-3.5" />
                )}
                <span>
                  Copy + Image{attachedImages.length > 1 ? ' #1' : ''}
                </span>
              </button>
              <button
                type="button"
                disabled={attachedImages.length === 0}
                onClick={() => {
                  if (attachedImages[0]) {
                    void handleCopyScreenshot(attachedImages[0], 0);
                  }
                }}
                title={
                  attachedImages.length === 0
                    ? 'Take or paste a screenshot first'
                    : `Copy Screenshot #1 to clipboard as PNG`
                }
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-[11.5px] font-medium text-slate-700 dark:text-[#F0F5FA] hover:border-sky-400 dark:hover:border-[#42D5F5]/60 hover:text-sky-700 dark:hover:text-[#42D5F5] transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {attachedImages[0] && copiedId === `img_${attachedImages[0].id}` ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500 dark:text-[#34D399]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>Copy Image</span>
              </button>
              <button
                type="button"
                disabled={!activeOutputPrompt.trim()}
                onClick={() => void handleCopyAndSave()}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[4px] border border-emerald-400/60 dark:border-[#34D399]/45 bg-emerald-50/70 dark:bg-[#34D399]/10 text-[11.5px] font-medium text-emerald-700 dark:text-[#34D399] hover:bg-emerald-100/70 dark:hover:bg-[#34D399]/20 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {copiedId === 'save' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <BookmarkCheck className="w-3.5 h-3.5" />
                )}
                <span>Copy &amp; Save</span>
              </button>
            </div>
          </div>

          {showChatPasteBar && activeOutputPrompt.trim() && attachedImages.length > 0 && (
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-sky-300/80 dark:border-[#42D5F5]/40 bg-sky-50/70 dark:bg-[#151E28] px-3 py-2 text-[11.5px] text-slate-700 dark:text-[#9BB0C6]">
              <span className="leading-snug">
                Docs/Word/Email paste both together. Apps like <strong className="font-semibold text-slate-900 dark:text-[#F0F5FA]">Claude / ChatGPT</strong> only accept the image on one <kbd className="rounded-[3px] border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#0B0F14] px-1 py-0.5 font-mono text-[10px]">Ctrl+V</kbd> — after pasting the image, copy the text next:
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopyPrompt()}
                  className="inline-flex items-center gap-1 h-6 px-2 rounded-[4px] border border-sky-400/70 dark:border-[#42D5F5]/55 bg-white dark:bg-[#42D5F5]/15 text-[11px] font-medium text-sky-700 dark:text-[#42D5F5] hover:bg-sky-100/70 dark:hover:bg-[#42D5F5]/25 transition-colors whitespace-nowrap"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy Prompt Next</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowChatPasteBar(false)}
                  aria-label="Dismiss paste hint"
                  className="inline-flex items-center justify-center w-6 h-6 rounded-[4px] text-slate-500 dark:text-[#9BB0C6] hover:bg-slate-200/70 dark:hover:bg-[#293746]/60 hover:text-slate-800 dark:hover:text-[#F0F5FA] transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          <div className="flex-1 min-h-[320px] rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50/80 dark:bg-[#0B0F14] p-3.5 overflow-auto">
            {activeOutputPrompt ? (
              <pre
                className={`whitespace-pre-wrap break-words text-[13px] leading-relaxed text-slate-900 dark:text-[#F0F5FA] m-0 ${
                  monospaceOutput && outputLang === 'en' ? 'font-mono text-[12.5px]' : 'font-sans'
                }`}
              >
                {activeOutputPrompt}
              </pre>
            ) : outputLang === 'bn' && outputPrompt ? (
              <div className="h-full min-h-[290px] flex flex-col items-center justify-center text-center gap-2 text-slate-500 dark:text-[#9BB0C6]">
                <AlertTriangle className="w-5 h-5 text-amber-500 dark:text-[#F5B942]" />
                <p className="text-[12.5px] max-w-[340px]">
                  Bangla version not saved for this older prompt — regenerate to create both English and বাংলা outputs.
                </p>
                <button
                  type="button"
                  onClick={() => setOutputLang('en')}
                  className="h-7 px-3 rounded-[4px] border border-sky-300/80 dark:border-[#42D5F5]/45 bg-sky-50 dark:bg-[#42D5F5]/12 text-[11.5px] font-medium text-sky-700 dark:text-[#42D5F5] hover:bg-sky-100/70 dark:hover:bg-[#42D5F5]/20 transition-colors"
                >
                  View English Prompt
                </button>
              </div>
            ) : (
              <div className="h-full min-h-[290px] flex flex-col items-center justify-center text-center gap-2 text-slate-400 dark:text-[#6E8298]">
                <TerminalSquare className="w-6 h-6 opacity-60" />
                <p className="text-[12.5px] max-w-[320px]">
                  Your direct, fluff-free{' '}
                  {outputLang === 'bn' ? 'Bangla (বাংলা)' : 'English'} BIM/CAD prompt will appear here with{' '}
                  <strong className="font-mono font-medium text-slate-600 dark:text-[#9BB0C6]">
                    {activeBimLabels.softwareLabel}
                  </strong>{' '}
                  and{' '}
                  <strong className="font-mono font-medium text-slate-600 dark:text-[#9BB0C6]">
                    {activeBimLabels.unitsLabel}
                  </strong>{' '}
                  baked in.
                </p>
              </div>
            )}
          </div>

          {target === 'claude_mcp_bim' && (
            <p className="text-[11px] font-mono text-sky-700/80 dark:text-[#42D5F5]/80">
              Silent MCP execution ON by default: no code dumps, verifies units first, preserves model integrity, checks levels/alignments, flags unclear details, brief confirmation only.
            </p>
          )}
        </section>
      </div>

      {/* Compact Local History Strip (Last 15 Prompts in CadenceData/) */}
      <section className="rounded-[4px] bg-white dark:bg-[#111821] border border-slate-200/90 dark:border-[#293746] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2">
            <History className="w-3.5 h-3.5 text-sky-600 dark:text-[#42D5F5]" />
            <h2 className="font-mono text-[11px] uppercase tracking-[0.12em] text-slate-600 dark:text-[#9BB0C6]">
              History ({history.length}/15)
            </h2>
          </div>
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => setHistory(clearAiInstructorHistory())}
              className="text-[11px] font-mono text-slate-500 dark:text-[#6E8298] hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
            >
              Clear All
            </button>
          )}
        </div>

        {history.length === 0 ? (
          <p className="text-[12px] text-slate-400 dark:text-[#6E8298]">
            Generated prompts are automatically saved locally (last 15) for one-click reuse.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
            {history.map((item) => {
              const itemCtx = item.bimContext ? getBimContextLabels(item.bimContext) : null;
              return (
                <div
                  key={item.id}
                  className="group rounded-[4px] border border-slate-200/85 dark:border-[#293746] bg-slate-50/60 dark:bg-[#151E28] p-2.5 flex flex-col justify-between gap-2 hover:border-sky-400/70 dark:hover:border-[#42D5F5]/45 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => handleReuseHistory(item)}
                    className="text-left space-y-1 min-w-0 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="px-1.5 py-0.5 rounded-[3px] border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#0B0F14] font-mono text-[9.5px] text-sky-700 dark:text-[#42D5F5] shrink-0">
                          {getTargetShortLabel(item.target)}
                        </span>
                        {item.promptBn && (
                          <span className="px-1 py-0.5 rounded-[3px] border border-emerald-300/70 dark:border-[#34D399]/35 bg-emerald-50/70 dark:bg-[#34D399]/10 font-mono text-[9px] text-emerald-700 dark:text-[#34D399] shrink-0">
                            EN·বাং
                          </span>
                        )}
                        {item.imageCount && item.imageCount > 0 && (
                          <span
                            className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded-[3px] border border-sky-300/70 dark:border-[#42D5F5]/35 bg-sky-50/70 dark:bg-[#42D5F5]/10 font-mono tabular-nums text-[9px] text-sky-700 dark:text-[#42D5F5] shrink-0"
                            title={`${item.imageCount} screenshot${item.imageCount > 1 ? 's' : ''} included when generated (not stored)`}
                          >
                            <Camera className="w-2.5 h-2.5" />
                            {item.imageCount}
                          </span>
                        )}
                        {itemCtx && (
                          <span className="font-mono text-[9.5px] text-slate-500 dark:text-[#9BB0C6] truncate">
                            {itemCtx.softwareLabel} · {itemCtx.unitsLabel}
                          </span>
                        )}
                      </div>
                      <span className="font-mono tabular-nums text-[10px] text-slate-400 dark:text-[#6E8298] shrink-0">
                        {formatRelativeTime(item.createdAt)}
                      </span>
                    </div>
                    <p className="text-[12px] font-medium text-slate-800 dark:text-[#F0F5FA] line-clamp-2">
                      {outputLang === 'bn' && item.promptBn ? item.promptBn : item.prompt}
                    </p>
                    {item.input && (
                      <p className="text-[11px] text-slate-500 dark:text-[#9BB0C6] truncate">
                        {item.input}
                      </p>
                    )}
                  </button>

                  <div className="flex items-center justify-end gap-1 pt-1 border-t border-slate-200/60 dark:border-[#293746]/70">
                    <button
                      type="button"
                      onClick={async () => {
                        const textToCopy =
                          outputLang === 'bn' && item.promptBn ? item.promptBn : item.prompt;
                        if (await copyText(textToCopy)) {
                          showToast('Copied', item.id);
                        }
                      }}
                      className="inline-flex items-center gap-1 h-6 px-2 rounded-[3px] text-[10.5px] font-medium text-slate-600 dark:text-[#9BB0C6] hover:text-sky-700 dark:hover:text-[#42D5F5] hover:bg-white dark:hover:bg-[#0B0F14] transition-colors"
                    >
                      {copiedId === item.id ? (
                        <Check className="w-3 h-3 text-emerald-500 dark:text-[#34D399]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>Copy</span>
                    </button>
                    <button
                      type="button"
                      aria-label="Delete saved prompt"
                      onClick={() => setHistory(removeAiInstructorHistoryItem(item.id))}
                      className="inline-flex items-center justify-center w-6 h-6 rounded-[3px] text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-white dark:hover:bg-[#0B0F14] transition-colors"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Interactive Screenshot Markup Editor Modal */}
      {markupSession && (
        <ScreenshotMarkupModal
          initialDataUrl={markupSession.dataUrl}
          title={markupSession.title}
          isEditingExisting={Boolean(markupSession.editingId)}
          onSave={handleSaveMarkup}
          onCancel={() => setMarkupSession(null)}
        />
      )}
    </div>
  );
}
