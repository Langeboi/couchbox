import type { MouseEvent, WheelEvent } from 'react';
import { flushSync } from 'react-dom';
import { type Action, dispatch, getDevice } from './input';

// The mouse drives the same focus and actions as a controller: pointing at an
// item highlights it, and clicking presses it.

/** Highlight something, then send an action to the screen that shows it. */
export function send(a: Action, focus?: () => void) {
  if (focus) flushSync(focus);
  dispatch(a);
}

/**
 * Props for an item that can be highlighted and pressed. An element inside it
 * with data-dir, like the arrows of a Choice, sends that direction instead.
 */
export const clickable = (focus: () => void) => ({
  'data-click': '',
  onMouseMove: (e: MouseEvent) => {
    // Lists scroll under a resting pointer. Only a mouse in use may take the highlight.
    if (getDevice() === 'keyboard' && (e.movementX || e.movementY)) focus();
  },
  onClick: (e: MouseEvent) => {
    const dir = (e.target as Element).closest<HTMLElement>('[data-dir]')?.dataset.dir;
    send((dir as Action) || 'confirm', focus);
  },
});

/** For the dimmed area around a panel or dialog: clicking it goes back. */
export const closeOutside = {
  onClick: (e: MouseEvent) => { if (e.target === e.currentTarget) dispatch('back'); },
};

const NOTCH = 60; // less than one step of a wheel, a short swipe on a touchpad
let turned = 0;
let turnedAt = 0;
/** Wheel handler that sends one action for each step of the wheel. */
export const wheel = (back: Action, forward: Action, focus?: () => void) => (e: WheelEvent) => {
  const delta = e.deltaY || e.deltaX;
  if (e.timeStamp - turnedAt > 300 || Math.sign(delta) !== Math.sign(turned)) turned = 0;
  turnedAt = e.timeStamp;
  turned += delta;
  if (Math.abs(turned) < NOTCH) return;
  turned = 0;
  send(delta < 0 ? back : forward, focus);
};

// Right click goes back. Text fields keep their menu for pasting.
window.addEventListener('contextmenu', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  e.preventDefault();
  if (e.button === 2) dispatch('back');
});
