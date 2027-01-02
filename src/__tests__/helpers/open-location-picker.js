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

// Opens the picker and presses one choice, the way a person does. `what`: the exact words on it, or a pattern.
// The list closes itself after a single pick, so each pick opens it again.
export async function pickLocation(root, what) {
  const pop = await openLocationPicker(root);
  const b = [...pop.querySelectorAll('button')].find(x => what instanceof RegExp ? what.test(x.textContent) : x.textContent === what);
  if (!b) throw new Error(`"${what}" is not in the location picker`);
  await act(async () => { b.click(); await Promise.resolve(); await Promise.resolve(); });
}
// The words on every choice in the open list.
export const locationChoices = (pop) => [...pop.querySelectorAll('button')].map(b => b.textContent);
