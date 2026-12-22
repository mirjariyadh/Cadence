import { RotateCcw, X } from 'lucide-react';
import {
  CHANGE_SHEET_ACCENT_THEMES,
  CHANGE_SHEET_GROUP_BY_OPTIONS,
  DEFAULT_CHANGE_SHEET_DESIGN,
  type ChangeSheetDesignConfig,
} from '../lib/captureService';
import type {
  CadenceChangeSheetAccentTheme,
  CadenceChangeSheetGroupBy,
} from '../types/desktop';

interface ChangeSheetCustomizePanelProps {
  design: ChangeSheetDesignConfig;
  onChange: (next: ChangeSheetDesignConfig) => void;
  onClose: () => void;
}

const TRACKED_KEEP_KEYS: Array<keyof ChangeSheetDesignConfig> = [
  'showKicker',
  'showItemCounter',
  'showTaskTitle',
  'showIssueNumber',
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

export function isSheetDesignCustomized(design: ChangeSheetDesignConfig): boolean {
  return (
    countHiddenSheetElements(design) > 0 ||
    design.tasksPerSheet !== DEFAULT_CHANGE_SHEET_DESIGN.tasksPerSheet ||
    design.groupBy !== DEFAULT_CHANGE_SHEET_DESIGN.groupBy ||
    design.showCoverSheet !== DEFAULT_CHANGE_SHEET_DESIGN.showCoverSheet ||
    design.coverTitle !== DEFAULT_CHANGE_SHEET_DESIGN.coverTitle ||
    design.coverSubtitle !== DEFAULT_CHANGE_SHEET_DESIGN.coverSubtitle ||
    !design.showCoverClientName ||
    !design.showCoverProjectName ||
    !design.showCoverTaskList ||
    !design.showCoverIssueNumber ||
    !design.showCoverCompletionTime ||
    !design.showCoverTimePerTask ||
    !design.showCoverTotalTime ||
    !design.showCoverNotes ||
    design.hideEmptyCaptions ||
    design.accentTheme !== DEFAULT_CHANGE_SHEET_DESIGN.accentTheme ||
    design.imageFit !== DEFAULT_CHANGE_SHEET_DESIGN.imageFit ||
    design.density !== DEFAULT_CHANGE_SHEET_DESIGN.density ||
    design.sheetHeaderLabel !== DEFAULT_CHANGE_SHEET_DESIGN.sheetHeaderLabel ||
    design.beforeLabel !== DEFAULT_CHANGE_SHEET_DESIGN.beforeLabel ||
    design.afterLabel !== DEFAULT_CHANGE_SHEET_DESIGN.afterLabel
  );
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
      coverTitle: current.coverTitle,
      coverSubtitle: current.coverSubtitle,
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
      showIssueNumber: true,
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
      showCoverSheet: false,
      showKicker: false,
      showItemCounter: false,
      showTaskTitle: true,
      showIssueNumber: false,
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

export function ChangeSheetCustomizePanel({
  design,
  onChange,
  onClose,
}: ChangeSheetCustomizePanelProps) {
  const hiddenCount = countHiddenSheetElements(design);
  const isCustomized = isSheetDesignCustomized(design);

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
        className={`flex items-center gap-2 py-0.5 text-[12.5px] select-none transition-colors ${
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
    <div
      role="region"
      aria-label="Customize Export Sheet Design"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3.5"
    >
      {/* Top Header + Quick Presets + Reset & Close (matches Custom Filter panel) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
          <span className="font-semibold text-slate-800 dark:text-slate-200">
            Export Sheet Design
          </span>
          <span className="text-slate-400" aria-hidden="true">·</span>
          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {hiddenCount > 0 ? `${hiddenCount} hidden` : 'All elements shown'}
          </span>
          <div className="flex flex-wrap items-center gap-1.5 ml-1">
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

        <div className="flex items-center gap-2">
          {isCustomized && (
            <button
              type="button"
              onClick={() => onChange({ ...DEFAULT_CHANGE_SHEET_DESIGN })}
              className="h-7 px-2.5 inline-flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[12px] font-medium text-slate-600 dark:text-slate-300 transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Design</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customize sheet panel"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Cover Sheet Options Strip */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="text-[12px] font-semibold text-slate-900 dark:text-slate-100">
              Cover Sheet (Page 1 Summary)
            </span>
            {renderToggle('showCoverSheet', 'Include Cover Sheet')}
          </div>
          {!design.showCoverSheet && (
            <span className="text-[11.5px] text-slate-400 dark:text-slate-500">
              Disabled — export starts directly with task sheets
            </span>
          )}
        </div>

        {design.showCoverSheet && (
          <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="sheet-cover-title"
                  className="block text-[11.5px] text-slate-500 dark:text-slate-400 mb-1"
                >
                  Cover Sheet Title
                </label>
                <input
                  id="sheet-cover-title"
                  type="text"
                  maxLength={90}
                  value={design.coverTitle}
                  onChange={(e) => update({ coverTitle: e.target.value })}
                  placeholder="Before & After Change Summary"
                  className="w-full h-8 px-2.5 text-xs bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label
                  htmlFor="sheet-cover-subtitle"
                  className="block text-[11.5px] text-slate-500 dark:text-slate-400 mb-1"
                >
                  Cover Subtitle
                </label>
                <input
                  id="sheet-cover-subtitle"
                  type="text"
                  maxLength={120}
                  value={design.coverSubtitle}
                  onChange={(e) => update({ coverSubtitle: e.target.value })}
                  placeholder="Project Task Delivery & Visual Verification Report"
                  className="w-full h-8 px-2.5 text-xs bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1">
              {renderToggle('showCoverClientName', 'Client Name')}
              {renderToggle('showCoverProjectName', 'Project Name')}
              {renderToggle('showCoverTaskList', 'To-Do List Table')}
              {renderToggle('showCoverIssueNumber', 'Issue / #', {
                disabled: !design.showCoverTaskList,
              })}
              {renderToggle('showCoverCompletionTime', 'Completion Time', {
                disabled: !design.showCoverTaskList,
              })}
              {renderToggle('showCoverTimePerTask', 'Time per Task', {
                disabled: !design.showCoverTaskList,
              })}
              {renderToggle('showCoverTotalTime', 'Total Time Used')}
              {renderToggle('showCoverNotes', 'Sheet Notes')}
            </div>
          </div>
        )}
      </div>

      {/* 4-Column Responsive Design Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        {/* 1. Header Section */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2">
          <div className="text-[12px] font-semibold text-slate-900 dark:text-slate-100">
            Header Section
          </div>
          <div className="space-y-1">
            {renderToggle('showKicker', 'Sheet Title Label')}
            {renderToggle('showTaskTitle', 'Task / To-Do Title')}
            {renderToggle('showIssueNumber', 'Issue / #')}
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
            <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800">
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
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2">
          <div className="text-[12px] font-semibold text-slate-900 dark:text-slate-100">
            Before &amp; After Frames
          </div>
          <div className="space-y-1">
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
            <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-slate-100 dark:border-slate-800">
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
                    className="w-full h-8 px-2 text-xs bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-500"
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
                    className="w-full h-8 px-2 text-xs bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-500"
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* 3. Notes & Footer */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2">
          <div className="text-[12px] font-semibold text-slate-900 dark:text-slate-100">
            Notes &amp; Footer
          </div>
          <div className="space-y-1">
            {renderToggle('showNotes', 'Task & Revision Notes')}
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
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3">
          <div className="text-[12px] font-semibold text-slate-900 dark:text-slate-100">
            Style &amp; Layout
          </div>

          {/* Accent Theme */}
          <div className="space-y-1.5">
            <span className="block text-[11.5px] text-slate-500 dark:text-slate-400">
              Accent Theme
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {THEME_KEYS.map((key) => {
                const palette = CHANGE_SHEET_ACCENT_THEMES[key];
                const active = design.accentTheme === key;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => update({ accentTheme: key })}
                    className={`h-8 px-2 flex items-center gap-1.5 rounded-md border text-[11.5px] font-medium transition-colors text-left ${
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

          {/* Image Fit */}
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

          {/* Tasks per A4 Sheet */}
          <div className="space-y-1.5">
            <span className="block text-[11.5px] text-slate-500 dark:text-slate-400">
              To-Dos per A4 Sheet
            </span>
            <div className="grid grid-cols-2 p-0.5 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                aria-pressed={design.tasksPerSheet === 1}
                onClick={() => update({ tasksPerSheet: 1 })}
                className={`h-7 text-[11.5px] font-medium rounded-[4px] transition-colors ${
                  design.tasksPerSheet === 1
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                1 per Sheet
              </button>
              <button
                type="button"
                aria-pressed={design.tasksPerSheet === 2}
                onClick={() => update({ tasksPerSheet: 2 })}
                className={`h-7 text-[11.5px] font-medium rounded-[4px] transition-colors ${
                  design.tasksPerSheet === 2
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                2 per Sheet
              </button>
            </div>
          </div>

          {/* Group-Wise Presentation */}
          <div className="space-y-1.5">
            <label
              htmlFor="sheet-group-by"
              className="block text-[11.5px] text-slate-500 dark:text-slate-400"
            >
              Group-Wise Presentation
            </label>
            <select
              id="sheet-group-by"
              value={design.groupBy}
              onChange={(e) =>
                update({ groupBy: e.target.value as CadenceChangeSheetGroupBy })
              }
              className="w-full h-8 px-2 text-[12px] font-medium bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-500"
            >
              {CHANGE_SHEET_GROUP_BY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Page Spacing */}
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

      {/* Footer Bar (matches Custom Filter panel) */}
      <div className="flex items-center justify-between gap-2 pt-1 text-[11.5px] text-slate-400 dark:text-slate-500">
        <span>Choose what to keep or hide — changes apply live to preview &amp; PDF export</span>
        <button
          type="button"
          onClick={onClose}
          className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium text-xs transition-colors whitespace-nowrap"
        >
          Done
        </button>
      </div>
    </div>
  );
}
