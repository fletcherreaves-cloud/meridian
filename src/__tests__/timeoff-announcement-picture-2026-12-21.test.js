// One picture per Time Off announcement, shown in the login alert and the email (owner, 2026-12-21).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseBlocks, formatToHtml, formatToPlain, hasFormatting, imageMarkup, isAnnouncementImageUrl } from '../engine/simple-format.js';
import { fitWithin, imageFileProblem } from '../lib/announcement-image.js';
import { buildEmailContent } from '../../supabase/functions/send-push/push-targets.js';

const read = p => readFileSync(resolve(__dirname, '..', '..', p), 'utf8');
const URL_OK = 'https://abcd1234.supabase.co/storage/v1/object/public/announcement-images/2026-12/a1-b2.jpg';

describe('picture lines', () => {
  it('only our bucket counts as a picture', () => {
    expect(isAnnouncementImageUrl(URL_OK)).toBe(true);
    expect(isAnnouncementImageUrl('https://evil.example/x.jpg')).toBe(false);
    expect(isAnnouncementImageUrl('https://abcd1234.supabase.co/storage/v1/object/public/other-bucket/x.jpg')).toBe(false);
    expect(isAnnouncementImageUrl('http://abcd1234.supabase.co/storage/v1/object/public/announcement-images/x.jpg')).toBe(false);
    expect(parseBlocks('![x](https://evil.example/x.jpg)')[0].type).toBe('p');
  });
  it('renders in email, drops from plain text', () => {
    const msg = `Holiday hours below\n\n${imageMarkup(URL_OK, 'Holiday "hours"')}`;
    expect(parseBlocks(msg).map(b => b.type)).toEqual(['p', 'img']);
    const html = formatToHtml(msg);
    expect(html).toContain(`<img src="${URL_OK}" alt="Holiday &quot;hours&quot;"`);
    expect(html).toContain('max-width:100%');
    expect(formatToPlain(msg)).toBe('Holiday hours below');
    expect(hasFormatting(msg)).toBe(true);
  });
  it('email carries the picture through payload.formattedBody', () => {
    const body = `Read this\n${imageMarkup(URL_OK)}`;
    const e = buildEmailContent({ type: 'time_off', title: 'New announcement: X', link: 'time-off', detail: formatToPlain(body), payload: { formattedBody: body } }, 'https://app.example');
    expect(e.html).toContain(`<img src="${URL_OK}"`);
  });
});

describe('upload helpers', () => {
  it('fits within 1600px, keeps ratio, never upscales', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(1080, 1920)).toEqual({ width: 900, height: 1600 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });
  it('rejects non-pictures and huge files', () => {
    expect(imageFileProblem({ type: 'application/pdf', size: 10 })).toMatch(/JPEG, PNG or WebP/);
    expect(imageFileProblem({ type: 'image/jpeg', size: 30 * 1024 * 1024 })).toMatch(/over 25 MB/);
    expect(imageFileProblem({ type: 'image/png', size: 2_000_000 })).toBe(null);
  });
});

describe('wiring', () => {
  it('composer has one Add/Replace picture button and the bucket SQL limits uploads to admins', () => {
    const view = read('src/views/time-off.js');
    expect(view).toContain("hasPicture ? 'Replace picture' : 'Add picture'");
    expect(view).toContain("import('../lib/announcement-image.js')");
    const sql = read('supabase/schema-announcement-images-2026-12-21.sql');
    expect(sql).toMatch(/bucket_id = 'announcement-images' and public\.is_time_off_admin\(\)/);
    expect(sql).toMatch(/array\['image\/jpeg','image\/png','image\/webp'\]/);
  });
  it('the splash and preview render pictures', () => {
    expect(read('src/components/FormattedText.js')).toContain("b.type === 'img'");
  });
});
