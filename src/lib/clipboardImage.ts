/**
 * Clipboard helpers for copying PNG screenshots (and combined prompt text + PNG)
 * reliably across Chromium browsers and Electron desktop.
 */

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = window.atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function base64ImageToPngBlob(mimeType: string, base64: string): Promise<Blob> {
  const normalized = (mimeType || '').toLowerCase();
  if (normalized === 'image/png') {
    return base64ToBlob(base64, 'image/png');
  }

  // Chromium / Electron ClipboardItem requires image/png.
  const dataUrl = `data:${normalized || 'image/jpeg'};base64,${base64}`;
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable for PNG conversion.'));
        return;
      }
      ctx.drawImage(img, 0, 0);
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Failed to encode screenshot as PNG.'));
        }
      }, 'image/png');
    };
    img.onerror = () => reject(new Error('Failed to decode screenshot for clipboard copy.'));
    img.src = dataUrl;
  });
}

export async function copyImageToClipboard(mimeType: string, base64: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    return false;
  }
  try {
    const pngBlob = await base64ImageToPngBlob(mimeType, base64);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    return true;
  } catch {
    return false;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image blob as data URL.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to encode image as data URL.'));
    reader.readAsDataURL(blob);
  });
}

export async function copyPromptAndImageToClipboard(
  text: string,
  mimeType: string,
  base64: string
): Promise<{ ok: boolean; mode: 'both' | 'text-only' | 'failed' }> {
  const cleanedText = text.trim();
  if (!cleanedText) {
    const imgOk = await copyImageToClipboard(mimeType, base64);
    return { ok: imgOk, mode: imgOk ? 'both' : 'failed' };
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    let pngBlob: Blob | null = null;
    const textBlob = new Blob([cleanedText], { type: 'text/plain' });

    try {
      pngBlob = await base64ImageToPngBlob(mimeType, base64);
      const pngDataUrl = await blobToDataUrl(pngBlob);
      const htmlContent = `<div><div style="white-space:pre-wrap;">${escapeHtml(cleanedText).replace(/\r?\n/g, '<br />')}</div><div style="margin-top:10px;"><img src="${pngDataUrl}" alt="Screenshot" style="max-width:100%;height:auto;display:block;" /></div></div>`;
      const htmlBlob = new Blob([htmlContent], { type: 'text/html' });

      // Rich-text editors (Word, Docs, Notion, Gmail, Outlook) read text/html
      // and paste BOTH prompt text and image together. Plain chat apps prioritize
      // image/png when both formats exist in a single clipboard item.
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': htmlBlob,
          'text/plain': textBlob,
          'image/png': pngBlob,
        }),
      ]);
      return { ok: true, mode: 'both' };
    } catch {
      // Fallback if the host rejects text/html paired with image/png.
    }

    if (pngBlob) {
      try {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': textBlob,
            'image/png': pngBlob,
          }),
        ]);
        return { ok: true, mode: 'both' };
      } catch {
        // Fall through to text-only copy below.
      }
    }
  }

  try {
    await navigator.clipboard.writeText(cleanedText);
    return { ok: true, mode: 'text-only' };
  } catch {
    return { ok: false, mode: 'failed' };
  }
}
