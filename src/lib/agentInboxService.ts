import {
  generateEmailReply,
  getClientRecentReplies,
  getStoredGeminiApiKey,
  getStoredGeminiModel,
  getStoredUserStyleProfile,
  notifyAiMemoryUpdated,
} from './geminiEmailService';
import type {
  CadenceAgentPlatform,
  CadenceInboxHubPlatformStatus,
  CadenceScannedGmailBankAlert,
  CadenceScannedInboxMessage,
} from '../types/desktop';
import type { Client, Project } from '../types/models';

export type AgentPlatform = CadenceAgentPlatform;

export interface AgentPlatformMeta {
  id: AgentPlatform;
  label: 'Gmail' | 'Zoho Mail' | 'Fiverr' | 'Upwork' | 'WhatsApp';
  shortLabel: string;
  url: string;
  isChatPlatform: boolean;
  pillClass: string;
  dotClass: string;
}

export const AGENT_PLATFORM_LIST: AgentPlatformMeta[] = [
  {
    id: 'gmail',
    label: 'Gmail',
    shortLabel: 'Gmail',
    url: 'https://mail.google.com/mail/u/0/#inbox',
    isChatPlatform: false,
    pillClass:
      'bg-red-500/12 text-red-700 dark:text-red-300 border-red-500/30',
    dotClass: 'bg-red-500',
  },
  {
    id: 'zoho',
    label: 'Zoho Mail',
    shortLabel: 'Zoho Mail',
    url: 'https://mail.zoho.com/zm/#mail/folder/inbox',
    isChatPlatform: false,
    pillClass:
      'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30',
    dotClass: 'bg-amber-500',
  },
  {
    id: 'fiverr',
    label: 'Fiverr',
    shortLabel: 'Fiverr',
    url: 'https://www.fiverr.com/inbox',
    isChatPlatform: true,
    pillClass:
      'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    dotClass: 'bg-emerald-500',
  },
  {
    id: 'upwork',
    label: 'Upwork',
    shortLabel: 'Upwork',
    url: 'https://www.upwork.com/ab/messages/rooms/',
    isChatPlatform: true,
    pillClass:
      'bg-lime-500/12 text-lime-700 dark:text-lime-300 border-lime-500/30',
    dotClass: 'bg-lime-500',
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    shortLabel: 'WhatsApp',
    url: 'https://web.whatsapp.com/',
    isChatPlatform: true,
    pillClass:
      'bg-teal-500/12 text-teal-700 dark:text-teal-300 border-teal-500/30',
    dotClass: 'bg-teal-500',
  },
];

export const AGENT_PLATFORM_MAP: Record<AgentPlatform, AgentPlatformMeta> = {
  gmail: AGENT_PLATFORM_LIST[0],
  zoho: AGENT_PLATFORM_LIST[1],
  fiverr: AGENT_PLATFORM_LIST[2],
  upwork: AGENT_PLATFORM_LIST[3],
  whatsapp: AGENT_PLATFORM_LIST[4],
};

export interface AgentInboxDraft {
  id: string;
  threadHash: string;
  platform: AgentPlatform;
  sender: string;
  senderEmail?: string;
  subject: string;
  preview: string;
  messageBody: string;
  replyDraft: string;
  matchedClientId?: string;
  matchedClientName?: string;
  matchedProjectId?: string;
  matchedProjectName?: string;
  matchedKeyword?: string;
  usedClientContextNote?: boolean;
  modelUsed: string;
  status: 'pending' | 'copied';
  detectedAt: string;
  updatedAt: string;
}

export interface AgentScanSummary {
  scannedPlatformCount: number;
  loggedInPlatformCount: number;
  unreadFound: number;
  newDraftsCreated: number;
  skippedAlreadySeen: number;
  bankAlertsFound: CadenceScannedGmailBankAlert[];
  statuses?: Record<AgentPlatform, CadenceInboxHubPlatformStatus>;
  error?: string;
}

export const PROCESSED_AGENT_IDS_STORAGE_KEY = 'cadence_processed_agent_ids_v1';
export const AGENT_DRAFTS_STORAGE_KEY = 'cadence_agent_drafts_v1';
export const AGENT_DRAFT_DELETED_IDS_STORAGE_KEY = 'cadence_agent_draft_deleted_ids_v1';
export const AGENT_AUTO_SCAN_STORAGE_KEY = 'cadence_agent_auto_scan_v1';
export const AGENT_INBOX_UPDATED_EVENT = 'cadence:agent-inbox-updated';

export const MAX_PROCESSED_AGENT_IDS = 3000;
export const MAX_AGENT_DRAFTS = 250;
// 4.5-second gap between Gemini calls stays comfortably inside the 15 RPM free-tier limit (~13.3 RPM max)
export const AGENT_GEMINI_DELAY_MS = 4500;

export function notifyAgentInboxUpdated(): void {
  try {
    window.dispatchEvent(new Event(AGENT_INBOX_UPDATED_EVENT));
  } catch {
    // Ignore non-DOM environment errors
  }
}

function createAgentDraftId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '')
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `agdraft_${rand}`.slice(0, 64);
}

/**
 * Deterministic lightweight hash of an unread message/thread so already-seen items
 * are never re-queued across scans or devices.
 */
export function buildAgentThreadHash(msg: {
  platform: AgentPlatform;
  sender: string;
  subject: string;
  preview: string;
  threadKey?: string;
}): string {
  const base = [
    msg.platform,
    (msg.threadKey || '').trim().toLowerCase(),
    (msg.sender || '').trim().toLowerCase().slice(0, 80),
    (msg.subject || '').trim().toLowerCase().slice(0, 100),
    (msg.preview || '').trim().toLowerCase().slice(0, 90),
  ].join('|');

  let h1 = 0xdeadbeef ^ base.length;
  let h2 = 0x41c6ce57 ^ base.length;
  for (let i = 0; i < base.length; i += 1) {
    const ch = base.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  return `${msg.platform}_${hex}`;
}

export function sanitizeProcessedAgentIds(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const cleaned = Array.from(
    new Set(
      raw
        .map((id) => (typeof id === 'string' ? id.trim() : ''))
        .filter((id) => id.length > 0 && id.length <= 160)
    )
  ).slice(-MAX_PROCESSED_AGENT_IDS);
  return cleaned;
}

export function getStoredProcessedAgentIds(): string[] {
  try {
    const raw = window.localStorage.getItem(PROCESSED_AGENT_IDS_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeProcessedAgentIds(JSON.parse(raw)) || [];
  } catch {
    return [];
  }
}

export function saveStoredProcessedAgentIds(
  ids: string[],
  options?: { silent?: boolean }
): void {
  try {
    const cleaned = sanitizeProcessedAgentIds(ids) || [];
    window.localStorage.setItem(PROCESSED_AGENT_IDS_STORAGE_KEY, JSON.stringify(cleaned));
    if (!options?.silent) {
      notifyAgentInboxUpdated();
      notifyAiMemoryUpdated();
    }
  } catch {
    // Ignore storage errors
  }
}

export function sanitizeAgentDraftDeletedIds(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof k === 'string' && k.trim() && typeof v === 'string' && v.trim()) {
      out[k.trim()] = v.trim();
    }
  }
  return out;
}

export function getStoredAgentDraftDeletedIds(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(AGENT_DRAFT_DELETED_IDS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeAgentDraftDeletedIds(JSON.parse(raw)) || {};
  } catch {
    return {};
  }
}

export function saveStoredAgentDraftDeletedIds(
  map: Record<string, string>,
  options?: { silent?: boolean }
): void {
  try {
    const entries = Object.entries(map)
      .filter(([k, v]) => k && v)
      .sort((a, b) => b[1].localeCompare(a[1]))
      .slice(0, 600);
    window.localStorage.setItem(
      AGENT_DRAFT_DELETED_IDS_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(entries))
    );
    if (!options?.silent) {
      notifyAgentInboxUpdated();
      notifyAiMemoryUpdated();
    }
  } catch {
    // Ignore storage errors
  }
}

export function sanitizeAgentDraftsList(raw: unknown): AgentInboxDraft[] | null {
  if (!Array.isArray(raw)) return null;
  const validPlatforms = new Set<AgentPlatform>([
    'gmail',
    'zoho',
    'fiverr',
    'upwork',
    'whatsapp',
  ]);
  const out: AgentInboxDraft[] = [];
  const seenIds = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    const platform = rec.platform as AgentPlatform;
    const sender = typeof rec.sender === 'string' ? rec.sender.trim().slice(0, 140) : '';
    const replyDraft = typeof rec.replyDraft === 'string' ? rec.replyDraft.trim().slice(0, 4000) : '';
    if (!id || seenIds.has(id) || !validPlatforms.has(platform) || !sender || !replyDraft) {
      continue;
    }
    seenIds.add(id);

    const detectedAt =
      typeof rec.detectedAt === 'string' && rec.detectedAt.trim()
        ? rec.detectedAt.trim()
        : new Date().toISOString();
    const updatedAt =
      typeof rec.updatedAt === 'string' && rec.updatedAt.trim()
        ? rec.updatedAt.trim()
        : detectedAt;

    out.push({
      id,
      threadHash:
        typeof rec.threadHash === 'string' && rec.threadHash.trim()
          ? rec.threadHash.trim().slice(0, 160)
          : id,
      platform,
      sender,
      ...(typeof rec.senderEmail === 'string' && rec.senderEmail.trim()
        ? { senderEmail: rec.senderEmail.trim().slice(0, 160) }
        : {}),
      subject:
        typeof rec.subject === 'string' && rec.subject.trim()
          ? rec.subject.trim().slice(0, 240)
          : '(Unread Message)',
      preview:
        typeof rec.preview === 'string' ? rec.preview.trim().slice(0, 500) : '',
      messageBody:
        typeof rec.messageBody === 'string' ? rec.messageBody.trim().slice(0, 3000) : '',
      replyDraft,
      ...(typeof rec.matchedClientId === 'string' && rec.matchedClientId.trim()
        ? { matchedClientId: rec.matchedClientId.trim() }
        : {}),
      ...(typeof rec.matchedClientName === 'string' && rec.matchedClientName.trim()
        ? { matchedClientName: rec.matchedClientName.trim().slice(0, 100) }
        : {}),
      ...(typeof rec.matchedProjectId === 'string' && rec.matchedProjectId.trim()
        ? { matchedProjectId: rec.matchedProjectId.trim() }
        : {}),
      ...(typeof rec.matchedProjectName === 'string' && rec.matchedProjectName.trim()
        ? { matchedProjectName: rec.matchedProjectName.trim().slice(0, 100) }
        : {}),
      ...(typeof rec.matchedKeyword === 'string' && rec.matchedKeyword.trim()
        ? { matchedKeyword: rec.matchedKeyword.trim().slice(0, 100) }
        : {}),
      ...(typeof rec.usedClientContextNote === 'boolean'
        ? { usedClientContextNote: rec.usedClientContextNote }
        : {}),
      modelUsed:
        typeof rec.modelUsed === 'string' && rec.modelUsed.trim()
          ? rec.modelUsed.trim().slice(0, 100)
          : getStoredGeminiModel(),
      status: rec.status === 'copied' ? 'copied' : 'pending',
      detectedAt,
      updatedAt,
    });
  }

  out.sort((a, b) => b.detectedAt.localeCompare(a.detectedAt));
  return out.slice(0, MAX_AGENT_DRAFTS);
}

export function getStoredAgentDrafts(): AgentInboxDraft[] {
  try {
    const raw = window.localStorage.getItem(AGENT_DRAFTS_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeAgentDraftsList(JSON.parse(raw)) || [];
  } catch {
    return [];
  }
}

export function saveStoredAgentDrafts(
  drafts: AgentInboxDraft[],
  options?: { silent?: boolean }
): void {
  try {
    const cleaned = sanitizeAgentDraftsList(drafts) || [];
    window.localStorage.setItem(AGENT_DRAFTS_STORAGE_KEY, JSON.stringify(cleaned));
    if (!options?.silent) {
      notifyAgentInboxUpdated();
      notifyAiMemoryUpdated();
    }
  } catch {
    // Ignore storage errors
  }
}

export function updateAgentDraftText(draftId: string, nextReplyText: string): AgentInboxDraft[] {
  const nowIso = new Date().toISOString();
  const next = getStoredAgentDrafts().map((d) =>
    d.id === draftId ? { ...d, replyDraft: nextReplyText, updatedAt: nowIso } : d
  );
  saveStoredAgentDrafts(next);
  return next;
}

export function markAgentDraftCopied(draftId: string): AgentInboxDraft[] {
  const nowIso = new Date().toISOString();
  const next = getStoredAgentDrafts().map((d) =>
    d.id === draftId ? { ...d, status: 'copied' as const, updatedAt: nowIso } : d
  );
  saveStoredAgentDrafts(next);
  return next;
}

export function dismissAgentDraft(draftId: string): AgentInboxDraft[] {
  const nowIso = new Date().toISOString();
  const current = getStoredAgentDrafts();
  const next = current.filter((d) => d.id !== draftId);
  const deletedMap = getStoredAgentDraftDeletedIds();
  deletedMap[draftId] = nowIso;
  saveStoredAgentDraftDeletedIds(deletedMap, { silent: true });
  saveStoredAgentDrafts(next);
  return next;
}

export function clearAllAgentDrafts(): AgentInboxDraft[] {
  const nowIso = new Date().toISOString();
  const current = getStoredAgentDrafts();
  const deletedMap = getStoredAgentDraftDeletedIds();
  for (const d of current) {
    deletedMap[d.id] = nowIso;
  }
  saveStoredAgentDraftDeletedIds(deletedMap, { silent: true });
  saveStoredAgentDrafts([]);
  return [];
}

// Local device preference for optional 7-minute background scan with random jitter
export function getStoredAgentAutoScanEnabled(): boolean {
  try {
    return window.localStorage.getItem(AGENT_AUTO_SCAN_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveStoredAgentAutoScanEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(AGENT_AUTO_SCAN_STORAGE_KEY, enabled ? 'true' : 'false');
    notifyAgentInboxUpdated();
  } catch {
    // Ignore storage errors
  }
}

export interface WorkspaceMessageMatch {
  client: Client | null;
  project: Project | null;
  matchedKeyword?: string;
}

/**
 * Matches an incoming sender/subject/body against active Clients, Projects, and Match Keywords.
 */
export function matchMessageToWorkspace(
  msg: Pick<CadenceScannedInboxMessage, 'sender' | 'senderEmail' | 'subject' | 'preview' | 'bodyText'>,
  clients: Client[],
  projects: Project[]
): WorkspaceMessageMatch {
  const activeClients = clients.filter((c) => !c.archived);
  const activeProjects = projects.filter((p) => p.status === 'active' && !p.isSystemMisc);
  const clientById = new Map<string, Client>();
  for (const c of activeClients) clientById.set(c.id, c);

  const senderText = `${msg.sender || ''} ${msg.senderEmail || ''}`.toLowerCase();
  const fullText = [
    msg.sender || '',
    msg.senderEmail || '',
    msg.subject || '',
    msg.preview || '',
    msg.bodyText || '',
  ]
    .join(' ')
    .toLowerCase();

  let bestScore = 0;
  let bestClient: Client | null = null;
  let bestProject: Project | null = null;
  let bestKeyword: string | undefined;

  // 1) Score Projects (including matchKeywords and linked client)
  for (const proj of activeProjects) {
    let score = 0;
    let hitKw: string | undefined;

    const projName = proj.name.trim().toLowerCase();
    if (projName.length >= 3 && fullText.includes(projName)) {
      score += 45;
      hitKw = proj.name;
    }

    if (Array.isArray(proj.matchKeywords)) {
      for (const kw of proj.matchKeywords) {
        const cleanKw = kw.trim().toLowerCase();
        if (cleanKw.length >= 2 && fullText.includes(cleanKw)) {
          const kwScore = senderText.includes(cleanKw) ? 40 : 32;
          if (kwScore > 0) {
            score += kwScore;
            if (!hitKw) hitKw = kw;
          }
        }
      }
    }

    const linkedClient =
      (proj.clientId && clientById.get(proj.clientId)) ||
      activeClients.find((c) => c.name.toLowerCase() === (proj.client || '').toLowerCase()) ||
      null;

    if (linkedClient) {
      const cName = linkedClient.name.trim().toLowerCase();
      if (cName.length >= 3) {
        if (senderText.includes(cName)) {
          score += 50;
          if (!hitKw) hitKw = linkedClient.name;
        } else if (fullText.includes(cName)) {
          score += 28;
          if (!hitKw) hitKw = linkedClient.name;
        } else {
          // Match individual distinctive client name tokens (>= 4 chars) in sender field
          const tokens = cName.split(/[^a-z0-9]+/).filter((t) => t.length >= 4);
          for (const token of tokens) {
            if (senderText.includes(token)) {
              score += 22;
              if (!hitKw) hitKw = linkedClient.name;
              break;
            }
          }
        }
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestProject = proj;
      bestClient = linkedClient;
      bestKeyword = hitKw;
    }
  }

  // 2) Also check active Clients that may not have matched via a project yet
  for (const client of activeClients) {
    const cName = client.name.trim().toLowerCase();
    if (cName.length < 3) continue;
    let score = 0;
    if (senderText.includes(cName)) {
      score = 52;
    } else if (fullText.includes(cName)) {
      score = 30;
    } else {
      const tokens = cName.split(/[^a-z0-9]+/).filter((t) => t.length >= 4);
      for (const token of tokens) {
        if (senderText.includes(token)) {
          score = 24;
          break;
        }
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestClient = client;
      bestProject =
        activeProjects.find((p) => p.clientId === client.id) || null;
      bestKeyword = client.name;
    }
  }

  if (bestScore < 20) {
    return { client: null, project: null };
  }

  return {
    client: bestClient,
    project: bestProject,
    matchedKeyword: bestKeyword,
  };
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

// Ignore automated bank transaction alert emails when drafting conversational replies
function isLikelyAutomatedNotification(msg: CadenceScannedInboxMessage): boolean {
  const combined = `${msg.sender} ${msg.senderEmail || ''} ${msg.subject}`.toLowerCase();
  return /(no-reply|noreply|donotreply|do-not-reply|prime\s*bank|ucbplc|united\s*commercial\s*bank|dutch-bangla|dbbl|nexuspay|security alert|verification code|otp\b|two-factor|2fa)/i.test(
    combined
  );
}

let activeAgentScanPromise: Promise<AgentScanSummary> | null = null;

/**
 * Unified unread scanner + rate-limited Gemini draft queue across Gmail, Zoho Mail,
 * Fiverr, Upwork, and WhatsApp Web via Electron's `persist:cadence-agent` session.
 * Strictly human-in-the-loop: ONLY drafts replies and notifies; NEVER sends anything.
 */
export async function runUnifiedAgentInboxScan(params: {
  clients: Client[];
  projects: Project[];
  platforms?: AgentPlatform[];
  includeBankAlerts?: boolean;
  onProgress?: (statusText: string) => void;
}): Promise<AgentScanSummary> {
  if (activeAgentScanPromise) {
    return activeAgentScanPromise;
  }

  const run = async (): Promise<AgentScanSummary> => {
    if (!window.cadenceDesktop?.inboxHubScanAll) {
      throw new Error(
        'Unified Inbox scanning requires the Cadence desktop app (Electron persistent session).'
      );
    }

    const apiKey = getStoredGeminiApiKey();
    if (!apiKey) {
      throw new Error(
        'Add your Google AI Studio API Key in Settings & Backup to draft replies automatically.'
      );
    }

    params.onProgress?.('Scanning logged-in inboxes (Gmail, Zoho, Fiverr, Upwork, WhatsApp)...');

    const scanRes = await window.cadenceDesktop.inboxHubScanAll({
      platforms: params.platforms,
      includeBankAlerts: Boolean(params.includeBankAlerts),
    });

    if (!scanRes || !scanRes.ok) {
      throw new Error(scanRes?.error || 'Failed to scan persistent inbox tabs.');
    }

    const scannedPlatforms = scanRes.scannedPlatforms || [];
    const loggedInPlatformCount = scannedPlatforms.filter((p) => p.loggedIn).length;
    const rawMessages = scanRes.messages || [];

    const processedIds = getStoredProcessedAgentIds();
    const processedSet = new Set(processedIds);
    const existingDrafts = getStoredAgentDrafts();
    const existingHashSet = new Set(existingDrafts.map((d) => d.threadHash));

    const queue: Array<{
      msg: CadenceScannedInboxMessage;
      threadHash: string;
    }> = [];
    let skippedAlreadySeen = 0;

    for (const msg of rawMessages) {
      const threadHash = buildAgentThreadHash(msg);
      if (processedSet.has(threadHash) || existingHashSet.has(threadHash)) {
        skippedAlreadySeen += 1;
        continue;
      }
      if (isLikelyAutomatedNotification(msg)) {
        processedSet.add(threadHash);
        skippedAlreadySeen += 1;
        continue;
      }
      existingHashSet.add(threadHash);
      queue.push({ msg, threadHash });
    }

    const newlyCreatedDrafts: AgentInboxDraft[] = [];
    const activeModel = getStoredGeminiModel();
    const styleProfile = getStoredUserStyleProfile();

    for (let i = 0; i < queue.length; i += 1) {
      const { msg, threadHash } = queue[i];
      const platformMeta = AGENT_PLATFORM_MAP[msg.platform];

      // Enforce 4.5-second delay between Gemini calls to stay safely within 15 RPM free-tier limits
      if (i > 0) {
        params.onProgress?.(
          `Rate-limit pacing (4.5s) before drafting ${i + 1} of ${queue.length}...`
        );
        await sleepMs(AGENT_GEMINI_DELAY_MS);
      }

      params.onProgress?.(
        `Drafting reply ${i + 1} of ${queue.length}: ${msg.sender} (${platformMeta.label})...`
      );

      const match = matchMessageToWorkspace(msg, params.clients, params.projects);
      const clientRecentReplies = match.client ? getClientRecentReplies(match.client.id) : [];

      const incomingFormatted = [
        `Platform: ${platformMeta.label}`,
        `From: ${msg.sender}${msg.senderEmail ? ` <${msg.senderEmail}>` : ''}`,
        msg.subject && msg.subject !== '(No subject)' ? `Subject: ${msg.subject}` : '',
        `Message:\n${msg.bodyText || msg.preview || msg.subject}`,
      ]
        .filter(Boolean)
        .join('\n');

      try {
        const replyDraft = await generateEmailReply({
          clientMessage: incomingFormatted,
          intent: 'custom',
          customInstruction:
            'Draft a concise, helpful, natural first-person ("I / my") reply addressing this unread message directly. Keep it brief and ready for me to review before sending. Do not invent dates or commitments not mentioned in the message.',
          tone: platformMeta.isChatPlatform ? 'brief_direct' : 'professional_polite',
          chatMode: platformMeta.isChatPlatform,
          clientId: match.client?.id,
          clientName: match.client?.name || msg.sender,
          clientContextNote: match.client?.contextNote,
          projectName: match.project?.name,
          projectDeadline: match.project?.deadline,
          styleProfile,
          clientRecentReplies,
        });

        const nowIso = new Date().toISOString();
        const draft: AgentInboxDraft = {
          id: createAgentDraftId(),
          threadHash,
          platform: msg.platform,
          sender: msg.sender,
          ...(msg.senderEmail ? { senderEmail: msg.senderEmail } : {}),
          subject: msg.subject || '(Unread Message)',
          preview: msg.preview || (msg.bodyText || '').slice(0, 240),
          messageBody: msg.bodyText || msg.preview || msg.subject,
          replyDraft,
          ...(match.client ? { matchedClientId: match.client.id, matchedClientName: match.client.name } : {}),
          ...(match.project ? { matchedProjectId: match.project.id, matchedProjectName: match.project.name } : {}),
          ...(match.matchedKeyword ? { matchedKeyword: match.matchedKeyword } : {}),
          usedClientContextNote: Boolean(match.client?.contextNote?.trim()),
          modelUsed: activeModel,
          status: 'pending',
          detectedAt: nowIso,
          updatedAt: nowIso,
        };

        newlyCreatedDrafts.push(draft);
        processedSet.add(threadHash);

        // Save incrementally after each drafted reply so partial progress is never lost
        const latestDrafts = getStoredAgentDrafts();
        saveStoredProcessedAgentIds(Array.from(processedSet), { silent: true });
        saveStoredAgentDrafts([draft, ...latestDrafts]);

        // Native Windows desktop notification (strictly notifying — never sending)
        void window.cadenceDesktop?.showDesktopNotification?.({
          title: `New message from ${msg.sender} on ${platformMeta.label} — Reply draft ready`,
          body: msg.subject && msg.subject !== '(No subject)' ? msg.subject : draft.preview,
          platform: msg.platform,
          draftId: draft.id,
        });
      } catch (err) {
        // Stop queuing further calls if API key is invalid or rate-limited
        if (err instanceof Error && /API Key|rate limit|429/i.test(err.message)) {
          throw err;
        }
        // Otherwise continue to the next unread message cleanly
      }
    }

    // Persist processed IDs even if only automated notifications were marked seen
    const finalProcessedIds = Array.from(processedSet);
    if (finalProcessedIds.length !== processedIds.length) {
      saveStoredProcessedAgentIds(finalProcessedIds);
    }

    return {
      scannedPlatformCount: scannedPlatforms.length,
      loggedInPlatformCount,
      unreadFound: rawMessages.length,
      newDraftsCreated: newlyCreatedDrafts.length,
      skippedAlreadySeen,
      bankAlertsFound: scanRes.bankAlerts || [],
      statuses: scanRes.statuses,
    };
  };

  activeAgentScanPromise = run().finally(() => {
    activeAgentScanPromise = null;
  });

  return activeAgentScanPromise;
}
