import { X } from 'lucide-react';
import { SettingsView, type SettingsCategoryId } from './SettingsView';

export type { SettingsCategoryId };
export { SettingsView };

interface SettingsModalProps {
  open: boolean;
  initialCategory?: SettingsCategoryId;
  onClose: () => void;
}

export function SettingsModal({ open, initialCategory, onClose }: SettingsModalProps) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-black/75 backdrop-blur-[2px] no-print"
      role="dialog"
      aria-modal="true"
      aria-label="Settings and Backup"
    >
      <div className="relative w-full max-w-[1100px] h-[88vh] rounded-xl overflow-hidden border border-slate-200/90 dark:border-cadence-border bg-slate-50 dark:bg-cadence-bg shadow-2xl flex flex-col">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close settings"
          className="absolute top-3 right-3 z-30 p-1.5 rounded-lg text-slate-400 dark:text-cadence-muted hover:text-slate-800 dark:hover:text-cadence-text hover:bg-slate-200/70 dark:hover:bg-cadence-card transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
        <SettingsView initialCategory={initialCategory} onClose={onClose} />
      </div>
    </div>
  );
}
