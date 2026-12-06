import type { SavedMeetingMinutesRecord, WorkspaceStoreData } from '../types/models';
import {
  getAllClientReplyHistory,
  getStoredUserStyleProfile,
  MAX_CLIENT_HISTORY_PER_CLIENT,
  MAX_STYLE_EXAMPLES,
  sanitizeClientReplyHistory,
  sanitizeUserStyleProfile,
  saveAllClientReplyHistory,
  saveStoredUserStyleProfile,
  type ClientReplyMemoryItem,
  type FinalizedEmailExample,
  type UserStyleProfile,
} from './geminiEmailService';
import {
  getStoredMeetingMinutes,
  MAX_SAVED_MEETING_MINUTES,
  sanitizeMeetingMinutesList,
  saveStoredMeetingMinutesList,
} from './geminiMeetingService';

export interface WorkspaceBackupPayload extends WorkspaceStoreData {
  userStyleProfile: UserStyleProfile;
  clientToneMemory: Record<string, ClientReplyMemoryItem[]>;
  meetingMinutes: SavedMeetingMinutesRecord[];
}

function notifyEmailUiRefresh(): void {
  try {
    window.dispatchEvent(new Event('cadence:email-settings-updated'));
  } catch {
    // Ignore non-DOM environment errors
  }
}

/**
 * Serializes the full workspace backup payload for `cadence-backup.json`
 * (Auto Sync JSON, Export JSON, and Google Drive Backup).
 * Explicitly NEVER includes the Google AI Studio API Key.
 */
export function buildWorkspaceBackupJson(store: WorkspaceStoreData): string {
  const payload: WorkspaceBackupPayload = {
    ...store,
    userStyleProfile: getStoredUserStyleProfile(),
    clientToneMemory: getAllClientReplyHistory(),
    meetingMinutes: getStoredMeetingMinutes(),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Safely restores AI learning & meeting minutes from an imported backup JSON
 * (Import JSON / Google Drive restore).
 * If an older backup file does not include these keys, existing local data is preserved.
 */
export function restoreAiMemoryFromBackup(parsed: Record<string, unknown>): void {
  let emailUpdated = false;

  if (parsed.userStyleProfile !== undefined) {
    const sanitizedStyle = sanitizeUserStyleProfile(parsed.userStyleProfile);
    if (sanitizedStyle) {
      saveStoredUserStyleProfile(sanitizedStyle, { silent: true });
      emailUpdated = true;
    }
  }

  if (parsed.clientToneMemory !== undefined) {
    const sanitizedClients = sanitizeClientReplyHistory(parsed.clientToneMemory);
    if (sanitizedClients) {
      saveAllClientReplyHistory(sanitizedClients, { silent: true });
      emailUpdated = true;
    }
  }

  if (parsed.meetingMinutes !== undefined) {
    const sanitizedMinutes = sanitizeMeetingMinutesList(parsed.meetingMinutes);
    if (sanitizedMinutes) {
      saveStoredMeetingMinutesList(sanitizedMinutes, { silent: true });
    }
  }

  if (emailUpdated) {
    notifyEmailUiRefresh();
  }
}

function mergeStyleProfiles(
  local: UserStyleProfile,
  remote: UserStyleProfile
): { merged: UserStyleProfile; pulledChanges: number } {
  // Merge recent finalized examples (deduped by normalized text, newest first, max 3)
  const exampleMap = new Map<string, FinalizedEmailExample>();
  for (const ex of [...local.recentExamples, ...remote.recentExamples]) {
    const key = ex.text.replace(/\s+/g, ' ').trim();
    if (!key) continue;
    const prev = exampleMap.get(key);
    if (!prev || ex.copiedAt > prev.copiedAt) {
      exampleMap.set(key, ex);
    }
  }
  const mergedExamples = Array.from(exampleMap.values())
    .sort((a, b) => b.copiedAt.localeCompare(a.copiedAt))
    .slice(0, MAX_STYLE_EXAMPLES);

  const localTs = local.updatedAt || local.lastLearnedAt || local.recentExamples[0]?.copiedAt || '';
  const remoteTs =
    remote.updatedAt || remote.lastLearnedAt || remote.recentExamples[0]?.copiedAt || '';

  let chosenRules = local.rules;
  if (remoteTs > localTs) {
    chosenRules = remote.rules;
  } else if (!localTs && remote.rules.length > 0 && local.rules.length === 0) {
    chosenRules = remote.rules;
  } else if (remoteTs === localTs && local.rules.length === 0 && remote.rules.length > 0) {
    chosenRules = remote.rules;
  }

  const chosenLastLearnedAt =
    (remote.lastLearnedAt || '') > (local.lastLearnedAt || '')
      ? remote.lastLearnedAt
      : local.lastLearnedAt;

  const chosenUpdatedAt = remoteTs > localTs ? remoteTs : localTs || undefined;

  const merged: UserStyleProfile = {
    rules: chosenRules,
    recentExamples: mergedExamples,
    totalCopiedCount: Math.max(local.totalCopiedCount, remote.totalCopiedCount),
    lastLearnedAt: chosenLastLearnedAt,
    ...(chosenUpdatedAt ? { updatedAt: chosenUpdatedAt } : {}),
  };

  const changed = JSON.stringify(merged) !== JSON.stringify(local);
  return { merged, pulledChanges: changed ? 1 : 0 };
}

function mergeClientToneMemory(
  local: Record<string, ClientReplyMemoryItem[]>,
  remote: Record<string, ClientReplyMemoryItem[]>
): { merged: Record<string, ClientReplyMemoryItem[]>; pulledChanges: number } {
  const allClientIds = new Set<string>([...Object.keys(local), ...Object.keys(remote)]);
  const merged: Record<string, ClientReplyMemoryItem[]> = {};
  let pulledChanges = 0;

  for (const clientId of allClientIds) {
    const localItems = local[clientId] || [];
    const remoteItems = remote[clientId] || [];
    const dedupeMap = new Map<string, ClientReplyMemoryItem>();

    for (const item of [...localItems, ...remoteItems]) {
      const key = item.text.replace(/\s+/g, ' ').trim();
      if (!key) continue;
      const prev = dedupeMap.get(key);
      if (!prev || item.copiedAt > prev.copiedAt) {
        dedupeMap.set(key, item);
      }
    }

    const combined = Array.from(dedupeMap.values())
      .sort((a, b) => b.copiedAt.localeCompare(a.copiedAt))
      .slice(0, MAX_CLIENT_HISTORY_PER_CLIENT);

    if (combined.length > 0) {
      merged[clientId] = combined;
      if (JSON.stringify(combined) !== JSON.stringify(localItems)) {
        pulledChanges += 1;
      }
    }
  }

  return { merged, pulledChanges };
}

function mergeMeetingMinutesLists(
  local: SavedMeetingMinutesRecord[],
  remote: SavedMeetingMinutesRecord[],
  deletedIds?: Record<string, string>
): { merged: SavedMeetingMinutesRecord[]; pulledChanges: number } {
  const localMap = new Map(local.map((item) => [item.id, item]));
  const remoteMap = new Map(remote.map((item) => [item.id, item]));
  const allIds = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);
  const merged: SavedMeetingMinutesRecord[] = [];
  let pulledChanges = 0;

  for (const id of allIds) {
    const loc = localMap.get(id);
    const rem = remoteMap.get(id);
    const deletedAt = deletedIds?.[id] || '';
    const locTs = loc ? loc.updatedAt || loc.generatedAt || '' : '';
    const remTs = rem ? rem.updatedAt || rem.generatedAt || '' : '';
    const newestItemTs = locTs >= remTs ? locTs : remTs;

    if (deletedAt && (!newestItemTs || deletedAt >= newestItemTs)) {
      if (loc) pulledChanges += 1;
      continue;
    }

    if (loc && !rem) {
      merged.push(loc);
    } else if (!loc && rem) {
      merged.push(rem);
      pulledChanges += 1;
    } else if (loc && rem) {
      if (remTs > locTs) {
        merged.push(rem);
        pulledChanges += 1;
      } else {
        merged.push(loc);
      }
    }
  }

  merged.sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
  return {
    merged: merged.slice(0, MAX_SAVED_MEETING_MINUTES),
    pulledChanges,
  };
}

/**
 * Two-way smart merge of AI learning & meeting minutes during Auto Sync / Sync JSON.
 * Never overwrites local AI memory with empty defaults if an older backup lacks these keys.
 */
export function mergeAiMemoryFromBackup(
  parsed: Record<string, unknown>,
  deletedIds?: Record<string, string>
): { pulledChanges: number } {
  let totalPulled = 0;
  let emailUpdated = false;

  if (parsed.userStyleProfile !== undefined) {
    const remoteStyle = sanitizeUserStyleProfile(parsed.userStyleProfile);
    if (remoteStyle) {
      const localStyle = getStoredUserStyleProfile();
      const { merged, pulledChanges } = mergeStyleProfiles(localStyle, remoteStyle);
      if (pulledChanges > 0) {
        saveStoredUserStyleProfile(merged, { silent: true });
        totalPulled += pulledChanges;
        emailUpdated = true;
      }
    }
  }

  if (parsed.clientToneMemory !== undefined) {
    const remoteClients = sanitizeClientReplyHistory(parsed.clientToneMemory);
    if (remoteClients) {
      const localClients = getAllClientReplyHistory();
      const { merged, pulledChanges } = mergeClientToneMemory(localClients, remoteClients);
      if (pulledChanges > 0) {
        saveAllClientReplyHistory(merged, { silent: true });
        totalPulled += pulledChanges;
        emailUpdated = true;
      }
    }
  }

  if (parsed.meetingMinutes !== undefined) {
    const remoteMinutes = sanitizeMeetingMinutesList(parsed.meetingMinutes);
    if (remoteMinutes) {
      const localMinutes = getStoredMeetingMinutes();
      const { merged, pulledChanges } = mergeMeetingMinutesLists(
        localMinutes,
        remoteMinutes,
        deletedIds
      );
      if (pulledChanges > 0) {
        saveStoredMeetingMinutesList(merged, { silent: true });
        totalPulled += pulledChanges;
      }
    }
  }

  if (emailUpdated) {
    notifyEmailUiRefresh();
  }

  return { pulledChanges: totalPulled };
}
