/**
 * Whether an event belongs to the pointer that started a gesture. The gestures
 * listen on `window`, which hears every pointer: without this a second finger
 * anywhere on the screen moved what the first was dragging, and lifting it
 * ended the drag.
 */
export function isSamePointer(event: PointerEvent, pointerId: number): boolean {
  return event.pointerId === pointerId;
}
