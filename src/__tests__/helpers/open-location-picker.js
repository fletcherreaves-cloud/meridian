// Opens the one-button location picker and returns its list (the list is drawn at the end of the page, not inside the panel).
// Fails if the panel has no such button, so a picker that stops opening fails the test that uses it.
import { act } from 'react';
export async function openLocationPicker(root = document) {
  const trigger = root.querySelector('[data-location-picker="collapsed"] button');
  if (!trigger) throw new Error('no one-button location picker found');
  await act(async () => { trigger.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  const pop = document.querySelector('[data-location-popover]');
  if (!pop) throw new Error('the location picker did not open');
  return pop;
}
