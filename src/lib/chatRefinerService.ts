import { callGeminiStructuredJson, GeminiEmailError } from './geminiEmailService';

export type ChatRefinerPlatform = 'fiverr' | 'upwork' | 'whatsapp';

export interface ChatRefinerPlatformMeta {
  id: ChatRefinerPlatform;
  label: string;
  guidance: string;
}

export const CHAT_REFINER_PLATFORMS: readonly ChatRefinerPlatformMeta[] = [
  {
    id: 'fiverr',
    label: 'Fiverr',
    guidance:
      'Keep replies warm, reassuring, structured, and safe for Fiverr chat (never mention off-platform payments or external contact info).',
  },
  {
    id: 'upwork',
    label: 'Upwork',
    guidance:
      'Use crisp, confident, business-ready freelance language tailored to Upwork messages and milestone/scope clarity.',
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    guidance:
      'Keep messages natural, brief, scannable, and mobile-friendly—avoid stiff formal email greetings or sign-offs.',
  },
];

export interface RefinedChatVariations {
  friendly: string;
  short: string;
  boundary: string;
}

export interface ChatRefinerHistoryItem {
  id: string;
  platform: ChatRefinerPlatform;
  roughInput: string;
  clientContext: string;
  variations: RefinedChatVariations;
  createdAt: string;
}

export const CHAT_REFINER_HISTORY_KEY = 'cadence_chat_refiner_history_v1';
export const MAX_CHAT_REFINER_HISTORY = 10;

export function getStoredChatRefinerHistory(): ChatRefinerHistoryItem[] {
  try {
    const raw = window.localStorage.getItem(CHAT_REFINER_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is ChatRefinerHistoryItem => {
        if (!item || typeof item !== 'object') return false;
        const v = item.variations;
        return (
          typeof item.id === 'string' &&
          (item.platform === 'fiverr' ||
            item.platform === 'upwork' ||
            item.platform === 'whatsapp') &&
          typeof item.roughInput === 'string' &&
          v &&
          typeof v.friendly === 'string' &&
          typeof v.short === 'string' &&
          typeof v.boundary === 'string' &&
          typeof item.createdAt === 'string'
        );
      })
      .slice(0, MAX_CHAT_REFINER_HISTORY);
  } catch {
    return [];
  }
}

export function saveStoredChatRefinerHistory(items: ChatRefinerHistoryItem[]): void {
  try {
    window.localStorage.setItem(
      CHAT_REFINER_HISTORY_KEY,
      JSON.stringify(items.slice(0, MAX_CHAT_REFINER_HISTORY))
    );
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function addChatRefinerHistoryItem(
  entry: Omit<ChatRefinerHistoryItem, 'id' | 'createdAt'>
): ChatRefinerHistoryItem[] {
  const newItem: ChatRefinerHistoryItem = {
    id: `cr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    platform: entry.platform,
    roughInput: entry.roughInput.slice(0, 2000),
    clientContext: entry.clientContext.slice(0, 2000),
    variations: entry.variations,
    createdAt: new Date().toISOString(),
  };
  const next = [newItem, ...getStoredChatRefinerHistory()].slice(0, MAX_CHAT_REFINER_HISTORY);
  saveStoredChatRefinerHistory(next);
  return next;
}

export function removeChatRefinerHistoryItem(id: string): ChatRefinerHistoryItem[] {
  const next = getStoredChatRefinerHistory().filter((item) => item.id !== id);
  saveStoredChatRefinerHistory(next);
  return next;
}

const REFINER_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    friendly: {
      type: 'STRING',
      description: 'Warm, collaborative, professional ready-to-send reply.',
    },
    short: {
      type: 'STRING',
      description: 'Concise, direct ready-to-send chat reply getting straight to the point.',
    },
    boundary: {
      type: 'STRING',
      description:
        'Polite, firm reply that clarifies scope, timelines, extra revisions, or asks for explicit approval before proceeding.',
    },
  },
  required: ['friendly', 'short', 'boundary'],
};

export async function refineChatMessage(params: {
  platform: ChatRefinerPlatform;
  roughInput: string;
  clientContext?: string;
}): Promise<RefinedChatVariations> {
  const rough = params.roughInput.trim();
  if (!rough) {
    throw new Error('Enter a rough message or note first.');
  }

  const platformMeta =
    CHAT_REFINER_PLATFORMS.find((p) => p.id === params.platform) || CHAT_REFINER_PLATFORMS[0];
  const contextText = (params.clientContext || '').trim();

  const systemInstruction = [
    'You are an expert freelance communication editor helping a BIM/CAD engineer polish quick chat replies.',
    'The user rough input may be written in English, Bangla (Bengali script), or Banglish (Bengali written in Latin letters), or a mix.',
    'ALWAYS output all 3 refined variations in crisp, natural, ready-to-send English (unless the client message context itself is purely in another language and clearly expects that language).',
    'Preserve every technical detail, file name, deadline, measurement, hour count, and price from the user note—never invent facts, dates, or fees.',
    `Target platform: ${platformMeta.label}. ${platformMeta.guidance}`,
    'Return ONLY valid JSON with keys: "friendly", "short", and "boundary".',
    '- "friendly": Warm, collaborative, helpful tone while remaining concise and ready to send.',
    '- "short": Ultra-concise and direct (1-3 short sentences), ideal for fast chat.',
    '- "boundary": Polite yet firm tone clarifying scope, extra work, realistic timeline, or requesting confirmation/approval before starting.',
  ].join('\n');

  const inputParts = [
    contextText ? `Client message context (for understanding only):\n${contextText}` : '',
    `User rough note to refine:\n${rough}`,
  ].filter(Boolean);

  const rawJson = await callGeminiStructuredJson({
    systemInstruction,
    input: inputParts.join('\n\n'),
    responseSchema: REFINER_RESPONSE_SCHEMA,
    maxOutputTokens: 768,
  });

  let parsed: Partial<RefinedChatVariations> | null = null;
  try {
    parsed = JSON.parse(rawJson) as Partial<RefinedChatVariations>;
  } catch {
    throw new GeminiEmailError(
      'AI returned an unexpected format. Please click Refine Message again.',
      'API_ERROR'
    );
  }

  const friendly = String(parsed?.friendly || '').trim();
  const short = String(parsed?.short || '').trim();
  const boundary = String(parsed?.boundary || '').trim();

  if (!friendly || !short || !boundary) {
    throw new GeminiEmailError(
      'AI did not return all 3 reply variations. Please try again.',
      'API_ERROR'
    );
  }

  return { friendly, short, boundary };
}
