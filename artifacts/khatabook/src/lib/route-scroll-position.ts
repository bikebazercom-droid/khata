const scrollPositions = new Map<string, number>();

export function getRouteScrollTop(scope: string): number {
  return scrollPositions.get(scope) ?? 0;
}

export function saveRouteScrollTop(scope: string, scrollTop: number): void {
  if (!Number.isFinite(scrollTop)) return;
  scrollPositions.set(scope, Math.max(0, scrollTop));
}
