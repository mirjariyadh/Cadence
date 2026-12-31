import {
  DEFAULT_GEMINI_CACHE_TTL_MS,
  getCachedGeminiResponse,
  getGeminiRateLimitCooldownMessage,
  getPreferredWorkingModel,
  hashApiCacheKey,
  recordGeminiRateLimitCooldown,
  setCachedGeminiResponse,
  setPreferredWorkingModel,
} from './geminiApiGuard';
import {
  DEFAULT_GEMINI_TRANSCRIBE_MODEL,
  GeminiEmailError,
  getStoredGeminiApiKey,
  getStoredGeminiModel,
  getStoredGeminiTranscribeModel,
  notifyAiMemoryUpdated,
} from './geminiEmailService';
import type { SavedMeetingMinutesRecord, TaskPriority } from '../types/models';

export const GEMINI_TRANSCRIBE_MODEL = DEFAULT_GEMINI_TRANSCRIBE_MODEL;
export const MEETING_MINUTES_STORAGE_KEY = 'cadence_meeting_minutes_v1';
export const MEETING_MINUTES_UPDATED_EVENT = 'cadence:meeting-minutes-updated';
export const MAX_SAVED_MEETING_MINUTES = 100;

export interface MeetingActionItem {
  id: string;
  title: string;
  owner?: string;
  dueDate?: string; // YYYY-MM-DD if explicitly mentioned
  priority: TaskPriority;
}

export interface GeneratedMeetingMinutes {
  title: string;
  executiveSummary: string;
  keyDecisions: string[];
  actionItems: MeetingActionItem[];
  nextSteps: string[];
  generatedAt: string;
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
    const chunks: string[] = [];
    for (const step of data.steps) {
      if (step.type === 'model_output' && Array.isArray(step.content)) {
        for (const part of step.content) {
          if (part.type === 'text' && typeof part.text === 'string') {
            chunks.push(part.text);
          }
        }
      }
    }
    const combined = chunks.join('').trim();
    if (combined) return combined;
  }

  if (Array.isArray(data.outputs) && data.outputs.length > 0) {
    const chunks = data.outputs
      .filter((part) => (part.type === 'text' || !part.type) && typeof part.text === 'string')
      .map((part) => part.text as string);
    const combined = chunks.join('').trim();
    if (combined) return combined;
  }

  if (typeof data.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim();
  }

  return '';
}

async function blobToBase64(blob: Blob): Promise<string> {
  const arrayBuffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function callInteractionsApi(
  requestBody: Record<string, unknown>,
  apiKey: string
): Promise<string> {
  const cooldownMsg = getGeminiRateLimitCooldownMessage();
  if (cooldownMsg) {
    throw new GeminiEmailError(cooldownMsg, 'RATE_LIMIT');
  }

  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  const payloadText = JSON.stringify(requestBody);

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: payloadText,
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
    return extractInteractionText(data);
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
}

export interface TranscribeChunkParams {
  blob: Blob;
  previousContext?: string;
  clientName?: string;
  projectName?: string;
}

const FALLBACK_AUDIO_MODEL = 'gemini-4-hydrogen';

function buildCandidateModels(primaryModels: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of primaryModels) {
    const model = (raw || '').trim();
    if (!model) continue;
    // Never fall back to deprecated legacy models
    if (/gemini-(1\.|2\.0|pro\b)/i.test(model)) continue;
    if (seen.has(model)) continue;
    seen.add(model);
    result.push(model);
  }
  return result;
}

export async function transcribeAudioChunk(params: TranscribeChunkParams): Promise<string> {
  const apiKey = getStoredGeminiApiKey();
  if (!apiKey) {
    throw new GeminiEmailError(
      'Add your Google AI Studio API Key in Settings & Backup to start live transcription.',
      'MISSING_API_KEY'
    );
  }

  const mimeType = params.blob.type || 'audio/wav';
  let base64Audio: string | null = await blobToBase64(params.blob);

  const contextHint = [
    params.clientName ? `Client: ${params.clientName}` : '',
    params.projectName ? `Project: ${params.projectName}` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  const recentTail = (params.previousContext || '').trim().slice(-260);

  const promptLines = [
    'Transcribe the spoken dialogue in this short meeting audio clip accurately.',
    'Format each speaker turn cleanly on its own line with speaker labels like "Speaker 1: ..." and "Speaker 2: ...".',
    'Output ONLY the spoken transcript lines (no timestamps, no commentary, no markdown bullets or headers).',
    'If there is only silence, ambient noise, or no intelligible speech, output exactly: [NO_SPEECH]',
  ];

  if (contextHint) {
    promptLines.push(`Meeting context (for accurate spelling of names/terms): ${contextHint}`);
  }
  if (recentTail) {
    promptLines.push(
      `Previous transcript tail (for speaker label continuity only — do NOT repeat it):\n"""\n${recentTail}\n"""`
    );
  }

  const promptText = promptLines.join('\n');
  const preferredAudioModel = getPreferredWorkingModel('audio');
  const candidateModels = buildCandidateModels([
    preferredAudioModel || '',
    getStoredGeminiTranscribeModel(),
    getStoredGeminiModel(),
    FALLBACK_AUDIO_MODEL,
  ]);

  let rawText = '';
  let lastApiError: GeminiEmailError | null = null;

  try {
    for (let i = 0; i < candidateModels.length; i++) {
      const model = candidateModels[i];
      const body: Record<string, unknown> = {
        model,
        store: false,
        input: [
          {
            type: 'audio',
            data: base64Audio,
            mime_type: mimeType,
          },
          {
            type: 'text',
            text: promptText,
          },
        ],
      };

      try {
        rawText = await callInteractionsApi(body, apiKey);
        setPreferredWorkingModel('audio', model);
        lastApiError = null;
        break;
      } catch (err) {
        if (err instanceof GeminiEmailError && err.code === 'API_ERROR') {
          lastApiError = err;
          if (i < candidateModels.length - 1) {
            continue;
          }
        }
        throw err;
      }
    }
  } finally {
    // Strictly release temporary in-memory audio payload
    base64Audio = null;
  }

  if (lastApiError) {
    throw lastApiError;
  }

  const cleaned = rawText
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/```$/i, '')
    .trim();

  if (
    !cleaned ||
    cleaned === '[NO_SPEECH]' ||
    /^\[?(no speech|silence|inaudible|background noise)\]?\.?$/i.test(cleaned)
  ) {
    return '';
  }

  return cleaned;
}

export interface GenerateMeetingMinutesParams {
  transcript: string;
  clientName?: string;
  projectName?: string;
  projectDeadline?: string;
}

function normalizePriority(value: unknown): TaskPriority {
  if (value === 'high' || value === 'medium' || value === 'low') return value;
  return 'medium';
}

function normalizeOptionalDate(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : undefined;
}

function normalizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean)
    .slice(0, 20);
}

export async function generateMeetingMinutes(
  params: GenerateMeetingMinutesParams
): Promise<GeneratedMeetingMinutes> {
  const apiKey = getStoredGeminiApiKey();
  if (!apiKey) {
    throw new GeminiEmailError(
      'Add your Google AI Studio API Key in Settings & Backup to generate meeting minutes.',
      'MISSING_API_KEY'
    );
  }

  const transcript = params.transcript.trim();
  if (!transcript) {
    throw new GeminiEmailError(
      'No transcript text was captured yet. Record or paste meeting dialogue first.',
      'API_ERROR'
    );
  }

  const activeModel = getStoredGeminiModel();
  const contextLines = [
    params.clientName ? `Client: ${params.clientName}` : '',
    params.projectName ? `Project: ${params.projectName}` : '',
    params.projectDeadline ? `Project Deadline: ${params.projectDeadline}` : '',
  ].filter(Boolean);

  const systemInstruction = [
    'You are a sharp, detail-oriented Engineering & Project Management assistant transforming a live meeting transcript into structured Meeting Minutes.',
    'Be concise, factual, and grounded strictly in the transcript—never invent decisions, dates, or tasks that were not discussed.',
    'Return ONLY a valid JSON object matching this exact schema (no markdown explanation outside the JSON):',
    '{',
    '  "title": "Short 3-7 word meeting title",',
    '  "executiveSummary": "2-4 clear sentences summarizing the meeting outcome.",',
    '  "keyDecisions": ["Concise decision 1", "Concise decision 2"],',
    '  "actionItems": [',
    '    {',
    '      "title": "Clear actionable task title suitable for a project To-Do list",',
    '      "owner": "Person or speaker name if mentioned, otherwise empty string",',
    '      "dueDate": "YYYY-MM-DD only if an exact date was explicitly mentioned, otherwise empty string",',
    '      "priority": "low | medium | high"',
    '    }',
    '  ],',
    '  "nextSteps": ["Clear next step 1", "Clear next step 2"]',
    '}',
  ].join('\n');

  const userPrompt = [
    contextLines.length > 0 ? `Project Context:\n${contextLines.join('\n')}` : '',
    `Meeting Transcript:\n"""\n${transcript}\n"""`,
    'Generate the structured JSON Meeting Minutes now.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const minutesCacheKey = `mm:${hashApiCacheKey([activeModel, userPrompt].join('\x1e'))}`;
  const cachedRawText = getCachedGeminiResponse<string>(minutesCacheKey);

  const preferredTextModel = getPreferredWorkingModel('text');
  const candidateModels = buildCandidateModels([
    preferredTextModel || '',
    activeModel,
    FALLBACK_AUDIO_MODEL,
  ]);
  let rawText = cachedRawText || '';
  let lastApiError: GeminiEmailError | null = null;

  if (!rawText) {
    for (let i = 0; i < candidateModels.length; i++) {
      const model = candidateModels[i];
      try {
        rawText = await callInteractionsApi(
          {
            model,
            system_instruction: systemInstruction,
            input: userPrompt,
            store: false,
          },
          apiKey
        );
        setPreferredWorkingModel('text', model);
        lastApiError = null;
        break;
      } catch (err) {
        if (err instanceof GeminiEmailError && err.code === 'API_ERROR') {
          lastApiError = err;
          if (i < candidateModels.length - 1) {
            continue;
          }
        }
        throw err;
      }
    }
  }

  if (lastApiError) {
    throw lastApiError;
  }

  if (!rawText) {
    throw new GeminiEmailError(
      'Gemini returned an empty response while generating minutes. Please try again.',
      'API_ERROR'
    );
  }

  if (!cachedRawText) {
    setCachedGeminiResponse(minutesCacheKey, rawText, DEFAULT_GEMINI_CACHE_TTL_MS);
  }

  const jsonMatch =
    rawText.match(/```json\s*([\s\S]*?)\s*```/i) ||
    rawText.match(/(\{[\s\S]*\})/);

  let parsed: Record<string, unknown> | null = null;
  if (jsonMatch?.[1]) {
    try {
      parsed = JSON.parse(jsonMatch[1]) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  }

  const nowIso = new Date().toISOString();

  if (!parsed) {
    // Graceful fallback if the model returned plain prose instead of JSON
    return {
      title: params.projectName ? `${params.projectName} — Meeting Minutes` : 'Meeting Minutes',
      executiveSummary: rawText.trim(),
      keyDecisions: [],
      actionItems: [],
      nextSteps: [],
      generatedAt: nowIso,
    };
  }

  return parseMinutesObject(parsed, params.projectName, nowIso);
}

function parseMinutesObject(
  parsed: Record<string, unknown>,
  projectName: string | undefined,
  nowIso: string
): GeneratedMeetingMinutes {
  const rawActions = Array.isArray(parsed.actionItems) ? parsed.actionItems : [];
  const actionItems: MeetingActionItem[] = rawActions
    .map((item, idx): MeetingActionItem | null => {
      if (typeof item === 'string') {
        const title = item.trim();
        if (!title) return null;
        return {
          id: `action_${Date.now()}_${idx}`,
          title,
          priority: 'medium',
        };
      }
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      const title = typeof obj.title === 'string' ? obj.title.trim() : '';
      if (!title) return null;
      const owner = typeof obj.owner === 'string' ? obj.owner.trim() : '';
      return {
        id: `action_${Date.now()}_${idx}`,
        title,
        ...(owner ? { owner } : {}),
        ...(normalizeOptionalDate(obj.dueDate) ? { dueDate: normalizeOptionalDate(obj.dueDate) } : {}),
        priority: normalizePriority(obj.priority),
      };
    })
    .filter((item): item is MeetingActionItem => item !== null)
    .slice(0, 25);

  return {
    title:
      typeof parsed.title === 'string' && parsed.title.trim()
        ? parsed.title.trim()
        : projectName
          ? `${projectName} — Meeting Minutes`
          : 'Meeting Minutes',
    executiveSummary:
      typeof parsed.executiveSummary === 'string' ? parsed.executiveSummary.trim() : '',
    keyDecisions: normalizeStringArray(parsed.keyDecisions),
    actionItems,
    nextSteps: normalizeStringArray(parsed.nextSteps),
    generatedAt: nowIso,
  };
}

const MAX_INLINE_AUDIO_BYTES = 14 * 1024 * 1024; // ~14 MB raw (~18.6 MB base64, ~90 min at 20 kbps)

export interface TranscribeAndSummarizeParams {
  blob: Blob;
  clientName?: string;
  projectName?: string;
  projectDeadline?: string;
}

export async function transcribeAndGenerateMeetingMinutes(
  params: TranscribeAndSummarizeParams
): Promise<{ transcript: string; minutes: GeneratedMeetingMinutes | null }> {
  const apiKey = getStoredGeminiApiKey();
  if (!apiKey) {
    throw new GeminiEmailError(
      'Add your Google AI Studio API Key in Settings & Backup to transcribe and summarize meetings.',
      'MISSING_API_KEY'
    );
  }

  if (!params.blob || params.blob.size === 0) {
    return { transcript: '', minutes: null };
  }

  if (params.blob.size > MAX_INLINE_AUDIO_BYTES) {
    throw new GeminiEmailError(
      'Recording exceeds the single-request size limit (~14 MB). Try stopping earlier for very long meetings.',
      'API_ERROR'
    );
  }

  const rawMime = (params.blob.type || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  const contextLines = [
    params.clientName ? `Client: ${params.clientName}` : '',
    params.projectName ? `Project: ${params.projectName}` : '',
    params.projectDeadline ? `Project Deadline: ${params.projectDeadline}` : '',
  ].filter(Boolean);

  const systemInstruction = [
    'You are a sharp, detail-oriented Engineering & Project Management assistant.',
    'Given a complete meeting audio recording, transcribe the spoken dialogue accurately AND produce structured Meeting Minutes in a single JSON response.',
    'Be factual and grounded strictly in what was spoken—never invent decisions, dates, or tasks.',
    'If the audio contains only silence, ambient noise, or no intelligible speech, return {"noSpeech": true, "transcript": ""}.',
    'Otherwise return ONLY a valid JSON object matching this exact schema (no markdown explanation outside the JSON):',
    '{',
    '  "noSpeech": false,',
    '  "transcript": "Speaker 1: ...\\nSpeaker 2: ...",',
    '  "title": "Short 3-7 word meeting title",',
    '  "executiveSummary": "2-4 clear sentences summarizing the meeting outcome.",',
    '  "keyDecisions": ["Concise decision 1", "Concise decision 2"],',
    '  "actionItems": [',
    '    {',
    '      "title": "Clear actionable task title suitable for a project To-Do list",',
    '      "owner": "Person or speaker name if mentioned, otherwise empty string",',
    '      "dueDate": "YYYY-MM-DD only if an exact date was explicitly mentioned, otherwise empty string",',
    '      "priority": "low | medium | high"',
    '    }',
    '  ],',
    '  "nextSteps": ["Clear next step 1", "Clear next step 2"]',
    '}',
  ].join('\n');

  const promptText = [
    contextLines.length > 0 ? `Project Context:\n${contextLines.join('\n')}` : '',
    'Listen to the attached meeting recording, transcribe it with speaker labels (Speaker 1:, Speaker 2:, etc.), and return the complete structured JSON now.',
  ]
    .filter(Boolean)
    .join('\n\n');

  let base64Audio: string | null = await blobToBase64(params.blob);
  const preferredAudioModel = getPreferredWorkingModel('audio');
  const candidateModels = buildCandidateModels([
    preferredAudioModel || '',
    getStoredGeminiTranscribeModel(),
    getStoredGeminiModel(),
    FALLBACK_AUDIO_MODEL,
  ]);

  let rawText = '';
  let lastApiError: GeminiEmailError | null = null;

  try {
    for (let i = 0; i < candidateModels.length; i++) {
      const model = candidateModels[i];
      try {
        rawText = await callInteractionsApi(
          {
            model,
            system_instruction: systemInstruction,
            store: false,
            input: [
              {
                type: 'audio',
                data: base64Audio,
                mime_type: rawMime,
              },
              {
                type: 'text',
                text: promptText,
              },
            ],
          },
          apiKey
        );
        setPreferredWorkingModel('audio', model);
        lastApiError = null;
        break;
      } catch (err) {
        if (err instanceof GeminiEmailError && err.code === 'API_ERROR') {
          lastApiError = err;
          if (i < candidateModels.length - 1) {
            continue;
          }
        }
        throw err;
      }
    }
  } finally {
    // Strictly release temporary in-memory audio payload
    base64Audio = null;
  }

  if (lastApiError) {
    throw lastApiError;
  }

  const cleaned = rawText
    .replace(/^```(?:json|[a-z]*)\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (
    !cleaned ||
    cleaned === '[NO_SPEECH]' ||
    /^\[?(no speech|silence|inaudible|background noise)\]?\.?$/i.test(cleaned)
  ) {
    return { transcript: '', minutes: null };
  }

  const jsonMatch =
    cleaned.match(/```json\s*([\s\S]*?)\s*```/i) ||
    cleaned.match(/(\{[\s\S]*\})/);

  let parsed: Record<string, unknown> | null = null;
  if (jsonMatch?.[1]) {
    try {
      parsed = JSON.parse(jsonMatch[1]) as Record<string, unknown>;
    } catch {
      parsed = null;
    }
  }

  const nowIso = new Date().toISOString();

  if (!parsed) {
    return {
      transcript: cleaned,
      minutes: {
        title: params.projectName ? `${params.projectName} — Meeting Minutes` : 'Meeting Minutes',
        executiveSummary: cleaned.slice(0, 600),
        keyDecisions: [],
        actionItems: [],
        nextSteps: [],
        generatedAt: nowIso,
      },
    };
  }

  const transcript = typeof parsed.transcript === 'string' ? parsed.transcript.trim() : '';
  if (
    parsed.noSpeech === true ||
    (!transcript &&
      (!parsed.executiveSummary || String(parsed.executiveSummary).trim() === '') &&
      (!Array.isArray(parsed.keyDecisions) || parsed.keyDecisions.length === 0))
  ) {
    return { transcript: '', minutes: null };
  }

  return {
    transcript,
    minutes: parseMinutesObject(parsed, params.projectName, nowIso),
  };
}

export function formatTranscriptAndMinutesForCopy(params: {
  minutes: GeneratedMeetingMinutes | null;
  transcript: string;
  clientName?: string;
  projectName?: string;
}): string {
  const lines: string[] = [];

  if (params.minutes) {
    lines.push(params.minutes.title);
    if (params.clientName || params.projectName) {
      const ctx = [params.clientName, params.projectName].filter(Boolean).join(' > ');
      lines.push(`Project: ${ctx}`);
    }
    lines.push('');

    if (params.minutes.executiveSummary) {
      lines.push('EXECUTIVE SUMMARY');
      lines.push(params.minutes.executiveSummary);
      lines.push('');
    }

    if (params.minutes.keyDecisions.length > 0) {
      lines.push('KEY DECISIONS');
      for (const decision of params.minutes.keyDecisions) {
        lines.push(`- ${decision}`);
      }
      lines.push('');
    }

    if (params.minutes.actionItems.length > 0) {
      lines.push('ACTION ITEMS');
      for (const item of params.minutes.actionItems) {
        const meta = [
          item.owner ? `Owner: ${item.owner}` : '',
          item.dueDate ? `Due: ${item.dueDate}` : '',
        ]
          .filter(Boolean)
          .join(' | ');
        lines.push(`- [ ] ${item.title}${meta ? ` (${meta})` : ''}`);
      }
      lines.push('');
    }

    if (params.minutes.nextSteps.length > 0) {
      lines.push('NEXT STEPS');
      for (const step of params.minutes.nextSteps) {
        lines.push(`- ${step}`);
      }
      lines.push('');
    }
  }

  if (params.transcript.trim()) {
    lines.push('LIVE TRANSCRIPT');
    lines.push(params.transcript.trim());
  }

  return lines.join('\n').trim();
}

function notifyMeetingMinutesUiUpdated(): void {
  try {
    window.dispatchEvent(new Event(MEETING_MINUTES_UPDATED_EVENT));
  } catch {
    // Ignore non-DOM environment errors
  }
}

export function sanitizeMeetingMinutesList(raw: unknown): SavedMeetingMinutesRecord[] | null {
  if (!Array.isArray(raw)) return null;
  const nowIso = new Date().toISOString();
  const seen = new Set<string>();
  const sanitized: SavedMeetingMinutesRecord[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<SavedMeetingMinutesRecord>;
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 80) : '';
    const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 180) : '';
    const transcript = typeof obj.transcript === 'string' ? obj.transcript.trim().slice(0, 50000) : '';
    const executiveSummary =
      typeof obj.executiveSummary === 'string' ? obj.executiveSummary.trim().slice(0, 4000) : '';

    if (!id || seen.has(id) || (!title && !transcript && !executiveSummary)) continue;
    seen.add(id);

    const actionItems: MeetingActionItem[] = Array.isArray(obj.actionItems)
      ? obj.actionItems
          .filter((a): a is MeetingActionItem => Boolean(a && typeof a === 'object' && typeof a.title === 'string' && a.title.trim()))
          .map((a, idx) => ({
            id: typeof a.id === 'string' && a.id.trim() ? a.id.trim() : `action_${id}_${idx}`,
            title: a.title.trim().slice(0, 240),
            ...(typeof a.owner === 'string' && a.owner.trim() ? { owner: a.owner.trim().slice(0, 80) } : {}),
            ...(normalizeOptionalDate(a.dueDate) ? { dueDate: normalizeOptionalDate(a.dueDate) } : {}),
            priority: normalizePriority(a.priority),
          }))
          .slice(0, 25)
      : [];

    const generatedAt =
      typeof obj.generatedAt === 'string' && obj.generatedAt ? obj.generatedAt : nowIso;
    const updatedAt =
      typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt : generatedAt;

    sanitized.push({
      id,
      projectId: typeof obj.projectId === 'string' ? obj.projectId.trim() : '',
      ...(typeof obj.clientName === 'string' && obj.clientName.trim()
        ? { clientName: obj.clientName.trim().slice(0, 120) }
        : {}),
      ...(typeof obj.projectName === 'string' && obj.projectName.trim()
        ? { projectName: obj.projectName.trim().slice(0, 120) }
        : {}),
      title: title || 'Meeting Minutes',
      transcript,
      executiveSummary,
      keyDecisions: normalizeStringArray(obj.keyDecisions),
      actionItems,
      nextSteps: normalizeStringArray(obj.nextSteps),
      generatedAt,
      updatedAt,
    });
  }

  return sanitized
    .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt))
    .slice(0, MAX_SAVED_MEETING_MINUTES);
}

export function getStoredMeetingMinutes(): SavedMeetingMinutesRecord[] {
  try {
    const raw = window.localStorage.getItem(MEETING_MINUTES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return sanitizeMeetingMinutesList(parsed) || [];
  } catch {
    return [];
  }
}

export function saveStoredMeetingMinutesList(
  records: SavedMeetingMinutesRecord[],
  options?: { silent?: boolean }
): SavedMeetingMinutesRecord[] {
  const sanitized = sanitizeMeetingMinutesList(records) || [];
  try {
    window.localStorage.setItem(MEETING_MINUTES_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
  notifyMeetingMinutesUiUpdated();
  if (!options?.silent) {
    const latestYear = sanitized[0]?.generatedAt?.slice(0, 4);
    notifyAiMemoryUpdated('ai_history', latestYear);
  }
  return sanitized;
}

export function saveMeetingMinutesRecord(params: {
  id?: string;
  projectId: string;
  clientName?: string;
  projectName?: string;
  transcript: string;
  minutes: GeneratedMeetingMinutes;
}): SavedMeetingMinutesRecord {
  const nowIso = new Date().toISOString();
  const id =
    params.id?.trim() ||
    `meeting_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const record: SavedMeetingMinutesRecord = {
    id,
    projectId: params.projectId || '',
    ...(params.clientName?.trim() ? { clientName: params.clientName.trim() } : {}),
    ...(params.projectName?.trim() ? { projectName: params.projectName.trim() } : {}),
    title: params.minutes.title || 'Meeting Minutes',
    transcript: params.transcript.trim(),
    executiveSummary: params.minutes.executiveSummary,
    keyDecisions: params.minutes.keyDecisions,
    actionItems: params.minutes.actionItems,
    nextSteps: params.minutes.nextSteps,
    generatedAt: params.minutes.generatedAt || nowIso,
    updatedAt: nowIso,
  };

  const existing = getStoredMeetingMinutes().filter((item) => item.id !== id);
  saveStoredMeetingMinutesList([record, ...existing]);
  return record;
}

export function deleteMeetingMinutesRecord(recordId: string): SavedMeetingMinutesRecord[] {
  const existing = getStoredMeetingMinutes();
  const next = existing.filter((item) => item.id !== recordId);
  return saveStoredMeetingMinutesList(next);
}
