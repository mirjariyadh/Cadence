/**
 * Phase 0 Security TDD Specification Tests for Cadence Firestore Rules.
 * Verifies all "Dirty Dozen" adversarial payloads are rejected with PERMISSION_DENIED
 * when executed against the Firebase Firestore Rules Emulator.
 */
export interface DirtyDozenCase {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload?: Record<string, unknown>;
  reason: string;
}

export const DIRTY_DOZEN_SECURITY_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Identity Spoofing on Create',
    collection: 'projects/proj_evil',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { userId: 'victim_uid', name: 'Spoofed' },
    reason: 'data.userId != request.auth.uid rejected by isValidProject()',
  },
  {
    id: 2,
    name: 'Unverified Email Access',
    collection: 'users/unverified_uid',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    reason: 'isSignedIn() requires request.auth.token.email_verified == true',
  },
  {
    id: 3,
    name: 'Shadow / Ghost Field Injection',
    collection: 'tasks/task_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { title: 'Valid', isAdmin: true },
    reason: 'hasOnly() and affectedKeys().hasOnly() reject undocumented keys',
  },
  {
    id: 4,
    name: 'ID Poisoning',
    collection: 'clients/bad$id!!invalid',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { name: 'Bad ID' },
    reason: 'isValidId(clientId) enforces ^[a-zA-Z0-9_\\-]+$ and size <= 128',
  },
  {
    id: 5,
    name: 'Orphaned Task Write',
    collection: 'tasks/task_orphan',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { projectId: 'other_users_project', title: 'Orphan' },
    reason: 'ownsProject(incoming().projectId) verifies parent ownership',
  },
  {
    id: 6,
    name: 'Orphaned TimeEntry Write',
    collection: 'timeEntries/entry_orphan',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { projectId: 'proj_1', taskId: 'other_users_task' },
    reason: 'ownsTask(incoming().taskId) verifies task ownership',
  },
  {
    id: 7,
    name: 'Timestamp Forgery',
    collection: 'clients/cli_fake_ts',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { name: 'Acme', createdAt: '2020-01-01T00:00:00Z' },
    reason: 'incoming().createdAt == request.time enforces server timestamp',
  },
  {
    id: 8,
    name: 'Immutable Field Tampering',
    collection: 'projects/proj_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { userId: 'attacker_uid' },
    reason: 'incoming().userId == existing().userId and createdAt immutability',
  },
  {
    id: 9,
    name: 'Value Poisoning (Oversized String)',
    collection: 'tasks/task_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { title: 'A'.repeat(5000) },
    reason: 'isValidTask() enforces title.size() <= 160 on every update',
  },
  {
    id: 10,
    name: 'Unbounded Array Flood',
    collection: 'tasks/task_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { subTasks: Array.from({ length: 51 }, (_, i) => ({ id: `s_${i}`, title: 'x' })) },
    reason: 'isValidTask() caps subTasks.size() <= 50 and validates element type',
  },
  {
    id: 11,
    name: 'Terminal State Mutation',
    collection: 'weeklyReports/report_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { summaryNote: 'Tampered' },
    reason: 'weeklyReports enforces allow update: if false',
  },
  {
    id: 12,
    name: 'Cross-Tenant List Scraping',
    collection: 'users',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    reason: 'users and activeTimers disallow list; other collections enforce existing().userId == request.auth.uid',
  },
];
