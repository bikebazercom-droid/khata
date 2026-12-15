export interface RouteScrollPosition {
  scrollTop: number;
  anchorId?: string;
  anchorOffset?: number;
}

const scrollPositions = new Map<string, RouteScrollPosition>();

export function getRouteScrollPosition(scope: string): RouteScrollPosition {
  const position = scrollPositions.get(scope);
  return position ? { ...position } : { scrollTop: 0 };
}

export function getRouteScrollTop(scope: string): number {
  return getRouteScrollPosition(scope).scrollTop;
}

export function getRestoredScrollTop(
  position: RouteScrollPosition,
  currentAnchorOffset?: number,
  currentScrollTop = position.scrollTop,
): number {
  if (
    position.anchorId &&
    Number.isFinite(position.anchorOffset) &&
    Number.isFinite(currentAnchorOffset)
  ) {
    return Math.max(0, currentScrollTop + currentAnchorOffset! - position.anchorOffset!);
  }
  return position.scrollTop;
}

export function saveRouteScrollTop(scope: string, scrollTop: number): void {
  if (!Number.isFinite(scrollTop)) return;
  saveRouteScrollPosition(scope, {
    ...getRouteScrollPosition(scope),
    scrollTop: Math.max(0, scrollTop),
  });
}

export function saveRouteScrollPosition(scope: string, position: RouteScrollPosition): void {
  if (!Number.isFinite(position.scrollTop)) return;
  scrollPositions.set(scope, {
    scrollTop: Math.max(0, position.scrollTop),
    ...(position.anchorId ? { anchorId: position.anchorId } : {}),
    ...(Number.isFinite(position.anchorOffset) ? { anchorOffset: position.anchorOffset } : {}),
  });
}
