import type { Party } from '@workspace/api-client-react';

const bengaliIntegerFormatter = new Intl.NumberFormat('bn-BD', { useGrouping: false });

export function getPartyActivityTime(party: Pick<Party, 'lastTransactionAt' | 'createdAt'>): number {
  const value = party.lastTransactionAt ?? party.createdAt;
  const time = value ? new Date(value).getTime() : 0;
  return Number.isFinite(time) ? time : 0;
}

export function sortPartiesByRecentActivity(parties: Party[], direction: 'recent' | 'oldest' = 'recent'): Party[] {
  const factor = direction === 'recent' ? -1 : 1;
  return [...parties].sort((a, b) =>
    factor * (getPartyActivityTime(a) - getPartyActivityTime(b)) ||
    a.name.localeCompare(b.name, 'bn'),
  );
}

export function formatRelativeEntryTime(
  timestamp: string | Date | null | undefined,
  nowMs: number = Date.now(),
  lang: 'bn' | 'en' = 'bn',
): string | null {
  if (!timestamp) return null;
  const timeMs = timestamp instanceof Date ? timestamp.getTime() : Date.parse(timestamp);
  if (!Number.isFinite(timeMs)) return null;

  const diffSec = Math.max(0, Math.floor((nowMs - timeMs) / 1000));
  const formatCount = (value: number) =>
    lang === 'en' ? String(value) : bengaliIntegerFormatter.format(value);

  if (diffSec < 60) {
    const seconds = Math.max(1, diffSec);
    return lang === 'en'
      ? `${seconds} ${seconds === 1 ? 'second' : 'seconds'} ago`
      : `${formatCount(seconds)} সেকেন্ড আগে`;
  }

  if (diffSec < 3600) {
    const minutes = Math.floor(diffSec / 60);
    return lang === 'en'
      ? `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`
      : `${formatCount(minutes)} মিনিট আগে`;
  }

  if (diffSec < 86_400) {
    const hours = Math.floor(diffSec / 3600);
    return lang === 'en'
      ? `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`
      : `${formatCount(hours)} ঘণ্টা আগে`;
  }

  const days = Math.floor(diffSec / 86_400);
  if (days < 30) {
    return lang === 'en'
      ? `${days} ${days === 1 ? 'day' : 'days'} ago`
      : `${formatCount(days)} দিন আগে`;
  }

  if (days < 365) {
    const months = Math.max(1, Math.min(11, Math.floor(days / 30)));
    return lang === 'en'
      ? `${months} ${months === 1 ? 'month' : 'months'} ago`
      : `${formatCount(months)} মাস আগে`;
  }

  const years = Math.floor(days / 365);
  return lang === 'en'
    ? `${years} ${years === 1 ? 'year' : 'years'} ago`
    : `${formatCount(years)} বছর আগে`;
}
