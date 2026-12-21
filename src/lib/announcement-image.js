// @ts-nocheck
// Announcement picture upload (owner ask, 2026-12-21: allow a picture or graphic on an
// announcement, shown in the login alert and the email).
// The picture is shrunk in the browser (longest side 1600px, JPEG) so a phone photo becomes a few
// hundred KB, then stored in the public announcement-images bucket
// (supabase/schema-announcement-images-2026-12-21.sql: only Time Off admins can upload). The
// public link goes into the message as an image line (src/engine/simple-format.js), so the
// announcement row itself needs no new column.
import { supabase } from './supabase.js';
import { ANNOUNCEMENT_IMAGE_BUCKET, isAnnouncementImageUrl } from '../engine/simple-format.js';

export const MAX_IMAGE_SIDE = 1600;
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'];

// Target size that keeps the aspect ratio and never upscales. Pure, so it is unit-tested.
export function fitWithin(width, height, maxSide = MAX_IMAGE_SIDE) {
  const w = Math.max(1, Math.round(width || 0));
  const h = Math.max(1, Math.round(height || 0));
  const scale = Math.min(1, maxSide / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

export function imageFileProblem(file) {
  if (!file) return 'No file was picked.';
  if (!ACCEPTED.includes(file.type)) return 'Pick a JPEG, PNG or WebP picture.';
  if (file.size > 25 * 1024 * 1024) return 'That picture is over 25 MB. Pick a smaller one.';
  return null;
}

async function shrinkToJpeg(file) {
  const bitmap = await createImageBitmap(file);
  const { width, height } = fitWithin(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; // PNGs with transparency get a white background, like the email
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  for (const q of [0.85, 0.75, 0.6]) {
    const blob = await new Promise(res => canvas.toBlob(b => res(b), 'image/jpeg', q));
    if (blob && blob.size <= MAX_UPLOAD_BYTES) return blob;
  }
  throw new Error('That picture is still over 5 MB after shrinking. Pick a smaller one.');
}

// -> { url } or { error }
export async function uploadAnnouncementImage(file) {
  const problem = imageFileProblem(file);
  if (problem) return { error: problem };
  if (!supabase) return { error: 'Not connected.' };
  try {
    const blob = await shrinkToJpeg(file);
    const id = (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const path = `${new Date().toISOString().slice(0, 7)}/${id}.jpg`;
    const { error } = await supabase.storage.from(ANNOUNCEMENT_IMAGE_BUCKET)
      .upload(path, blob, { contentType: 'image/jpeg', upsert: false, cacheControl: '31536000' });
    if (error) {
      if (/bucket not found/i.test(error.message || '')) return { error: 'Picture storage is not set up yet (schema-announcement-images-2026-12-21.sql).' };
      return { error: error.message };
    }
    const url = supabase.storage.from(ANNOUNCEMENT_IMAGE_BUCKET).getPublicUrl(path).data?.publicUrl || '';
    if (!isAnnouncementImageUrl(url)) return { error: 'Upload worked but the picture link looks wrong.' };
    return { url };
  } catch (e) {
    return { error: e?.message || 'Could not read that picture.' };
  }
}
