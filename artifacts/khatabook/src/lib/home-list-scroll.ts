const scrollPositions = new Map<string, number>();

export function getHomeListScrollTop(scope: string): number {
  return scrollPositions.get(scope) ?? 0;
}

export function saveHomeListScrollTop(scope: string, scrollTop: number): void {
  if (!Number.isFinite(scrollTop)) return;
  scrollPositions.set(scope, Math.max(0, scrollTop));
}
