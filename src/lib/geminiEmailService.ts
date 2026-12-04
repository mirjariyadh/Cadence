export const GEMINI_API_KEY_STORAGE_KEY = 'cadence_gemini_api_key_v1';
export const EMAIL_SIGNATURE_STORAGE_KEY = 'cadence_email_signature_v1';
export const DEFAULT_EMAIL_SIGNATURE = 'Riyadh';
export const GEMINI_EMAIL_MODEL = 'gemini-3.5-flash-lite';

export type EmailReplyIntent =
  | 'agree'
  | 'decline'
  | 'need_info'
  | 'project_update'
  | 'custom';

export type EmailReplyTone = 'professional_polite' | 'brief_direct';

export interface EmailIntentOption {
  id: EmailReplyIntent;
  label: string;
  guidance: string;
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

export function getStoredGeminiApiKey(): string {
  try {
    return (window.localStorage.getItem(GEMINI_API_KEY_STORAGE_KEY) || '').trim();
  } catch {
    return '';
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

export function getStoredEmailSignature(): string {
  try {
    const raw = (window.localStorage.getItem(EMAIL_SIGNATURE_STORAGE_KEY) || '').trim();
    return raw || DEFAULT_EMAIL_SIGNATURE;
  } catch {
    return DEFAULT_EMAIL_SIGNATURE;
  }
}

export function saveStoredEmailSignature(signature: string): void {
  try {
    const cleaned = signature.trim().slice(0, 80);
    if (cleaned) {
      window.localStorage.setItem(EMAIL_SIGNATURE_STORAGE_KEY, cleaned);
    } else {
      window.localStorage.removeItem(EMAIL_SIGNATURE_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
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
  clientName?: string;
  projectName?: string;
  projectDeadline?: string;
  signature?: string;
  variationHint?: boolean;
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

function buildSystemInstruction(signature: string, tone: EmailReplyTone): string {
  const toneMeta =
    EMAIL_TONE_OPTIONS.find((item) => item.id === tone) || EMAIL_TONE_OPTIONS[0];

  return [
    'You are an experienced, professional BIM & Engineering specialist writing an email reply to an international client.',
    `Tone style: ${toneMeta.label} — ${toneMeta.guidance}`,
    'Writing guidelines:',
    '- Be warm, positive, clear, and naturally human.',
    '- Align directly with the pasted client message and the requested intent or custom instruction.',
    '- Do NOT use robotic filler clichés (such as "I hope this email finds you well", "Thank you for reaching out", or "Please do not hesitate to contact me").',
    '- Avoid unnecessary technical jargon unless the client message specifically calls for it.',
    '- Never invent deliverables, dates, model details, or commitments that were not stated in the client message or instructions.',
    '- Output ONLY the ready-to-send email body (no Subject line unless explicitly requested, no markdown code fences, and no introductory notes).',
    '- Start with an appropriate natural greeting using the client name if clear from the email or context.',
    `- End cleanly with a natural sign-off signed as "${signature}" (e.g., "Best regards,\n${signature}" or "Thanks,\n${signature}").`,
  ].join('\n');
}

function buildUserPrompt(params: GenerateEmailReplyParams): string {
  const intentMeta =
    EMAIL_INTENT_OPTIONS.find((item) => item.id === params.intent) || EMAIL_INTENT_OPTIONS[0];

  const sections: string[] = [];

  if (params.clientName || params.projectName) {
    const contextParts: string[] = [];
    if (params.clientName) contextParts.push(`Client: ${params.clientName}`);
    if (params.projectName) contextParts.push(`Project: ${params.projectName}`);
    if (params.projectDeadline) contextParts.push(`Project Deadline: ${params.projectDeadline}`);
    sections.push(`Workspace Context:\n${contextParts.join('\n')}`);
  }

  sections.push(`Selected Intent: ${intentMeta.label}\nIntent Guidance: ${intentMeta.guidance}`);

  const trimmedCustom = (params.customInstruction || '').trim();
  if (trimmedCustom) {
    sections.push(`Specific Instructions to Include:\n${trimmedCustom}`);
  }

  sections.push(`Incoming Client Email / Message:\n"""\n${params.clientMessage.trim()}\n"""`);

  if (params.variationHint) {
    sections.push(
      'Please craft a fresh, natural phrasing variation while keeping the exact same intent, clarity, and brevity.'
    );
  }

  sections.push('Write the reply now.');

  return sections.join('\n\n');
}

export async function generateEmailReply(params: GenerateEmailReplyParams): Promise<string> {
  const apiKey = getStoredGeminiApiKey();
  if (!apiKey) {
    throw new GeminiEmailError(
      'Add your Google AI Studio API Key in Settings & Backup to generate replies.',
      'MISSING_API_KEY'
    );
  }

  const signature = (params.signature || getStoredEmailSignature()).trim() || DEFAULT_EMAIL_SIGNATURE;
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/interactions';

  const requestBody = {
    model: GEMINI_EMAIL_MODEL,
    system_instruction: buildSystemInstruction(signature, params.tone),
    input: buildUserPrompt(params),
    store: false,
  };

  let lastError: GeminiEmailError | null = null;

  for (let attempt = 0; attempt < 2; attempt++) {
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
        'Gemini API quota or rate limit reached. Wait a moment and try again.',
        'RATE_LIMIT'
      );
    }

    if (response.status >= 500 && attempt === 0) {
      await new Promise((resolve) => window.setTimeout(resolve, 900));
      continue;
    }

    lastError = new GeminiEmailError(
      upstreamMessage || `Gemini API request failed (HTTP ${response.status}).`,
      'API_ERROR'
    );
    break;
  }

  throw (
    lastError ||
    new GeminiEmailError('Unable to generate email reply right now. Please try again.', 'API_ERROR')
  );
}
