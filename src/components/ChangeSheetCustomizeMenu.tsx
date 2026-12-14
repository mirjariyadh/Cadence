import { useEffect, useRef, useState } from 'react';
import { ChevronDown, RotateCcw, SlidersHorizontal } from 'lucide-react';
import {
  CHANGE_SHEET_ACCENT_THEMES,
  DEFAULT_CHANGE_SHEET_DESIGN,
  type ChangeSheetDesignConfig,
} from '../lib/captureService';
import type { CadenceChangeSheetAccentTheme } from '../types/desktop';

interface ChangeSheetCustomizeMenuProps {
  design: ChangeSheetDesignConfig;
  onChange: (next: ChangeSheetDesignConfig) => void;
}

const TRACKED_KEEP_KEYS: Array<keyof ChangeSheetDesignConfig> = [
  'showKicker',
  'showItemCounter',
  'showTaskTitle',
  'showClientName',
  'showProjectName',
  'showTimeSpent',
  'showExportDate',
  'showHeaderDivider',
  'showBeforeFrame',
  'showAfterFrame',
  'showFrameLabels',
  'showTimestamps',
  'showCaptions',
  'showFrameBorders',
  'showNotes',
  'showFooter',
  'showPreparedBy',
  'showFooterProjectDate',
  'showPageNumbers',
];

export function countHiddenSheetElements(design: ChangeSheetDesignConfig): number {
  let hidden = 0;
  for (const key of TRACKED_KEEP_KEYS) {
    if (design[key] === false) hidden += 1;
  }
  return hidden;
}

const PRESETS: Array<{
  id: 'full' | 'minimal' | 'images_only';
  label: string;
  apply: (current: ChangeSheetDesignConfig) => ChangeSheetDesignConfig;
}> = [
  {
    id: 'full',
    label: 'Full Standard',
    apply: (current) => ({
      ...DEFAULT_CHANGE_SHEET_DESIGN,
      accentTheme: current.accentTheme,
      sheetHeaderLabel: current.sheetHeaderLabel,
      beforeLabel: current.beforeLabel,
      afterLabel: current.afterLabel,
    }),
  },
  {
    id: 'minimal',
    label: 'Clean Minimal',
    apply: (current) => ({
      ...current,
      showKicker: false,
      showItemCounter: false,
      showTaskTitle: true,
      showClientName: true,
      showProjectName: true,
      showTimeSpent: true,
      showExportDate: true,
      showHeaderDivider: true,
      showBeforeFrame: true,
      showAfterFrame: true,
      showFrameLabels: true,
      showTimestamps: false,
      showCaptions: true,
      hideEmptyCaptions: true,
      showFrameBorders: true,
      showNotes: true,
      showFooter: true,
      showPreparedBy: true,
      showFooterProjectDate: false,
      showPageNumbers: true,
      density: 'compact',
    }),
  },
  {
    id: 'images_only',
    label: 'Images Only',
    apply: (current) => ({
      ...current,
      showKicker: false,
      showItemCounter: false,
      showTaskTitle: true,
      showClientName: false,
      showProjectName: false,
      showTimeSpent: false,
      showExportDate: false,
      showHeaderDivider: false,
      showBeforeFrame: true,
      showAfterFrame: true,
      showFrameLabels: true,
      showTimestamps: false,
      showCaptions: false,
      hideEmptyCaptions: true,
      showFrameBorders: false,
      showNotes: false,
      showFooter: false,
      showPreparedBy: false,
      showFooterProjectDate: false,
      showPageNumbers: false,
      density: 'compact',
    }),
  },
];

const THEME_KEYS: CadenceChangeSheetAccentTheme[] = ['blue', 'monochrome', 'emerald', 'amber'];

export function ChangeSheetCustomizeMenu({ design, onChange }: ChangeSheetCustomizeMenuProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const hiddenCount = countHiddenSheetElements(design);
  const isCustomized =
    hiddenCount > 0 ||
    design.hideEmptyCaptions ||
    design.accentTheme !== DEFAULT_CHANGE_SHEET_DESIGN.accentTheme ||
    design.imageFit !== DEFAULT_CHANGE_SHEET_DESIGN.imageFit ||
    design.density !== DEFAULT_CHANGE_SHEET_DESIGN.density ||
    design.sheetHeaderLabel !== DEFAULT_CHANGE_SHEET_DESIGN.sheetHeaderLabel ||
    design.beforeLabel !== DEFAULT_CHANGE_SHEET_DESIGN.beforeLabel ||
    design.afterLabel !== DEFAULT_CHANGE_SHEET_DESIGN.afterLabel;

  const update = (patch: Partial<ChangeSheetDesignConfig>) => {
    onChange({ ...design, ...patch });
  };

  const renderToggle = (
    key: keyof ChangeSheetDesignConfig,
    label: string,
    options?: { disabled?: boolean; title?: string }
  ) => {
    const checked = Boolean(design[key]);
    const isDisabled = Boolean(options?.disabled);
    return (
      <label
        title={options?.title}
        className={`flex items-center gap-2 py-1 text-[12.5px] select-none transition-colors ${
          isDisabled
            ? 'opacity-45 cursor-not-allowed text-slate-400 dark:text-slate-500'
            : 'cursor-pointer text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white'
        }`}
      >
        <input
          type="checkbox"
          checked={checked}
          disabled={isDisabled}
          onChange={(e) => {
            if (isDisabled) return;
            update({ [key]: e.target.checked } as Partial<ChangeSheetDesignConfig>);
          }}
          className="h-3.5 w-3.5 rounded border-slate-400 dark:border-slate-600 bg-white dark:bg-slate-900 text-blue-600 focus:ring-blue-500 shrink-0"
        />
        <span className="truncate">{label}</span>
      </label>
    );
  };

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
        className={`h-9 px-3.5 inline-flex items-center gap-2 rounded-lg border text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
          open || isCustomized
            ? 'border-blue-500/60 bg-blue-50/70 dark:bg-blue-950/35 text-blue-700 dark:text-blue-300'
            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
        }`}
      >
        <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
        <span>Customize Sheet</span>
        {hiddenCount > 0 && (
          <span className="text-[11.5px] font-mono tabular-nums opacity-80">
            · {hiddenCount} hidden
          </span>
        )}
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Customize Export Sheet Design"
          className="absolute right-0 mt-1.5 z-40 w-[330px] sm:w-[460px] max-w-[calc(100vw-2rem)] max-h-[78vh] flex flex-col rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl shadow-slate-950/25 dark:shadow-black/70 overflow-hidden"
        >
          {/* Sticky Header + Quick Presets */}
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80 space-y-2.5 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[13.5px] font-semibold text-slate-900 dark:text-slate-100">
                  Export Sheet Design
                </h3>
                <p className="text-[11.5px] text-slate-500 dark:text-slate-400">
                  Choose what to keep or remove on the exported PDF sheet
                </p>
              </div>
              <button
                type="button"
                disabled={!isCustomized}
                onClick={() => onChange({ ...DEFAULT_CHANGE_SHEET_DESIGN })}
                className="h-7 px-2 inline-flex items-center gap-1 rounded-md text-[12px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-35 transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onChange(preset.apply(design))}
                  className="h-7 px-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-blue-500/60 hover:text-blue-600 dark:hover:text-blue-400 text-[11.5px] font-medium text-slate-700 dark:text-slate-300 transition-colors whitespace-nowrap"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Scrollable Customization Sections */}
          <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4 divide-y divide-slate-200/80 dark:divide-slate-800">
            {/* 1. Header Elements */}
            <div className="space-y-2">
              <div className="text-[12px] font-semibold text-slate-900 dark:text-slate-100">
                Header Section
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
                {renderToggle('showKicker', 'Sheet Title Label')}
                {renderToggle('showTaskTitle', 'Task / To-Do Title')}
                {renderToggle('showClientName', 'Client Name')}
                {renderToggle('showProjectName', 'Project Name')}
                {renderToggle('showTimeSpent', 'Time Spent on Task')}
                {renderToggle('showExportDate', 'Export Date')}
                {renderToggle('showItemCounter', 'Item Counter (1 of N)', {
                  disabled: !design.showKicker,
                  title: 'Shown inside the Sheet Title Label for multi-task exports',
                })}
                {renderToggle('showHeaderDivider', 'Header Divider Line')}
              </div>

              {design.showKicker && (
                <div className="pt-1">
                  <label
                    htmlFor="sheet-custom-header-label"
                    className="block text-[11.5px] text-slate-500 dark:text-slate-400 mb-1"
                  >
                    Custom Header Label
                  </label>
                  <input
                    id="sheet-custom-header-label"
                    type="text"
                    maxLength={80}
                    value={design.sheetHeaderLabel}
                    onChange={(e) => update({ sheetHeaderLabel: e.target.value })}
                    placeholder="Before & After Change Sheet"
                    className="w-full h-8 px-2.5 text-xs bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-500"
                  />
                </div>
              )}
            </div>

            {/* 2. Before & After Comparison Frames */}
            <div className="pt-3.5 space-y-2">
              <div className="text-[12px] font-semibold text-slate-900 dark:text-slate-100">
                Before &amp; After Frames
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
                {renderToggle('showBeforeFrame', 'Before Frame', {
                  disabled: design.showBeforeFrame && !design.showAfterFrame,
                  title:
                    design.showBeforeFrame && !design.showAfterFrame
                      ? 'Keep at least one image frame enabled'
                      : undefined,
                })}
                {renderToggle('showAfterFrame', 'After Frame', {
                  disabled: design.showAfterFrame && !design.showBeforeFrame,
                  title:
                    design.showAfterFrame && !design.showBeforeFrame
                      ? 'Keep at least one image frame enabled'
                      : undefined,
                })}
                {renderToggle('showFrameLabels', 'Before / After Labels')}
                {renderToggle('showTimestamps', 'Capture Timestamps')}
                {renderToggle('showCaptions', 'Captions Below Images')}
                {renderToggle('hideEmptyCaptions', 'Hide Empty Captions', {
                  disabled: !design.showCaptions,
                  title: 'Removes the "No caption provided." row when a capture has no caption',
                })}
                {renderToggle('showFrameBorders', 'Frame Borders & Shading')}
              </div>

              {design.showFrameLabels && (
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  {design.showBeforeFrame && (
                    <div>
                      <label
                        htmlFor="sheet-custom-before-label"
                        className="block text-[11.5px] text-slate-500 dark:text-slate-400 mb-1"
                      >
                        Before Label
                      </label>
                      <input
                        id="sheet-custom-before-label"
                        type="text"
                        maxLength={40}
                        value={design.beforeLabel}
                        onChange={(e) => update({ beforeLabel: e.target.value })}
                        placeholder="BEFORE CHANGE"
                        className="w-full h-8 px-2.5 text-xs bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  )}
                  {design.showAfterFrame && (
                    <div>
                      <label
                        htmlFor="sheet-custom-after-label"
                        className="block text-[11.5px] text-slate-500 dark:text-slate-400 mb-1"
                      >
                        After Label
                      </label>
                      <input
                        id="sheet-custom-after-label"
                        type="text"
                        maxLength={40}
                        value={design.afterLabel}
                        onChange={(e) => update({ afterLabel: e.target.value })}
                        placeholder="AFTER CHANGE"
                        className="w-full h-8 px-2.5 text-xs bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 3. Notes & Footer */}
            <div className="pt-3.5 space-y-2">
              <div className="text-[12px] font-semibold text-slate-900 dark:text-slate-100">
                Notes &amp; Footer
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
                {renderToggle('showNotes', 'Revision Notes Box')}
                {renderToggle('showFooter', 'Footer Bar')}
                {renderToggle('showPreparedBy', 'Prepared By Name', {
                  disabled: !design.showFooter,
                })}
                {renderToggle('showFooterProjectDate', 'Project & Date in Footer', {
                  disabled: !design.showFooter,
                })}
                {renderToggle('showPageNumbers', 'Page Numbers (1 of N)', {
                  disabled: !design.showFooter,
                })}
              </div>
            </div>

            {/* 4. Visual Style & Layout */}
            <div className="pt-3.5 space-y-3">
              <div className="text-[12px] font-semibold text-slate-900 dark:text-slate-100">
                Style &amp; Layout
              </div>

              {/* Accent Theme */}
              <div className="space-y-1.5">
                <span className="block text-[11.5px] text-slate-500 dark:text-slate-400">
                  Accent Theme
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {THEME_KEYS.map((key) => {
                    const palette = CHANGE_SHEET_ACCENT_THEMES[key];
                    const active = design.accentTheme === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => update({ accentTheme: key })}
                        className={`h-8 px-2.5 flex items-center gap-2 rounded-md border text-xs font-medium transition-colors text-left ${
                          active
                            ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/35 text-blue-700 dark:text-blue-300'
                            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-600'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-[3px] shrink-0 border border-black/15"
                          style={{ backgroundColor: palette.swatchHex }}
                          aria-hidden="true"
                        />
                        <span className="truncate">{palette.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Image Fit & Spacing */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <span className="block text-[11.5px] text-slate-500 dark:text-slate-400">
                    Image Fit
                  </span>
                  <div className="grid grid-cols-2 p-0.5 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      aria-pressed={design.imageFit === 'contain'}
                      onClick={() => update({ imageFit: 'contain' })}
                      className={`h-7 text-[11.5px] font-medium rounded-[4px] transition-colors ${
                        design.imageFit === 'contain'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      Fit Inside
                    </button>
                    <button
                      type="button"
                      aria-pressed={design.imageFit === 'cover'}
                      onClick={() => update({ imageFit: 'cover' })}
                      className={`h-7 text-[11.5px] font-medium rounded-[4px] transition-colors ${
                        design.imageFit === 'cover'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      Fill Frame
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[11.5px] text-slate-500 dark:text-slate-400">
                    Page Spacing
                  </span>
                  <div className="grid grid-cols-2 p-0.5 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      aria-pressed={design.density === 'standard'}
                      onClick={() => update({ density: 'standard' })}
                      className={`h-7 text-[11.5px] font-medium rounded-[4px] transition-colors ${
                        design.density === 'standard'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      Standard
                    </button>
                    <button
                      type="button"
                      aria-pressed={design.density === 'compact'}
                      onClick={() => update({ density: 'compact' })}
                      className={`h-7 text-[11.5px] font-medium rounded-[4px] transition-colors ${
                        design.density === 'compact'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      Compact
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Sticky Footer */}
          <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80 flex items-center justify-between gap-2 shrink-0">
            <span className="text-[11.5px] text-slate-500 dark:text-slate-400">
              Applies live to preview &amp; PDF export
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="h-7 px-3 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium text-xs transition-colors whitespace-nowrap"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
