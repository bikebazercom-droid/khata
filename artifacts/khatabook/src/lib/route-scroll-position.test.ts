import { describe, expect, it } from 'vitest';
import { getRouteScrollTop, saveRouteScrollTop } from './route-scroll-position';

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
});
