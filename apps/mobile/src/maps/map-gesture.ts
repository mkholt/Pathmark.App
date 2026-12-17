/** Hold the page scroll lock until every finger in a map gesture has lifted/cancelled. */
export function mapGestureKeepsPageLocked(remainingTouches: number): boolean {
  return Number.isSafeInteger(remainingTouches) && remainingTouches > 0;
}
