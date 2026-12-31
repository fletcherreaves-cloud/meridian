// @ts-nocheck
// Answers the shared "are you sure?" popup (src/components/ConfirmDialog.js) in a test.
import { act } from 'react';
export async function answerConfirm(yes) {
  const b = document.querySelector(yes ? '[data-confirm-yes]' : '[data-confirm-no]');
  if (!b) throw new Error('no confirm popup is open');
  await act(async () => { b.click(); await new Promise(r => setTimeout(r, 5)); });
}
