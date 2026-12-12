import {
  generateInboxSummaryBengaliEnglish,
  getStoredGeminiApiKey,
  getStoredGeminiModel,
  notifyAiMemoryUpdated,
  sanitizeStructuredInboxSummary,
  type StructuredInboxSummary,
} from './geminiEmailService';
import { playAppNotificationSound } from './soundService';
import type {
  CadenceAgentPlatform,
  CadenceGmailImapMessage,
  CadenceInboxHubPlatformStatus,
  CadenceScannedGmailBankAlert,
  CadenceScannedInboxMessage,
} from '../types/desktop';
import type { Client, Project } from '../types/models';

export type AgentPlatform = CadenceAgentPlatform;

export interface AgentPlatformMeta {
  id: AgentPlatform;
  label: 'Gmail' | 'Zoho Mail' | 'Fiverr' | 'Upwork';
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
    pillClass: 'bg-red-500/12 text-red-700 dark:text-red-300 border-red-500/30',
    dotClass: 'bg-red-500',
  },
  {
    id: 'zoho',
    label: 'Zoho Mail',
    shortLabel: 'Zoho Mail',
    url: 'https://mail.zoho.com/zm/#mail/folder/inbox',
    isChatPlatform: false,
    pillClass: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30',
    dotClass: 'bg-amber-500',
  },
  {
    id: 'fiverr',
    label: 'Fiverr',
    shortLabel: 'Fiverr',
    url: 'https://www.fiverr.com/inbox',
    isChatPlatform: true,
    pillClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    dotClass: 'bg-emerald-500',
  },
  {
    id: 'upwork',
    label: 'Upwork',
    shortLabel: 'Upwork',
    url: 'https://www.upwork.com/ab/messages/rooms/',
    isChatPlatform: true,
    pillClass: 'bg-lime-500/12 text-lime-700 dark:text-lime-300 border-lime-500/30',
    dotClass: 'bg-lime-500',
  },
];

export const AGENT_PLATFORM_MAP: Record<AgentPlatform, AgentPlatformMeta> = {
  gmail: AGENT_PLATFORM_LIST[0],
  zoho: AGENT_PLATFORM_LIST[1],
  fiverr: AGENT_PLATFORM_LIST[2],
  upwork: AGENT_PLATFORM_LIST[3],
};

export interface AgentInboxSummary {
  id: string;
  threadHash: string;
  threadKey?: string;
  threadUrl?: string;
  platform: AgentPlatform;
  sender: string;
  senderEmail?: string;
  subject: string;
  preview: string;
  messageBody: string;
  summary: string;
  structuredSummary?: StructuredInboxSummary;
  matchedClientId?: string;
  matchedClientName?: string;
  matchedProjectId?: string;
  matchedProjectName?: string;
  matchedKeyword?: string;
  modelUsed: string;
  status: 'new' | 'routed';
  detectedAt: string;
  updatedAt: string;
}

export interface AgentReadyReplyRequest {
  summaryId: string;
  platform: AgentPlatform;
  sender: string;
  senderEmail?: string;
  subject: string;
  incomingMessage: string;
  preview?: string;
  threadKey?: string;
  threadUrl?: string;
  matchedClientId?: string;
  matchedClientName?: string;
  matchedProjectId?: string;
  matchedProjectName?: string;
  nonce: number;
}

export interface AgentScanSummary {
  scannedPlatformCount: number;
  loggedInPlatformCount: number;
  unreadFound: number;
  newSummariesCreated: number;
  skippedAlreadySeen: number;
  skippedPromotional: number;
  bankAlertsFound: CadenceScannedGmailBankAlert[];
  statuses?: Record<AgentPlatform, CadenceInboxHubPlatformStatus>;
  error?: string;
}

export const PROCESSED_AGENT_IDS_STORAGE_KEY = 'cadence_processed_agent_ids_v1';
export const AGENT_SUMMARIES_STORAGE_KEY = 'cadence_agent_summaries_v1';
export const AGENT_SUMMARY_DELETED_IDS_STORAGE_KEY = 'cadence_agent_summary_deleted_ids_v1';
export const AGENT_AUTO_SCAN_STORAGE_KEY = 'cadence_agent_auto_scan_v1';
export const AGENT_INBOX_UPDATED_EVENT = 'cadence:agent-inbox-updated';

export const MAX_PROCESSED_AGENT_IDS = 3000;
export const MAX_AGENT_SUMMARIES = 250;
// 4.5-second gap between Gemini calls stays comfortably inside the 15 RPM free-tier limit (~13.3 RPM max)
export const AGENT_GEMINI_DELAY_MS = 4500;

export function notifyAgentInboxUpdated(): void {
  try {
    window.dispatchEvent(new Event(AGENT_INBOX_UPDATED_EVENT));
  } catch {
    // Ignore non-DOM environment errors
  }
}

function createAgentSummaryId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '')
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `agsum_${rand}`.slice(0, 64);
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

export function formatScannedMessageForEmailReply(item: {
  platform: AgentPlatform;
  sender: string;
  senderEmail?: string;
  subject: string;
  preview?: string;
  messageBody?: string;
  bodyText?: string;
}): string {
  const platformMeta = AGENT_PLATFORM_MAP[item.platform];
  const body = (item.messageBody || item.bodyText || item.preview || item.subject || '').trim();
  const lines = [
    `Platform: ${platformMeta?.label || item.platform}`,
    `From: ${item.sender}${item.senderEmail ? ` <${item.senderEmail}>` : ''}`,
    item.subject &&
    !/^(\(no subject\)|\(unread message\)|\(unread zoho email\)|\(open thread\)|fiverr inbox message|fiverr conversation|upwork message|upwork conversation)$/i.test(
      item.subject.trim()
    )
      ? `Subject: ${item.subject}`
      : '',
    '',
    body,
  ];

  return lines.filter((line, idx) => (idx < 3 ? Boolean(line) : true)).join('\n').trim();
}

export function formatIncomingMessageForEmailReply(item: AgentInboxSummary): string {
  return formatScannedMessageForEmailReply(item);
}

export interface OpenInboxExtractedMessage {
  platform: AgentPlatform;
  sender: string;
  senderEmail?: string;
  subject: string;
  preview: string;
  messageBody: string;
  incomingMessage: string;
  threadKey?: string;
  threadUrl?: string;
  matchedClientId?: string;
  matchedClientName?: string;
  matchedProjectId?: string;
  matchedProjectName?: string;
  matchedKeyword?: string;
}

export interface OpenInboxSummaryResult extends OpenInboxExtractedMessage {
  summary: string;
  structuredSummary: StructuredInboxSummary;
  modelUsed: string;
  summarizedAt: string;
}

/**
 * Extracts ONLY the currently open/selected email or chat thread in the active
 * Inbox Browser Hub tab and matches it against active Clients, Projects, and Keywords.
 */
export async function extractOpenInboxMessage(params: {
  platform: AgentPlatform;
  clients: Client[];
  projects: Project[];
}): Promise<OpenInboxExtractedMessage> {
  if (!window.cadenceDesktop?.inboxHubReadOpenThread) {
    throw new Error(
      'Reading the open message requires the Cadence desktop app (persistent browser session).'
    );
  }

  const readRes = await window.cadenceDesktop.inboxHubReadOpenThread({
    platform: params.platform,
  });

  if (!readRes || !readRes.ok || !readRes.message) {
    throw new Error(
      readRes?.error ||
        'Open a specific email or chat thread in this tab first, then click Summarize Open Mail.'
    );
  }

  return buildOpenInboxMessageFromScanned(readRes.message, params.clients, params.projects, readRes.url);
}

function buildOpenInboxMessageFromScanned(
  msg: CadenceScannedInboxMessage,
  clients: Client[],
  projects: Project[],
  fallbackUrl?: string
): OpenInboxExtractedMessage {
  const match = matchMessageToWorkspace(msg, clients, projects);
  const messageBody = (msg.bodyText || msg.preview || msg.subject || '').trim();

  return {
    platform: msg.platform,
    sender: msg.sender,
    senderEmail: msg.senderEmail,
    subject: msg.subject || '(Open Thread)',
    preview: msg.preview || messageBody.slice(0, 260),
    messageBody,
    incomingMessage: formatScannedMessageForEmailReply(msg),
    threadKey: msg.threadKey,
    threadUrl: msg.threadUrl || fallbackUrl,
    matchedClientId: match.client?.id,
    matchedClientName: match.client?.name,
    matchedProjectId: match.project?.id,
    matchedProjectName: match.project?.name,
    matchedKeyword: match.matchedKeyword,
  };
}

export function buildOpenInboxMessageFromGmailImap(
  msg: CadenceGmailImapMessage,
  clients: Client[],
  projects: Project[]
): OpenInboxExtractedMessage {
  return buildOpenInboxMessageFromScanned(
    {
      platform: 'gmail',
      sender: msg.sender,
      senderEmail: msg.senderEmail,
      subject: msg.subject,
      preview: msg.preview,
      bodyText: msg.bodyText || msg.preview,
      threadKey: `imap_uid_${msg.uid}`,
      threadUrl: msg.threadUrl,
    },
    clients,
    projects,
    msg.threadUrl
  );
}

export async function summarizeExtractedInboxMessage(
  extracted: OpenInboxExtractedMessage
): Promise<OpenInboxSummaryResult> {
  const apiKey = getStoredGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'Add your Google AI Studio API Key in Settings & Backup to summarize the open message.'
    );
  }

  const platformMeta = AGENT_PLATFORM_MAP[extracted.platform];
  const activeModel = getStoredGeminiModel();

  const { structured, plainText } = await generateInboxSummaryBengaliEnglish({
    platformLabel: platformMeta.label,
    sender: extracted.sender,
    senderEmail: extracted.senderEmail,
    subject: extracted.subject,
    messageBody: extracted.messageBody,
    clientName: extracted.matchedClientName,
    projectName: extracted.matchedProjectName,
    model: activeModel,
  });

  return {
    ...extracted,
    summary: plainText,
    structuredSummary: structured,
    modelUsed: activeModel,
    summarizedAt: new Date().toISOString(),
  };
}

/**
 * On-demand single-thread Bengali + English mixed summary for the currently opened
 * email or chat conversation inside Inbox Browser Hub (no queue delay).
 */
export async function summarizeOpenInboxMessage(params: {
  platform: AgentPlatform;
  clients: Client[];
  projects: Project[];
}): Promise<OpenInboxSummaryResult> {
  const apiKey = getStoredGeminiApiKey();
  if (!apiKey) {
    throw new Error(
      'Add your Google AI Studio API Key in Settings & Backup to summarize the open message.'
    );
  }

  const extracted = await extractOpenInboxMessage(params);
  return summarizeExtractedInboxMessage(extracted);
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

export function sanitizeAgentSummaryDeletedIds(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof k === 'string' && k.trim() && typeof v === 'string' && v.trim()) {
      out[k.trim()] = v.trim();
    }
  }
  return out;
}

export function getStoredAgentSummaryDeletedIds(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(AGENT_SUMMARY_DELETED_IDS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeAgentSummaryDeletedIds(JSON.parse(raw)) || {};
  } catch {
    return {};
  }
}

export function saveStoredAgentSummaryDeletedIds(
  map: Record<string, string>,
  options?: { silent?: boolean }
): void {
  try {
    const entries = Object.entries(map)
      .filter(([k, v]) => k && v)
      .sort((a, b) => b[1].localeCompare(a[1]))
      .slice(0, 600);
    window.localStorage.setItem(
      AGENT_SUMMARY_DELETED_IDS_STORAGE_KEY,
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

export function sanitizeAgentSummariesList(raw: unknown): AgentInboxSummary[] | null {
  if (!Array.isArray(raw)) return null;
  const validPlatforms = new Set<AgentPlatform>(['gmail', 'zoho', 'fiverr', 'upwork']);
  const out: AgentInboxSummary[] = [];
  const seenIds = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    const platform = rec.platform as AgentPlatform;
    const sender = typeof rec.sender === 'string' ? rec.sender.trim().slice(0, 140) : '';
    const summaryText =
      typeof rec.summary === 'string' && rec.summary.trim()
        ? rec.summary.trim().slice(0, 1600)
        : '';
    if (!id || seenIds.has(id) || !validPlatforms.has(platform) || !sender || !summaryText) {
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
      ...(typeof rec.threadKey === 'string' && rec.threadKey.trim()
        ? { threadKey: rec.threadKey.trim().slice(0, 160) }
        : {}),
      ...(typeof rec.threadUrl === 'string' && rec.threadUrl.trim()
        ? { threadUrl: rec.threadUrl.trim().slice(0, 500) }
        : {}),
      platform,
      sender,
      ...(typeof rec.senderEmail === 'string' && rec.senderEmail.trim()
        ? { senderEmail: rec.senderEmail.trim().slice(0, 160) }
        : {}),
      subject:
        typeof rec.subject === 'string' && rec.subject.trim()
          ? rec.subject.trim().slice(0, 240)
          : '(Unread Message)',
      preview: typeof rec.preview === 'string' ? rec.preview.trim().slice(0, 500) : '',
      messageBody: typeof rec.messageBody === 'string' ? rec.messageBody.trim().slice(0, 3500) : '',
      summary: summaryText,
      ...(sanitizeStructuredInboxSummary(rec.structuredSummary, sender)
        ? { structuredSummary: sanitizeStructuredInboxSummary(rec.structuredSummary, sender)! }
        : {}),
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
      modelUsed:
        typeof rec.modelUsed === 'string' && rec.modelUsed.trim()
          ? rec.modelUsed.trim().slice(0, 100)
          : getStoredGeminiModel(),
      status: rec.status === 'routed' ? 'routed' : 'new',
      detectedAt,
      updatedAt,
    });
  }

  out.sort((a, b) => b.detectedAt.localeCompare(a.detectedAt));
  return out.slice(0, MAX_AGENT_SUMMARIES);
}

export function getStoredAgentSummaries(): AgentInboxSummary[] {
  try {
    const raw = window.localStorage.getItem(AGENT_SUMMARIES_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeAgentSummariesList(JSON.parse(raw)) || [];
  } catch {
    return [];
  }
}

export function saveStoredAgentSummaries(
  summaries: AgentInboxSummary[],
  options?: { silent?: boolean }
): void {
  try {
    const cleaned = sanitizeAgentSummariesList(summaries) || [];
    window.localStorage.setItem(AGENT_SUMMARIES_STORAGE_KEY, JSON.stringify(cleaned));
    if (!options?.silent) {
      notifyAgentInboxUpdated();
      notifyAiMemoryUpdated();
    }
  } catch {
    // Ignore storage errors
  }
}

export function markAgentSummaryRouted(summaryId: string): AgentInboxSummary[] {
  const nowIso = new Date().toISOString();
  const next = getStoredAgentSummaries().map((s) =>
    s.id === summaryId ? { ...s, status: 'routed' as const, updatedAt: nowIso } : s
  );
  saveStoredAgentSummaries(next);
  return next;
}

export function dismissAgentSummary(summaryId: string): AgentInboxSummary[] {
  const nowIso = new Date().toISOString();
  const current = getStoredAgentSummaries();
  const next = current.filter((s) => s.id !== summaryId);
  const deletedMap = getStoredAgentSummaryDeletedIds();
  deletedMap[summaryId] = nowIso;
  saveStoredAgentSummaryDeletedIds(deletedMap, { silent: true });
  saveStoredAgentSummaries(next);
  return next;
}

export function clearAllAgentSummaries(): AgentInboxSummary[] {
  const nowIso = new Date().toISOString();
  const current = getStoredAgentSummaries();
  const deletedMap = getStoredAgentSummaryDeletedIds();
  for (const s of current) {
    deletedMap[s.id] = nowIso;
  }
  saveStoredAgentSummaryDeletedIds(deletedMap, { silent: true });
  saveStoredAgentSummaries([]);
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
      bestProject = activeProjects.find((p) => p.clientId === client.id) || null;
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

/**
 * Ignores promotional emails, newsletters, marketing blasts, automated digests,
 * bank alerts, and OTP/2FA codes while focusing strictly on client messages,
 * project updates, offers, and direct inquiries.
 */
export function isLikelyPromotionalOrAutomated(
  msg: CadenceScannedInboxMessage,
  match: WorkspaceMessageMatch
): boolean {
  const senderStr = `${msg.sender || ''} ${msg.senderEmail || ''}`.toLowerCase();
  const subjectStr = (msg.subject || '').toLowerCase();
  const bodyStr = `${msg.preview || ''} ${msg.bodyText || ''}`.toLowerCase();
  const combinedHeader = `${senderStr} ${subjectStr}`;
  const combinedAll = `${combinedHeader} ${bodyStr}`;

  // 1. Always ignore bank alerts, security alerts, and OTP/2FA verification messages
  if (
    /(prime\s*bank|ucbplc|united\s*commercial\s*bank|dutch-bangla|dbbl|nexuspay|security alert|verification code|one-time password|\botp\b|two-factor|2fa|sign-in attempt|new login detected|password reset)/i.test(
      combinedHeader
    )
  ) {
    return true;
  }

  // 2. If matched against an active Client, Project, or Match Keyword, keep it
  if (match.client || match.project || match.matchedKeyword) {
    return false;
  }

  // 3. Fiverr & Upwork direct inbox threads are almost always real client chats/offers
  if (msg.platform === 'fiverr' || msg.platform === 'upwork') {
    const isMarketplacePromo =
      /(fiverr team|upwork team|weekly digest|special offer|limited time offer|\b\d{1,2}%\s*off\b|unsubscribe|promotional|webinar invite)/i.test(
        combinedAll
      );
    return isMarketplacePromo;
  }

  // 4. For email platforms (Gmail, Zoho Mail), keep Fiverr/Upwork client/offer alerts if genuine
  const isClientWorkOpportunity =
    /(sent you a message|new message from|replied to your|project update|job offer|interview invitation|proposal|contract offer|milestone|order update|revision request|quote request|rfq|cad|bim|revit|autocad|shop drawing|floor plan|3d model|mep)/i.test(
      combinedAll
    );

  // Automated/newsletter sender addresses
  const isAutomatedSender =
    /(no-?reply|donotreply|do-?not-?reply|newsletter|marketing|promo|promotions|deals@|offers@|news@|digest@|updates@|notifications@|mailer-daemon|postmaster|bounce@|campaign@|hello@news|info@news|subscriptions@)/i.test(
      senderStr
    );

  if (isAutomatedSender && !isClientWorkOpportunity) {
    return true;
  }

  // Known newsletter / social / marketing platforms (unless client/project matched above)
  const isBulkMarketingBrand =
    /(linkedin|facebook|instagram|tiktok|pinterest|quora|medium\.com|substack|mailchimp|sendgrid|constantcontact|hubspot|canva|grammarly|coursera|udemy|skillshare|amazon\.com|daraz|aliexpress|shein|uber eats|foodpanda|spotify|netflix|adobe creative cloud|temu)/i.test(
      senderStr
    );

  if (isBulkMarketingBrand && !isClientWorkOpportunity) {
    return true;
  }

  // Strong promotional / newsletter subject or snippet indicators
  const isPromoSubjectOrFooter =
    /(unsubscribe|manage your email preferences|view this email in your browser|opt out|flash sale|limited[- ]time offer|black friday|cyber monday|exclusive deal|promo code|coupon code|\b\d{1,2}%\s*off\b|save \$\d+|weekly newsletter|daily digest|monthly roundup|webinar|register now|last chance to save|shop now|buy now)/i.test(
      combinedAll
    );

  if (isPromoSubjectOrFooter && !isClientWorkOpportunity) {
    return true;
  }

  return false;
}

let activeAgentScanPromise: Promise<AgentScanSummary> | null = null;

/**
 * Unified unread scanner + rate-limited Gemini Bengali-English mixed summary queue
 * across Gmail, Zoho Mail, Fiverr, and Upwork via Electron's `persist:cadence-agent` session.
 * Step 1 ONLY summarizes and notifies (no full email reply generated yet to save RPM quota).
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
        'Add your Google AI Studio API Key in Settings & Backup to summarize incoming messages.'
      );
    }

    params.onProgress?.('Scanning logged-in inboxes (Gmail, Zoho Mail, Fiverr, Upwork)...');

    const requestedPlatforms: AgentPlatform[] =
      params.platforms && params.platforms.length > 0
        ? params.platforms.filter((p) => Boolean(AGENT_PLATFORM_MAP[p]))
        : AGENT_PLATFORM_LIST.map((p) => p.id);

    const scanRes = await window.cadenceDesktop.inboxHubScanAll({
      platforms: requestedPlatforms,
      includeBankAlerts: Boolean(params.includeBankAlerts),
    });

    if (!scanRes || !scanRes.ok) {
      throw new Error(scanRes?.error || 'Failed to scan persistent inbox tabs.');
    }

    const scannedPlatforms = (scanRes.scannedPlatforms || []).filter((p) =>
      Boolean(AGENT_PLATFORM_MAP[p.platform])
    );
    const loggedInPlatformCount = scannedPlatforms.filter((p) => p.loggedIn).length;
    const rawMessages = (scanRes.messages || []).filter((m) =>
      Boolean(AGENT_PLATFORM_MAP[m.platform])
    );

    const processedIds = getStoredProcessedAgentIds();
    const processedSet = new Set(processedIds);
    const existingSummaries = getStoredAgentSummaries();
    const existingHashSet = new Set(existingSummaries.map((s) => s.threadHash));

    const queue: Array<{
      msg: CadenceScannedInboxMessage;
      threadHash: string;
      match: WorkspaceMessageMatch;
    }> = [];
    let skippedAlreadySeen = 0;
    let skippedPromotional = 0;

    for (const msg of rawMessages) {
      const threadHash = buildAgentThreadHash(msg);
      if (processedSet.has(threadHash) || existingHashSet.has(threadHash)) {
        skippedAlreadySeen += 1;
        continue;
      }

      const match = matchMessageToWorkspace(msg, params.clients, params.projects);
      if (isLikelyPromotionalOrAutomated(msg, match)) {
        processedSet.add(threadHash);
        skippedPromotional += 1;
        continue;
      }

      existingHashSet.add(threadHash);
      queue.push({ msg, threadHash, match });
    }

    const newlyCreatedSummaries: AgentInboxSummary[] = [];
    const activeModel = getStoredGeminiModel();

    for (let i = 0; i < queue.length; i += 1) {
      const { msg, threadHash, match } = queue[i];
      const platformMeta = AGENT_PLATFORM_MAP[msg.platform];

      // Enforce 4.5-second delay between Gemini calls to stay safely within 15 RPM free-tier limits
      if (i > 0) {
        params.onProgress?.(
          `Rate-limit pacing (4.5s) before summarizing ${i + 1} of ${queue.length}...`
        );
        await sleepMs(AGENT_GEMINI_DELAY_MS);
      }

      params.onProgress?.(
        `Summarizing message ${i + 1} of ${queue.length}: ${msg.sender} (${platformMeta.label})...`
      );

      const messageText = (msg.bodyText || msg.preview || msg.subject || '').trim();

      try {
        const { structured, plainText } = await generateInboxSummaryBengaliEnglish({
          platformLabel: platformMeta.label,
          sender: msg.sender,
          senderEmail: msg.senderEmail,
          subject: msg.subject || '(No subject)',
          messageBody: messageText,
          clientName: match.client?.name,
          projectName: match.project?.name,
          model: activeModel,
        });

        const nowIso = new Date().toISOString();
        const summaryItem: AgentInboxSummary = {
          id: createAgentSummaryId(),
          threadHash,
          ...(msg.threadKey ? { threadKey: msg.threadKey } : {}),
          ...(msg.threadUrl ? { threadUrl: msg.threadUrl } : {}),
          platform: msg.platform,
          sender: msg.sender,
          ...(msg.senderEmail ? { senderEmail: msg.senderEmail } : {}),
          subject: msg.subject || '(Unread Message)',
          preview: msg.preview || messageText.slice(0, 240),
          messageBody: messageText,
          summary: plainText,
          structuredSummary: structured,
          ...(match.client
            ? { matchedClientId: match.client.id, matchedClientName: match.client.name }
            : {}),
          ...(match.project
            ? { matchedProjectId: match.project.id, matchedProjectName: match.project.name }
            : {}),
          ...(match.matchedKeyword ? { matchedKeyword: match.matchedKeyword } : {}),
          modelUsed: activeModel,
          status: 'new',
          detectedAt: nowIso,
          updatedAt: nowIso,
        };

        newlyCreatedSummaries.push(summaryItem);
        processedSet.add(threadHash);

        // Save incrementally after each summarized message so partial progress is never lost
        const latestSummaries = getStoredAgentSummaries();
        saveStoredProcessedAgentIds(Array.from(processedSet), { silent: true });
        saveStoredAgentSummaries([summaryItem, ...latestSummaries]);

        // Play Cadence's notification chime (respects Settings sound preset & volume)
        playAppNotificationSound();

        // Native Windows desktop notification
        const notifPreview = [
          structured.keyPoints[0] || '',
          structured.actionNeeded[0] ? `⚡ ${structured.actionNeeded[0]}` : '',
        ]
          .filter(Boolean)
          .join(' · ');

        void window.cadenceDesktop?.showDesktopNotification?.({
          title: `New message on ${platformMeta.label} from ${msg.sender}`,
          body: (notifPreview || plainText).replace(/\s+/g, ' ').slice(0, 220),
          platform: msg.platform,
          summaryId: summaryItem.id,
          draftId: summaryItem.id,
          silent: true,
        });
      } catch (err) {
        // Stop queuing further calls if API key is invalid or rate-limited
        if (err instanceof Error && /API Key|rate limit|429/i.test(err.message)) {
          throw err;
        }
        // Otherwise continue cleanly to the next unread message
      }
    }

    // Persist processed IDs even if only promotional/automated items were marked seen
    const finalProcessedIds = Array.from(processedSet);
    if (finalProcessedIds.length !== processedIds.length) {
      saveStoredProcessedAgentIds(finalProcessedIds);
    }

    return {
      scannedPlatformCount: scannedPlatforms.length,
      loggedInPlatformCount,
      unreadFound: rawMessages.length,
      newSummariesCreated: newlyCreatedSummaries.length,
      skippedAlreadySeen,
      skippedPromotional,
      bankAlertsFound: scanRes.bankAlerts || [],
      statuses: scanRes.statuses,
    };
  };

  activeAgentScanPromise = run().finally(() => {
    activeAgentScanPromise = null;
  });

  return activeAgentScanPromise;
}

export interface InboxNewMessageAlert {
  id: string;
  threadHash: string;
  platform: AgentPlatform;
  platformLabel: string;
  sender: string;
  senderEmail?: string;
  subject: string;
  preview: string;
  threadKey?: string;
  threadUrl?: string;
  matchedProjectName?: string;
  matchedClientName?: string;
  detectedAt: string;
}

export interface BackgroundInboxCheckResult {
  scannedPlatformCount: number;
  loggedInPlatformCount: number;
  newAlerts: InboxNewMessageAlert[];
  skippedAlreadySeen: number;
  skippedPromotional: number;
  statuses?: Record<AgentPlatform, CadenceInboxHubPlatformStatus>;
}

let activeBackgroundAlertCheckPromise: Promise<BackgroundInboxCheckResult> | null = null;

/**
 * Lightweight background check (~7 min + jitter) across logged-in Gmail, Zoho Mail,
 * Fiverr, and Upwork tabs. Detects new unread non-promotional messages without calling
 * Gemini, plays notification sound, triggers a native desktop pop-up notification, and
 * returns new alerts so Inbox Hub can show a glowing badge and in-app pop-up.
 */
export async function checkInboxesForNewAlerts(params: {
  clients: Client[];
  projects: Project[];
  platforms?: AgentPlatform[];
}): Promise<BackgroundInboxCheckResult> {
  if (activeBackgroundAlertCheckPromise) {
    return activeBackgroundAlertCheckPromise;
  }

  const run = async (): Promise<BackgroundInboxCheckResult> => {
    if (!window.cadenceDesktop?.inboxHubScanAll) {
      return {
        scannedPlatformCount: 0,
        loggedInPlatformCount: 0,
        newAlerts: [],
        skippedAlreadySeen: 0,
        skippedPromotional: 0,
      };
    }

    const requestedPlatforms: AgentPlatform[] =
      params.platforms && params.platforms.length > 0
        ? params.platforms.filter((p) => Boolean(AGENT_PLATFORM_MAP[p]))
        : AGENT_PLATFORM_LIST.map((p) => p.id);

    const scanRes = await window.cadenceDesktop.inboxHubScanAll({
      platforms: requestedPlatforms,
      includeBankAlerts: false,
    });

    if (!scanRes || !scanRes.ok) {
      throw new Error(scanRes?.error || 'Failed to check persistent inbox tabs.');
    }

    const scannedPlatforms = (scanRes.scannedPlatforms || []).filter((p) =>
      Boolean(AGENT_PLATFORM_MAP[p.platform])
    );
    const loggedInPlatformCount = scannedPlatforms.filter((p) => p.loggedIn).length;
    const rawMessages = (scanRes.messages || []).filter((m) =>
      Boolean(AGENT_PLATFORM_MAP[m.platform])
    );

    const processedIds = getStoredProcessedAgentIds();
    const processedSet = new Set(processedIds);
    const newAlerts: InboxNewMessageAlert[] = [];
    let skippedAlreadySeen = 0;
    let skippedPromotional = 0;
    const nowIso = new Date().toISOString();

    for (const msg of rawMessages) {
      const threadHash = buildAgentThreadHash(msg);
      if (processedSet.has(threadHash)) {
        skippedAlreadySeen += 1;
        continue;
      }

      const match = matchMessageToWorkspace(msg, params.clients, params.projects);
      if (isLikelyPromotionalOrAutomated(msg, match)) {
        processedSet.add(threadHash);
        skippedPromotional += 1;
        continue;
      }

      processedSet.add(threadHash);
      const platformMeta = AGENT_PLATFORM_MAP[msg.platform];
      const preview = (msg.preview || msg.bodyText || msg.subject || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 220);

      newAlerts.push({
        id: `alert_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        threadHash,
        platform: msg.platform,
        platformLabel: platformMeta.label,
        sender: (msg.sender || 'New Message').trim(),
        ...(msg.senderEmail ? { senderEmail: msg.senderEmail } : {}),
        subject: (msg.subject || '').trim() || '(New Message)',
        preview,
        ...(msg.threadKey ? { threadKey: msg.threadKey } : {}),
        ...(msg.threadUrl ? { threadUrl: msg.threadUrl } : {}),
        ...(match.project ? { matchedProjectName: match.project.name } : {}),
        ...(match.client ? { matchedClientName: match.client.name } : {}),
        detectedAt: nowIso,
      });
    }

    const finalProcessedIds = Array.from(processedSet);
    if (finalProcessedIds.length !== processedIds.length) {
      saveStoredProcessedAgentIds(finalProcessedIds);
    }

    if (newAlerts.length > 0) {
      playAppNotificationSound();

      // Show up to 2 individual OS notifications + consolidated summary if more arrived at once
      const toNotify = newAlerts.length <= 3 ? newAlerts : newAlerts.slice(0, 2);
      for (const alert of toNotify) {
        const bodyParts = [
          alert.matchedProjectName ? `[${alert.matchedProjectName}]` : '',
          alert.subject && alert.subject !== '(New Message)' ? alert.subject : '',
          alert.preview && alert.preview !== alert.subject ? alert.preview : '',
        ].filter(Boolean);

        void window.cadenceDesktop?.showDesktopNotification?.({
          title: `New message on ${alert.platformLabel} from ${alert.sender}`,
          body: (bodyParts.join(' — ') || 'Open Inbox Hub to read and summarize.').slice(0, 220),
          platform: alert.platform,
          summaryId: alert.id,
          silent: true,
        });
      }

      if (newAlerts.length > 3) {
        const extra = newAlerts.length - 2;
        void window.cadenceDesktop?.showDesktopNotification?.({
          title: `${newAlerts.length} new messages in Inbox Hub`,
          body: `Plus ${extra} more unread messages across your logged-in inboxes.`,
          platform: newAlerts[0].platform,
          summaryId: newAlerts[0].id,
          silent: true,
        });
      }
    }

    return {
      scannedPlatformCount: scannedPlatforms.length,
      loggedInPlatformCount,
      newAlerts,
      skippedAlreadySeen,
      skippedPromotional,
      statuses: scanRes.statuses,
    };
  };

  activeBackgroundAlertCheckPromise = run().finally(() => {
    activeBackgroundAlertCheckPromise = null;
  });

  return activeBackgroundAlertCheckPromise;
}
