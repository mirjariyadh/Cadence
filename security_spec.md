# Cadence Workspace Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Ownership & Email Verification**: Every read and write requires `request.auth != null && request.auth.token.email_verified == true`, and every document belongs exclusively to `request.auth.uid` (`data.userId == request.auth.uid`).
2. **Global Default Deny**: Any unmatched path or operation returns `PERMISSION_DENIED`.
3. **Path Variable Hardening**: Every single-document `get`, `create`, `update`, and `delete` enforces `isValidId(docId)` (`^[a-zA-Z0-9_\-]+$`, length `1..128`). List queries never validate nonexistent doc IDs and always enforce `existing().userId == request.auth.uid`.
4. **Relational Integrity**:
   - A `Project` referencing a non-empty `clientId` MUST reference an existing `Client` owned by the user.
   - A `Task` MUST reference an existing `Project` owned by the user (`ownsProject(incoming().projectId)`).
   - A `TimeEntry` MUST reference an existing `Project` owned by the user and, if `taskId != ''`, an existing `Task` owned by the user (`ownsTask(incoming().taskId)`).
   - An `ActiveTimer` with non-empty `projectId` or `taskId` MUST reference user-owned documents.
5. **Bounded Arrays & Strict String Lengths**: Every string field enforces `.size()` matching `firebase-blueprint.json` verbatim. Every array is bounded (`workweekDays <= 7`, `matchKeywords <= 30`, `subTasks <= 50`) and verifies first-element type when non-empty.
6. **Immutable Fields & Temporal Integrity**: `userId` and `createdAt` are immutable after creation. `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
7. **Terminal Locking**: `/weeklyReports/{reportId}` is immutable after creation (`allow update: if false`).
8. **No List Enumeration on Singletons**: `/users/{userId}` and `/activeTimers/{userId}` explicitly set `allow list: if false`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return `PERMISSION_DENIED`)
1. **Identity Spoofing on Create**: Creating `/projects/proj_evil` with `userId: "other-user-uid"`.
2. **Unverified Email Access**: Reading or writing `/users/{uid}` when `request.auth.token.email_verified == false`.
3. **Shadow / Ghost Field Injection**: Updating `/tasks/{taskId}` with an extra undocumented field `isAdmin: true`.
4. **ID Poisoning**: Creating `/clients/bad$id!!with..invalid..chars` or a 200-char doc ID.
5. **Orphaned Task Write**: Creating `/tasks/task_orphan` pointing to a `projectId` owned by another user or non-existent.
6. **Orphaned TimeEntry Write**: Creating `/timeEntries/entry_orphan` pointing to a `taskId` owned by another user.
7. **Timestamp Forgery**: Creating `/clients/cli_fake_ts` with client-supplied `createdAt` instead of `request.time`.
8. **Immutable Field Tampering**: Updating `/projects/{projectId}` to change `createdAt` or `userId`.
9. **Value Poisoning (Oversized String)**: Updating `/tasks/{taskId}` with a 5,000-character `title`.
10. **Unbounded Array Flood**: Updating `/tasks/{taskId}` with 51 items in `subTasks` or `/projects/{projectId}` with 31 items in `matchKeywords`.
11. **Terminal State Mutation**: Attempting to `update` a finalized `/weeklyReports/{reportId}` document.
12. **Cross-Tenant List Scraping**: Listing `/timeEntries` without a `where('userId', '==', uid)` filter (or listing `/users` or `/activeTimers`).
