import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ClipboardPaste,
  Copy,
  Crosshair,
  Scissors,
  SquareMousePointer,
  Trash2,
} from 'lucide-react';

interface SavedTargetSnapshot {
  kind: 'input' | 'contenteditable' | 'selection';
  element: HTMLElement | null;
  selStart: number;
  selEnd: number;
  range: Range | null;
  selectionText: string;
  isEditable: boolean;
  canCut: boolean;
  canCopy: boolean;
  canPaste: boolean;
  canDelete: boolean;
}

interface MenuState {
  x: number;
  y: number;
  snapshot: SavedTargetSnapshot;
}

const VIEWPORT_PAD = 10;
const EST_WIDTH = 224;
const EST_HEIGHT = 212;

function isTextEditableInput(el: Element | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) {
    return !el.disabled && !el.readOnly;
  }
  if (el instanceof HTMLInputElement) {
    if (el.disabled || el.readOnly) return false;
    const t = (el.type || 'text').toLowerCase();
    return (
      t === 'text' ||
      t === 'search' ||
      t === 'url' ||
      t === 'email' ||
      t === 'tel' ||
      t === 'password' ||
      t === 'number'
    );
  }
  return false;
}

function getContentEditableHost(el: Element | null): HTMLElement | null {
  if (!el || !(el instanceof HTMLElement)) return null;
  const host = el.closest<HTMLElement>('[contenteditable="true"], [contenteditable=""]');
  if (!host) return null;
  return host;
}

function setNativeInputValue(
  el: HTMLInputElement | HTMLTextAreaElement,
  nextValue: string,
  nextCaretStart: number,
  nextCaretEnd: number
) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) {
    setter.call(el, nextValue);
  } else {
    el.value = nextValue;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  // Some input types (e.g. number/email) throw on setSelectionRange
  try {
    el.setSelectionRange(nextCaretStart, nextCaretEnd);
  } catch {
    // Ignore unsupported selection range types
  }
}

function writeTextFallback(text: string): boolean {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function GlobalClipboardMenu() {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 10, top: 10 });
  const [toast, setToast] = useState<{ id: number; text: string; tone: 'ok' | 'warn' } | null>(
    null
  );
  const menuRef = useRef<HTMLDivElement | null>(null);

  const showToast = useCallback((text: string, tone: 'ok' | 'warn' = 'ok') => {
    setToast({ id: Date.now() + Math.random(), text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 1900);
    return () => window.clearTimeout(id);
  }, [toast]);

  const closeMenu = useCallback(() => setMenu(null), []);

  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as Element | null;
      if (!target) return;
      if (target.closest('[data-cad-clipboard-menu="true"]')) {
        e.preventDefault();
        return;
      }

      if (isTextEditableInput(target)) {
        const supportsRange =
          target instanceof HTMLTextAreaElement ||
          ['text', 'search', 'url', 'tel', 'password'].includes(
            (target.type || 'text').toLowerCase()
          );
        const selStart = supportsRange ? (target.selectionStart ?? 0) : 0;
        const selEnd = supportsRange ? (target.selectionEnd ?? 0) : target.value.length;
        const selected = supportsRange
          ? target.value.slice(selStart, selEnd)
          : window.getSelection()?.toString() || '';
        const hasSelection = selected.length > 0;
        const hasValue = target.value.length > 0;

        e.preventDefault();
        setMenu({
          x: e.clientX,
          y: e.clientY,
          snapshot: {
            kind: 'input',
            element: target,
            selStart,
            selEnd,
            range: null,
            selectionText: selected,
            isEditable: true,
            canCut: hasSelection,
            canCopy: hasSelection,
            canPaste: true,
            canDelete: hasSelection || (!supportsRange && hasValue),
          },
        });
        return;
      }

      const ceHost = getContentEditableHost(target);
      if (ceHost) {
        const sel = window.getSelection();
        const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).cloneRange() : null;
        const selectedText = sel ? sel.toString() : '';
        const hasSelection = selectedText.length > 0;
        e.preventDefault();
        setMenu({
          x: e.clientX,
          y: e.clientY,
          snapshot: {
            kind: 'contenteditable',
            element: ceHost,
            selStart: 0,
            selEnd: 0,
            range,
            selectionText: selectedText,
            isEditable: true,
            canCut: hasSelection,
            canCopy: hasSelection,
            canPaste: true,
            canDelete: hasSelection,
          },
        });
        return;
      }

      // Non-editable read-only text selection anywhere in the app
      const selectionText = window.getSelection()?.toString() || '';
      if (selectionText.trim().length > 0) {
        e.preventDefault();
        setMenu({
          x: e.clientX,
          y: e.clientY,
          snapshot: {
            kind: 'selection',
            element: target instanceof HTMLElement ? target : null,
            selStart: 0,
            selEnd: 0,
            range: null,
            selectionText,
            isEditable: false,
            canCut: false,
            canCopy: true,
            canPaste: false,
            canDelete: false,
          },
        });
      }
    };

    window.addEventListener('contextmenu', handleContextMenu);
    return () => window.removeEventListener('contextmenu', handleContextMenu);
  }, []);

  useLayoutEffect(() => {
    if (!menu) return;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const rect = menuRef.current?.getBoundingClientRect();
    const w = rect?.width || EST_WIDTH;
    const h = rect?.height || EST_HEIGHT;
    const left = Math.min(Math.max(VIEWPORT_PAD, menu.x), Math.max(VIEWPORT_PAD, vw - w - VIEWPORT_PAD));
    const top = Math.min(Math.max(VIEWPORT_PAD, menu.y), Math.max(VIEWPORT_PAD, vh - h - VIEWPORT_PAD));
    setPos({ left, top });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
      }
    };
    const onScroll = () => closeMenu();
    const onBlur = () => closeMenu();
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [menu, closeMenu]);

  const restoreFocusAndRange = (snap: SavedTargetSnapshot) => {
    if (!snap.element || !document.contains(snap.element)) return;
    snap.element.focus();
    if (snap.kind === 'input' && isTextEditableInput(snap.element)) {
      try {
        snap.element.setSelectionRange(snap.selStart, snap.selEnd);
      } catch {
        // Ignore unsupported input types (e.g. number)
      }
    } else if (snap.kind === 'contenteditable' && snap.range) {
      const sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(snap.range);
      }
    }
  };

  const handleCopy = async () => {
    if (!menu) return;
    const { snapshot } = menu;
    const text = snapshot.selectionText;
    closeMenu();
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        writeTextFallback(text);
      }
      showToast('Copied to clipboard');
    } catch {
      if (writeTextFallback(text)) {
        showToast('Copied to clipboard');
      } else {
        showToast('Unable to copy text', 'warn');
      }
    }
  };

  const handleCut = async () => {
    if (!menu) return;
    const { snapshot } = menu;
    const text = snapshot.selectionText;
    closeMenu();
    if (!snapshot.isEditable || !text) return;

    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = writeTextFallback(text);
    }
    if (!copied) {
      copied = writeTextFallback(text);
    }

    restoreFocusAndRange(snapshot);
    if (snapshot.kind === 'input' && snapshot.element && isTextEditableInput(snapshot.element)) {
      const el = snapshot.element;
      const cur = el.value;
      const next = cur.slice(0, snapshot.selStart) + cur.slice(snapshot.selEnd);
      setNativeInputValue(el, next, snapshot.selStart, snapshot.selStart);
    } else if (snapshot.kind === 'contenteditable') {
      document.execCommand('delete');
    }
    showToast(copied ? 'Cut to clipboard' : 'Removed selection', copied ? 'ok' : 'warn');
  };

  const handlePaste = async () => {
    if (!menu) return;
    const { snapshot } = menu;
    closeMenu();
    if (!snapshot.isEditable) return;

    if (!navigator.clipboard?.readText) {
      restoreFocusAndRange(snapshot);
      showToast('Clipboard read blocked — press Ctrl+V', 'warn');
      return;
    }

    let pasted = '';
    try {
      pasted = await navigator.clipboard.readText();
    } catch {
      restoreFocusAndRange(snapshot);
      showToast('Clipboard permission blocked — press Ctrl+V', 'warn');
      return;
    }

    restoreFocusAndRange(snapshot);
    if (snapshot.kind === 'input' && snapshot.element && isTextEditableInput(snapshot.element)) {
      const el = snapshot.element;
      const isNumber =
        el instanceof HTMLInputElement && (el.type || '').toLowerCase() === 'number';
      if (isNumber) {
        const cleaned = pasted.trim();
        setNativeInputValue(el, cleaned, cleaned.length, cleaned.length);
      } else {
        const cur = el.value;
        const maxLen = el.maxLength > 0 ? el.maxLength : Infinity;
        const inserted =
          maxLen === Infinity
            ? pasted
            : pasted.slice(0, Math.max(0, maxLen - (cur.length - (snapshot.selEnd - snapshot.selStart))));
        const next = cur.slice(0, snapshot.selStart) + inserted + cur.slice(snapshot.selEnd);
        const caret = snapshot.selStart + inserted.length;
        setNativeInputValue(el, next, caret, caret);
      }
    } else if (snapshot.kind === 'contenteditable') {
      document.execCommand('insertText', false, pasted);
    }
    showToast(pasted ? 'Pasted from clipboard' : 'Clipboard is empty', pasted ? 'ok' : 'warn');
  };

  const handleDelete = () => {
    if (!menu) return;
    const { snapshot } = menu;
    closeMenu();
    if (!snapshot.isEditable || !snapshot.canDelete) return;
    restoreFocusAndRange(snapshot);
    if (snapshot.kind === 'input' && snapshot.element && isTextEditableInput(snapshot.element)) {
      const el = snapshot.element;
      const isNumber =
        el instanceof HTMLInputElement && (el.type || '').toLowerCase() === 'number';
      if (isNumber) {
        setNativeInputValue(el, '', 0, 0);
      } else {
        const cur = el.value;
        const next = cur.slice(0, snapshot.selStart) + cur.slice(snapshot.selEnd);
        setNativeInputValue(el, next, snapshot.selStart, snapshot.selStart);
      }
    } else if (snapshot.kind === 'contenteditable') {
      document.execCommand('delete');
    }
  };

  const handleSelectAll = () => {
    if (!menu) return;
    const { snapshot } = menu;
    closeMenu();
    if (snapshot.kind === 'input' && snapshot.element && isTextEditableInput(snapshot.element)) {
      snapshot.element.focus();
      snapshot.element.select();
    } else if (snapshot.kind === 'contenteditable' && snapshot.element) {
      snapshot.element.focus();
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(snapshot.element);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } else {
      const sel = window.getSelection();
      if (sel && snapshot.element) {
        const range = document.createRange();
        range.selectNodeContents(snapshot.element);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  };

  const actionRowBase =
    'w-full h-8 px-2.5 flex items-center justify-between gap-2 rounded-[4px] border text-[12.5px] font-normal transition-none text-left whitespace-nowrap disabled:opacity-50 disabled:text-[#A4AEB9] disabled:pointer-events-none';

  return (
    <>
      {menu &&
        createPortal(
          <>
            {/* Transparent click-outside / right-click-dismiss guard */}
            <div
              className="fixed inset-0 z-[119] bg-transparent no-print"
              onMouseDown={(e) => {
                e.preventDefault();
                closeMenu();
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                closeMenu();
              }}
              aria-hidden="true"
            />

            {/* CAD-style floating Copy / Paste Window (matches TaskQuadMenu visual language & Revit clarity) */}
            <div
              ref={menuRef}
              role="menu"
              data-cad-clipboard-menu="true"
              aria-label="Clipboard actions"
              style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
              onMouseDown={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.preventDefault()}
              className="fixed z-[120] w-[232px] select-none no-print rounded-[4px] bg-[#2B3139] border border-[#56606C] shadow-[0_18px_40px_-10px_rgba(0,0,0,0.82)] overflow-visible"
            >
              {/* CAD Corner Brackets */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -top-px -left-px w-2.5 h-2.5 border-t-2 border-l-2 border-[#42D5F5] rounded-tl-[4px]"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-px -right-px w-2.5 h-2.5 border-b-2 border-r-2 border-[#34D399] rounded-br-[4px]"
              />

              {/* Header bar */}
              <header className="px-2.5 py-1.5 bg-[#23282F] border-b border-[#4A535E] flex items-center justify-between gap-2 rounded-t-[3px]">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-white">
                  <Crosshair className="w-3.5 h-3.5 text-[#42D5F5] shrink-0" />
                  <span>{menu.snapshot.isEditable ? 'Text Edit' : 'Clipboard'}</span>
                </span>
                <span className="text-[10.5px] font-medium text-[#B8C2CD]">
                  {menu.snapshot.isEditable ? 'EDIT' : 'SEL'}
                </span>
              </header>

              {/* Actions */}
              <div className="p-1.5 space-y-1">
                {menu.snapshot.isEditable && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!menu.snapshot.canCut}
                    onClick={() => void handleCut()}
                    className={`${actionRowBase} bg-[#39414B] border-[#525C68] text-white hover:bg-[#495461] hover:border-[#F5B942]`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Scissors className="w-3.5 h-3.5 text-[#F5B942] shrink-0" />
                      <span className="truncate">Cut</span>
                    </span>
                    <span className="text-[11px] font-mono text-[#E3E8EE] px-1.5 rounded-[2px] bg-[#252A31] border border-[#5A6470] shrink-0">
                      Ctrl+X
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  disabled={!menu.snapshot.canCopy}
                  onClick={() => void handleCopy()}
                  className={`${actionRowBase} bg-[#39414B] border-[#525C68] text-white hover:bg-[#495461] hover:border-[#42D5F5]`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Copy className="w-3.5 h-3.5 text-[#42D5F5] shrink-0" />
                    <span className="truncate">Copy</span>
                  </span>
                  <span className="text-[11px] font-mono text-[#E3E8EE] px-1.5 rounded-[2px] bg-[#252A31] border border-[#5A6470] shrink-0">
                    Ctrl+C
                  </span>
                </button>

                {menu.snapshot.isEditable && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!menu.snapshot.canPaste}
                    onClick={() => void handlePaste()}
                    className={`${actionRowBase} bg-[#39414B] border-[#525C68] text-white hover:bg-[#495461] hover:border-[#34D399]`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <ClipboardPaste className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                      <span className="truncate">Paste</span>
                    </span>
                    <span className="text-[11px] font-mono text-[#E3E8EE] px-1.5 rounded-[2px] bg-[#252A31] border border-[#5A6470] shrink-0">
                      Ctrl+V
                    </span>
                  </button>
                )}

                <div className="h-px bg-[#4E5864] my-1" aria-hidden="true" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={handleSelectAll}
                  className={`${actionRowBase} bg-[#39414B] border-[#525C68] text-white hover:bg-[#495461] hover:border-[#A78BFA]`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <SquareMousePointer className="w-3.5 h-3.5 text-[#C4B5FD] shrink-0" />
                    <span className="truncate">Select All</span>
                  </span>
                  <span className="text-[11px] font-mono text-[#E3E8EE] px-1.5 rounded-[2px] bg-[#252A31] border border-[#5A6470] shrink-0">
                    Ctrl+A
                  </span>
                </button>

                {menu.snapshot.isEditable && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!menu.snapshot.canDelete}
                    onClick={handleDelete}
                    className={`${actionRowBase} bg-[#39414B] border-[#525C68] text-white hover:bg-[#4C393D] hover:border-[#F87171]`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Trash2 className="w-3.5 h-3.5 text-[#F87171] shrink-0" />
                      <span className="truncate">Delete</span>
                    </span>
                    <span className="text-[11px] font-mono text-[#E3E8EE] px-1.5 rounded-[2px] bg-[#252A31] border border-[#5A6470] shrink-0">
                      Del
                    </span>
                  </button>
                )}
              </div>
            </div>
          </>,
          document.body
        )}

      {toast &&
        createPortal(
          <div
            role="status"
            aria-live="polite"
            className={`fixed bottom-12 left-1/2 -translate-x-1/2 z-[125] px-3 py-1.5 rounded-[4px] border text-[12px] font-medium shadow-lg pointer-events-none no-print ${
              toast.tone === 'warn'
                ? 'bg-[#2B3139] border-[#F5B942] text-white'
                : 'bg-[#2B3139] border-[#42D5F5] text-white'
            }`}
          >
            {toast.text}
          </div>,
          document.body
        )}
    </>
  );
}
