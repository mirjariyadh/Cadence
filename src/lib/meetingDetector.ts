import type {
  CadenceDesktopDisplayContext,
  CadenceDesktopWindowInfo,
} from '../types/desktop';

export type MeetingPlatform = 'teams' | 'zoom' | 'meet';

export interface DetectedMeetingCall {
  platform: MeetingPlatform;
  platformLabel: 'Microsoft Teams' | 'Zoom' | 'Google Meet';
  meetingTitle: string;
  windowTitle: string;
  appName: string;
  signature: string;
  confidence: 'high' | 'medium';
}

const BROWSER_APP_RE =
  /(chrome|msedge|edge|firefox|brave|opera|vivaldi|arc|safari|chromium|thorium|waterfox|zen)/i;

const ZOOM_APP_RE = /(^zoom(\.exe|\.us)?$|^cpthost(\.exe)?$|zoom\.us|zoom workplace)/i;

const TEAMS_APP_RE = /(^ms-teams(\.exe)?$|^teams(\.exe)?$|microsoft teams)/i;

// Standard non-call top-level navigation prefixes in Microsoft Teams main window
const TEAMS_IDLE_NAV_PREFIXES = new Set([
  'chat',
  'activity',
  'calendar',
  'teams',
  'calls',
  'files',
  'apps',
  'feed',
  'help',
  'settings',
  'notifications',
  'new chat',
  'search',
  'meet',
  'onedrive',
  'planner',
  'assignments',
  'grades',
  'shifts',
  'walkie talkie',
  'approvals',
  'workflows',
  'community',
  'communities',
  'people',
  'notes',
  'microsoft teams',
  'teams and channels',
]);

// Strip trailing browser suffix like " - Google Chrome", " — Mozilla Firefox", " - Work - Microsoft Edge"
function stripBrowserSuffix(rawTitle: string): string {
  return rawTitle
    .replace(
      /\s+[-–—|]\s+(google chrome|microsoft edge|mozilla firefox|brave|opera|vivaldi|arc|safari|chromium)(\s*[-–—|].*)?$/i,
      ''
    )
    .replace(/\s+[-–—]\s+(personal|work|profile\s+\d+)\s*$/i, '')
    .trim();
}

function normalizeSignaturePart(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function detectGoogleMeet(win: CadenceDesktopWindowInfo): DetectedMeetingCall | null {
  const rawTitle = (win.title || '').trim();
  const appName = (win.appName || '').trim();
  if (!rawTitle) return null;

  const isBrowserOrMeetPwa =
    BROWSER_APP_RE.test(appName) ||
    /google\s*meet|^meet$/i.test(appName) ||
    /\bmeet\s*[-–—]\s*[a-z]{3}-[a-z]{4}-[a-z]{3}\b/i.test(rawTitle);

  if (!isBrowserOrMeetPwa) return null;

  const cleaned = stripBrowserSuffix(rawTitle);

  // 1) Standard Google Meet active call code: "Meet - abc-defg-hij" or "meet.google.com/abc-defg-hij"
  const codeMatch =
    cleaned.match(/\bmeet\s*[-–—:]\s*([a-z]{3}-[a-z]{4}-[a-z]{3})\b/i) ||
    cleaned.match(/meet\.google\.com\/([a-z]{3}-[a-z]{4}-[a-z]{3})\b/i);
  if (codeMatch) {
    const code = codeMatch[1].toLowerCase();
    return {
      platform: 'meet',
      platformLabel: 'Google Meet',
      meetingTitle: `Google Meet (${code})`,
      windowTitle: rawTitle,
      appName,
      signature: `meet:${code}`,
      confidence: 'high',
    };
  }

  // 2) Named Google Meet calendar call tab: "Meet - Weekly Client Sync"
  // Exclude idle home / landing pages ("Google Meet", "Meet - Home", "Meet - New meeting")
  const namedMatch = cleaned.match(/^meet\s*[-–—]\s+(.+)$/i);
  if (namedMatch) {
    const label = namedMatch[1].trim();
    if (
      label.length >= 2 &&
      !/^(home|google meet|new meeting|join|settings|sign in|login|landing|start|video calls)$/i.test(
        label
      )
    ) {
      return {
        platform: 'meet',
        platformLabel: 'Google Meet',
        meetingTitle: label,
        windowTitle: rawTitle,
        appName,
        signature: `meet:${normalizeSignaturePart(label) || 'call'}`,
        confidence: 'high',
      };
    }
  }

  return null;
}

function detectZoom(win: CadenceDesktopWindowInfo): DetectedMeetingCall | null {
  const rawTitle = (win.title || '').trim();
  const appName = (win.appName || '').trim();
  if (!rawTitle) return null;

  const cleaned = stripBrowserSuffix(rawTitle);
  const lower = cleaned.toLowerCase();

  // Desktop Zoom app
  if (ZOOM_APP_RE.test(appName)) {
    // Exclude non-meeting Zoom launcher / settings / login screens
    if (
      /^(zoom|zoom workplace|zoom cloud meetings|settings|sign in|join a meeting|schedule meeting|zoom desktop client)$/i.test(
        cleaned
      )
    ) {
      return null;
    }

    const isStrongZoomMeeting =
      /\bzoom meeting\b/i.test(cleaned) ||
      /\bzoom webinar\b/i.test(cleaned) ||
      /\bbreakout room\b/i.test(cleaned) ||
      /\bwaiting room\b/i.test(cleaned) ||
      /\bscreen share\b/i.test(cleaned) ||
      /\bzoom\b.*\b(meeting|webinar|call|huddle)\b/i.test(cleaned) ||
      /^cpthost(\.exe)?$/i.test(appName);

    if (isStrongZoomMeeting) {
      return {
        platform: 'zoom',
        platformLabel: 'Zoom',
        meetingTitle: cleaned || 'Zoom Meeting',
        windowTitle: rawTitle,
        appName,
        signature: `zoom:${normalizeSignaturePart(cleaned) || 'meeting'}`,
        confidence: 'high',
      };
    }

    return null;
  }

  // Browser Zoom Web Client
  if (BROWSER_APP_RE.test(appName)) {
    if (
      /\bzoom meeting\b/i.test(cleaned) ||
      /\bzoom webinar\b/i.test(cleaned) ||
      /zoom\.us\/wc\//i.test(lower) ||
      /zoom\.us\/j\//i.test(lower)
    ) {
      return {
        platform: 'zoom',
        platformLabel: 'Zoom',
        meetingTitle: cleaned || 'Zoom Meeting',
        windowTitle: rawTitle,
        appName,
        signature: `zoom:${normalizeSignaturePart(cleaned) || 'web-meeting'}`,
        confidence: 'high',
      };
    }
  }

  return null;
}

function detectMicrosoftTeams(
  win: CadenceDesktopWindowInfo,
  teamsWindowCount: number
): DetectedMeetingCall | null {
  const rawTitle = (win.title || '').trim();
  const appName = (win.appName || '').trim();
  if (!rawTitle) return null;

  const isTeamsDesktop = TEAMS_APP_RE.test(appName);
  const isTeamsBrowser =
    BROWSER_APP_RE.test(appName) && /\bmicrosoft teams\b/i.test(rawTitle);

  if (!isTeamsDesktop && !isTeamsBrowser) return null;

  const cleaned = stripBrowserSuffix(rawTitle);

  // Strip unread badge prefixes like "(2) " from Teams window titles
  const withoutBadge = cleaned.replace(/^\(\d+\+?\)\s*/, '').trim();
  const lower = withoutBadge.toLowerCase();

  // Bare main app title -> not a call
  if (
    !withoutBadge ||
    lower === 'microsoft teams' ||
    lower === 'microsoft teams (work or school)' ||
    lower === 'microsoft teams classic' ||
    lower === 'teams'
  ) {
    return null;
  }

  // 1) Explicit high-confidence Teams call / meeting titles (works in Desktop & Browser)
  const explicitCallPatterns = [
    /\bmeeting compact view\b/i,
    /^call with\b/i,
    /\bcall with\b.*\|\s*microsoft teams/i,
    /^meeting with\b/i,
    /\bmeeting with\b.*\|\s*microsoft teams/i,
    /^meeting in\b/i,
    /\bcall in progress\b/i,
    /\bmeeting now\b/i,
    /\|\s*(call|meeting)\s*\|\s*microsoft teams/i,
    /^calling\b/i,
  ];

  if (explicitCallPatterns.some((re) => re.test(withoutBadge))) {
    const displayTitle = withoutBadge
      .replace(/\s*\|\s*microsoft teams(\s*\([^)]*\))?$/i, '')
      .trim();
    return {
      platform: 'teams',
      platformLabel: 'Microsoft Teams',
      meetingTitle: displayTitle || 'Teams Call',
      windowTitle: rawTitle,
      appName,
      signature: `teams:${normalizeSignaturePart(displayTitle) || 'call'}`,
      confidence: 'high',
    };
  }

  // 2) Popped-out Desktop Teams meeting window: "<Meeting Name> | Microsoft Teams"
  // Exclude standard main-window nav sections ("Chat | ...", "Calendar | ...", "Activity | ...", etc.)
  if (isTeamsDesktop && /\|\s*microsoft teams/i.test(withoutBadge)) {
    const parts = withoutBadge
      .split('|')
      .map((p) => p.trim())
      .filter(Boolean);

    if (parts.length >= 2) {
      const firstSegment = parts[0].toLowerCase();
      if (TEAMS_IDLE_NAV_PREFIXES.has(firstSegment)) {
        return null;
      }

      // Check if any segment explicitly says "meeting" or "call" or if a second Teams window is popped out
      const joinedBeforeTeams = parts
        .slice(0, -1)
        .join(' | ')
        .trim();

      if (/\b(meeting|call|huddle|standup|sync|demo|interview|webinar|town hall)\b/i.test(joinedBeforeTeams)) {
        return {
          platform: 'teams',
          platformLabel: 'Microsoft Teams',
          meetingTitle: joinedBeforeTeams || 'Teams Meeting',
          windowTitle: rawTitle,
          appName,
          signature: `teams:${normalizeSignaturePart(joinedBeforeTeams) || 'meeting'}`,
          confidence: 'high',
        };
      }

      // When New Teams is running, main window has a nav prefix ("Chat | Microsoft Teams")
      // and an active call pops out a second window titled "<Meeting Title> | Microsoft Teams"
      if (teamsWindowCount >= 2 && joinedBeforeTeams.length >= 2) {
        return {
          platform: 'teams',
          platformLabel: 'Microsoft Teams',
          meetingTitle: joinedBeforeTeams,
          windowTitle: rawTitle,
          appName,
          signature: `teams:${normalizeSignaturePart(joinedBeforeTeams) || 'meeting'}`,
          confidence: 'medium',
        };
      }
    }
  }

  return null;
}

/**
 * Inspects all visible desktop windows (prioritizing focused window first)
 * to detect an active call/meeting in Microsoft Teams, Zoom, or Google Meet.
 */
export function detectActiveMeetingCall(
  context: CadenceDesktopDisplayContext | null | undefined
): DetectedMeetingCall | null {
  if (!context) return null;

  const candidates: CadenceDesktopWindowInfo[] = [];
  if (context.focusedWindow && context.focusedWindow.title) {
    candidates.push(context.focusedWindow);
  }
  if (Array.isArray(context.visibleWindows)) {
    for (const win of context.visibleWindows) {
      if (!win || !win.title) continue;
      if (
        context.focusedWindow &&
        win.title === context.focusedWindow.title &&
        win.appName === context.focusedWindow.appName
      ) {
        continue;
      }
      candidates.push(win);
    }
  }

  if (candidates.length === 0) return null;

  const teamsWindowCount = candidates.filter((w) => TEAMS_APP_RE.test(w.appName || '')).length;

  let mediumFallback: DetectedMeetingCall | null = null;

  for (const win of candidates) {
    const match =
      detectZoom(win) ||
      detectGoogleMeet(win) ||
      detectMicrosoftTeams(win, teamsWindowCount);

    if (!match) continue;
    if (match.confidence === 'high') {
      return match;
    }
    if (!mediumFallback) {
      mediumFallback = match;
    }
  }

  return mediumFallback;
}
