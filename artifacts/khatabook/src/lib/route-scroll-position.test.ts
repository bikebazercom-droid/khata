import { describe, expect, it } from 'vitest';
import {
  getRestoredScrollTop,
  getRouteScrollPosition,
  getRouteScrollTop,
  saveRouteScrollPosition,
  saveRouteScrollTop,
} from './route-scroll-position';

describe('route scroll positions', () => {
  it('restores the saved position only for the matching route scope', () => {
    const scope = `party-ledger:${crypto.randomUUID()}`;

    saveRouteScrollTop(scope, 428);

    expect(getRouteScrollTop(scope)).toBe(428);
    expect(getRouteScrollTop(`${scope}:other-business`)).toBe(0);
  });

  it('clamps negative positions and ignores invalid values', () => {
    const scope = `home-list:${crypto.randomUUID()}`;

    saveRouteScrollTop(scope, -20);
    expect(getRouteScrollTop(scope)).toBe(0);

    saveRouteScrollTop(scope, Number.NaN);
    expect(getRouteScrollTop(scope)).toBe(0);
  });

  it('preserves a visible list-item anchor and its offset', () => {
    const scope = `party-ledger:${crypto.randomUUID()}`;
    saveRouteScrollPosition(scope, {
      scrollTop: 612,
      anchorId: 'entry-42',
      anchorOffset: -18,
    });

    expect(getRouteScrollPosition(scope)).toEqual({
      scrollTop: 612,
      anchorId: 'entry-42',
      anchorOffset: -18,
    });

    saveRouteScrollTop(scope, 680);
    expect(getRouteScrollPosition(scope)).toEqual({
      scrollTop: 680,
      anchorId: 'entry-42',
      anchorOffset: -18,
    });
  });

  it('corrects the scroll offset to keep the same entry at the same viewport position', () => {
    const position = { scrollTop: 612, anchorId: 'entry-42', anchorOffset: -18 };

    expect(getRestoredScrollTop(position, -18)).toBe(612);
    expect(getRestoredScrollTop(position, -30)).toBe(600);
    expect(getRestoredScrollTop(position, -30, 700)).toBe(688);
    expect(getRestoredScrollTop({ scrollTop: 80 }, undefined)).toBe(80);
  });
});
