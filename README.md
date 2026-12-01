# Cadence

Cadence is a sign-in-free personal working hours tracker, project task workspace, live focus timer, and automated weekly productivity reporting web application. All workspace data persists automatically in your browser's local storage with cross-tab synchronization and one-click JSON backup/restore.

## Features

- **Instant Sign-In-Free Workspace**: Opens directly into your workspace with zero account setup—all projects, tasks, timer sessions, targets, and saved weekly snapshots persist locally in your browser.
- **Workspace Overview**: Quick-start focus timer strip, daily and weekly hour goal progress, 7-day stacked working hours chart, recent session logs, and a priority task queue with one-click timer launch.
- **Live Focus Timer & Time Ledger**: Synchronized stopwatch and countdown focus intervals (`25m Focus` and `50m Deep Focus`) with pause/resume/discard controls, manual hour logging, and a searchable, filterable timesheet grouped by day.
- **Projects & Tasks**: Organize work by client, hourly rate, color swatch, and hour budget with live budget-burn indicators; manage tasks with status, priority, estimates, due dates, quick-add, and per-task tracked time.
- **Automated Weekly Productivity Reports**: Week-by-week navigation with automatic KPIs (total hours, week-over-week delta, deep-work ratio, completed tasks, and billable value), stacked daily charts by category or project, deterministic pacing and focus insights, CSV export, print/PDF formatting, and saved weekly snapshots.
- **Customizable Targets & Backup**: Configure personal weekly and daily working hour goals, default hourly rate, workweek start day (`Monday` or `Sunday`), download/import local JSON backups, or optionally connect **Google Drive** to save and restore `cadence-workspace-backup.json` across devices.

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4
- **Charts & Utilities**: Recharts, date-fns, Lucide React
- **Persistence**: Browser `localStorage` with cross-tab sync, local JSON export/import, and optional Google Drive backup (`drive.file` scope)

## Getting Started

1. Install dependencies:
   ```bash
   npm install --legacy-peer-deps
   ```
2. Start the development server on port `3000`:
   ```bash
   npm run dev
   ```
3. Run TypeScript checks and build for production:
   ```bash
   npm run lint
   npm run build
   ```

## Deploying to GitHub Pages

This repository includes `.github/workflows/deploy.yml` and a relative Vite `base: './'` configuration for automatic GitHub Pages deployment.

1. Push the repository to GitHub (`main` or `master` branch).
2. In your GitHub repository, go to **Settings → Pages** and set **Build and deployment → Source** to **GitHub Actions**.
3. Wait for the **Deploy to GitHub Pages** workflow under the **Actions** tab to finish (or trigger it manually via **Run workflow**).
