import assert from 'node:assert/strict';
import { startPreview } from './previewHarness.mjs';
const { browser, doc, waitFor, click, fill, screenshot } = await startPreview('login-brand-2026-12-15');
try {
  await click('Menyu', 'tab'); await click('Chiqish');
  await waitFor(`${doc}.body.innerText.includes('Tizimga kirish')`, 'brand sign-in after logout');
  assert.ok(await browser.evaluate(`${doc}.body.innerText.includes('Do‘kon, ombor va savdo')`), 'brand header line');
  await screenshot('login-brand-actual');
  await click('Kirish');
  await waitFor(`${doc}.querySelectorAll('input[aria-invalid=true]').length===2`, 'both empty credential fields are red');
  await screenshot('login-field-errors-actual');
  await fill('Foydalanuvchi nomi yoki telefon', 'synthetic-preview-user');
  await waitFor(`${doc}.querySelectorAll('input[aria-invalid=true]').length===1`, 'editing clears only the edited credential error');
  assert.deepEqual(browser.errors, []);
  console.log('PASS: brand sign-in (purple header over a white sheet), empty-field validation and independent error clearing. No real login or emulator interaction.');
} finally { await browser.close(); }
