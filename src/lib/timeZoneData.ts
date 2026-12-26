import { formatUtcOffsetShort, parseUtcOffsetMinutes } from './productivityUtils';

export interface TimeZoneEntry {
  id: string;
  label: string;
  subtitle: string;
  timeZone: string; // IANA timezone or fixed offset like 'UTC+06:00'
  abbrOverride?: string;
  flag?: string;
  workStartHour: number; // 0-23, default 9
  workEndHour: number; // 1-24, default 18
  isClient?: boolean;
  clientId?: string;
}

export interface TimeZoneCatalogItem {
  id: string;
  label: string;
  subtitle: string;
  timeZone: string;
  abbrOverride?: string;
  flag?: string;
  keywords: string[];
}

export const DEFAULT_WORK_START_HOUR = 9;
export const DEFAULT_WORK_END_HOUR = 18;

export const DEFAULT_COMPARE_ZONES: TimeZoneEntry[] = [
  {
    id: 'phoenix',
    label: 'Phoenix',
    subtitle: 'Arizona, USA',
    timeZone: 'America/Phoenix',
    abbrOverride: 'MST',
    flag: '🇺🇸',
    workStartHour: 9,
    workEndHour: 18,
  },
  {
    id: 'bdt',
    label: 'BDT',
    subtitle: 'Bangladesh Time',
    timeZone: 'Asia/Dhaka',
    abbrOverride: 'BDT',
    flag: '🇧🇩',
    workStartHour: 9,
    workEndHour: 18,
  },
];

export const TIME_ZONE_CATALOG: readonly TimeZoneCatalogItem[] = [
  // South Asia & Bangladesh
  {
    id: 'bdt',
    label: 'BDT',
    subtitle: 'Bangladesh Time',
    timeZone: 'Asia/Dhaka',
    abbrOverride: 'BDT',
    flag: '🇧🇩',
    keywords: ['dhaka', 'bangladesh', 'bst', 'bdt', 'utc+6', 'chittagong', 'sylhet'],
  },
  {
    id: 'kolkata',
    label: 'Kolkata',
    subtitle: 'India',
    timeZone: 'Asia/Kolkata',
    abbrOverride: 'IST',
    flag: '🇮🇳',
    keywords: ['india', 'mumbai', 'delhi', 'bangalore', 'bengaluru', 'chennai', 'ist', 'utc+5:30'],
  },
  {
    id: 'karachi',
    label: 'Karachi',
    subtitle: 'Pakistan',
    timeZone: 'Asia/Karachi',
    abbrOverride: 'PKT',
    flag: '🇵🇰',
    keywords: ['pakistan', 'lahore', 'islamabad', 'pkt', 'utc+5'],
  },
  {
    id: 'kathmandu',
    label: 'Kathmandu',
    subtitle: 'Nepal',
    timeZone: 'Asia/Kathmandu',
    abbrOverride: 'NPT',
    flag: '🇳🇵',
    keywords: ['nepal', 'npt', 'utc+5:45'],
  },
  {
    id: 'colombo',
    label: 'Colombo',
    subtitle: 'Sri Lanka',
    timeZone: 'Asia/Colombo',
    abbrOverride: 'IST',
    flag: '🇱🇰',
    keywords: ['sri lanka', 'utc+5:30'],
  },
  // United States & Canada
  {
    id: 'phoenix',
    label: 'Phoenix',
    subtitle: 'Arizona, USA',
    timeZone: 'America/Phoenix',
    abbrOverride: 'MST',
    flag: '🇺🇸',
    keywords: ['arizona', 'usa', 'us', 'az', 'mst', 'scottsdale', 'tucson', 'mesa', 'utc-7'],
  },
  {
    id: 'new_york',
    label: 'New York',
    subtitle: 'New York, USA',
    timeZone: 'America/New_York',
    flag: '🇺🇸',
    keywords: ['nyc', 'ny', 'est', 'edt', 'eastern', 'boston', 'miami', 'atlanta', 'usa', 'us', 'et'],
  },
  {
    id: 'chicago',
    label: 'Chicago',
    subtitle: 'Illinois, USA',
    timeZone: 'America/Chicago',
    flag: '🇺🇸',
    keywords: ['illinois', 'il', 'cst', 'cdt', 'central', 'dallas', 'houston', 'austin', 'usa', 'us', 'ct'],
  },
  {
    id: 'denver',
    label: 'Denver',
    subtitle: 'Colorado, USA',
    timeZone: 'America/Denver',
    flag: '🇺🇸',
    keywords: ['colorado', 'co', 'mst', 'mdt', 'mountain', 'salt lake', 'usa', 'us', 'mt'],
  },
  {
    id: 'los_angeles',
    label: 'Los Angeles',
    subtitle: 'California, USA',
    timeZone: 'America/Los_Angeles',
    flag: '🇺🇸',
    keywords: ['la', 'california', 'ca', 'pst', 'pdt', 'pacific', 'san francisco', 'seattle', 'usa', 'us', 'pt'],
  },
  {
    id: 'anchorage',
    label: 'Anchorage',
    subtitle: 'Alaska, USA',
    timeZone: 'America/Anchorage',
    flag: '🇺🇸',
    keywords: ['alaska', 'akst', 'akdt', 'usa', 'us'],
  },
  {
    id: 'honolulu',
    label: 'Honolulu',
    subtitle: 'Hawaii, USA',
    timeZone: 'Pacific/Honolulu',
    abbrOverride: 'HST',
    flag: '🇺🇸',
    keywords: ['hawaii', 'hst', 'usa', 'us', 'utc-10'],
  },
  {
    id: 'toronto',
    label: 'Toronto',
    subtitle: 'Ontario, Canada',
    timeZone: 'America/Toronto',
    flag: '🇨🇦',
    keywords: ['canada', 'ontario', 'est', 'edt', 'montreal', 'ottawa', 'eastern'],
  },
  {
    id: 'vancouver',
    label: 'Vancouver',
    subtitle: 'British Columbia, Canada',
    timeZone: 'America/Vancouver',
    flag: '🇨🇦',
    keywords: ['canada', 'bc', 'pst', 'pdt', 'pacific'],
  },
  {
    id: 'calgary',
    label: 'Calgary',
    subtitle: 'Alberta, Canada',
    timeZone: 'America/Edmonton',
    flag: '🇨🇦',
    keywords: ['canada', 'alberta', 'edmonton', 'mst', 'mdt', 'mountain'],
  },
  // Latin America
  {
    id: 'mexico_city',
    label: 'Mexico City',
    subtitle: 'Mexico',
    timeZone: 'America/Mexico_City',
    flag: '🇲🇽',
    keywords: ['mexico', 'cdmx', 'cst', 'central'],
  },
  {
    id: 'bogota',
    label: 'Bogotá',
    subtitle: 'Colombia',
    timeZone: 'America/Bogota',
    abbrOverride: 'COT',
    flag: '🇨🇴',
    keywords: ['colombia', 'utc-5', 'cot'],
  },
  {
    id: 'sao_paulo',
    label: 'São Paulo',
    subtitle: 'Brazil',
    timeZone: 'America/Sao_Paulo',
    abbrOverride: 'BRT',
    flag: '🇧🇷',
    keywords: ['brazil', 'rio', 'brt', 'utc-3'],
  },
  {
    id: 'buenos_aires',
    label: 'Buenos Aires',
    subtitle: 'Argentina',
    timeZone: 'America/Argentina/Buenos_Aires',
    abbrOverride: 'ART',
    flag: '🇦🇷',
    keywords: ['argentina', 'art', 'utc-3'],
  },
  // Europe & UK
  {
    id: 'utc',
    label: 'UTC',
    subtitle: 'Coordinated Universal Time',
    timeZone: 'UTC',
    abbrOverride: 'UTC',
    flag: '🌐',
    keywords: ['gmt', 'zulu', 'universal', 'utc+0', 'utc0'],
  },
  {
    id: 'london',
    label: 'London',
    subtitle: 'United Kingdom',
    timeZone: 'Europe/London',
    flag: '🇬🇧',
    keywords: ['uk', 'england', 'britain', 'gmt', 'bst', 'manchester', 'edinburgh'],
  },
  {
    id: 'dublin',
    label: 'Dublin',
    subtitle: 'Ireland',
    timeZone: 'Europe/Dublin',
    flag: '🇮🇪',
    keywords: ['ireland', 'gmt', 'ist'],
  },
  {
    id: 'lisbon',
    label: 'Lisbon',
    subtitle: 'Portugal',
    timeZone: 'Europe/Lisbon',
    flag: '🇵🇹',
    keywords: ['portugal', 'porto', 'wet', 'west'],
  },
  {
    id: 'paris',
    label: 'Paris',
    subtitle: 'France',
    timeZone: 'Europe/Paris',
    flag: '🇫🇷',
    keywords: ['france', 'cet', 'cest', 'lyon'],
  },
  {
    id: 'berlin',
    label: 'Berlin',
    subtitle: 'Germany',
    timeZone: 'Europe/Berlin',
    flag: '🇩🇪',
    keywords: ['germany', 'munich', 'frankfurt', 'cet', 'cest'],
  },
  {
    id: 'amsterdam',
    label: 'Amsterdam',
    subtitle: 'Netherlands',
    timeZone: 'Europe/Amsterdam',
    flag: '🇳🇱',
    keywords: ['netherlands', 'holland', 'rotterdam', 'cet', 'cest'],
  },
  {
    id: 'madrid',
    label: 'Madrid',
    subtitle: 'Spain',
    timeZone: 'Europe/Madrid',
    flag: '🇪🇸',
    keywords: ['spain', 'barcelona', 'cet', 'cest'],
  },
  {
    id: 'rome',
    label: 'Rome',
    subtitle: 'Italy',
    timeZone: 'Europe/Rome',
    flag: '🇮🇹',
    keywords: ['italy', 'milan', 'cet', 'cest'],
  },
  {
    id: 'zurich',
    label: 'Zurich',
    subtitle: 'Switzerland',
    timeZone: 'Europe/Zurich',
    flag: '🇨🇭',
    keywords: ['switzerland', 'geneva', 'cet', 'cest'],
  },
  {
    id: 'prague',
    label: 'Prague',
    subtitle: 'Czechia',
    timeZone: 'Europe/Prague',
    flag: '🇨🇿',
    keywords: ['czech', 'czech republic', 'cet', 'cest'],
  },
  {
    id: 'stockholm',
    label: 'Stockholm',
    subtitle: 'Sweden',
    timeZone: 'Europe/Stockholm',
    flag: '🇸🇪',
    keywords: ['sweden', 'oslo', 'copenhagen', 'cet', 'cest'],
  },
  {
    id: 'warsaw',
    label: 'Warsaw',
    subtitle: 'Poland',
    timeZone: 'Europe/Warsaw',
    flag: '🇵🇱',
    keywords: ['poland', 'krakow', 'cet', 'cest'],
  },
  {
    id: 'athens',
    label: 'Athens',
    subtitle: 'Greece',
    timeZone: 'Europe/Athens',
    flag: '🇬🇷',
    keywords: ['greece', 'eet', 'eest'],
  },
  {
    id: 'istanbul',
    label: 'Istanbul',
    subtitle: 'Turkey',
    timeZone: 'Europe/Istanbul',
    abbrOverride: 'TRT',
    flag: '🇹🇷',
    keywords: ['turkey', 'turkiye', 'ankara', 'trt', 'utc+3'],
  },
  // Middle East & Africa
  {
    id: 'cairo',
    label: 'Cairo',
    subtitle: 'Egypt',
    timeZone: 'Africa/Cairo',
    flag: '🇪🇬',
    keywords: ['egypt', 'eet', 'utc+2'],
  },
  {
    id: 'lagos',
    label: 'Lagos',
    subtitle: 'Nigeria',
    timeZone: 'Africa/Lagos',
    abbrOverride: 'WAT',
    flag: '🇳🇬',
    keywords: ['nigeria', 'wat', 'utc+1'],
  },
  {
    id: 'johannesburg',
    label: 'Johannesburg',
    subtitle: 'South Africa',
    timeZone: 'Africa/Johannesburg',
    abbrOverride: 'SAST',
    flag: '🇿🇦',
    keywords: ['south africa', 'cape town', 'sast', 'utc+2'],
  },
  {
    id: 'riyadh',
    label: 'Riyadh',
    subtitle: 'Saudi Arabia',
    timeZone: 'Asia/Riyadh',
    abbrOverride: 'AST',
    flag: '🇸🇦',
    keywords: ['saudi', 'jeddah', 'ksa', 'ast', 'utc+3'],
  },
  {
    id: 'doha',
    label: 'Doha',
    subtitle: 'Qatar',
    timeZone: 'Asia/Qatar',
    abbrOverride: 'AST',
    flag: '🇶🇦',
    keywords: ['qatar', 'ast', 'utc+3'],
  },
  {
    id: 'dubai',
    label: 'Dubai',
    subtitle: 'UAE',
    timeZone: 'Asia/Dubai',
    abbrOverride: 'GST',
    flag: '🇦🇪',
    keywords: ['uae', 'abu dhabi', 'emirates', 'gst', 'utc+4'],
  },
  {
    id: 'kuwait',
    label: 'Kuwait City',
    subtitle: 'Kuwait',
    timeZone: 'Asia/Kuwait',
    abbrOverride: 'AST',
    flag: '🇰🇼',
    keywords: ['kuwait', 'ast', 'utc+3'],
  },
  {
    id: 'tehran',
    label: 'Tehran',
    subtitle: 'Iran',
    timeZone: 'Asia/Tehran',
    abbrOverride: 'IRST',
    flag: '🇮🇷',
    keywords: ['iran', 'irst', 'utc+3:30'],
  },
  // East & Southeast Asia
  {
    id: 'bangkok',
    label: 'Bangkok',
    subtitle: 'Thailand',
    timeZone: 'Asia/Bangkok',
    abbrOverride: 'ICT',
    flag: '🇹🇭',
    keywords: ['thailand', 'vietnam', 'ict', 'utc+7'],
  },
  {
    id: 'jakarta',
    label: 'Jakarta',
    subtitle: 'Indonesia',
    timeZone: 'Asia/Jakarta',
    abbrOverride: 'WIB',
    flag: '🇮🇩',
    keywords: ['indonesia', 'wib', 'utc+7'],
  },
  {
    id: 'kuala_lumpur',
    label: 'Kuala Lumpur',
    subtitle: 'Malaysia',
    timeZone: 'Asia/Kuala_Lumpur',
    abbrOverride: 'MYT',
    flag: '🇲🇾',
    keywords: ['malaysia', 'kl', 'myt', 'utc+8'],
  },
  {
    id: 'singapore',
    label: 'Singapore',
    subtitle: 'Singapore',
    timeZone: 'Asia/Singapore',
    abbrOverride: 'SGT',
    flag: '🇸🇬',
    keywords: ['sg', 'sgt', 'utc+8'],
  },
  {
    id: 'manila',
    label: 'Manila',
    subtitle: 'Philippines',
    timeZone: 'Asia/Manila',
    abbrOverride: 'PHT',
    flag: '🇵🇭',
    keywords: ['philippines', 'pht', 'utc+8'],
  },
  {
    id: 'hong_kong',
    label: 'Hong Kong',
    subtitle: 'Hong Kong SAR',
    timeZone: 'Asia/Hong_Kong',
    abbrOverride: 'HKT',
    flag: '🇭🇰',
    keywords: ['hk', 'hkt', 'utc+8'],
  },
  {
    id: 'shanghai',
    label: 'Shanghai',
    subtitle: 'China',
    timeZone: 'Asia/Shanghai',
    abbrOverride: 'CST',
    flag: '🇨🇳',
    keywords: ['china', 'beijing', 'shenzhen', 'cst', 'utc+8'],
  },
  {
    id: 'tokyo',
    label: 'Tokyo',
    subtitle: 'Japan',
    timeZone: 'Asia/Tokyo',
    abbrOverride: 'JST',
    flag: '🇯🇵',
    keywords: ['japan', 'osaka', 'jst', 'utc+9'],
  },
  {
    id: 'seoul',
    label: 'Seoul',
    subtitle: 'South Korea',
    timeZone: 'Asia/Seoul',
    abbrOverride: 'KST',
    flag: '🇰🇷',
    keywords: ['korea', 'south korea', 'kst', 'utc+9'],
  },
  // Oceania
  {
    id: 'perth',
    label: 'Perth',
    subtitle: 'Western Australia',
    timeZone: 'Australia/Perth',
    abbrOverride: 'AWST',
    flag: '🇦🇺',
    keywords: ['australia', 'wa', 'awst', 'utc+8'],
  },
  {
    id: 'sydney',
    label: 'Sydney',
    subtitle: 'New South Wales, Australia',
    timeZone: 'Australia/Sydney',
    flag: '🇦🇺',
    keywords: ['australia', 'nsw', 'aest', 'aedt', 'canberra'],
  },
  {
    id: 'melbourne',
    label: 'Melbourne',
    subtitle: 'Victoria, Australia',
    timeZone: 'Australia/Melbourne',
    flag: '🇦🇺',
    keywords: ['australia', 'vic', 'aest', 'aedt'],
  },
  {
    id: 'brisbane',
    label: 'Brisbane',
    subtitle: 'Queensland, Australia',
    timeZone: 'Australia/Brisbane',
    abbrOverride: 'AEST',
    flag: '🇦🇺',
    keywords: ['australia', 'qld', 'aest', 'utc+10'],
  },
  {
    id: 'auckland',
    label: 'Auckland',
    subtitle: 'New Zealand',
    timeZone: 'Pacific/Auckland',
    flag: '🇳🇿',
    keywords: ['new zealand', 'nz', 'wellington', 'nzst', 'nzdt'],
  },
];

export interface ZoneLocalSnapshot {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  minutesOfDay: number; // 0-1439
  offsetMinutes: number;
  offsetLabel: string; // e.g. 'UTC-7', 'UTC+6', 'UTC+5:30'
  abbr: string; // e.g. 'MST', 'BDT', 'EST'
  dateKey: string; // YYYY-MM-DD
  weekdayShort: string; // e.g. 'Thu'
  monthShort: string; // e.g. 'Dec'
  dateLabel: string; // e.g. 'Thu, Dec 24'
  dayOrdinal: number; // UTC-day-index for comparing next/prev day
}

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

function pad2(n: number): string {
  return String(Math.floor(Math.abs(n))).padStart(2, '0');
}

function getIanaDateParts(utcMs: number, ianaTz: string) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: ianaTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(new Date(utcMs));
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  let hour = Number(map.hour);
  if (hour === 24) hour = 0;
  const minute = Number(map.minute);
  return { year, month, day, hour, minute };
}

function getIanaShortAbbr(utcMs: number, ianaTz: string, offsetMinutes: number): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: ianaTz,
      timeZoneName: 'short',
    }).formatToParts(new Date(utcMs));
    const tzName = parts.find((p) => p.type === 'timeZoneName')?.value || '';
    if (tzName && !/^GMT[+-]/i.test(tzName)) {
      return tzName;
    }
  } catch {
    // Fallback to offset label below
  }
  return formatUtcOffsetShort(offsetMinutes);
}

export function getZoneLocalSnapshot(
  utcMs: number,
  timeZone: string,
  abbrOverride?: string
): ZoneLocalSnapshot {
  const safeUtcMs = Number.isFinite(utcMs) ? utcMs : Date.now();
  const fixedOffset = parseUtcOffsetMinutes(timeZone);

  if (fixedOffset !== null) {
    const shifted = new Date(safeUtcMs + fixedOffset * 60_000);
    const year = shifted.getUTCFullYear();
    const month = shifted.getUTCMonth() + 1;
    const day = shifted.getUTCDate();
    const hour = shifted.getUTCHours();
    const minute = shifted.getUTCMinutes();
    const weekdayShort = WEEKDAY_NAMES[shifted.getUTCDay()];
    const monthShort = MONTH_NAMES[month - 1];
    const offsetLabel = formatUtcOffsetShort(fixedOffset);
    return {
      year,
      month,
      day,
      hour,
      minute,
      minutesOfDay: hour * 60 + minute,
      offsetMinutes: fixedOffset,
      offsetLabel,
      abbr: abbrOverride || offsetLabel,
      dateKey: `${year}-${pad2(month)}-${pad2(day)}`,
      weekdayShort,
      monthShort,
      dateLabel: `${weekdayShort}, ${monthShort} ${day}`,
      dayOrdinal: Math.floor(Date.UTC(year, month - 1, day) / 86_400_000),
    };
  }

  try {
    const { year, month, day, hour, minute } = getIanaDateParts(safeUtcMs, timeZone);
    const localAsUtc = Date.UTC(year, month - 1, day, hour, minute);
    const roundedUtcMin = Math.floor(safeUtcMs / 60_000) * 60_000;
    const offsetMinutes = Math.round((localAsUtc - roundedUtcMin) / 60_000);
    const dateForWeekday = new Date(Date.UTC(year, month - 1, day));
    const weekdayShort = WEEKDAY_NAMES[dateForWeekday.getUTCDay()];
    const monthShort = MONTH_NAMES[month - 1];
    const offsetLabel = formatUtcOffsetShort(offsetMinutes);
    const abbr = abbrOverride || getIanaShortAbbr(safeUtcMs, timeZone, offsetMinutes);

    return {
      year,
      month,
      day,
      hour,
      minute,
      minutesOfDay: hour * 60 + minute,
      offsetMinutes,
      offsetLabel,
      abbr,
      dateKey: `${year}-${pad2(month)}-${pad2(day)}`,
      weekdayShort,
      monthShort,
      dateLabel: `${weekdayShort}, ${monthShort} ${day}`,
      dayOrdinal: Math.floor(Date.UTC(year, month - 1, day) / 86_400_000),
    };
  } catch {
    // Ultimate fallback to UTC if invalid timezone string is encountered
    return getZoneLocalSnapshot(safeUtcMs, 'UTC', abbrOverride || 'UTC');
  }
}

export function localDateTimeToUtcMs(
  dateKey: string,
  hour: number,
  minute: number,
  timeZone: string
): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return Date.now();
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const h = Math.max(0, Math.min(23, Math.floor(hour)));
  const min = Math.max(0, Math.min(59, Math.floor(minute)));

  const wallAsUtc = Date.UTC(y, mo - 1, d, h, min);
  const fixedOffset = parseUtcOffsetMinutes(timeZone);
  if (fixedOffset !== null) {
    return wallAsUtc - fixedOffset * 60_000;
  }

  // Two-pass refinement handles DST shifts cleanly
  const firstGuess = wallAsUtc;
  const snap1 = getZoneLocalSnapshot(firstGuess, timeZone);
  const pass1 = wallAsUtc - snap1.offsetMinutes * 60_000;
  const snap2 = getZoneLocalSnapshot(pass1, timeZone);
  return wallAsUtc - snap2.offsetMinutes * 60_000;
}

export function formatMinutesAsClock(
  totalMinutes: number,
  use24Hour: boolean,
  compactZeroMinutes = false
): string {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  if (use24Hour) {
    return `${pad2(h)}:${pad2(m)}`;
  }
  const period = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  if (compactZeroMinutes && m === 0) {
    return `${h12}${period}`;
  }
  return `${h12}:${pad2(m)} ${period}`;
}

export function formatOffsetDiffLabel(
  targetOffsetMinutes: number,
  homeOffsetMinutes: number
): string {
  const diffMin = targetOffsetMinutes - homeOffsetMinutes;
  if (diffMin === 0) return 'Same time';
  const absMin = Math.abs(diffMin);
  const h = Math.floor(absMin / 60);
  const m = absMin % 60;
  const amount = m === 0 ? `${h}h` : h === 0 ? `${m}m` : `${h}h ${m}m`;
  return diffMin > 0 ? `${amount} ahead` : `${amount} behind`;
}

export function parseTimeJumpInput(input: string): number | null {
  const trimmed = String(input || '').trim().toLowerCase();
  if (!trimmed) return null;

  // 12-hour format: 3pm, 9:30 am, 12:15pm, 7 a.m.
  const m12 = /^(\d{1,2})(?::(\d{2}))?\s*(a|p)\.?m?\.?$/i.exec(trimmed);
  if (m12) {
    const rawH = Number(m12[1]);
    const min = m12[2] ? Number(m12[2]) : 0;
    const isPm = m12[3].toLowerCase() === 'p';
    if (rawH < 1 || rawH > 12 || min < 0 || min > 59) return null;
    const h24 = (rawH % 12) + (isPm ? 12 : 0);
    return h24 * 60 + min;
  }

  // 24-hour format: 14:30, 09:00, 9:15
  const m24 = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(trimmed);
  if (m24) {
    return Number(m24[1]) * 60 + Number(m24[2]);
  }

  return null;
}

export function formatReadableDatePill(dateKey: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return dateKey;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return `${MONTH_NAMES[mo - 1]} ${d}, ${y}`;
}

export function buildHourSpanDurationLabel(hours: number): string {
  const rounded = Math.round(hours * 10) / 10;
  if (Number.isInteger(rounded)) return `${rounded}h`;
  return `${rounded.toFixed(1)}h`;
}

export interface BestMeetingSlot {
  startUtcMs: number;
  endUtcMs: number;
  homeStartLabel: string;
  homeEndLabel: string;
  notes: string[];
  allInWorkHours: boolean;
  maxPenaltyHours: number;
  totalPenaltyHours: number;
}

function getHourDistanceOutsideWindow(
  startMin: number,
  endMin: number,
  workStartHour: number,
  workEndHour: number
): { earlyHours: number; lateHours: number } {
  const ws = workStartHour * 60;
  const we = workEndHour * 60;
  // Normalize midnight wrap slightly so 9pm-10pm counts as late, 5am-6am counts as early
  const earlyBefore = Math.max(0, ws - startMin);
  const lateAfter = Math.max(0, endMin - we);

  // If the entire slot is past midnight before dawn (e.g. 1am-2am), determine whether treating
  // it as "late" after previous day or "early" before today is smaller.
  if (startMin < ws && endMin <= ws) {
    const asEarlyHours = earlyBefore / 60;
    const asLateHours = (endMin + 1440 - we) / 60;
    if (asLateHours < asEarlyHours) {
      return { earlyHours: 0, lateHours: asLateHours };
    }
    return { earlyHours: asEarlyHours, lateHours: 0 };
  }

  return {
    earlyHours: earlyBefore / 60,
    lateHours: lateAfter / 60,
  };
}

export function computeBestMeetingWindow(
  zones: TimeZoneEntry[],
  homeDateKey: string,
  use24Hour: boolean,
  durationMinutes = 60
): BestMeetingSlot | null {
  if (zones.length === 0) return null;
  const home = zones[0];
  const dayStartUtc = localDateTimeToUtcMs(homeDateKey, 0, 0, home.timeZone);

  let best: BestMeetingSlot | null = null;
  let bestScore = Infinity;

  // Scan every 30-minute slot starting between 00:00 and 23:00 in the home zone
  for (let startMin = 0; startMin <= 1440 - durationMinutes; startMin += 30) {
    const startUtcMs = dayStartUtc + startMin * 60_000;
    const endUtcMs = startUtcMs + durationMinutes * 60_000;

    let maxPenalty = 0;
    let totalPenalty = 0;
    let allInWork = true;
    const notes: string[] = [];

    for (const z of zones) {
      const zStart = getZoneLocalSnapshot(startUtcMs, z.timeZone, z.abbrOverride);
      const zStartMin = zStart.minutesOfDay;
      const zEndMin = zStartMin + durationMinutes;

      const { earlyHours, lateHours } = getHourDistanceOutsideWindow(
        zStartMin,
        zEndMin,
        z.workStartHour,
        z.workEndHour
      );
      const zonePenalty = Math.max(earlyHours, lateHours);
      if (zonePenalty > 0) {
        allInWork = false;
        if (earlyHours >= lateHours) {
          notes.push(`${buildHourSpanDurationLabel(earlyHours)} early in ${z.label}`);
        } else {
          notes.push(`${buildHourSpanDurationLabel(lateHours)} late in ${z.label}`);
        }
      }
      if (zonePenalty > maxPenalty) maxPenalty = zonePenalty;
      totalPenalty += earlyHours + lateHours;
    }

    // Score prioritizes fairness (lowest max deviation across zones), then lowest total deviation,
    // and prefers slots anchored cleanly on the hour and daytime in home zone when tied.
    const halfHourTie = startMin % 60 === 0 ? 0 : 0.01;
    const homeStartPref = Math.abs(startMin - 10 * 60) / 10000;
    const score = maxPenalty * 100 + totalPenalty * 10 + halfHourTie + homeStartPref;

    if (score < bestScore) {
      bestScore = score;
      best = {
        startUtcMs,
        endUtcMs,
        homeStartLabel: formatMinutesAsClock(startMin, use24Hour),
        homeEndLabel: formatMinutesAsClock(startMin + durationMinutes, use24Hour),
        notes,
        allInWorkHours: allInWork,
        maxPenaltyHours: maxPenalty,
        totalPenaltyHours: totalPenalty,
      };
    }
  }

  return best;
}

export function buildDayNightTrackGradient(
  dayStartHour = 7,
  dayEndHour = 18
): string {
  const s = Math.max(1, Math.min(12, dayStartHour));
  const e = Math.max(s + 2, Math.min(23, dayEndHour));
  const toPct = (h: number) => `${((h / 24) * 100).toFixed(2)}%`;

  const dawnStart = Math.max(0, s - 0.85);
  const dawnEnd = Math.min(24, s + 0.35);
  const duskStart = Math.max(0, e - 0.35);
  const duskEnd = Math.min(24, e + 0.85);

  const nightColor = '#668DB5';
  const dayEdge = '#E9DE9F';
  const dayPeak = '#FAF0B8';

  return `linear-gradient(90deg, ${nightColor} 0%, ${nightColor} ${toPct(
    dawnStart
  )}, ${dayEdge} ${toPct(dawnEnd)}, ${dayPeak} ${toPct((s + e) / 2)}, ${dayEdge} ${toPct(
    duskStart
  )}, ${nightColor} ${toPct(duskEnd)}, ${nightColor} 100%)`;
}

export function sanitizeTimeZoneEntries(raw: unknown): TimeZoneEntry[] | null {
  if (!Array.isArray(raw)) return null;
  const cleaned: TimeZoneEntry[] = [];
  const seen = new Set<string>();

  for (const item of raw.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const timeZone = typeof obj.timeZone === 'string' ? obj.timeZone.trim().slice(0, 64) : '';
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 48) : '';
    const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 64) : '';
    if (!timeZone || !label || !id || seen.has(id)) continue;

    // Validate time zone works with Intl or fixed offset
    const isFixed = parseUtcOffsetMinutes(timeZone) !== null;
    if (!isFixed) {
      try {
        Intl.DateTimeFormat('en-US', { timeZone });
      } catch {
        continue;
      }
    }

    const workStartHour =
      typeof obj.workStartHour === 'number' && Number.isFinite(obj.workStartHour)
        ? Math.max(0, Math.min(22, Math.floor(obj.workStartHour)))
        : DEFAULT_WORK_START_HOUR;
    const workEndHour =
      typeof obj.workEndHour === 'number' && Number.isFinite(obj.workEndHour)
        ? Math.max(workStartHour + 1, Math.min(24, Math.floor(obj.workEndHour)))
        : DEFAULT_WORK_END_HOUR;

    seen.add(id);
    cleaned.push({
      id,
      label,
      subtitle: typeof obj.subtitle === 'string' ? obj.subtitle.trim().slice(0, 80) : timeZone,
      timeZone,
      ...(typeof obj.abbrOverride === 'string' && obj.abbrOverride.trim()
        ? { abbrOverride: obj.abbrOverride.trim().slice(0, 12) }
        : {}),
      ...(typeof obj.flag === 'string' && obj.flag.trim() ? { flag: obj.flag.trim().slice(0, 8) } : {}),
      workStartHour,
      workEndHour,
      ...(obj.isClient === true ? { isClient: true } : {}),
      ...(typeof obj.clientId === 'string' && obj.clientId.trim()
        ? { clientId: obj.clientId.trim().slice(0, 128) }
        : {}),
    });
  }

  return cleaned.length > 0 ? cleaned : null;
}

export function resolveLocalGuessUtcOffsetLabel(timeZone: string): string {
  const fixed = parseUtcOffsetMinutes(timeZone);
  if (fixed !== null) return formatUtcOffsetShort(fixed);
  const snap = getZoneLocalSnapshot(Date.now(), timeZone);
  return snap.offsetLabel;
}

export function parseCustomUtcOffsetZone(query: string): TimeZoneCatalogItem | null {
  const trimmed = String(query || '').trim();
  const offsetMinutes = parseUtcOffsetMinutes(trimmed);
  if (offsetMinutes === null) return null;
  const label = formatUtcOffsetShort(offsetMinutes);
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  const hh = pad2(Math.floor(abs / 60));
  const mm = pad2(abs % 60);
  const normalized = `UTC${sign}${hh}:${mm}`;
  return {
    id: `custom_${normalized}`,
    label,
    subtitle: `Fixed offset (${normalized})`,
    timeZone: normalized,
    abbrOverride: label,
    flag: '🌐',
    keywords: [],
  };
}
