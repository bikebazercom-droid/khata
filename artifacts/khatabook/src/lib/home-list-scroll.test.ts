import { describe, expect, it } from 'vitest';
import { getHomeListScrollTop, saveHomeListScrollTop } from './home-list-scroll';

describe('home party list scroll position', () => {
  it('keeps the saved position when returning to the same business list', () => {
    const scope = `business-${crypto.randomUUID()}`;

    saveHomeListScrollTop(scope, 428);

    expect(getHomeListScrollTop(scope)).toBe(428);
    expect(getHomeListScrollTop(`${scope}-other`)).toBe(0);
  });

  it('clamps negative positions and ignores invalid values', () => {
    const scope = `business-${crypto.randomUUID()}`;

    saveHomeListScrollTop(scope, -20);
    expect(getHomeListScrollTop(scope)).toBe(0);

    saveHomeListScrollTop(scope, Number.NaN);
    expect(getHomeListScrollTop(scope)).toBe(0);
  });
});
