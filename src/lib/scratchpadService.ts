import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { auth, db } from './firebase';

export interface ScratchpadNote {
  id: string;
  userId?: string;
  title: string;
  content: string;
  projectId: string; // '' means General / All
  pinned: boolean;
  /** Local-only relative path like 'scratchpad/scratch_xxx.png' (never base64!). */
  imagePath?: string;
  imageWidth?: number;
  imageHeight?: number;
  createdAt: string;
  updatedAt: string;
}

export const SCRATCHPAD_NOTES_STORAGE_KEY = 'cadence_scratchpad_notes_v1';
export const SCRATCHPAD_DELETED_IDS_KEY = 'cadence_scratchpad_deleted_ids_v1';
export const SCRATCHPAD_UPDATED_EVENT = 'cadence:scratchpad-updated';
export const MAX_SCRATCHPAD_NOTES = 300;
const VALID_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function createScratchpadId(): string {
  return `sp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function notifyScratchpadUpdated(): void {
  try {
    window.dispatchEvent(new Event(SCRATCHPAD_UPDATED_EVENT));
  } catch {
    // Ignore non-DOM errors
  }
}

export function isValidLocalImagePath(raw?: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 260) return false;
  if (/^data:/i.test(trimmed)) return false;
  if (trimmed.includes('..')) return false;
  return /^(?:CadenceData\/)?scratchpad\/[a-zA-Z0-9._-]+$/.test(trimmed.replace(/\\/g, '/'));
}

export function sanitizeScratchpadNote(raw: unknown): ScratchpadNote | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' && VALID_DOC_ID_RE.test(obj.id.trim()) ? obj.id.trim() : '';
  if (!id) return null;
  const title = typeof obj.title === 'string' ? obj.title.slice(0, 140) : '';
  const content = typeof obj.content === 'string' ? obj.content.slice(0, 5000) : '';
  const projectId =
    typeof obj.projectId === 'string' && obj.projectId.trim().length <= 128
      ? obj.projectId.trim()
      : '';
  const rawImg = typeof obj.imagePath === 'string' ? obj.imagePath.trim() : '';
  const imagePath = isValidLocalImagePath(rawImg) ? rawImg.replace(/\\/g, '/') : undefined;
  const nowIso = new Date().toISOString();
  return {
    id,
    ...(typeof obj.userId === 'string' && obj.userId.trim()
      ? { userId: obj.userId.trim().slice(0, 128) }
      : {}),
    title,
    content,
    projectId,
    pinned: obj.pinned === true,
    ...(imagePath ? { imagePath } : {}),
    ...(typeof obj.imageWidth === 'number' && Number.isFinite(obj.imageWidth)
      ? { imageWidth: Math.round(obj.imageWidth) }
      : {}),
    ...(typeof obj.imageHeight === 'number' && Number.isFinite(obj.imageHeight)
      ? { imageHeight: Math.round(obj.imageHeight) }
      : {}),
    createdAt: typeof obj.createdAt === 'string' && obj.createdAt ? obj.createdAt.slice(0, 40) : nowIso,
    updatedAt: typeof obj.updatedAt === 'string' && obj.updatedAt ? obj.updatedAt.slice(0, 40) : nowIso,
  };
}

export function getStoredScratchpadNotes(): ScratchpadNote[] {
  try {
    const raw = window.localStorage.getItem(SCRATCHPAD_NOTES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeScratchpadNote)
      .filter((n): n is ScratchpadNote => Boolean(n))
      .slice(0, MAX_SCRATCHPAD_NOTES);
  } catch {
    return [];
  }
}

export function saveStoredScratchpadNotes(notes: ScratchpadNote[], options?: { silent?: boolean }): void {
  try {
    const cleaned = notes
      .map(sanitizeScratchpadNote)
      .filter((n): n is ScratchpadNote => Boolean(n))
      .slice(0, MAX_SCRATCHPAD_NOTES);
    window.localStorage.setItem(SCRATCHPAD_NOTES_STORAGE_KEY, JSON.stringify(cleaned));
    if (!options?.silent) {
      notifyScratchpadUpdated();
    }
  } catch {
    // Ignore storage errors
  }
}

export function getScratchpadDeletedIds(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(SCRATCHPAD_DELETED_IDS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

export function saveScratchpadDeletedIds(map: Record<string, string>): void {
  try {
    const entries = Object.entries(map)
      .filter(([k, v]) => VALID_DOC_ID_RE.test(k) && typeof v === 'string')
      .slice(-500);
    window.localStorage.setItem(SCRATCHPAD_DELETED_IDS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Ignore storage errors
  }
}

function recordDeletedScratchpadId(id: string): void {
  const map = getScratchpadDeletedIds();
  map[id] = new Date().toISOString();
  saveScratchpadDeletedIds(map);
}

export function createScratchpadNoteRecord(input: {
  title?: string;
  content?: string;
  projectId?: string;
  pinned?: boolean;
  imagePath?: string;
  imageWidth?: number;
  imageHeight?: number;
}): ScratchpadNote {
  const nowIso = new Date().toISOString();
  const uid = auth.currentUser?.uid;
  const safeImg = input.imagePath && isValidLocalImagePath(input.imagePath) ? input.imagePath : undefined;
  return {
    id: createScratchpadId(),
    ...(uid ? { userId: uid } : {}),
    title: (input.title || '').slice(0, 140),
    content: (input.content || '').slice(0, 5000),
    projectId: (input.projectId || '').trim().slice(0, 128),
    pinned: Boolean(input.pinned),
    ...(safeImg ? { imagePath: safeImg } : {}),
    ...(typeof input.imageWidth === 'number' ? { imageWidth: Math.round(input.imageWidth) } : {}),
    ...(typeof input.imageHeight === 'number' ? { imageHeight: Math.round(input.imageHeight) } : {}),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function appendQuickNoteToScratchpad(input: {
  title: string;
  content: string;
  projectId?: string;
}): ScratchpadNote {
  const note = createScratchpadNoteRecord(input);
  const existing = getStoredScratchpadNotes();
  saveStoredScratchpadNotes([note, ...existing]);
  void pushScratchpadNoteToFirestore(note);
  return note;
}

export function deleteScratchpadNoteLocally(id: string): ScratchpadNote[] {
  recordDeletedScratchpadId(id);
  const next = getStoredScratchpadNotes().filter((n) => n.id !== id);
  saveStoredScratchpadNotes(next);
  return next;
}

// ============================================================================
// LOCAL IMAGE STORAGE (Electron: CadenceData/scratchpad/ | Web: IndexedDB)
// Raw image bytes never enter localStorage, core-state.json, or Firestore.
// ============================================================================
const IDB_NAME = 'cadence_scratchpad_images_v1';
const IDB_STORE = 'images';

function openScratchpadImageDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(IDB_STORE)) {
          database.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutImage(key: string, dataUrl: string): Promise<boolean> {
  const database = await openScratchpadImageDb();
  if (!database) return false;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(dataUrl, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbGetImage(key: string): Promise<string | null> {
  const database = await openScratchpadImageDb();
  if (!database) return null;
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbDeleteImage(key: string): Promise<void> {
  const database = await openScratchpadImageDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function readImageDimensions(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || 0, height: img.naturalHeight || 0 });
    img.onerror = () => resolve({ width: 0, height: 0 });
    img.src = dataUrl;
  });
}

export async function saveScratchpadImageDataUrl(params: {
  noteId: string;
  dataUrl: string;
  backupDir?: string;
}): Promise<{ ok: boolean; relativePath?: string; width?: number; height?: number; error?: string }> {
  if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(params.dataUrl || '')) {
    return { ok: false, error: 'Unsupported image format. Paste or drop PNG, JPEG, WebP, or GIF.' };
  }

  if (window.cadenceDesktop?.saveScratchpadImage) {
    const res = await window.cadenceDesktop.saveScratchpadImage({
      noteId: params.noteId,
      dataUrl: params.dataUrl,
      backupDir: params.backupDir,
    });
    if (!res.ok || !res.relativePath) {
      return { ok: false, error: res.error || 'Could not save image to CadenceData/scratchpad/.' };
    }
    return {
      ok: true,
      relativePath: res.relativePath,
      width: res.width,
      height: res.height,
    };
  }

  // Web preview fallback: IndexedDB keeps large binary strings completely out of localStorage & Firestore
  const safeId = params.noteId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 42) || 'note';
  const relPath = `scratchpad/scratch_${safeId}_${Date.now()}.png`;
  const dims = await readImageDimensions(params.dataUrl);
  const ok = await idbPutImage(relPath, params.dataUrl);
  if (!ok) {
    return { ok: false, error: 'Could not store pasted image in local browser storage.' };
  }
  return {
    ok: true,
    relativePath: relPath,
    width: dims.width,
    height: dims.height,
  };
}

export async function loadScratchpadImageDataUrl(
  imagePath: string,
  backupDir?: string
): Promise<string | null> {
  if (!isValidLocalImagePath(imagePath)) return null;
  if (window.cadenceDesktop?.readScratchpadImage) {
    const res = await window.cadenceDesktop.readScratchpadImage({ imagePath, backupDir });
    if (res.ok && res.exists && res.dataUrl) {
      return res.dataUrl;
    }
  }
  return idbGetImage(imagePath.replace(/\\/g, '/'));
}

export async function deleteScratchpadImageFile(
  imagePath?: string,
  backupDir?: string
): Promise<void> {
  if (!imagePath || !isValidLocalImagePath(imagePath)) return;
  if (window.cadenceDesktop?.deleteScratchpadImage) {
    try {
      await window.cadenceDesktop.deleteScratchpadImage({ imagePath, backupDir });
    } catch {
      // Ignore disk unlink failures
    }
  }
  await idbDeleteImage(imagePath.replace(/\\/g, '/'));
}

// ============================================================================
// LIGHTWEIGHT EVENT-DRIVEN FIRESTORE METADATA SYNC (NO RAW IMAGE BYTES!)
// ============================================================================
export async function pushScratchpadNoteToFirestore(note: ScratchpadNote): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !VALID_DOC_ID_RE.test(note.id)) return;
  const safeImagePath = note.imagePath && isValidLocalImagePath(note.imagePath) ? note.imagePath : '';
  try {
    await setDoc(
      doc(db, 'scratchpadNotes', note.id),
      {
        userId: user.uid,
        title: note.title.slice(0, 140),
        content: note.content.slice(0, 5000),
        projectId: note.projectId.slice(0, 128),
        pinned: Boolean(note.pinned),
        imagePath: safeImagePath,
        createdAt: note.createdAt,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {
    // Offline or rules pending — note remains safely saved locally
  }
}

export async function deleteScratchpadNoteFromFirestore(noteId: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !VALID_DOC_ID_RE.test(noteId)) return;
  try {
    await deleteDoc(doc(db, 'scratchpadNotes', noteId));
  } catch {
    // Offline or not yet pushed — tombstone prevents re-pull
  }
}

export async function pullScratchpadNotesFromFirestore(): Promise<ScratchpadNote[] | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;
  try {
    const q = query(
      collection(db, 'scratchpadNotes'),
      where('userId', '==', user.uid),
      limit(200)
    );
    const snap = await getDocs(q);
    if (snap.empty) return getStoredScratchpadNotes();

    const localNotes = getStoredScratchpadNotes();
    const deletedMap = getScratchpadDeletedIds();
    const mergedMap = new Map<string, ScratchpadNote>();
    for (const ln of localNotes) {
      mergedMap.set(ln.id, ln);
    }

    let changed = false;
    snap.forEach((docSnap) => {
      const id = docSnap.id;
      if (deletedMap[id]) return;
      const data = docSnap.data();
      const updatedIso =
        data.updatedAt && typeof data.updatedAt.toDate === 'function'
          ? data.updatedAt.toDate().toISOString()
          : typeof data.updatedAt === 'string'
            ? data.updatedAt
            : new Date().toISOString();
      const remoteNote = sanitizeScratchpadNote({
        id,
        userId: data.userId,
        title: data.title,
        content: data.content,
        projectId: data.projectId,
        pinned: data.pinned,
        imagePath: data.imagePath,
        createdAt: data.createdAt,
        updatedAt: updatedIso,
      });
      if (!remoteNote) return;

      const existing = mergedMap.get(id);
      if (!existing || remoteNote.updatedAt > existing.updatedAt) {
        mergedMap.set(id, {
          ...remoteNote,
          // Keep local image dimensions if we already have them
          imageWidth: existing?.imageWidth,
          imageHeight: existing?.imageHeight,
        });
        changed = true;
      }
    });

    if (changed) {
      const next = Array.from(mergedMap.values()).sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt)
      );
      saveStoredScratchpadNotes(next, { silent: true });
      return next;
    }
    return localNotes;
  } catch {
    return null;
  }
}
