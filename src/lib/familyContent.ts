export const kinds = {
  birth: 'إضافة مولود',
  missing: 'إضافة شخص غير مسجل',
  correction: 'تصحيح بيانات شخص',
  memory: 'إضافة صورة أو ذكرى',
  event: 'مناسبة عائلية',
  thanks: 'تعليق أو شكر',
  other: 'مقترحات أخرى',
};
export const sections = {
  figures: 'عظماء العائلة',
  history: 'تاريخ العائلة',
  memories: 'الصور والذكريات',
  events: 'أخبار ومناسبات العائلة',
  updates: 'أحدث الإضافات والتحديثات',
  thanks: 'مشاركات أهلنا',
};
export type Kind = keyof typeof kinds;
export type Section = keyof typeof sections;
export type Contribution = {
  credit_allowed?: boolean;
  credit_name?: string | null;
  kind: Kind;
  person_id: string | null;
  branch_id: string | null;
  photo: string | null;
};
export type Post = Pick<Contribution, 'person_id' | 'branch_id'> & {
  id: string;
  section: Section;
  headline: string;
  story: string;
  approved_at: string;
  show_photo: boolean;
  credit_name?: string | null;
};

export function branchHash(id: string) {
  return '#branch=' + encodeURIComponent(id);
}
export function readBranch(hash: string) {
  try {
    return hash.startsWith('#branch=') ? decodeURIComponent(hash.slice(8)) : '';
  } catch {
    return '';
  }
}
export function shareLinks(href: string, hash: string, text = 'وجدت مكاني في شجرة عائلة آل حويت بكفر هلال. ابحث عن اسمك واكتشف فرعك وجيلك.') {
  const url = new URL(href);
  url.search = '';
  if (url.protocol === 'https:' || url.protocol === 'http:') url.pathname = '/tree';
  url.hash = hash;
  const target = encodeURIComponent(url.href);
  return {
    url: url.href,
    facebook: 'https://www.facebook.com/sharer/sharer.php?u=' + target,
    whatsapp:
      'https://wa.me/?text=' +
      encodeURIComponent(text + '\n') +
      target,
  };
}

// Re-encode twice, on submission and after explicit approval. No original bytes or EXIF.
export async function portrait(file: Blob) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw Error('اختر صورة JPEG أو PNG أو WebP لا تتجاوز 5 ميجابايت.');
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 24000000) throw Error('أبعاد الصورة كبيرة جدًا.');
    const canvas = document.createElement('canvas');
    for (const width of [1280, 960, 640]) {
      const factor = Math.min(1, width / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * factor));
      canvas.height = Math.max(1, Math.round(bitmap.height * factor));
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', 0.82);
      if (data.startsWith('data:image/jpeg;base64,/9j') && data.length <= 320000) return data;
    }
    throw Error('اختر صورة أصغر.');
  } finally {
    bitmap.close();
  }
}
