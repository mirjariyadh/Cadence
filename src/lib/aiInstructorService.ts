import {
  callGeminiStructuredJson,
  GeminiEmailError,
  type GeminiInlineImage,
} from './geminiEmailService';

export type AiInstructorTarget = 'claude_mcp_bim' | 'antigravity_coding' | 'general_ai';

export type AiInstructorTag =
  | 'revit_modeling'
  | 'mep_clash'
  | 'family_creation'
  | 'scan_to_bim'
  | 'cad_2d_sheets'
  | 'revit_api_pyrevit';

export type AiInstructorOutputLang = 'en' | 'bn';

export type BimUnits = 'imperial' | 'metric';
export type BimSoftware = 'revit' | 'autocad' | 'navisworks';
export type BimSoftwareVersion = '2024' | '2025' | '2026' | '2027';

export interface BimContextConfig {
  units: BimUnits;
  software: BimSoftware;
  softwareVersion: BimSoftwareVersion;
}

export const BIM_UNITS_OPTIONS: ReadonlyArray<{ id: BimUnits; label: string }> = [
  { id: 'imperial', label: 'Imperial (ft/in)' },
  { id: 'metric', label: 'Metric (mm/m)' },
];

export const BIM_SOFTWARE_OPTIONS: ReadonlyArray<{ id: BimSoftware; label: string }> = [
  { id: 'revit', label: 'Revit' },
  { id: 'autocad', label: 'AutoCAD' },
  { id: 'navisworks', label: 'Navisworks' },
];

export const BIM_SOFTWARE_VERSION_OPTIONS: ReadonlyArray<BimSoftwareVersion> = [
  '2024',
  '2025',
  '2026',
  '2027',
];

export const DEFAULT_BIM_CONTEXT: BimContextConfig = {
  units: 'imperial',
  software: 'revit',
  softwareVersion: '2025',
};

export interface AiInstructorTargetMeta {
  id: AiInstructorTarget;
  label: string;
  shortLabel: string;
  guidance: string;
}

export interface AiInstructorTagMeta {
  id: AiInstructorTag;
  label: string;
  promptRule: string;
}

export const AI_INSTRUCTOR_TARGETS: readonly AiInstructorTargetMeta[] = [
  {
    id: 'claude_mcp_bim',
    label: 'Claude (MCP / BIM)',
    shortLabel: 'Claude MCP',
    guidance:
      'Target is Claude operating silently on a live BIM/Revit model via MCP tools. Automatically enforce strict silent MCP execution: do NOT dump raw code, verbose walkthroughs, or step-by-step narration; verify project units and active level/view first; preserve existing model integrity and unaffected elements; check levels, grids, and alignments accurately; flag any unclear PDF/CAD/point-cloud details instead of guessing; and respond with a brief confirmation summary only.',
  },
  {
    id: 'antigravity_coding',
    label: 'Antigravity (Coding / Revit API)',
    shortLabel: 'Antigravity',
    guidance:
      'Target is Antigravity executing Revit API (C# / Python / pyRevit) or BIM automation scripts. State exact objectives, transaction safety, element/parameter validation, edge cases, and verification expectations concisely without fluff.',
  },
  {
    id: 'general_ai',
    label: 'General AI',
    shortLabel: 'General AI',
    guidance:
      'Target is a general-purpose AI assistant helping with BIM/CAD workflows. Write a crisp, structured, unambiguous English instruction that gets straight to the required deliverable with zero conversational filler.',
  },
];

export const AI_INSTRUCTOR_TAGS: readonly AiInstructorTagMeta[] = [
  {
    id: 'revit_modeling',
    label: 'Revit Modeling',
    promptRule:
      'Discipline: Revit architectural/structural modeling. Specify level associations, base/top constraints, wall/grid/element placement accuracy, and clean type naming.',
  },
  {
    id: 'mep_clash',
    label: 'MEP / Clash',
    promptRule:
      'Discipline: MEP modeling and clash coordination. Preserve clearances, slope/elevation constraints, system connectivity, and flag hard clashes or missing routing data.',
  },
  {
    id: 'family_creation',
    label: 'Family Creation',
    promptRule:
      'Discipline: Parametric Revit family creation. Define reference planes, locked dimensions, instance vs. type parameters, subcategories, origin points, and flex-test stability.',
  },
  {
    id: 'scan_to_bim',
    label: 'Scan-to-BIM',
    promptRule:
      'Discipline: Scan-to-BIM point cloud modeling. Align to survey/shared coordinates and reference levels, match visible geometry within tolerance, and flag occluded or ambiguous zones instead of guessing.',
  },
  {
    id: 'cad_2d_sheets',
    label: '2D CAD / Sheets',
    promptRule:
      'Discipline: 2D CAD drafting and Revit sheet documentation. Maintain layer/lineweight standards, view scales, annotation tags, dimension clarity, title blocks, and sheet numbering consistency.',
  },
  {
    id: 'revit_api_pyrevit',
    label: 'Revit API / pyRevit',
    promptRule:
      'Discipline: Revit API / pyRevit automation. Handle Transactions cleanly, filter via FilteredElementCollector, respect document units internally (feet), avoid modifying locked/pinned elements unintentionally, and report affected element counts.',
  },
];

export interface AiInstructorImageAttachment {
  id: string;
  name: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  /** Raw base64 payload without data: prefix (sent only at generation time, never stored in history). */
  data: string;
  sizeBytes: number;
}

export const MAX_AI_INSTRUCTOR_IMAGES = 4;
export const ALLOWED_AI_INSTRUCTOR_IMAGE_TYPES = new Set<string>([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export interface AiInstructorHistoryItem {
  id: string;
  target: AiInstructorTarget;
  tags: AiInstructorTag[];
  bimContext?: BimContextConfig;
  input: string;
  prompt: string;
  promptBn?: string;
  /** Lightweight metadata only — raw image base64 is never persisted in history or Firestore. */
  imageCount?: number;
  createdAt: string;
}

export const AI_INSTRUCTOR_HISTORY_KEY = 'cadence_ai_instructor_history_v1';
export const AI_INSTRUCTOR_UPDATED_EVENT = 'cadence:ai-instructor-updated';
export const MAX_AI_INSTRUCTOR_HISTORY = 15;

const VALID_TARGETS = new Set<string>(AI_INSTRUCTOR_TARGETS.map((t) => t.id));
const VALID_TAGS = new Set<string>(AI_INSTRUCTOR_TAGS.map((t) => t.id));
const VALID_UNITS = new Set<string>(BIM_UNITS_OPTIONS.map((o) => o.id));
const VALID_SOFTWARES = new Set<string>(BIM_SOFTWARE_OPTIONS.map((o) => o.id));
const VALID_VERSIONS = new Set<string>(BIM_SOFTWARE_VERSION_OPTIONS);

export function getBimContextLabels(ctx: BimContextConfig): {
  unitsLabel: string;
  softwareLabel: string;
} {
  const baseApp = BIM_SOFTWARE_OPTIONS.find((o) => o.id === ctx.software)?.label || 'Revit';
  const version = VALID_VERSIONS.has(ctx.softwareVersion)
    ? ctx.softwareVersion
    : DEFAULT_BIM_CONTEXT.softwareVersion;
  return {
    unitsLabel: BIM_UNITS_OPTIONS.find((o) => o.id === ctx.units)?.label || 'Imperial (ft/in)',
    softwareLabel: `${baseApp} ${version}`,
  };
}

export function sanitizeBimContext(raw: unknown): BimContextConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_BIM_CONTEXT };
  const obj = raw as Record<string, unknown>;
  const rawSoftware = typeof obj.software === 'string' ? obj.software : '';
  const migratedSoftware: BimSoftware =
    rawSoftware === 'revit_2024'
      ? 'revit'
      : VALID_SOFTWARES.has(rawSoftware)
        ? (rawSoftware as BimSoftware)
        : DEFAULT_BIM_CONTEXT.software;
  const rawVersion = typeof obj.softwareVersion === 'string' ? obj.softwareVersion : '';
  const migratedVersion: BimSoftwareVersion = VALID_VERSIONS.has(rawVersion)
    ? (rawVersion as BimSoftwareVersion)
    : rawSoftware === 'revit_2024'
      ? '2024'
      : DEFAULT_BIM_CONTEXT.softwareVersion;

  return {
    units:
      typeof obj.units === 'string' && VALID_UNITS.has(obj.units)
        ? (obj.units as BimUnits)
        : DEFAULT_BIM_CONTEXT.units,
    software: migratedSoftware,
    softwareVersion: migratedVersion,
  };
}

export function notifyAiInstructorUpdated(): void {
  try {
    window.dispatchEvent(new Event(AI_INSTRUCTOR_UPDATED_EVENT));
  } catch {
    // Ignore non-DOM errors
  }
}

export function sanitizeAiInstructorHistoryItem(raw: unknown): AiInstructorHistoryItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 120) : '';
  const target =
    typeof item.target === 'string' && VALID_TARGETS.has(item.target)
      ? (item.target as AiInstructorTarget)
      : null;
  const input = typeof item.input === 'string' ? item.input.slice(0, 4000) : '';
  const prompt = typeof item.prompt === 'string' ? item.prompt.slice(0, 8000) : '';
  const createdAt =
    typeof item.createdAt === 'string' && item.createdAt.trim()
      ? item.createdAt.trim().slice(0, 40)
      : new Date().toISOString();

  if (!id || !target || !prompt.trim()) return null;

  const tags: AiInstructorTag[] = Array.isArray(item.tags)
    ? Array.from(
        new Set(
          item.tags.filter((t): t is AiInstructorTag => typeof t === 'string' && VALID_TAGS.has(t))
        )
      )
    : [];

  const bimContext = item.bimContext ? sanitizeBimContext(item.bimContext) : undefined;
  const promptBn =
    typeof item.promptBn === 'string' && item.promptBn.trim()
      ? item.promptBn.trim().slice(0, 8000)
      : undefined;
  const imageCount =
    typeof item.imageCount === 'number' &&
    Number.isFinite(item.imageCount) &&
    item.imageCount > 0
      ? Math.min(MAX_AI_INSTRUCTOR_IMAGES, Math.floor(item.imageCount))
      : undefined;

  return {
    id,
    target,
    tags,
    ...(bimContext ? { bimContext } : {}),
    input,
    prompt,
    ...(promptBn ? { promptBn } : {}),
    ...(imageCount ? { imageCount } : {}),
    createdAt,
  };
}

export function getStoredAiInstructorHistory(): AiInstructorHistoryItem[] {
  try {
    const raw = window.localStorage.getItem(AI_INSTRUCTOR_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeAiInstructorHistoryItem)
      .filter((item): item is AiInstructorHistoryItem => Boolean(item))
      .slice(0, MAX_AI_INSTRUCTOR_HISTORY);
  } catch {
    return [];
  }
}

export function saveStoredAiInstructorHistory(
  items: AiInstructorHistoryItem[],
  options?: { silent?: boolean }
): void {
  try {
    const cleaned = items
      .map(sanitizeAiInstructorHistoryItem)
      .filter((item): item is AiInstructorHistoryItem => Boolean(item))
      .slice(0, MAX_AI_INSTRUCTOR_HISTORY);
    window.localStorage.setItem(AI_INSTRUCTOR_HISTORY_KEY, JSON.stringify(cleaned));
    if (!options?.silent) {
      notifyAiInstructorUpdated();
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function addAiInstructorHistoryItem(entry: {
  target: AiInstructorTarget;
  tags: AiInstructorTag[];
  bimContext: BimContextConfig;
  input: string;
  prompt: string;
  promptBn?: string;
  imageCount?: number;
}): AiInstructorHistoryItem[] {
  const trimmedPrompt = entry.prompt.trim();
  const trimmedPromptBn = entry.promptBn?.trim() || '';
  const existing = getStoredAiInstructorHistory();
  const duplicateIdx = existing.findIndex(
    (item) => item.prompt.trim() === trimmedPrompt && item.target === entry.target
  );
  const existingPromptBn = duplicateIdx >= 0 ? existing[duplicateIdx].promptBn : undefined;
  const finalPromptBn = (trimmedPromptBn || existingPromptBn || '').slice(0, 8000);
  const existingImageCount = duplicateIdx >= 0 ? existing[duplicateIdx].imageCount : undefined;
  const normalizedImageCount =
    typeof entry.imageCount === 'number' && entry.imageCount > 0
      ? Math.min(MAX_AI_INSTRUCTOR_IMAGES, Math.floor(entry.imageCount))
      : existingImageCount;
  const newItem: AiInstructorHistoryItem = {
    id:
      duplicateIdx >= 0
        ? existing[duplicateIdx].id
        : `aiinst_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    target: entry.target,
    tags: Array.from(new Set(entry.tags.filter((t) => VALID_TAGS.has(t)))),
    bimContext: sanitizeBimContext(entry.bimContext),
    input: entry.input.trim().slice(0, 4000),
    prompt: trimmedPrompt.slice(0, 8000),
    ...(finalPromptBn ? { promptBn: finalPromptBn } : {}),
    ...(normalizedImageCount ? { imageCount: normalizedImageCount } : {}),
    createdAt: new Date().toISOString(),
  };
  const rest = existing.filter((item) => item.id !== newItem.id);
  const next = [newItem, ...rest].slice(0, MAX_AI_INSTRUCTOR_HISTORY);
  saveStoredAiInstructorHistory(next);
  return next;
}

export function removeAiInstructorHistoryItem(id: string): AiInstructorHistoryItem[] {
  const next = getStoredAiInstructorHistory().filter((item) => item.id !== id);
  saveStoredAiInstructorHistory(next);
  return next;
}

export function clearAiInstructorHistory(): AiInstructorHistoryItem[] {
  saveStoredAiInstructorHistory([]);
  return [];
}

/**
 * Ensures the explicit BIM context (Software, Units, LOD) and automatic silent MCP
 * guardrails for Claude (MCP / BIM) are always present in the final prompt.
 */
export function ensureInstructorGuardrails(
  rawPrompt: string,
  target: AiInstructorTarget,
  bimContext: BimContextConfig
): string {
  const cleaned = rawPrompt.trim();
  if (!cleaned) return '';

  const { unitsLabel, softwareLabel } = getBimContextLabels(bimContext);
  const additions: string[] = [];

  const hasUnits =
    bimContext.units === 'imperial'
      ? /\b(imperial|ft|feet|inch|in\b)/i.test(cleaned)
      : /\b(metric|mm\b|millimet|meter|m\b)/i.test(cleaned);
  const hasSoftware = new RegExp(softwareLabel.split(' ')[0], 'i').test(cleaned);

  if (!hasUnits || !hasSoftware) {
    additions.push(`Context: ${softwareLabel} | Units: ${unitsLabel}.`);
  }

  if (target === 'claude_mcp_bim') {
    const hasIntegrity = /\b(preserve|integrity|existing elements|unaffected)\b/i.test(cleaned);
    const hasFlag = /\b(flag|unclear|ambiguous)\b/i.test(cleaned);
    const hasSilent = /\b(no code|do not dump|without dumping|brief confirmation|silently)\b/i.test(
      cleaned
    );
    if (!hasIntegrity || !hasFlag || !hasSilent) {
      additions.push(
        `Execution & Guardrails: Execute silently via MCP tools with no raw code dumps or narration. Verify project units (${unitsLabel}) and active level/view first, preserve existing model integrity, check levels and alignments accurately, flag any unclear details instead of guessing, and return only a brief confirmation summary.`
      );
    }
  }

  return additions.length > 0 ? `${cleaned}\n\n${additions.join('\n')}` : cleaned;
}

export function ensureInstructorGuardrailsBn(
  rawPromptBn: string,
  target: AiInstructorTarget,
  bimContext: BimContextConfig
): string {
  const cleaned = rawPromptBn.trim();
  if (!cleaned) return '';

  const { unitsLabel, softwareLabel } = getBimContextLabels(bimContext);
  const additions: string[] = [];

  const hasUnits =
    bimContext.units === 'imperial'
      ? /\b(imperial|ft|feet|inch|in\b)|ফুট|ইঞ্চি/i.test(cleaned)
      : /\b(metric|mm\b|millimet|meter|m\b)|মিমি|মিটার/i.test(cleaned);
  const hasSoftware = new RegExp(softwareLabel.split(' ')[0], 'i').test(cleaned);

  if (!hasUnits || !hasSoftware) {
    additions.push(`Context: ${softwareLabel} | Units: ${unitsLabel}.`);
  }

  if (target === 'claude_mcp_bim') {
    const hasIntegrity = /অখণ্ডতা|মডেল.*অক্ষুণ্ণ|অপরিবর্তিত|preserve|integrity/i.test(cleaned);
    const hasFlag = /অস্পষ্ট|উল্লেখ করুন|চিহ্নিত|flag|unclear/i.test(cleaned);
    const hasSilent = /কোড.*না|সংক্ষিপ্ত নিশ্চিতকরণ|সাইলেন্ট|silent|MCP/i.test(cleaned);
    if (!hasIntegrity || !hasFlag || !hasSilent) {
      additions.push(
        `Execution & Guardrails: MCP tools ব্যবহার করে silently execute করুন—কোনো raw code বা লম্বা explanation দেবেন না। প্রথমে project units (${unitsLabel}) ও active Level/View verify করুন, existing model integrity preserve করুন, Levels ও alignments সঠিকভাবে check করুন, কোনো unclear detail guess না করে flag করুন এবং শেষে শুধু brief confirmation দিন।`
      );
    }
  }

  return additions.length > 0 ? `${cleaned}\n\n${additions.join('\n')}` : cleaned;
}

const INSTRUCTOR_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    promptEn: {
      type: 'STRING',
      description:
        'Concise, direct, unambiguous, execution-ready English BIM/CAD engineering prompt with zero greetings, fluff, or explanations.',
    },
    promptBn: {
      type: 'STRING',
      description:
        'Concise, direct, execution-ready mixed Bangla + English BIM/CAD prompt: natural Bengali sentence structure while keeping ALL engineering, modeling, BIM/CAD, software, element, parameter, constraint, file, and unit terms in exact English (e.g., Wall, Grid, Level, Base Constraint, Top Constraint, Family, Reference Plane, MEP, Clash, Sheet, View Scale, Linked PDF, Point Cloud, MCP, Transaction, Imperial (ft/in)) so AI tools interpret every technical term accurately.',
    },
  },
  required: ['promptEn', 'promptBn'],
};

export interface GeneratedInstructorPrompts {
  promptEn: string;
  promptBn: string;
}

export async function generateInstructorPrompt(params: {
  target: AiInstructorTarget;
  tags: AiInstructorTag[];
  bimContext: BimContextConfig;
  input: string;
  images?: AiInstructorImageAttachment[];
}): Promise<GeneratedInstructorPrompts> {
  const rawInput = params.input.trim();
  const inlineImages: GeminiInlineImage[] = (params.images || [])
    .slice(0, MAX_AI_INSTRUCTOR_IMAGES)
    .filter((img) => img && img.data && ALLOWED_AI_INSTRUCTOR_IMAGE_TYPES.has(img.mimeType))
    .map((img) => ({ mimeType: img.mimeType, data: img.data }));

  if (!rawInput && inlineImages.length === 0) {
    throw new Error('Enter your Banglish/Bangla instruction or attach a screenshot first.');
  }

  const targetMeta =
    AI_INSTRUCTOR_TARGETS.find((t) => t.id === params.target) || AI_INSTRUCTOR_TARGETS[0];
  const activeTags = AI_INSTRUCTOR_TAGS.filter((tag) => params.tags.includes(tag.id));
  const { unitsLabel, softwareLabel } = getBimContextLabels(params.bimContext);
  const hasImages = inlineImages.length > 0;

  const systemInstruction = [
    'You are a precision prompt compiler for a senior BIM / CAD / Revit modeler.',
    'Translate the user input (which may be written in Banglish, Bengali script, English, or a mix) into TWO equivalent concise, direct, unambiguous, execution-ready BIM/CAD prompts:',
    '1. "promptEn": Natural, crisp engineering English.',
    '2. "promptBn": Natural, crisp mixed Bangla + English (Bengali script for connecting words/actions, exact English for ALL engineering and modeling terms). NEVER transliterate or translate technical BIM/CAD terms into pure Bengali—keep terms like Wall, Grid, Level, Base/Top Constraint, Floor Plan, Linked PDF, Point Cloud, Family, Type/Instance Parameter, Reference Plane, MEP, Clash Detection, Duct, Pipe, Sheet, View Scale, Dimension, Tag, Annotation, Alignment, Transaction, FilteredElementCollector, MCP, Software name/version, and Unit labels in English so an AI can execute them unambiguously. Example style: "Linked PDF দেখে Floor Plan এর সব Wall ও Grid model করুন। প্রতিটি Wall এর Base Constraint ও Top Constraint সঠিক Level এ align করুন এবং কোনো unclear detail থাকলে guess না করে flag করুন।"',
    'STRICT OUTPUT RULES:',
    '- Return ONLY valid JSON with two keys: "promptEn" and "promptBn".',
    '- Zero greetings, zero meta commentary, zero filler, zero intro prefixes in either language.',
    '- Explicitly incorporate the selected BIM Context specs into BOTH prompts:',
    `  * Software: ${softwareLabel}`,
    `  * Units: ${unitsLabel}`,
    '- Preserve every technical term, file reference, element type, dimension, level, count, and constraint mentioned by the user. Never invent specs or numbers.',
    ...(hasImages
      ? [
          'ATTACHED IMAGE INSPECTION (CRITICAL):',
          `- Carefully inspect all ${inlineImages.length} attached screenshot(s)/drawing(s) for concrete visual details: element IDs, room/door/window/equipment tags, grid lines, level names, dimensions/elevations, pipe/duct sizes and routing, redline/cloud markups, error dialogs, property palette values, and visible clashes or misalignments.`,
          '- Incorporate those exact readable values and spatial references directly into BOTH "promptEn" and "promptBn". Do NOT fabricate unreadable text—explicitly note/flag anything blurry or unclear.',
        ]
      : []),
    '- Format cleanly with short imperative lines or concise bullet constraints when multiple requirements exist.',
    `Target AI profile: ${targetMeta.label}. ${targetMeta.guidance}`,
    ...(activeTags.length > 0
      ? ['Active BIM discipline rules:', ...activeTags.map((t) => `- ${t.promptRule}`)]
      : []),
  ].join('\n');

  const userPayload = [
    `BIM Context: Software=${softwareLabel}, Units=${unitsLabel}`,
    ...(hasImages ? [`Attached images: ${inlineImages.length} screenshot(s)/drawing(s) included.`] : []),
    rawInput
      ? `Raw Banglish / Bangla instruction:\n${rawInput}`
      : 'No text typed — inspect the attached screenshot(s)/markup(s) and compile an execution-ready BIM/CAD prompt describing the required action(s).',
  ].join('\n\n');

  const rawJson = await callGeminiStructuredJson({
    systemInstruction,
    input: userPayload,
    ...(hasImages ? { images: inlineImages } : {}),
    responseSchema: INSTRUCTOR_RESPONSE_SCHEMA,
    maxOutputTokens: 2048,
  });

  let parsed: { promptEn?: string; promptBn?: string; prompt?: string } | null = null;
  try {
    parsed = JSON.parse(rawJson) as { promptEn?: string; promptBn?: string; prompt?: string };
  } catch {
    throw new GeminiEmailError(
      'AI returned an unexpected format. Please click Generate Prompt again.',
      'API_ERROR'
    );
  }

  const translatedEn =
    typeof parsed?.promptEn === 'string' && parsed.promptEn.trim()
      ? parsed.promptEn.trim()
      : typeof parsed?.prompt === 'string'
        ? parsed.prompt.trim()
        : '';
  const translatedBn = typeof parsed?.promptBn === 'string' ? parsed.promptBn.trim() : '';

  if (!translatedEn) {
    throw new GeminiEmailError('AI returned an empty prompt. Please try again.', 'API_ERROR');
  }

  return {
    promptEn: ensureInstructorGuardrails(translatedEn, params.target, params.bimContext),
    promptBn: translatedBn
      ? ensureInstructorGuardrailsBn(translatedBn, params.target, params.bimContext)
      : '',
  };
}
