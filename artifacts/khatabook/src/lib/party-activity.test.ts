import { describe, expect, it } from 'vitest';
import type { Party } from '@workspace/api-client-react';
import { formatRelativeEntryTime, sortPartiesByRecentActivity } from './party-activity';

function party(id: string, createdAt: string, lastTransactionAt: string | null): Party {
  return {
    id,
    name: id,
    phone: '',
    role: 'CUSTOMER',
    createdAt,
    lastTransactionAt,
  } as unknown as Party;
}

describe('party activity sorting', () => {
  it('puts a recent transaction first and uses creation time for parties without transactions', () => {
    const parties = [
      party('older-activity', '2026-01-01T00:00:00Z', '2026-01-03T00:00:00Z'),
      party('new-party', '2026-01-05T00:00:00Z', null),
      party('recent-activity', '2025-01-01T00:00:00Z', '2026-01-06T00:00:00Z'),
    ];

    expect(sortPartiesByRecentActivity(parties).map(({ id }) => id))
      .toEqual(['recent-activity', 'new-party', 'older-activity']);
    expect(sortPartiesByRecentActivity(parties, 'oldest').map(({ id }) => id))
      .toEqual(['older-activity', 'new-party', 'recent-activity']);
  });
});

describe('formatRelativeEntryTime', () => {
  const now = Date.parse('2026-12-10T12:00:00.000Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it('formats seconds, minutes, hours, days, months, and years in Bengali', () => {
    expect(formatRelativeEntryTime(ago(0), now, 'bn')).toBe('1 সেকেন্ড আগে');
    expect(formatRelativeEntryTime(ago(25_000), now, 'bn')).toBe('25 সেকেন্ড আগে');
    expect(formatRelativeEntryTime(ago(7 * 60_000), now, 'bn')).toBe('7 মিনিট আগে');
    expect(formatRelativeEntryTime(ago(11 * 60_000), now, 'bn')).toBe('11 মিনিট আগে');
    expect(formatRelativeEntryTime(ago(60 * 60_000), now, 'bn')).toBe('1 ঘণ্টা আগে');
    expect(formatRelativeEntryTime(ago(10 * 86_400_000), now, 'bn')).toBe('10 দিন আগে');
    expect(formatRelativeEntryTime(ago(15 * 86_400_000), now, 'bn')).toBe('15 দিন আগে');
    expect(formatRelativeEntryTime(ago(30 * 86_400_000), now, 'bn')).toBe('1 মাস আগে');
    expect(formatRelativeEntryTime(ago(65 * 86_400_000), now, 'bn')).toBe('2 মাস আগে');
    expect(formatRelativeEntryTime(ago(364 * 86_400_000), now, 'bn')).toBe('11 মাস আগে');
    expect(formatRelativeEntryTime(ago(400 * 86_400_000), now, 'bn')).toBe('1 বছর আগে');
  });

  it('formats singular and plural units in English', () => {
    expect(formatRelativeEntryTime(ago(1000), now, 'en')).toBe('1 second ago');
    expect(formatRelativeEntryTime(ago(42_000), now, 'en')).toBe('42 seconds ago');
    expect(formatRelativeEntryTime(ago(60_000), now, 'en')).toBe('1 minute ago');
    expect(formatRelativeEntryTime(ago(9 * 60_000), now, 'en')).toBe('9 minutes ago');
    expect(formatRelativeEntryTime(ago(3600_000), now, 'en')).toBe('1 hour ago');
    expect(formatRelativeEntryTime(ago(5 * 3600_000), now, 'en')).toBe('5 hours ago');
    expect(formatRelativeEntryTime(ago(86_400_000), now, 'en')).toBe('1 day ago');
    expect(formatRelativeEntryTime(ago(10 * 86_400_000), now, 'en')).toBe('10 days ago');
    expect(formatRelativeEntryTime(ago(35 * 86_400_000), now, 'en')).toBe('1 month ago');
    expect(formatRelativeEntryTime(ago(70 * 86_400_000), now, 'en')).toBe('2 months ago');
    expect(formatRelativeEntryTime(ago(730 * 86_400_000), now, 'en')).toBe('2 years ago');
  });

  it('returns null for missing or invalid timestamps and clamps slight future skew', () => {
    expect(formatRelativeEntryTime(null, now, 'bn')).toBeNull();
    expect(formatRelativeEntryTime(undefined, now, 'bn')).toBeNull();
    expect(formatRelativeEntryTime('not-a-date', now, 'bn')).toBeNull();
    expect(formatRelativeEntryTime(new Date(now + 5000).toISOString(), now, 'bn')).toBe('1 সেকেন্ড আগে');
  });
});
