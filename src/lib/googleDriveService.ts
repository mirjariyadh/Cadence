import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import { auth } from './firebase';

export const SCOPES = ['https://www.googleapis.com/auth/drive.file'] as const;
export const BACKUP_FILENAME = 'cadence-workspace-backup.json';

// Strict in-memory OAuth access token cache (never stored in localStorage/sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export interface DriveBackupFile {
  id: string;
  name: string;
  modifiedTime: string;
  size?: string;
}

export function initDriveAuth(
  onConnected: (user: User, token: string) => void,
  onDisconnected: () => void
) {
  return onAuthStateChanged(auth, (user) => {
    if (user && cachedAccessToken) {
      onConnected(user, cachedAccessToken);
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      onDisconnected();
    }
  });
}

export class DriveTokenExpiredError extends Error {
  constructor(message = 'Google Drive access token expired. Please sign in with Google again.') {
    super(message);
    this.name = 'DriveTokenExpiredError';
  }
}

export function isDriveTokenExpiredError(err: unknown): boolean {
  return err instanceof DriveTokenExpiredError;
}

export async function connectGoogleDrive(
  loginHint?: string | null
): Promise<{ user: User; accessToken: string }> {
  try {
    isSigningIn = true;

    if (typeof window !== 'undefined' && window.cadenceDesktop?.startExternalGoogleAuth) {
      const res = await window.cadenceDesktop.startExternalGoogleAuth({
        mode: 'drive',
        scopes: [...SCOPES],
        loginHint: loginHint || undefined,
      });
      if (!res?.ok || !res.accessToken) {
        throw new Error(
          res?.error || 'Could not obtain a Google Drive access token. Please try again.'
        );
      }
      const credential = GoogleAuthProvider.credential(
        res.idToken || null,
        res.accessToken
      );
      const result = await signInWithCredential(auth, credential);
      cachedAccessToken = res.accessToken;
      return { user: result.user, accessToken: cachedAccessToken };
    }

    const authProvider = new GoogleAuthProvider();
    for (const scope of SCOPES) {
      authProvider.addScope(scope);
    }
    if (loginHint) {
      authProvider.setCustomParameters({ login_hint: loginHint });
    } else {
      authProvider.setCustomParameters({ prompt: 'select_account' });
    }
    const result = await signInWithPopup(auth, authProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain a Google Drive access token. Please try again.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function disconnectGoogleDrive(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}

export function getCachedDriveToken(): string | null {
  return cachedAccessToken;
}

async function driveFetch(url: string, init: RequestInit = {}): Promise<Response> {
  if (!cachedAccessToken) {
    throw new DriveTokenExpiredError(
      'Google Drive session expired. Please sign in with Google again.'
    );
  }
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${cachedAccessToken}`);

  const response = await fetch(url, { ...init, headers });
  if (response.status === 401) {
    cachedAccessToken = null;
    throw new DriveTokenExpiredError(
      'Google Drive access token expired. Please sign in with Google again.'
    );
  }
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(
      `Google Drive request failed (${response.status})${errText ? `: ${errText.slice(0, 140)}` : ''}`
    );
  }
  return response;
}

export async function findDriveBackupFile(): Promise<DriveBackupFile | null> {
  const query = encodeURIComponent(
    `name='${BACKUP_FILENAME}' and trashed=false`
  );
  const fields = encodeURIComponent('files(id,name,modifiedTime,size)');
  const url = `https://www.googleapis.com/drive/v3/files?q=${query}&spaces=drive&orderBy=modifiedTime%20desc&pageSize=1&fields=${fields}`;

  const res = await driveFetch(url);
  const data = (await res.json()) as { files?: DriveBackupFile[] };
  return data.files && data.files.length > 0 ? data.files[0] : null;
}

export async function saveBackupToDrive(
  jsonContent: string,
  existingFileId?: string
): Promise<DriveBackupFile> {
  const boundary = 'cadence_drive_boundary_938471';
  const metadata = existingFileId
    ? { name: BACKUP_FILENAME, mimeType: 'application/json' }
    : { name: BACKUP_FILENAME, mimeType: 'application/json' };

  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${jsonContent}\r\n` +
    `--${boundary}--`;

  const fields = encodeURIComponent('id,name,modifiedTime,size');
  const url = existingFileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=${fields}`
    : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=${fields}`;

  const res = await driveFetch(url, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  return (await res.json()) as DriveBackupFile;
}

export async function downloadDriveBackup(fileId: string): Promise<string> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
  const res = await driveFetch(url);
  return res.text();
}

export async function deleteDriveBackupFile(fileId: string): Promise<void> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`;
  await driveFetch(url, { method: 'DELETE' });
}
