import {
  clearGeminiRateLimitCooldown,
  DEFAULT_GEMINI_CACHE_TTL_MS,
  DEFAULT_MODEL_LIST_CACHE_TTL_MS,
  getCachedGeminiResponse,
  getGeminiRateLimitCooldownMessage,
  hashApiCacheKey,
  isModelInteractionsOnly,
  markModelInteractionsOnly,
  recordGeminiRateLimitCooldown,
  runWithInFlightDedup,
  setCachedGeminiResponse,
} from './geminiApiGuard';

export const GEMINI_API_KEY_STORAGE_KEY = 'cadence_gemini_api_key_v1';
export const GEMINI_MODEL_STORAGE_KEY = 'cadence_gemini_model_v1';
export const GEMINI_TRANSCRIBE_MODEL_STORAGE_KEY = 'cadence_gemini_transcribe_model_v1';
export const EMAIL_SIGNATURE_STORAGE_KEY = 'cadence_email_signature_v1';
export const EMAIL_CHAT_MODE_STORAGE_KEY = 'cadence_email_chat_mode_v1';
export const EMAIL_OUTPUT_LANGUAGE_STORAGE_KEY = 'cadence_email_output_language_v1';
export const EMAIL_TARGET_WORDS_STORAGE_KEY = 'cadence_email_target_words_v1';
export const USER_STYLE_PROFILE_STORAGE_KEY = 'userStyleProfile';
export const CLIENT_REPLY_HISTORY_STORAGE_KEY = 'cadence_client_reply_history_v1';
export const AI_MEMORY_UPDATED_EVENT = 'cadence:ai-memory-updated';

export type AiMemorySyncScope = 'core' | 'monthly' | 'ai_history' | 'all';

export interface AiMemoryUpdateDetail {
  scope: AiMemorySyncScope;
  periodKey?: string;
}

export function notifyAiMemoryUpdated(
  scope: AiMemorySyncScope = 'core',
  periodKey?: string
): void {
  try {
    window.dispatchEvent(
      new CustomEvent<AiMemoryUpdateDetail>(AI_MEMORY_UPDATED_EVENT, {
        detail: { scope, ...(periodKey ? { periodKey } : {}) },
      })
    );
  } catch {
    // Ignore non-DOM environment errors
  }
}

export const DEFAULT_EMAIL_SIGNATURE = 'Riyadh';
export const DEFAULT_GEMINI_EMAIL_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_GEMINI_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
export const GEMINI_EMAIL_MODEL = DEFAULT_GEMINI_EMAIL_MODEL;

export const MAX_STYLE_EXAMPLES = 3;
export const MAX_STYLE_RULES = 7;
export const MAX_CLIENT_HISTORY_PER_CLIENT = 2;
export const AUTO_LEARN_EVERY_N_COPIES = 3;

export type EmailReplyIntent =
  | 'agree'
  | 'decline'
  | 'need_info'
  | 'project_update'
  | 'custom'
  | 'rewrite_polish';

export type EmailReplyTone = 'professional_polite' | 'brief_direct';

export type EmailRefineAction = 'shorter' | 'more_polite' | 'fix_grammar';

export type EmailOutputLanguage =
  | 'english'
  | 'french'
  | 'spanish'
  | 'bangla'
  | 'german'
  | 'arabic'
  | 'hindi'
  | 'portuguese'
  | 'italian'
  | 'chinese'
  | 'japanese'
  | 'dutch';

export interface EmailOutputLanguageOption {
  id: EmailOutputLanguage;
  label: string;
  shortLabel: string;
  promptName: string;
  firstPersonRule: string;
}

export interface EmailReplyInsights {
  keyPoints: string[];
  actionNeeded: string[];
  improvements: string[];
  suggestions: string[];
}

export interface EmailIntentOption {
  id: EmailReplyIntent;
  label: string;
  guidance: string;
}

export interface FinalizedEmailExample {
  text: string;
  chatMode: boolean;
  wasEdited: boolean;
  copiedAt: string;
}

export interface UserStyleProfile {
  rules: string[];
  recentExamples: FinalizedEmailExample[];
  totalCopiedCount: number;
  lastLearnedAt: string | null;
  updatedAt?: string;
}

export interface ClientReplyMemoryItem {
  text: string;
  projectName?: string;
  copiedAt: string;
}

export const EMAIL_INTENT_OPTIONS: EmailIntentOption[] = [
  {
    id: 'agree',
    label: 'Agree / Yes',
    guidance:
      'Confirm agreement positively and clearly, align on the requested action or timeline, and outline the immediate next step if relevant.',
  },
  {
    id: 'decline',
    label: 'Disagree / Decline Politely',
    guidance:
      'Politely and constructively decline or push back without sounding abrupt, briefly explain the reason if provided, and offer a helpful alternative or path forward.',
  },
  {
    id: 'need_info',
    label: 'Need More Info',
    guidance:
      'Politely ask for the missing details, files, drawings, or clarifications needed to proceed smoothly, keeping questions concise and easy to answer.',
  },
  {
    id: 'project_update',
    label: 'Project Update / Confirm',
    guidance:
      'Provide a clear, reassuring status confirmation or project update aligned with the client message and any specific notes provided.',
  },
  {
    id: 'custom',
    label: 'Custom',
    guidance:
      'Follow the custom instruction directly and naturally while staying grounded in the client message.',
  },
  {
    id: 'rewrite_polish',
    label: 'Rewrite & Polish',
    guidance:
      'Strictly rewrite and polish the user draft for grammar, clarity, and natural tone—preserving exact meaning, facts, and points without adding unrequested sentences.',
  },
];

export const EMAIL_TONE_OPTIONS: Array<{
  id: EmailReplyTone;
  label: string;
  guidance: string;
}> = [
  {
    id: 'professional_polite',
    label: 'Professional & Polite',
    guidance:
      'Warm, courteous, and reassuring international business English. Clear and well-paced, yet concise with no fluff.',
  },
  {
    id: 'brief_direct',
    label: 'Brief & Direct',
    guidance:
      'Short, crisp, and straight to the point (typically 2 to 4 concise sentences). Polite and positive without filler.',
  },
];

export const EMAIL_REFINE_OPTIONS: Array<{
  id: EmailRefineAction;
  label: string;
  instruction: string;
}> = [
  {
    id: 'shorter',
    label: 'Make Shorter',
    instruction:
      'Make this reply noticeably shorter, tighter, and more concise while preserving every key fact, date, commitment, and the exact original meaning.',
  },
  {
    id: 'more_polite',
    label: 'More Polite',
    instruction:
      'Make this reply warmer, more courteous, and more polite while sounding completely natural and human—without adding robotic clichés or losing any key details.',
  },
  {
    id: 'fix_grammar',
    label: 'Fix Grammar Only',
    instruction:
      'Fix ONLY grammar, spelling, punctuation, and awkward phrasing errors. Keep the original wording, structure, length, and meaning as close to the input as possible.',
  },
];

export const EMAIL_OUTPUT_LANGUAGE_OPTIONS: EmailOutputLanguageOption[] = [
  {
    id: 'english',
    label: 'English',
    shortLabel: 'EN',
    promptName: 'English',
    firstPersonRule: 'Use ONLY "I / me / my / mine" — NEVER "we / us / our / our team".',
  },
  {
    id: 'french',
    label: 'Français (French)',
    shortLabel: 'FR',
    promptName: 'French (Français)',
    firstPersonRule: 'Use ONLY first-person singular ("je / j\' / me / moi / mon / ma / mes") — NEVER "nous / notre / nos".',
  },
  {
    id: 'spanish',
    label: 'Español (Spanish)',
    shortLabel: 'ES',
    promptName: 'Spanish (Español)',
    firstPersonRule: 'Use ONLY first-person singular ("yo / me / mi / mis") — NEVER "nosotros / nos / nuestro".',
  },
  {
    id: 'bangla',
    label: 'বাংলা (Bangla)',
    shortLabel: 'BN',
    promptName: 'Bangla / Bengali (বাংলা)',
    firstPersonRule: 'Use ONLY first-person singular ("আমি / আমাকে / আমার") — NEVER "আমরা / আমাদের".',
  },
  {
    id: 'german',
    label: 'Deutsch (German)',
    shortLabel: 'DE',
    promptName: 'German (Deutsch)',
    firstPersonRule: 'Use ONLY first-person singular ("ich / mich / mir / mein") — NEVER "wir / uns / unser".',
  },
  {
    id: 'arabic',
    label: 'العربية (Arabic)',
    shortLabel: 'AR',
    promptName: 'Arabic (العربية)',
    firstPersonRule: 'Use ONLY first-person singular ("أنا / لي / ـي") — NEVER "نحن / لنا / ـنا".',
  },
  {
    id: 'hindi',
    label: 'हिन्दी (Hindi)',
    shortLabel: 'HI',
    promptName: 'Hindi (हिन्दी)',
    firstPersonRule: 'Use ONLY first-person singular ("मैं / मुझे / मेरा / मेरी") — NEVER "हम / हमें / हमारा".',
  },
  {
    id: 'portuguese',
    label: 'Português (Portuguese)',
    shortLabel: 'PT',
    promptName: 'Portuguese (Português)',
    firstPersonRule: 'Use ONLY first-person singular ("eu / me / meu / minha") — NEVER "nós / nosso / nossa".',
  },
  {
    id: 'italian',
    label: 'Italiano (Italian)',
    shortLabel: 'IT',
    promptName: 'Italian (Italiano)',
    firstPersonRule: 'Use ONLY first-person singular ("io / mi / mio / mia") — NEVER "noi / ci / nostro".',
  },
  {
    id: 'chinese',
    label: '中文 (Chinese)',
    shortLabel: 'ZH',
    promptName: 'Simplified Chinese (简体中文)',
    firstPersonRule: 'Use ONLY first-person singular ("我 / 我的") — NEVER "我们 / 我们的".',
  },
  {
    id: 'japanese',
    label: '日本語 (Japanese)',
    shortLabel: 'JA',
    promptName: 'Japanese (日本語)',
    firstPersonRule: 'Use ONLY first-person singular ("私 / 私の") in polite business register (です/ます) — NEVER "私たち / 我々".',
  },
  {
    id: 'dutch',
    label: 'Nederlands (Dutch)',
    shortLabel: 'NL',
    promptName: 'Dutch (Nederlands)',
    firstPersonRule: 'Use ONLY first-person singular ("ik / mij / mijn") — NEVER "wij / we / ons / onze".',
  },
];

export function getEmailOutputLanguageMeta(
  lang?: EmailOutputLanguage | string | null
): EmailOutputLanguageOption {
  return (
    EMAIL_OUTPUT_LANGUAGE_OPTIONS.find((item) => item.id === lang) ||
    EMAIL_OUTPUT_LANGUAGE_OPTIONS[0]
  );
}

export function getStoredGeminiApiKey(): string {
  try {
    return (window.localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export const APP_PREFERENCES_UPDATED_AT_STORAGE_KEY = 'cadence_app_preferences_updated_at_v1';

export function getStoredAppPreferencesUpdatedAt(): string {
  try {
    return (window.localStorage.getItem(APP_PREFERENCES_UPDATED_AT_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function markAppPreferencesUpdated(iso?: string): void {
  try {
    window.localStorage.setItem(
      APP_PREFERENCES_UPDATED_AT_STORAGE_KEY,
      iso || new Date().toISOString()
    );
  } catch {
    // Ignore storage errors
  }
}

export function saveStoredGeminiApiKey(apiKey: string): void {
  try {
    const cleaned = apiKey.trim();
    if (cleaned) {
      window.localStorage.setItem(GEMINI_API_KEY_STORAGE_KEY, cleaned);
    } else {
      window.localStorage.removeItem(GEMINI_API_KEY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function cleanGeminiModelName(model: string): string {
  return model
    .trim()
    .replace(/^models\//i, '')
    .slice(0, 100);
}

export function getStoredGeminiModel(): string {
  try {
    const raw = cleanGeminiModelName(window.localStorage.getItem(GEMINI_MODEL_STORAGE_KEY) || '');
    return raw || DEFAULT_GEMINI_EMAIL_MODEL;
  } catch {
    return DEFAULT_GEMINI_EMAIL_MODEL;
  }
}

export function saveStoredGeminiModel(model: string, options?: { silent?: boolean }): void {
  try {
    const prev = getStoredGeminiModel();
    const cleaned = cleanGeminiModelName(model);
    if (cleaned) {
      window.localStorage.setItem(GEMINI_MODEL_STORAGE_KEY, cleaned);
    } else {
      window.localStorage.removeItem(GEMINI_MODEL_STORAGE_KEY);
    }
    if (!options?.silent && getStoredGeminiModel() !== prev) {
      markAppPreferencesUpdated();
      notifyAiMemoryUpdated();
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function getStoredGeminiTranscribeModel(): string {
  try {
    const raw = cleanGeminiModelName(
      window.localStorage.getItem(GEMINI_TRANSCRIBE_MODEL_STORAGE_KEY) || ''
    );
    return raw || DEFAULT_GEMINI_TRANSCRIBE_MODEL;
  } catch {
    return DEFAULT_GEMINI_TRANSCRIBE_MODEL;
  }
}

export function saveStoredGeminiTranscribeModel(
  model: string,
  options?: { silent?: boolean }
): void {
  try {
    const prev = getStoredGeminiTranscribeModel();
    const cleaned = cleanGeminiModelName(model);
    if (cleaned) {
      window.localStorage.setItem(GEMINI_TRANSCRIBE_MODEL_STORAGE_KEY, cleaned);
    } else {
      window.localStorage.removeItem(GEMINI_TRANSCRIBE_MODEL_STORAGE_KEY);
    }
    if (!options?.silent && getStoredGeminiTranscribeModel() !== prev) {
      markAppPreferencesUpdated();
      notifyAiMemoryUpdated();
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function getStoredEmailSignature(): string {
  try {
    const raw = (window.localStorage.getItem(EMAIL_SIGNATURE_STORAGE_KEY) || '').trim();
    return raw || DEFAULT_EMAIL_SIGNATURE;
  } catch {
    return DEFAULT_EMAIL_SIGNATURE;
  }
}

export function saveStoredEmailSignature(
  signature: string,
  options?: { silent?: boolean }
): void {
  try {
    const prev = getStoredEmailSignature();
    const cleaned = signature.trim().slice(0, 80);
    if (cleaned) {
      window.localStorage.setItem(EMAIL_SIGNATURE_STORAGE_KEY, cleaned);
    } else {
      window.localStorage.removeItem(EMAIL_SIGNATURE_STORAGE_KEY);
    }
    if (!options?.silent && getStoredEmailSignature() !== prev) {
      markAppPreferencesUpdated();
      notifyAiMemoryUpdated();
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function getStoredChatMode(): boolean {
  try {
    return window.localStorage.getItem(EMAIL_CHAT_MODE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveStoredChatMode(enabled: boolean, options?: { silent?: boolean }): void {
  try {
    const prev = getStoredChatMode();
    window.localStorage.setItem(EMAIL_CHAT_MODE_STORAGE_KEY, enabled ? 'true' : 'false');
    if (!options?.silent && enabled !== prev) {
      markAppPreferencesUpdated();
      notifyAiMemoryUpdated();
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function getStoredEmailOutputLanguage(): EmailOutputLanguage {
  try {
    const raw = window.localStorage.getItem(EMAIL_OUTPUT_LANGUAGE_STORAGE_KEY);
    if (raw && EMAIL_OUTPUT_LANGUAGE_OPTIONS.some((opt) => opt.id === raw)) {
      return raw as EmailOutputLanguage;
    }
  } catch {
    // Ignore storage errors
  }
  return 'english';
}

export function saveStoredEmailOutputLanguage(lang: EmailOutputLanguage): void {
  try {
    window.localStorage.setItem(EMAIL_OUTPUT_LANGUAGE_STORAGE_KEY, lang);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export const MIN_EMAIL_TARGET_WORDS = 10;
export const MAX_EMAIL_TARGET_WORDS = 1500;
export const EMAIL_WORD_LENGTH_PRESETS: ReadonlyArray<number> = [50, 100, 150, 250, 400];

export function normalizeEmailTargetWords(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.min(MAX_EMAIL_TARGET_WORDS, Math.max(MIN_EMAIL_TARGET_WORDS, Math.round(parsed)));
}

export function getStoredEmailTargetWords(): number | null {
  try {
    const raw = window.localStorage.getItem(EMAIL_TARGET_WORDS_STORAGE_KEY);
    return normalizeEmailTargetWords(raw);
  } catch {
    return null;
  }
}

export function saveStoredEmailTargetWords(words: number | null): void {
  try {
    const normalized = normalizeEmailTargetWords(words);
    if (normalized === null) {
      window.localStorage.removeItem(EMAIL_TARGET_WORDS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(EMAIL_TARGET_WORDS_STORAGE_KEY, String(normalized));
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function buildWordLengthInstruction(targetWordCount?: number | null): string | null {
  const normalized = normalizeEmailTargetWords(targetWordCount);
  if (!normalized) return null;
  return `Target output length: approximately ${normalized} words (aim closely for ${normalized} words, ideally within ±15%). Do not exceed or fall far short of this target — adjust conciseness or phrasing naturally without adding fluff or dropping key facts.`;
}

export function createEmptyUserStyleProfile(): UserStyleProfile {
  return {
    rules: [],
    recentExamples: [],
    totalCopiedCount: 0,
    lastLearnedAt: null,
  };
}

export function sanitizeUserStyleProfile(raw: unknown): UserStyleProfile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const parsed = raw as Partial<UserStyleProfile>;

  const rules = Array.isArray(parsed.rules)
    ? parsed.rules
        .map((item) => (typeof item === 'string' ? item.trim().slice(0, 220) : ''))
        .filter(Boolean)
        .slice(0, MAX_STYLE_RULES)
    : [];

  const recentExamples: FinalizedEmailExample[] = Array.isArray(parsed.recentExamples)
    ? parsed.recentExamples
        .filter(
          (ex): ex is FinalizedEmailExample =>
            Boolean(ex && typeof ex === 'object' && typeof ex.text === 'string' && ex.text.trim())
        )
        .map((ex) => ({
          text: ex.text.trim().slice(0, 2000),
          chatMode: Boolean(ex.chatMode),
          wasEdited: Boolean(ex.wasEdited),
          copiedAt:
            typeof ex.copiedAt === 'string' && ex.copiedAt
              ? ex.copiedAt
              : new Date().toISOString(),
        }))
        .slice(0, MAX_STYLE_EXAMPLES)
    : [];

  const totalCopiedCount =
    typeof parsed.totalCopiedCount === 'number' &&
    Number.isFinite(parsed.totalCopiedCount) &&
    parsed.totalCopiedCount >= 0
      ? Math.floor(parsed.totalCopiedCount)
      : recentExamples.length;

  const lastLearnedAt =
    typeof parsed.lastLearnedAt === 'string' && parsed.lastLearnedAt
      ? parsed.lastLearnedAt
      : null;

  const updatedAt =
    typeof parsed.updatedAt === 'string' && parsed.updatedAt
      ? parsed.updatedAt
      : lastLearnedAt || recentExamples[0]?.copiedAt || undefined;

  return {
    rules,
    recentExamples,
    totalCopiedCount,
    lastLearnedAt,
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export function getStoredUserStyleProfile(): UserStyleProfile {
  try {
    const raw = window.localStorage.getItem(USER_STYLE_PROFILE_STORAGE_KEY);
    if (!raw) return createEmptyUserStyleProfile();
    const parsed = JSON.parse(raw) as unknown;
    return sanitizeUserStyleProfile(parsed) || createEmptyUserStyleProfile();
  } catch {
    return createEmptyUserStyleProfile();
  }
}

export function saveStoredUserStyleProfile(
  profile: UserStyleProfile,
  options?: { silent?: boolean }
): UserStyleProfile {
  const nowIso = new Date().toISOString();
  const sanitized: UserStyleProfile = {
    rules: profile.rules
      .map((r) => r.trim().slice(0, 220))
      .filter(Boolean)
      .slice(0, MAX_STYLE_RULES),
    recentExamples: profile.recentExamples
      .filter((ex) => ex.text.trim().length > 0)
      .map((ex) => ({
        text: ex.text.trim().slice(0, 2000),
        chatMode: Boolean(ex.chatMode),
        wasEdited: Boolean(ex.wasEdited),
        copiedAt: ex.copiedAt || nowIso,
      }))
      .slice(0, MAX_STYLE_EXAMPLES),
    totalCopiedCount: Math.max(0, Math.floor(profile.totalCopiedCount || 0)),
    lastLearnedAt: profile.lastLearnedAt || null,
    updatedAt: options?.silent && profile.updatedAt ? profile.updatedAt : nowIso,
  };

  try {
    window.localStorage.setItem(USER_STYLE_PROFILE_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota / privacy mode errors
  }

  if (!options?.silent) {
    notifyAiMemoryUpdated();
  }

  return sanitized;
}

export function resetStoredUserStyleProfile(): UserStyleProfile {
  const cleared: UserStyleProfile = {
    ...createEmptyUserStyleProfile(),
    updatedAt: new Date().toISOString(),
  };
  try {
    window.localStorage.setItem(USER_STYLE_PROFILE_STORAGE_KEY, JSON.stringify(cleared));
  } catch {
    // Ignore storage errors
  }
  notifyAiMemoryUpdated();
  return cleared;
}

/**
 * Records a finalized reply on "Copy to Clipboard".
 * Always stores the latest finalized example (up to 3) and increments totalCopiedCount.
 * Returns { profile, shouldAutoLearn } where shouldAutoLearn is true every 3rd copied reply.
 */
export function recordFinalizedReplyForStyle(params: {
  text: string;
  chatMode: boolean;
  wasEdited: boolean;
}): { profile: UserStyleProfile; shouldAutoLearn: boolean } {
  const cleaned = params.text.trim();
  const current = getStoredUserStyleProfile();
  if (!cleaned) {
    return { profile: current, shouldAutoLearn: false };
  }

  const nextCopiedCount = current.totalCopiedCount + 1;
  const normalizedIncoming = cleaned.replace(/\s+/g, ' ').trim();
  const dedupedExisting = current.recentExamples.filter(
    (ex) => ex.text.replace(/\s+/g, ' ').trim() !== normalizedIncoming
  );

  const nextExamples: FinalizedEmailExample[] = [
    {
      text: cleaned.slice(0, 2000),
      chatMode: params.chatMode,
      wasEdited: params.wasEdited,
      copiedAt: new Date().toISOString(),
    },
    ...dedupedExisting,
  ].slice(0, MAX_STYLE_EXAMPLES);

  const updated = saveStoredUserStyleProfile({
    ...current,
    recentExamples: nextExamples,
    totalCopiedCount: nextCopiedCount,
  });

  // Keep recording examples locally without silently burning RPD every N copies.
  // Users can trigger "Learn Style" manually whenever they want to refresh rules.
  return { profile: updated, shouldAutoLearn: false };
}

export function sanitizeClientReplyHistory(
  raw: unknown
): Record<string, ClientReplyMemoryItem[]> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const parsed = raw as Record<string, unknown>;
  const result: Record<string, ClientReplyMemoryItem[]> = {};

  for (const [clientId, items] of Object.entries(parsed)) {
    const cleanClientId = clientId.trim();
    if (!cleanClientId || !Array.isArray(items)) continue;
    const valid = items
      .filter(
        (item): item is ClientReplyMemoryItem =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof (item as ClientReplyMemoryItem).text === 'string' &&
              (item as ClientReplyMemoryItem).text.trim()
          )
      )
      .map((item) => ({
        text: item.text.trim().slice(0, 1500),
        projectName:
          typeof item.projectName === 'string' && item.projectName.trim()
            ? item.projectName.trim().slice(0, 120)
            : undefined,
        copiedAt:
          typeof item.copiedAt === 'string' && item.copiedAt
            ? item.copiedAt
            : new Date().toISOString(),
      }))
      .sort((a, b) => b.copiedAt.localeCompare(a.copiedAt))
      .slice(0, MAX_CLIENT_HISTORY_PER_CLIENT);

    if (valid.length > 0) {
      result[cleanClientId] = valid;
    }
  }

  return result;
}

export function getAllClientReplyHistory(): Record<string, ClientReplyMemoryItem[]> {
  try {
    const raw = window.localStorage.getItem(CLIENT_REPLY_HISTORY_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return sanitizeClientReplyHistory(parsed) || {};
  } catch {
    return {};
  }
}

export function saveAllClientReplyHistory(
  history: Record<string, ClientReplyMemoryItem[]>,
  options?: { silent?: boolean }
): Record<string, ClientReplyMemoryItem[]> {
  const sanitized = sanitizeClientReplyHistory(history) || {};
  try {
    window.localStorage.setItem(CLIENT_REPLY_HISTORY_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota / privacy mode errors
  }

  if (!options?.silent) {
    notifyAiMemoryUpdated();
  }

  return sanitized;
}

export function getClientRecentReplies(clientId?: string): ClientReplyMemoryItem[] {
  const key = (clientId || '').trim();
  if (!key) return [];
  const all = getAllClientReplyHistory();
  return all[key] || [];
}

export function recordClientCopiedReply(params: {
  clientId?: string;
  projectName?: string;
  text: string;
}): ClientReplyMemoryItem[] {
  const key = (params.clientId || '').trim();
  const cleaned = params.text.trim();
  if (!key || !cleaned) return [];

  const all = getAllClientReplyHistory();
  const existing = all[key] || [];
  const normalizedIncoming = cleaned.replace(/\s+/g, ' ').trim();
  const deduped = existing.filter(
    (item) => item.text.replace(/\s+/g, ' ').trim() !== normalizedIncoming
  );

  const updatedList: ClientReplyMemoryItem[] = [
    {
      text: cleaned.slice(0, 1500),
      projectName: params.projectName?.trim() || undefined,
      copiedAt: new Date().toISOString(),
    },
    ...deduped,
  ].slice(0, MAX_CLIENT_HISTORY_PER_CLIENT);

  all[key] = updatedList;
  saveAllClientReplyHistory(all);

  return updatedList;
}

export interface GeminiModelInfo {
  id: string;
  displayName: string;
}

interface GeminiListModelsResponse {
  models?: Array<{
    name?: string;
    displayName?: string;
    supportedGenerationMethods?: string[];
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

const EXCLUDED_MODEL_KEYWORDS = [
  'embedding',
  'imagen',
  'veo',
  'lyria',
  'aqa',
  'tts',
  'transcribe',
  'live',
  'image',
  'audio',
  'omni',
  'genie',
  'decision',
  'robotics',
  'computer-use',
];

const EXCLUDED_TRANSCRIBE_KEYWORDS = [
  'embedding',
  'imagen',
  'veo',
  'lyria',
  'aqa',
  'tts',
  'live',
  'image',
  'omni',
  'genie',
  'decision',
  'robotics',
  'computer-use',
];

async function fetchRawGeminiModels(
  overrideApiKey?: string,
  options?: { forceRefresh?: boolean }
): Promise<Array<{ name?: string; displayName?: string; supportedGenerationMethods?: string[] }>> {
  const apiKey = (overrideApiKey ?? getStoredGeminiApiKey()).trim();
  if (!apiKey) {
    throw new GeminiEmailError(
      'Enter your Google AI Studio API Key first to load available models.',
      'MISSING_API_KEY'
    );
  }

  const keyHash = hashApiCacheKey(apiKey);
  const cacheKey = `models:${keyHash}`;
  const forceRefresh = Boolean(options?.forceRefresh);

  if (!forceRefresh) {
    const cached = getCachedGeminiResponse<
      Array<{ name?: string; displayName?: string; supportedGenerationMethods?: string[] }>
    >(cacheKey);
    if (cached && Array.isArray(cached)) {
      return cached;
    }
  } else {
    clearGeminiRateLimitCooldown();
  }

  const cooldownMsg = getGeminiRateLimitCooldownMessage();
  if (cooldownMsg) {
    throw new GeminiEmailError(cooldownMsg, 'RATE_LIMIT');
  }

  return runWithInFlightDedup(cacheKey, async () => {
    let response: Response;
    try {
      response = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100',
        {
          method: 'GET',
          headers: {
            'x-goog-api-key': apiKey,
          },
        }
      );
    } catch {
      throw new GeminiEmailError(
        'Could not reach Google Gemini API. Check your internet connection and try again.',
        'NETWORK'
      );
    }

    let data: GeminiListModelsResponse | null = null;
    try {
      data = (await response.json()) as GeminiListModelsResponse;
    } catch {
      data = null;
    }

    if (!response.ok) {
      const upstreamMessage = data?.error?.message || '';
      const upstreamStatus = data?.error?.status || '';
      const lowerMessage = upstreamMessage.toLowerCase();
      if (
        response.status === 401 ||
        response.status === 403 ||
        upstreamStatus === 'PERMISSION_DENIED' ||
        upstreamStatus === 'UNAUTHENTICATED' ||
        upstreamStatus === 'API_KEY_INVALID' ||
        lowerMessage.includes('api key') ||
        lowerMessage.includes('api_key')
      ) {
        throw new GeminiEmailError(
          'Your Google AI Studio API Key was rejected. Please double-check it.',
          'INVALID_KEY'
        );
      }
      if (response.status === 429 || upstreamStatus === 'RESOURCE_EXHAUSTED') {
        throw new GeminiEmailError(
          recordGeminiRateLimitCooldown(upstreamMessage),
          'RATE_LIMIT'
        );
      }
      throw new GeminiEmailError(
        upstreamMessage || `Could not load models (HTTP ${response.status}).`,
        'API_ERROR'
      );
    }

    const list = Array.isArray(data?.models) ? data.models : [];
    setCachedGeminiResponse(cacheKey, list, DEFAULT_MODEL_LIST_CACHE_TTL_MS);
    return list;
  });
}

export async function fetchAvailableGeminiModels(
  overrideApiKey?: string,
  options?: { forceRefresh?: boolean }
): Promise<GeminiModelInfo[]> {
  const rawModels = await fetchRawGeminiModels(overrideApiKey, options);
  const seen = new Set<string>();
  const filtered: GeminiModelInfo[] = [];

  for (const item of rawModels) {
    const id = cleanGeminiModelName(item.name || '');
    if (!id || seen.has(id)) continue;
    const lowerId = id.toLowerCase();
    if (!lowerId.startsWith('gemini-')) continue;
    if (EXCLUDED_MODEL_KEYWORDS.some((kw) => lowerId.includes(kw))) continue;

    const methods = item.supportedGenerationMethods;
    if (
      Array.isArray(methods) &&
      methods.length > 0 &&
      !methods.includes('generateContent') &&
      !methods.includes('createInteraction')
    ) {
      continue;
    }

    seen.add(id);
    filtered.push({
      id,
      displayName: (item.displayName || id).trim(),
    });
  }

  // Sort newest / highest version models first so latest updates appear at the top
  filtered.sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));

  return filtered;
}

export async function fetchAvailableGeminiTranscribeModels(
  overrideApiKey?: string,
  options?: { forceRefresh?: boolean }
): Promise<GeminiModelInfo[]> {
  const rawModels = await fetchRawGeminiModels(overrideApiKey, options);
  const seen = new Set<string>();
  const filtered: GeminiModelInfo[] = [];

  for (const item of rawModels) {
    const id = cleanGeminiModelName(item.name || '');
    if (!id || seen.has(id)) continue;
    const lowerId = id.toLowerCase();
    if (!lowerId.startsWith('gemini-')) continue;
    if (EXCLUDED_TRANSCRIBE_KEYWORDS.some((kw) => lowerId.includes(kw))) continue;

    const methods = item.supportedGenerationMethods;
    if (
      Array.isArray(methods) &&
      methods.length > 0 &&
      !methods.includes('generateContent') &&
      !methods.includes('createInteraction')
    ) {
      continue;
    }

    seen.add(id);
    filtered.push({
      id,
      displayName: (item.displayName || id).trim(),
    });
  }

  // Dedicated transcribe models first (newest at top), then multimodal Gemini models (newest at top)
  filtered.sort((a, b) => {
    const aTranscribe = a.id.toLowerCase().includes('transcribe') ? 1 : 0;
    const bTranscribe = b.id.toLowerCase().includes('transcribe') ? 1 : 0;
    if (aTranscribe !== bTranscribe) return bTranscribe - aTranscribe;
    return b.id.localeCompare(a.id, undefined, { numeric: true });
  });

  return filtered;
}

export class GeminiEmailError extends Error {
  code: 'MISSING_API_KEY' | 'INVALID_KEY' | 'RATE_LIMIT' | 'NETWORK' | 'API_ERROR';

  constructor(
    message: string,
    code: 'MISSING_API_KEY' | 'INVALID_KEY' | 'RATE_LIMIT' | 'NETWORK' | 'API_ERROR'
  ) {
    super(message);
    this.name = 'GeminiEmailError';
    this.code = code;
  }
}

export interface GenerateEmailReplyParams {
  clientMessage: string;
  intent: EmailReplyIntent;
  customInstruction?: string;
  tone: EmailReplyTone;
  chatMode?: boolean;
  outputLanguage?: EmailOutputLanguage;
  targetWordCount?: number | null;
  clientId?: string;
  clientName?: string;
  clientContextNote?: string;
  projectName?: string;
  projectDeadline?: string;
  signature?: string;
  variationHint?: boolean;
  styleProfile?: UserStyleProfile;
  clientRecentReplies?: ClientReplyMemoryItem[];
}

export interface RefineEmailReplyParams {
  currentReply: string;
  action: EmailRefineAction;
  tone: EmailReplyTone;
  chatMode?: boolean;
  outputLanguage?: EmailOutputLanguage;
  targetWordCount?: number | null;
  signature?: string;
  clientMessage?: string;
  styleProfile?: UserStyleProfile;
}

export interface ConvertEmailReplyLanguageParams {
  currentReply: string;
  targetLanguage: EmailOutputLanguage;
  tone: EmailReplyTone;
  chatMode?: boolean;
  targetWordCount?: number | null;
  signature?: string;
  clientMessage?: string;
  styleProfile?: UserStyleProfile;
}

export interface ApplyEmailImprovementsParams {
  currentReply: string;
  improvements: string[];
  tone: EmailReplyTone;
  intent?: EmailReplyIntent;
  chatMode?: boolean;
  outputLanguage?: EmailOutputLanguage;
  targetWordCount?: number | null;
  signature?: string;
  clientMessage?: string;
  styleProfile?: UserStyleProfile;
}

export interface AnalyzeEmailReplyInsightsParams {
  clientMessage: string;
  customInstruction?: string;
  generatedReply?: string;
  intent?: EmailReplyIntent;
  projectName?: string;
  clientName?: string;
}

interface GeminiInteractionContentPart {
  type?: string;
  text?: string;
}

interface GeminiInteractionStep {
  type?: string;
  content?: GeminiInteractionContentPart[];
}

interface GeminiInteractionResponse {
  id?: string;
  status?: string;
  output_text?: string | null;
  steps?: GeminiInteractionStep[];
  outputs?: GeminiInteractionContentPart[];
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

function extractInteractionText(data: GeminiInteractionResponse | null): string {
  if (!data) return '';

  if (Array.isArray(data.steps) && data.steps.length > 0) {
    const modelChunks: string[] = [];
    for (const step of data.steps) {
      if (step.type === 'model_output' && Array.isArray(step.content)) {
        for (const part of step.content) {
          if (part.type === 'text' && typeof part.text === 'string') {
            modelChunks.push(part.text);
          }
        }
      }
    }
    const combined = modelChunks.join('').trim();
    if (combined) return combined;
  }

  if (Array.isArray(data.outputs) && data.outputs.length > 0) {
    const outputChunks = data.outputs
      .filter((part) => (part.type === 'text' || !part.type) && typeof part.text === 'string')
      .map((part) => part.text as string);
    const combined = outputChunks.join('').trim();
    if (combined) return combined;
  }

  if (typeof data.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim();
  }

  return '';
}

export interface GeminiInlineImage {
  mimeType: string;
  data: string;
}

async function callGeminiInteraction(params: {
  systemInstruction: string;
  input: string;
  images?: GeminiInlineImage[];
  model?: string;
  bypassCache?: boolean;
  cacheTtlMs?: number;
  responseFormat?: {
    type: 'text';
    mime_type: 'application/json';
    schema?: Record<string, unknown>;
  };
}): Promise<string> {
  const apiKey = getStoredGeminiApiKey();
  if (!apiKey) {
    throw new GeminiEmailError(
      'Add your Google AI Studio API Key in Settings & Backup to generate replies.',
      'MISSING_API_KEY'
    );
  }

  const activeModel = cleanGeminiModelName(params.model || '') || getStoredGeminiModel();
  const validImages = (params.images || []).filter(
    (img) => img && typeof img.data === 'string' && img.data.length > 0 && img.mimeType
  );
  const imageSignature = validImages
    .map((img) => `${img.mimeType}:${hashApiCacheKey(img.data)}`)
    .join('|');
  const cacheKey = `ix:${hashApiCacheKey(
    [
      activeModel,
      params.systemInstruction,
      params.input,
      imageSignature,
      params.responseFormat ? JSON.stringify(params.responseFormat) : '',
    ].join('\x1e')
  )}`;

  if (!params.bypassCache) {
    const cached = getCachedGeminiResponse<string>(cacheKey);
    if (typeof cached === 'string' && cached.trim()) {
      return cached;
    }
  }

  const cooldownMsg = getGeminiRateLimitCooldownMessage();
  if (cooldownMsg) {
    throw new GeminiEmailError(cooldownMsg, 'RATE_LIMIT');
  }

  const execute = async (): Promise<string> => {
    const endpoint = 'https://generativelanguage.googleapis.com/v1beta/interactions';
    const interactionInput =
      validImages.length > 0
        ? [
            ...validImages.map((img) => ({
              type: 'image',
              mime_type: img.mimeType,
              data: img.data,
            })),
            { type: 'text', text: params.input },
          ]
        : params.input;

    const requestBody: Record<string, unknown> = {
      model: activeModel,
      system_instruction: params.systemInstruction,
      input: interactionInput,
      store: false,
    };
    if (params.responseFormat) {
      requestBody.response_format = params.responseFormat;
    }

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(requestBody),
      });
    } catch {
      throw new GeminiEmailError(
        'Could not reach Google Gemini API. Check your internet connection and try again.',
        'NETWORK'
      );
    }

    let data: GeminiInteractionResponse | null = null;
    try {
      data = (await response.json()) as GeminiInteractionResponse;
    } catch {
      data = null;
    }

    if (response.ok) {
      const text = extractInteractionText(data);
      if (!text) {
        throw new GeminiEmailError(
          'Gemini returned an empty response. Try refining your message or instructions.',
          'API_ERROR'
        );
      }
      setCachedGeminiResponse(cacheKey, text, params.cacheTtlMs ?? DEFAULT_GEMINI_CACHE_TTL_MS);
      return text;
    }

    const upstreamMessage = data?.error?.message || '';
    const upstreamStatus = data?.error?.status || '';
    const lowerMessage = upstreamMessage.toLowerCase();

    const isKeyError =
      response.status === 401 ||
      response.status === 403 ||
      upstreamStatus === 'PERMISSION_DENIED' ||
      upstreamStatus === 'UNAUTHENTICATED' ||
      upstreamStatus === 'API_KEY_INVALID' ||
      lowerMessage.includes('api key') ||
      lowerMessage.includes('api_key');

    if (isKeyError) {
      throw new GeminiEmailError(
        'Your Google AI Studio API Key was rejected. Please double-check it in Settings & Backup.',
        'INVALID_KEY'
      );
    }

    if (response.status === 429 || upstreamStatus === 'RESOURCE_EXHAUSTED') {
      throw new GeminiEmailError(
        recordGeminiRateLimitCooldown(upstreamMessage),
        'RATE_LIMIT'
      );
    }

    throw new GeminiEmailError(
      upstreamMessage || `Gemini API request failed (HTTP ${response.status}).`,
      'API_ERROR'
    );
  };

  if (params.bypassCache) {
    return execute();
  }
  return runWithInFlightDedup(cacheKey, execute);
}

function buildLearnedStyleBlock(styleProfile?: UserStyleProfile): string {
  if (!styleProfile) return '';
  const blocks: string[] = [];

  if (styleProfile.rules.length > 0) {
    blocks.push(
      [
        'PERSONAL WRITING STYLE RULES (LEARNED FROM USER — FOLLOW CLOSELY):',
        ...styleProfile.rules.map((rule, idx) => `${idx + 1}. ${rule}`),
      ].join('\n')
    );
  }

  if (styleProfile.recentExamples.length > 0) {
    const formattedExamples = styleProfile.recentExamples
      .slice(0, MAX_STYLE_EXAMPLES)
      .map((ex, idx) => {
        const snippet = ex.text.trim().slice(0, 650);
        return `Example ${idx + 1}${ex.wasEdited ? ' (User-edited)' : ''}:\n"""\n${snippet}\n"""`;
      })
      .join('\n\n');

    blocks.push(
      [
        'RECENT FINALIZED REPLIES BY THIS USER (MATCH THIS EXACT PERSONAL VOICE & CADENCE):',
        formattedExamples,
      ].join('\n')
    );
  }

  return blocks.join('\n\n');
}

function buildSystemInstruction(params: {
  signature: string;
  tone: EmailReplyTone;
  chatMode: boolean;
  intent?: EmailReplyIntent;
  outputLanguage?: EmailOutputLanguage;
  styleProfile?: UserStyleProfile;
}): string {
  const toneMeta =
    EMAIL_TONE_OPTIONS.find((item) => item.id === params.tone) || EMAIL_TONE_OPTIONS[0];
  const langMeta = getEmailOutputLanguageMeta(params.outputLanguage);
  const isRewritePolish = params.intent === 'rewrite_polish';

  const formattingLines = params.chatMode
    ? [
        'CHAT MODE (CRITICAL — NO GREETING, NO SIGN-OFF):',
        '- Output ONLY the direct message body ready to paste into Fiverr, Upwork, Microsoft Teams, or Slack chat.',
        '- Do NOT include ANY greeting line (no "Hi [Name],", "Hello,", "Hey,", "Bonjour,", "Hola,", or "Dear...").',
        `- Do NOT include ANY closing or sign-off (no "Best regards,", "Thanks,", "Cordialement,", "Saludos,", or "${params.signature}").`,
        '- Jump straight into the reply naturally in clean, conversational sentences.',
      ]
    : [
        '- Output ONLY the ready-to-send email body (no Subject line unless explicitly requested, no markdown code fences, and no introductory notes).',
        isRewritePolish
          ? `- Keep a natural greeting in ${langMeta.promptName} only if the user's draft already includes one or calls for one, and address a recipient name only if written in the user's draft (never assume or insert an external client name).`
          : `- Start with an appropriate natural greeting in ${langMeta.promptName} using the client name if clear from the email or context.`,
        isRewritePolish
          ? `- Keep a clean sign-off in ${langMeta.promptName} (signed as "${params.signature}" only if a sign-off belongs in the draft).`
          : `- End cleanly with a natural sign-off in ${langMeta.promptName} signed as "${params.signature}".`,
      ];

  const lines = [
    isRewritePolish
      ? `You are "${params.signature}", an independent solo BIM & Engineering specialist/consultant rewriting and polishing your own ${params.chatMode ? 'chat message' : 'email or message'} strictly as written.`
      : `You are "${params.signature}", an independent solo BIM & Engineering specialist/consultant writing a personal ${params.chatMode ? 'chat message' : 'email reply'} directly to a client.`,
    `Tone style: ${toneMeta.label} — ${toneMeta.guidance}`,
    'MULTILINGUAL INPUT & OUTPUT LANGUAGE RULE (CRITICAL):',
    '- The incoming client message AND the user\'s additional instructions / rough draft may be written in ANY language (including Bangla/Bengali, Banglish/romanized Bangla, English, French, Spanish, Arabic, Hindi, or mixed languages).',
    '- Understand instructions in any language accurately, preserving every detail, date, number, and nuance.',
    `- Write the ENTIRE final reply strictly and naturally in ${langMeta.promptName}, regardless of what language the instructions or incoming message used.`,
    'STRICT FIRST-PERSON SINGULAR RULE (CRITICAL):',
    '- You are ONE solo individual writing personally. NEVER use plural pronouns or agency phrasing.',
    `- ${langMeta.firstPersonRule}`,
    'Writing guidelines:',
    isRewritePolish
      ? '- Rewrite and polish strictly what the user wrote according to their instructions — do NOT target any pre-selected client or workspace project unless explicitly named inside the user\'s own text.'
      : '- Sound natural, human, polite, and confident—like an experienced solo freelancer/consultant replying directly to a client.',
    isRewritePolish
      ? '- Preserve the user\'s exact meaning, facts, dates, numbers, and recipient (if any) without inventing unrequested client references.'
      : '- Align directly with the pasted client message and the requested intent, instruction, or rough draft.',
    '- If the user supplies a rough reply draft (in any language), rewrite, translate if needed, and polish it cleanly in the target output language—preserving every exact point, date, and detail while keeping strict first-person singular phrasing.',
    '- Do NOT use robotic filler clichés (such as "I hope this email finds you well", "Thank you for reaching out", or "Please do not hesitate to contact me").',
    '- Avoid unnecessary technical jargon unless the client message specifically calls for it.',
    '- Never invent deliverables, dates, model details, or commitments that were not stated in the client message, instructions, or rough draft.',
    ...formattingLines,
  ];

  const learnedBlock = buildLearnedStyleBlock(params.styleProfile);
  if (learnedBlock) {
    lines.push('', learnedBlock);
  }

  return lines.join('\n');
}

function buildUserPrompt(params: GenerateEmailReplyParams): string {
  const intentMeta =
    EMAIL_INTENT_OPTIONS.find((item) => item.id === params.intent) || EMAIL_INTENT_OPTIONS[0];
  const trimmedClientMessage = (params.clientMessage || '').trim();
  const trimmedCustom = (params.customInstruction || '').trim();

  const sections: string[] = [];

  const isRewritePolish = params.intent === 'rewrite_polish';

  if (!isRewritePolish && (params.clientName || params.projectName || params.clientContextNote?.trim())) {
    const contextParts: string[] = [];
    if (params.clientName) contextParts.push(`Client: ${params.clientName}`);
    if (params.projectName) contextParts.push(`Project: ${params.projectName}`);
    if (params.projectDeadline) contextParts.push(`Project Deadline: ${params.projectDeadline}`);
    if (params.clientContextNote?.trim()) {
      contextParts.push(`Client Context Note: ${params.clientContextNote.trim().slice(0, 1200)}`);
    }
    sections.push(`Workspace Context:\n${contextParts.join('\n')}`);
  }

  if (!isRewritePolish && params.clientRecentReplies && params.clientRecentReplies.length > 0) {
    const recentBlock = params.clientRecentReplies
      .slice(0, MAX_CLIENT_HISTORY_PER_CLIENT)
      .map((item, idx) => {
        const meta = item.projectName ? ` (${item.projectName})` : '';
        return `Previous Reply ${idx + 1}${meta}:\n"""\n${item.text.trim().slice(0, 650)}\n"""`;
      })
      .join('\n\n');

    sections.push(
      [
        'Recent Replies Sent to This Same Client (For Tone & Project Continuity — Do Not Repeat Verbatim):',
        recentBlock,
      ].join('\n')
    );
  }

  const langMeta = getEmailOutputLanguageMeta(params.outputLanguage);

  const wordLengthRule = buildWordLengthInstruction(params.targetWordCount);

  if (isRewritePolish) {
    sections.push(
      [
        'Mode: STRICT REWRITE & POLISH ONLY (STANDALONE — DO NOT TARGET ANY SELECTED CLIENT)',
        'Instructions:',
        '- The user draft may be written in ANY language (e.g., Bangla, Banglish, English, French, Spanish, etc.).',
        `- Rewrite, translate if needed, and polish the user draft strictly in ${langMeta.promptName} for grammar, clarity, flow, and tone.`,
        '- Do NOT target, mention, or address any pre-selected workspace client or project unless the user explicitly mentions them in the draft below.',
        '- Preserve the user\'s EXACT meaning, facts, dates, numbers, and points, following any instructions written inside the draft.',
        '- Do NOT add new unrequested sentences, filler remarks, invented updates, or extra questions.',
        ...(wordLengthRule ? [`- ${wordLengthRule}`] : []),
        `- ${langMeta.firstPersonRule}`,
        params.chatMode
          ? '- Chat Mode is ON: omit any greeting and omit any sign-off.'
          : '- Keep a clean, natural greeting (if appropriate) and sign-off without adding extra fluff.',
      ].join('\n')
    );

    if (trimmedClientMessage) {
      sections.push(
        `Optional Incoming Client Message (Reference Context Only — Do Not Add Extra Unrequested Replies Beyond the User Draft):\n"""\n${trimmedClientMessage}\n"""`
      );
    }

    sections.push(`User Draft to Rewrite & Polish:\n"""\n${trimmedCustom}\n"""`);

    if (params.variationHint) {
      sections.push(
        `Provide a fresh, natural phrasing variation in ${langMeta.promptName} while strictly preserving every exact point and adding zero unrequested sentences.`
      );
    }

    sections.push(
      params.chatMode
        ? `Output ONLY the rewritten and polished message in ${langMeta.promptName} (NO greeting, NO sign-off).`
        : `Output ONLY the rewritten and polished email in ${langMeta.promptName}.`
    );

    return sections.join('\n\n');
  }

  sections.push(`Selected Intent: ${intentMeta.label}\nIntent Guidance: ${intentMeta.guidance}`);
  sections.push(`Required Output Language: ${langMeta.promptName}`);
  if (wordLengthRule) {
    sections.push(wordLengthRule);
  }

  if (trimmedCustom) {
    sections.push(
      [
        'Custom Instruction or Rough Reply Draft (may be in any language, e.g., Bangla, Banglish, English):',
        `"""\n${trimmedCustom}\n"""`,
        `Handling note: Understand the text above accurately regardless of its input language. If it is a rough draft, adapt and polish it into natural ${langMeta.promptName} aligned with the client message and tone while preserving all exact points and details. If it is an instruction, follow it directly in ${langMeta.promptName}. ${langMeta.firstPersonRule}`,
      ].join('\n')
    );
  }

  if (trimmedClientMessage) {
    sections.push(`Incoming Client Email / Message:\n"""\n${trimmedClientMessage}\n"""`);
  }

  if (params.variationHint) {
    sections.push(
      `Please craft a fresh, natural phrasing variation in ${langMeta.promptName} while keeping the exact same intent, points, strict first-person singular voice, and brevity.`
    );
  }

  sections.push(
    params.chatMode
      ? `Write the polished chat reply in ${langMeta.promptName} now (NO greeting and NO sign-off).`
      : `Write the polished email reply in ${langMeta.promptName} now.`
  );

  return sections.join('\n\n');
}

export async function generateEmailReply(params: GenerateEmailReplyParams): Promise<string> {
  const signature =
    (params.signature || getStoredEmailSignature()).trim() || DEFAULT_EMAIL_SIGNATURE;
  const chatMode = Boolean(params.chatMode);
  const outputLanguage = params.outputLanguage ?? getStoredEmailOutputLanguage();
  const styleProfile = params.styleProfile ?? getStoredUserStyleProfile();
  const isRewritePolish = params.intent === 'rewrite_polish';
  const clientRecentReplies = isRewritePolish
    ? []
    : (params.clientRecentReplies ??
        (params.clientId ? getClientRecentReplies(params.clientId) : []));

  return callGeminiInteraction({
    systemInstruction: buildSystemInstruction({
      signature,
      tone: params.tone,
      chatMode,
      intent: params.intent,
      outputLanguage,
      styleProfile,
    }),
    input: buildUserPrompt({
      ...params,
      chatMode,
      outputLanguage,
      clientRecentReplies,
    }),
    bypassCache: Boolean(params.variationHint),
  });
}

export async function refineEmailReply(params: RefineEmailReplyParams): Promise<string> {
  const current = params.currentReply.trim();
  if (!current) {
    throw new GeminiEmailError('Generate or enter a reply first before refining it.', 'API_ERROR');
  }

  const signature =
    (params.signature || getStoredEmailSignature()).trim() || DEFAULT_EMAIL_SIGNATURE;
  const chatMode = Boolean(params.chatMode);
  const outputLanguage = params.outputLanguage ?? getStoredEmailOutputLanguage();
  const langMeta = getEmailOutputLanguageMeta(outputLanguage);
  const styleProfile = params.styleProfile ?? getStoredUserStyleProfile();
  const actionMeta =
    EMAIL_REFINE_OPTIONS.find((item) => item.id === params.action) || EMAIL_REFINE_OPTIONS[0];

  const systemInstruction = buildSystemInstruction({
    signature,
    tone: params.tone,
    chatMode,
    outputLanguage,
    styleProfile,
  });

  const wordLengthRule = buildWordLengthInstruction(params.targetWordCount);

  const inputParts: string[] = [
    `Refinement Task: ${actionMeta.label}`,
    `Refinement Instruction: ${actionMeta.instruction}`,
    `Target Output Language: ${langMeta.promptName}`,
    'Rules:',
    `- Write the entire refined reply strictly in ${langMeta.promptName}.`,
    ...(wordLengthRule ? [`- ${wordLengthRule}`] : []),
    '- Preserve the original meaning, dates, commitments, and facts completely.',
    `- ${langMeta.firstPersonRule}`,
    chatMode
      ? '- Chat Mode is ON: ensure there is NO greeting and NO sign-off.'
      : `- Preserve a clean greeting and sign-off in ${langMeta.promptName} as "${signature}".`,
    '- Return ONLY the refined reply text with no commentary or markdown fences.',
  ];

  if (params.clientMessage?.trim()) {
    inputParts.push(
      `Original Client Message (reference context only):\n"""\n${params.clientMessage.trim().slice(0, 1200)}\n"""`
    );
  }

  inputParts.push(`Current Draft to Refine:\n"""\n${current}\n"""`);

  return callGeminiInteraction({
    systemInstruction,
    input: inputParts.join('\n\n'),
  });
}

export async function convertEmailReplyLanguage(
  params: ConvertEmailReplyLanguageParams
): Promise<string> {
  const current = params.currentReply.trim();
  if (!current) {
    throw new GeminiEmailError('Generate or enter a reply first before changing its language.', 'API_ERROR');
  }

  const signature =
    (params.signature || getStoredEmailSignature()).trim() || DEFAULT_EMAIL_SIGNATURE;
  const chatMode = Boolean(params.chatMode);
  const langMeta = getEmailOutputLanguageMeta(params.targetLanguage);
  const styleProfile = params.styleProfile ?? getStoredUserStyleProfile();
  const wordLengthRule = buildWordLengthInstruction(params.targetWordCount);

  const systemInstruction = buildSystemInstruction({
    signature,
    tone: params.tone,
    chatMode,
    outputLanguage: params.targetLanguage,
    styleProfile,
  });

  const inputParts: string[] = [
    `Task: Rewrite / translate this reply naturally into ${langMeta.promptName}.`,
    'Rules:',
    `- Output strictly in natural, idiomatic ${langMeta.promptName} suitable for professional client communication.`,
    ...(wordLengthRule ? [`- ${wordLengthRule}`] : []),
    '- Preserve EVERY exact meaning, fact, date, number, commitment, and nuance.',
    '- Do NOT add unrequested information or commentary.',
    `- ${langMeta.firstPersonRule}`,
    chatMode
      ? '- Chat Mode is ON: ensure there is NO greeting and NO sign-off.'
      : `- Keep a natural greeting and sign-off in ${langMeta.promptName} signed as "${signature}".`,
    '- Return ONLY the translated reply text.',
    `Current Reply Draft:\n"""\n${current}\n"""`,
  ];

  return callGeminiInteraction({
    systemInstruction,
    input: inputParts.join('\n\n'),
  });
}

export async function applyEmailImprovements(
  params: ApplyEmailImprovementsParams
): Promise<string> {
  const current = params.currentReply.trim();
  if (!current) {
    throw new GeminiEmailError(
      'Generate or enter a reply first before applying improvements.',
      'API_ERROR'
    );
  }

  const agreedList = params.improvements.map((item) => item.trim()).filter(Boolean);
  if (agreedList.length === 0) {
    return current;
  }

  const signature =
    (params.signature || getStoredEmailSignature()).trim() || DEFAULT_EMAIL_SIGNATURE;
  const chatMode = Boolean(params.chatMode);
  const outputLanguage = params.outputLanguage ?? getStoredEmailOutputLanguage();
  const langMeta = getEmailOutputLanguageMeta(outputLanguage);
  const styleProfile = params.styleProfile ?? getStoredUserStyleProfile();
  const isRewritePolish = params.intent === 'rewrite_polish';
  const wordLengthRule = buildWordLengthInstruction(params.targetWordCount);

  const systemInstruction = buildSystemInstruction({
    signature,
    tone: params.tone,
    chatMode,
    intent: params.intent,
    outputLanguage,
    styleProfile,
  });

  const numberedImprovements = agreedList.map((note, idx) => `${idx + 1}. ${note}`).join('\n');

  const inputParts: string[] = [
    'Task: Apply the user-approved improvement(s) below directly to the Current Reply Draft.',
    `Agreed Improvement(s) (may be written in English + Bangla mix — understand accurately):\n${numberedImprovements}`,
    `Target Output Language: ${langMeta.promptName}`,
    'Rules:',
    `- Write the entire updated reply strictly in natural ${langMeta.promptName}.`,
    '- Apply ONLY the agreed improvement(s) listed above cleanly and naturally.',
    '- Preserve the rest of the reply\'s exact meaning, facts, dates, numbers, and commitments.',
    '- Do NOT invent unrequested facts, deliverables, or dates not present in the draft, message, or agreed improvements.',
    ...(isRewritePolish
      ? [
          '- Standalone Rewrite & Polish mode: do NOT target or mention any pre-selected workspace client or project unless already written in the draft.',
        ]
      : []),
    ...(wordLengthRule ? [`- ${wordLengthRule}`] : []),
    `- ${langMeta.firstPersonRule}`,
    chatMode
      ? '- Chat Mode is ON: ensure there is NO greeting and NO sign-off.'
      : isRewritePolish
        ? `- Keep a clean greeting and sign-off in ${langMeta.promptName} only if appropriate for the draft.`
        : `- Preserve a clean greeting and sign-off in ${langMeta.promptName} as "${signature}".`,
    '- Return ONLY the updated reply text with no commentary or markdown fences.',
  ];

  if (!isRewritePolish && params.clientMessage?.trim()) {
    inputParts.push(
      `Original Client Message (reference context only):\n"""\n${params.clientMessage.trim().slice(0, 1200)}\n"""`
    );
  }

  inputParts.push(`Current Reply Draft:\n"""\n${current}\n"""`);

  return callGeminiInteraction({
    systemInstruction,
    input: inputParts.join('\n\n'),
  });
}

function sanitizeInsightList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item.replace(/^\s*[-*•]\s*/, '').trim() : ''))
    .filter(Boolean)
    .slice(0, 6);
}

function parseEmailInsightsOutput(rawText: string): EmailReplyInsights {
  const cleaned = rawText
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();

  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
      return {
        keyPoints: sanitizeInsightList(parsed.keyPoints),
        actionNeeded: sanitizeInsightList(parsed.actionNeeded),
        improvements: sanitizeInsightList(parsed.improvements),
        suggestions: sanitizeInsightList(parsed.suggestions),
      };
    } catch {
      // Fall through to empty insights
    }
  }

  return {
    keyPoints: [],
    actionNeeded: [],
    improvements: [],
    suggestions: [],
  };
}

export async function analyzeEmailReplyInsights(
  params: AnalyzeEmailReplyInsightsParams
): Promise<EmailReplyInsights> {
  const clientMsg = (params.clientMessage || '').trim();
  const custom = (params.customInstruction || '').trim();
  const reply = (params.generatedReply || '').trim();

  if (!clientMsg && !custom && !reply) {
    return {
      keyPoints: [],
      actionNeeded: [],
      improvements: [],
      suggestions: [],
    };
  }

  const systemInstruction = [
    'You are a sharp BIM & Engineering client communication reviewer.',
    'The client message, additional instructions, or draft reply may be in ANY language (including Bangla, Banglish, English, French, Spanish, etc.).',
    'Understand everything accurately and write ALL insights in a natural, easy-to-understand English + Bangla (বাংলা) mix — clear Bangla sentences with everyday English technical/project/BIM words kept naturally in English (for example: "Client শুক্রবারের মধ্যে revised Revit model এবং updated PDF চেয়েছে", "Reply-এ exact delivery date আর revision scope স্পষ্টভাবে উল্লেখ করুন").',
    'Return ONLY valid JSON matching the exact schema with 2 to 4 crisp bullet strings per section (each concise and scannable, no filler).',
    'Guidelines:',
    '- keyPoints: essential facts, requests, dates, or scope points from the message/instructions.',
    '- actionNeeded: concrete tasks, deliverables, files, approvals, or follow-ups needed from me or the client.',
    '- improvements: specific clarity, tone, grammar, risk, or missing-detail improvements for the reply draft.',
    '- suggestions: helpful proactive follow-up questions, smart options, or ways to strengthen client trust.',
  ].join('\n');

  const parts: string[] = [];
  if (params.intent !== 'rewrite_polish' && (params.clientName || params.projectName)) {
    parts.push(
      `Context: ${[params.clientName ? `Client: ${params.clientName}` : '', params.projectName ? `Project: ${params.projectName}` : ''].filter(Boolean).join(' · ')}`
    );
  }
  if (params.intent) {
    const intentMeta = EMAIL_INTENT_OPTIONS.find((item) => item.id === params.intent);
    if (intentMeta) parts.push(`Selected Intent: ${intentMeta.label}`);
  }
  if (clientMsg) parts.push(`Incoming Client Message:\n"""\n${clientMsg.slice(0, 3000)}\n"""`);
  if (custom) parts.push(`Additional Instructions / Rough Notes:\n"""\n${custom.slice(0, 2000)}\n"""`);
  if (reply) parts.push(`Current Generated Reply Draft:\n"""\n${reply.slice(0, 3000)}\n"""`);
  parts.push('Analyze and output the JSON object now.');

  const raw = await callGeminiInteraction({
    systemInstruction,
    input: parts.join('\n\n'),
    responseFormat: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          keyPoints: {
            type: 'array',
            items: { type: 'string' },
            description: '2-4 concise key points from the email and instructions.',
          },
          actionNeeded: {
            type: 'array',
            items: { type: 'string' },
            description: '2-4 concrete actions needed from me or the client.',
          },
          improvements: {
            type: 'array',
            items: { type: 'string' },
            description: '2-4 specific improvements for clarity, tone, completeness, or risk.',
          },
          suggestions: {
            type: 'array',
            items: { type: 'string' },
            description: '2-4 helpful suggestions or smart follow-up ideas.',
          },
        },
        required: ['keyPoints', 'actionNeeded', 'improvements', 'suggestions'],
      },
    },
  });

  return parseEmailInsightsOutput(raw);
}

function parseLearnedRulesOutput(rawText: string): string[] {
  const cleaned = rawText
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();

  // Try JSON array first
  const arrayMatch = cleaned.match(/\[[\s\S]*\]/);
  if (arrayMatch) {
    try {
      const parsed = JSON.parse(arrayMatch[0]) as unknown;
      if (Array.isArray(parsed)) {
        const extracted = parsed
          .map((item) => (typeof item === 'string' ? item.trim() : ''))
          .filter(Boolean)
          .slice(0, MAX_STYLE_RULES);
        if (extracted.length > 0) return extracted;
      }
    } catch {
      // Fall through to line parsing
    }
  }

  // Fallback: bullet / numbered lines
  return cleaned
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter((line) => line.length >= 6 && !/^here (are|is)/i.test(line))
    .slice(0, MAX_STYLE_RULES);
}

/**
 * Analyzes the user's finalized replies using Gemini (defaults to gemini-3.5-flash-lite)
 * and extracts 5-7 concise personal writing rules, saving them to `userStyleProfile`.
 */
export async function analyzeAndLearnUserStyle(
  existingProfile?: UserStyleProfile
): Promise<UserStyleProfile> {
  const current = existingProfile ?? getStoredUserStyleProfile();
  if (current.recentExamples.length === 0) {
    return current;
  }

  const examplesText = current.recentExamples
    .slice(0, MAX_STYLE_EXAMPLES)
    .map(
      (ex, idx) =>
        `Finalized Reply ${idx + 1}${ex.wasEdited ? ' (User-edited)' : ''}${ex.chatMode ? ' [Chat Mode]' : ''}:\n"""\n${ex.text.trim().slice(0, 1000)}\n"""`
    )
    .join('\n\n');

  const existingRulesText =
    current.rules.length > 0
      ? `Current Saved Rules (refine/merge while keeping accurate user preferences):\n${current.rules
          .map((r, i) => `${i + 1}. ${r}`)
          .join('\n')}\n\n`
      : '';

  const systemInstruction = [
    'You are a personal writing style analyst.',
    'Analyze finalized client replies written by a solo consultant and distill 5 to 7 concise, concrete personal writing rules.',
    'Focus on: typical sentence length, structure/pacing, preferred phrasing or transitions, level of formality/warmth, sign-off or greeting habits, and strict first-person singular ("I / my / me") usage.',
    'Each rule must be short (under 18 words), actionable, and specific to how this person actually writes.',
    'Return ONLY a valid JSON array of 5 to 7 strings (e.g. ["Rule 1", "Rule 2", ...]). No extra text or markdown.',
  ].join('\n');

  const input = `${existingRulesText}User's Recent Finalized Replies:\n\n${examplesText}\n\nReturn the updated JSON array of 5 to 7 personal writing style rules.`;

  const rawOutput = await callGeminiInteraction({
    systemInstruction,
    input,
    model: getStoredGeminiModel() || DEFAULT_GEMINI_EMAIL_MODEL,
  });

  const parsedRules = parseLearnedRulesOutput(rawOutput);
  if (parsedRules.length === 0) {
    return current;
  }

  return saveStoredUserStyleProfile({
    ...current,
    rules: parsedRules.slice(0, MAX_STYLE_RULES),
    lastLearnedAt: new Date().toISOString(),
  });
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        thought?: boolean;
      }>;
    };
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

function extractGenerateContentText(data: GeminiGenerateContentResponse | null): string {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) return '';
  return parts
    .filter((part) => !part.thought && typeof part.text === 'string')
    .map((part) => part.text as string)
    .join('')
    .trim();
}

export async function callGeminiStructuredJson(params: {
  systemInstruction: string;
  input: string;
  images?: GeminiInlineImage[];
  responseSchema: Record<string, unknown>;
  model?: string;
  maxOutputTokens?: number;
  bypassCache?: boolean;
  cacheTtlMs?: number;
}): Promise<string> {
  const apiKey = getStoredGeminiApiKey();
  if (!apiKey) {
    throw new GeminiEmailError(
      'Add your Google AI Studio API Key in Settings & Backup to summarize messages.',
      'MISSING_API_KEY'
    );
  }

  const activeModel = cleanGeminiModelName(params.model || '') || getStoredGeminiModel();
  const validImages = (params.images || []).filter(
    (img) => img && typeof img.data === 'string' && img.data.length > 0 && img.mimeType
  );
  const imageSignature = validImages
    .map((img) => `${img.mimeType}:${hashApiCacheKey(img.data)}`)
    .join('|');
  const cacheKey = `sj:${hashApiCacheKey(
    [
      activeModel,
      params.systemInstruction,
      params.input,
      imageSignature,
      JSON.stringify(params.responseSchema),
    ].join('\x1e')
  )}`;

  if (!params.bypassCache) {
    const cached = getCachedGeminiResponse<string>(cacheKey);
    if (typeof cached === 'string' && cached.trim()) {
      return cached;
    }
  }

  const cooldownMsg = getGeminiRateLimitCooldownMessage();
  if (cooldownMsg) {
    throw new GeminiEmailError(cooldownMsg, 'RATE_LIMIT');
  }

  // Skip generateContent entirely if this model previously failed schema support
  if (isModelInteractionsOnly(activeModel)) {
    return callGeminiInteraction({
      systemInstruction: params.systemInstruction,
      input: params.input,
      images: validImages,
      model: activeModel,
      bypassCache: params.bypassCache,
      cacheTtlMs: params.cacheTtlMs,
    });
  }

  const execute = async (): Promise<string> => {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent`;
    const contentParts: Array<Record<string, unknown>> = [
      ...validImages.map((img) => ({
        inlineData: {
          mimeType: img.mimeType,
          data: img.data,
        },
      })),
      { text: params.input },
    ];

    const requestBody = {
      systemInstruction: {
        parts: [{ text: params.systemInstruction }],
      },
      contents: [
        {
          role: 'user',
          parts: contentParts,
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: params.responseSchema,
        maxOutputTokens: params.maxOutputTokens ?? 1024,
      },
    };

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(requestBody),
      });
    } catch {
      throw new GeminiEmailError(
        'Could not reach Google Gemini API. Check your internet connection and try again.',
        'NETWORK'
      );
    }

    let data: GeminiGenerateContentResponse | null = null;
    try {
      data = (await response.json()) as GeminiGenerateContentResponse;
    } catch {
      data = null;
    }

    if (response.ok) {
      const text = extractGenerateContentText(data);
      if (text) {
        setCachedGeminiResponse(cacheKey, text, params.cacheTtlMs ?? DEFAULT_GEMINI_CACHE_TTL_MS);
        return text;
      }
      throw new GeminiEmailError(
        'Gemini returned an empty summary. Please try again.',
        'API_ERROR'
      );
    }

    const upstreamMessage = data?.error?.message || '';
    const upstreamStatus = data?.error?.status || '';
    const lowerMessage = upstreamMessage.toLowerCase();

    const isKeyError =
      response.status === 401 ||
      response.status === 403 ||
      upstreamStatus === 'PERMISSION_DENIED' ||
      upstreamStatus === 'UNAUTHENTICATED' ||
      upstreamStatus === 'API_KEY_INVALID' ||
      lowerMessage.includes('api key') ||
      lowerMessage.includes('api_key');

    if (isKeyError) {
      throw new GeminiEmailError(
        'Your Google AI Studio API Key was rejected. Please double-check it in Settings & Backup.',
        'INVALID_KEY'
      );
    }

    if (response.status === 429 || upstreamStatus === 'RESOURCE_EXHAUSTED') {
      throw new GeminiEmailError(
        recordGeminiRateLimitCooldown(upstreamMessage),
        'RATE_LIMIT'
      );
    }

    // Remember models that don't support generateContent JSON schema so future calls use 1 request
    if (response.status === 400 || response.status === 404) {
      markModelInteractionsOnly(activeModel);
      return callGeminiInteraction({
        systemInstruction: params.systemInstruction,
        input: params.input,
        images: validImages,
        model: activeModel,
        bypassCache: params.bypassCache,
        cacheTtlMs: params.cacheTtlMs,
      });
    }

    throw new GeminiEmailError(
      upstreamMessage || `Gemini API request failed (HTTP ${response.status}).`,
      'API_ERROR'
    );
  };

  if (params.bypassCache) {
    return execute();
  }
  return runWithInFlightDedup(cacheKey, execute);
}

export interface StructuredInboxSummary {
  from: string;
  keyPoints: string[];
  actionNeeded: string[];
}

export interface GenerateInboxSummaryParams {
  platformLabel: string;
  sender: string;
  senderEmail?: string;
  subject: string;
  messageBody: string;
  clientName?: string;
  projectName?: string;
  model?: string;
}

export interface GeneratedInboxSummaryOutput {
  structured: StructuredInboxSummary;
  plainText: string;
}

function isJsonArtifactLine(raw: string): boolean {
  const s = String(raw || '').trim();
  if (!s) return true;
  if (/^[{}\[\],]+$/.test(s)) return true;
  if (/^"(?:from|keyPoints|key_points|actionNeeded|action_needed)"\s*:/i.test(s)) return true;
  if (/^[a-zA-Z0-9_"]+\s*:\s*[\[{]\s*$/.test(s)) return true;
  return false;
}

function unescapeJsonStringFragment(value: string): string {
  try {
    return JSON.parse(`"${value.replace(/(^|[^\\])"/g, '$1\\"')}"`) as string;
  } catch {
    return value
      .replace(/\\"/g, '"')
      .replace(/\\n/g, ' ')
      .replace(/\\t/g, ' ')
      .replace(/\\\\/g, '\\');
  }
}

function extractQuotedStringsFromFragment(chunk: string): string[] {
  const items: string[] = [];
  const regex = /"((?:[^"\\]|\\.)*)"/g;
  let match: RegExpExecArray | null = null;
  while ((match = regex.exec(chunk)) !== null) {
    const decoded = cleanBulletLine(unescapeJsonStringFragment(match[1]));
    if (decoded && !isJsonArtifactLine(decoded)) {
      items.push(decoded);
    }
  }
  return items;
}

function cleanBulletLine(raw: string): string {
  let cleaned = String(raw || '')
    .replace(/^\s*(?:[-*•▪▸►–—]|\d+[.)]|📌|⚡)\s*/u, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip stray JSON string quotes / trailing commas if recovered from raw lines
  if (cleaned.startsWith('"') && (cleaned.endsWith('",') || cleaned.endsWith('"'))) {
    cleaned = cleaned.replace(/^"/, '').replace(/",?$/, '').trim();
  }
  cleaned = cleaned.replace(/,\s*$/, '').trim();

  return cleaned.slice(0, 320);
}

function recoverPartialJsonSummary(
  rawText: string,
  fallbackSender: string
): StructuredInboxSummary | null {
  const trimmed = String(rawText || '').trim();
  if (!trimmed.includes('"keyPoints"') && !trimmed.includes('"key_points"') && !trimmed.includes('"actionNeeded"') && !trimmed.includes('"action_needed"')) {
    return null;
  }

  // First try repairing trailing commas and unclosed brackets
  const startIdx = trimmed.indexOf('{');
  if (startIdx >= 0) {
    const candidate = trimmed.slice(startIdx).replace(/,\s*([}\]])/g, '$1');
    try {
      const parsed = JSON.parse(candidate) as unknown;
      const sanitized = sanitizeStructuredInboxSummary(parsed, fallbackSender);
      if (sanitized && sanitized.keyPoints.length > 0) {
        return sanitized;
      }
    } catch {
      // Continue to regex field extraction
    }
  }

  const fromMatch = trimmed.match(/"from"\s*:\s*"((?:[^"\\]|\\.)*)"/i);
  const from = fromMatch
    ? cleanBulletLine(unescapeJsonStringFragment(fromMatch[1])).slice(0, 140)
    : fallbackSender.trim() || 'Client';

  const kpMatch = trimmed.match(
    /"(?:keyPoints|key_points)"\s*:\s*\[([\s\S]*?)(?:\]|"(?:actionNeeded|action_needed)"|$)/i
  );
  const actMatch = trimmed.match(
    /"(?:actionNeeded|action_needed)"\s*:\s*\[([\s\S]*?)(?:\]|$)/i
  );

  const keyPoints = kpMatch ? extractQuotedStringsFromFragment(kpMatch[1]).slice(0, 4) : [];
  const actionNeeded = actMatch ? extractQuotedStringsFromFragment(actMatch[1]).slice(0, 2) : [];

  if (keyPoints.length === 0 && actionNeeded.length === 0) {
    return null;
  }

  return {
    from: from || fallbackSender.trim() || 'Client',
    keyPoints,
    actionNeeded,
  };
}

export function sanitizeStructuredInboxSummary(
  raw: unknown,
  fallbackSender = 'Client'
): StructuredInboxSummary | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;

  const from =
    typeof rec.from === 'string' && rec.from.trim() && !isJsonArtifactLine(rec.from)
      ? rec.from.trim().slice(0, 140)
      : fallbackSender.trim() || 'Client';

  const rawKeyPoints = Array.isArray(rec.keyPoints)
    ? rec.keyPoints
    : Array.isArray(rec.key_points)
      ? rec.key_points
      : [];
  const rawActionNeeded = Array.isArray(rec.actionNeeded)
    ? rec.actionNeeded
    : Array.isArray(rec.action_needed)
      ? rec.action_needed
      : [];

  // Self-heal older saved summaries where broken raw JSON lines were stored as bullets
  const hasJsonArtifacts =
    rawKeyPoints.some((item) => typeof item === 'string' && isJsonArtifactLine(item)) ||
    rawActionNeeded.some((item) => typeof item === 'string' && isJsonArtifactLine(item));

  if (hasJsonArtifacts) {
    const rejoined = [
      ...rawKeyPoints.filter((item): item is string => typeof item === 'string'),
      ...rawActionNeeded.filter((item): item is string => typeof item === 'string'),
    ].join('\n');
    const recovered = recoverPartialJsonSummary(rejoined, from);
    if (recovered && (recovered.keyPoints.length > 0 || recovered.actionNeeded.length > 0)) {
      return recovered;
    }
  }

  const keyPoints = rawKeyPoints
    .filter((item): item is string => typeof item === 'string' && !isJsonArtifactLine(item))
    .map((item) => cleanBulletLine(item))
    .filter((item) => item.length > 0 && !isJsonArtifactLine(item))
    .slice(0, 4);

  const actionNeeded = rawActionNeeded
    .filter((item): item is string => typeof item === 'string' && !isJsonArtifactLine(item))
    .map((item) => cleanBulletLine(item))
    .filter((item) => item.length > 0 && !isJsonArtifactLine(item))
    .slice(0, 2);

  if (keyPoints.length === 0 && actionNeeded.length === 0) {
    return null;
  }

  return {
    from,
    keyPoints,
    actionNeeded,
  };
}

export function parseStructuredInboxSummary(
  rawText: string,
  fallbackSender: string
): StructuredInboxSummary {
  const cleaned = String(rawText || '')
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();

  // 1. Primary path: parse JSON object returned by Gemini
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const normalizedJson = jsonMatch[0].replace(/,\s*([}\]])/g, '$1');
      const parsed = JSON.parse(normalizedJson) as unknown;
      const sanitized = sanitizeStructuredInboxSummary(parsed, fallbackSender);
      if (sanitized && sanitized.keyPoints.length > 0) {
        return {
          ...sanitized,
          actionNeeded:
            sanitized.actionNeeded.length > 0
              ? sanitized.actionNeeded
              : ['মেসেজটি দেখে প্রয়োজন অনুযায়ী reply দিন।'],
        };
      }
    } catch {
      // Fall through to partial JSON recovery
    }
  }

  // 2. Partial/truncated JSON recovery (never let raw JSON syntax leak into bullets)
  const recovered = recoverPartialJsonSummary(cleaned, fallbackSender);
  if (recovered && (recovered.keyPoints.length > 0 || recovered.actionNeeded.length > 0)) {
    return {
      from: recovered.from || fallbackSender.trim() || 'Client',
      keyPoints:
        recovered.keyPoints.length > 0
          ? recovered.keyPoints
          : ['ক্লায়েন্টের নতুন মেসেজ এসেছে — বিস্তারিত নিচে দেখুন।'],
      actionNeeded:
        recovered.actionNeeded.length > 0
          ? recovered.actionNeeded
          : ['মেসেজটি দেখে প্রয়োজন অনুযায়ী confirmation reply দিন।'],
    };
  }

  // 3. Resilient plain-text fallback: split lines/sentences into clean scannable bullets
  const lines = cleaned
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !isJsonArtifactLine(line));

  const keyPoints: string[] = [];
  const actionNeeded: string[] = [];
  let inActionSection = false;

  for (const line of lines) {
    if (/^(?:⚡|করণীয়|action\s*needed|next\s*step)/i.test(line)) {
      inActionSection = true;
      const inline = cleanBulletLine(
        line.replace(/^(?:⚡\s*)?(?:করণীয়|action\s*needed|next\s*step)\s*(?:\([^)]*\))?\s*[:：-]?\s*/i, '')
      );
      if (inline.length >= 4 && !isJsonArtifactLine(inline)) actionNeeded.push(inline);
      continue;
    }
    if (/^(?:📌|মূল\s*বিষয়|key\s*points|from\s*:)/i.test(line)) {
      inActionSection = false;
      continue;
    }

    const bullet = cleanBulletLine(line);
    if (!bullet || isJsonArtifactLine(bullet)) continue;
    if (inActionSection || /(?:action|করণীয়|reply|উত্তর|পাঠাতে|আপডেট\s*করতে|দরকার)/i.test(bullet)) {
      if (actionNeeded.length < 2) {
        actionNeeded.push(bullet);
        continue;
      }
    }
    if (keyPoints.length < 4) {
      keyPoints.push(bullet);
    }
  }

  if (keyPoints.length === 0 && cleaned && !cleaned.startsWith('{')) {
    const sentences = cleaned
      .split(/(?<=[.!?।])\s+/)
      .map(cleanBulletLine)
      .filter((s) => s.length > 0 && !isJsonArtifactLine(s));
    keyPoints.push(...sentences.slice(0, 3));
  }

  return {
    from: fallbackSender.trim() || 'Client',
    keyPoints:
      keyPoints.length > 0
        ? keyPoints.slice(0, 4)
        : ['নতুন ক্লায়েন্ট মেসেজ এসেছে — বিস্তারিত দেখে নিন।'],
    actionNeeded:
      actionNeeded.length > 0
        ? actionNeeded.slice(0, 2)
        : ['মেসেজটি যাচাই করে দ্রুত confirmation reply দিন।'],
  };
}

export function formatStructuredSummaryPlainText(structured: StructuredInboxSummary): string {
  const parts: string[] = [`From: ${structured.from}`];
  if (structured.keyPoints.length > 0) {
    parts.push('📌 মূল বিষয় (Key Points):');
    for (const kp of structured.keyPoints) {
      parts.push(`• ${kp}`);
    }
  }
  if (structured.actionNeeded.length > 0) {
    parts.push('⚡ করণীয় (Action Needed):');
    for (const act of structured.actionNeeded) {
      parts.push(`• ${act}`);
    }
  }
  return parts.join('\n');
}

export function coerceStructuredSummary(
  summaryText: string,
  structured: StructuredInboxSummary | undefined,
  fallbackSender: string
): StructuredInboxSummary {
  const valid = sanitizeStructuredInboxSummary(structured, fallbackSender);
  if (valid && valid.keyPoints.length > 0) {
    return {
      ...valid,
      actionNeeded:
        valid.actionNeeded.length > 0
          ? valid.actionNeeded
          : ['মেসেজটি দেখে প্রয়োজন অনুযায়ী reply দিন।'],
    };
  }
  return parseStructuredInboxSummary(summaryText, fallbackSender);
}

const INBOX_SUMMARY_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    from: {
      type: 'STRING',
      description: 'Clean sender name from the email or chat message.',
    },
    keyPoints: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description:
        '2 to 4 clear, complete bullet points in natural Bengali (বাংলা script) mixed with English technical/BIM/CAD terms so a Bangladeshi engineer understands the full email immediately.',
    },
    actionNeeded: {
      type: 'ARRAY',
      items: { type: 'STRING' },
      description:
        '1 to 2 crisp next-step bullet points in natural Bengali (বাংলা script) mixed with English technical terms.',
    },
  },
  required: ['from', 'keyPoints', 'actionNeeded'],
};

/**
 * Generates a structured, scannable Bengali + English mixed summary (JSON) of an incoming
 * Gmail, Zoho Mail, Fiverr, or Upwork message without drafting a full reply yet.
 */
export async function generateInboxSummaryBengaliEnglish(
  params: GenerateInboxSummaryParams
): Promise<GeneratedInboxSummaryOutput> {
  const fallbackSender = params.clientName || params.sender || 'Client';

  const systemInstruction = [
    'You are a personal inbox assistant for a solo Bangladeshi CAD/BIM & Engineering freelancer.',
    'Analyze the incoming client email or message and return ONLY a valid JSON object matching the schema {"from", "keyPoints", "actionNeeded"}.',
    '',
    'CRITICAL LANGUAGE RULE (NATURAL BENGALI + ENGLISH MIX / BANGLISH-STYLE):',
    '- Write EVERY single bullet in "keyPoints" and "actionNeeded" in clear, natural, everyday Bengali (বাংলা script) mixed with English technical/project words — exactly how Bangladeshi BIM/CAD engineers explain a client email to a friend so it is 100% easy to understand at a glance.',
    '- NEVER write pure English bullets or broken English fragments!',
    '- Use natural Bengali sentence structure and verbs (যেমন: "বলেছেন", "জানতে চেয়েছেন", "দরকার", "apply করতে হবে", "পাঠাতে বলেছেন", "কনফার্ম করতে হবে") while keeping technical BIM/CAD/Revit/AutoCAD/Navisworks/MEP terms, floor levels (Level 6–12), clash/item numbers, file formats (RVT, NWC, DWG, PDF), dates, deadlines, and prices in English.',
    '- Write complete, clear thoughts (12 to 24 words per bullet) so the user immediately understands every detail without having to re-read the original email.',
    '',
    'SECTION RULES:',
    '- "from": Clean name of the person who sent the latest message.',
    '- "keyPoints": 2 to 4 clear, scannable Bengali + English bullets covering specific levels, clash/item numbers, scope changes, attachments, deadlines, or client questions.',
    '- "actionNeeded": 1 to 2 crisp Bengali + English bullets stating the exact next step (e.g., model update needed, file requested, confirmation reply required, or শুধু FYI — এখন reply লাগবে না).',
    '- Do NOT write a full email reply draft. Return ONLY valid JSON.',
    '',
    'EXACT STYLE EXAMPLES TO FOLLOW:',
    'Example 1:',
    '{"from":"Simon Silva","keyPoints":["Level 10-এ যে clash correction গুলো করা হয়েছে, সেগুলো Level 6 থেকে Level 12 পর্যন্ত সব floor-এ apply করতে বলেছেন।","HVAC এবং Plumbing-এর coordination check করে updated Navisworks (NWC) file শেয়ার করতে বলেছেন।","আগামী Thursday বিকালের মধ্যে এই revision শেষ করার deadline দিয়েছেন।"],"actionNeeded":["Level 6–12 এর Revit model-এ clash গুলো fix করে updated NWC file export করতে হবে।","কাজ শুরু করেছেন এবং Thursday-র মধ্যে দিতে পারবেন কিনা তা জানিয়ে confirmation reply দিন।"]}',
    'Example 2:',
    '{"from":"Sarah Jenkins","keyPoints":["নতুন একটি 4-story commercial building-এর MEP Revit model (LOD 350) তৈরি করার জন্য quote চেয়েছেন।","Architectural CAD drawing এবং PDF package attachment হিসেবে পাঠিয়েছেন।"],"actionNeeded":["Attached drawings গুলো চেক করে estimated hours, cost এবং delivery timeline জানিয়ে reply দিন।"]}',
  ].join('\n');

  const contextLines = [
    `Platform: ${params.platformLabel}`,
    `Sender: ${params.sender}${params.senderEmail ? ` <${params.senderEmail}>` : ''}`,
    params.clientName ? `Matched Client: ${params.clientName}` : '',
    params.projectName ? `Matched Project: ${params.projectName}` : '',
    params.subject && params.subject !== '(No subject)' ? `Subject: ${params.subject}` : '',
    `Incoming Message:\n"""\n${(params.messageBody || params.subject || '').trim().slice(0, 3600)}\n"""`,
    'সব keyPoints এবং actionNeeded অবশ্যই সহজ, স্পষ্ট বাংলা + English mix-এ লিখবেন (শুধু English নয়), যাতে মেইলটা একবার পড়েই পুরোপুরি বোঝা যায়। Return ONLY valid JSON.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const raw = await callGeminiStructuredJson({
    systemInstruction,
    input: contextLines,
    responseSchema: INBOX_SUMMARY_RESPONSE_SCHEMA,
    model: params.model || getStoredGeminiModel() || DEFAULT_GEMINI_EMAIL_MODEL,
    maxOutputTokens: 1024,
  });

  const structured = parseStructuredInboxSummary(raw, fallbackSender);
  return {
    structured,
    plainText: formatStructuredSummaryPlainText(structured),
  };
}


