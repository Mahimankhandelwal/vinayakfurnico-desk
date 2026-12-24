// Makes a photo small enough to keep with the furniture list: it is drawn again at a modest size and saved as
// WebP where the browser can write that, otherwise as JPEG. The picture is never cropped.
import { PHOTO_MAX_CHARS } from './logic.js';

const STEPS = [[640, 0.78], [560, 0.7], [480, 0.62], [400, 0.55]]; // longest side in px, quality; tried in turn until it fits

function fromImageTag(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable')); };
    img.src = url;
  });
}
async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* try the older way */ }
  }
  return fromImageTag(file);
}
function draw(src, w, h, type, quality) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; // a see-through background would turn black in JPEG
  g.fillRect(0, 0, w, h);
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, w, h);
  return c.toDataURL(type, quality);
}

// Resolves to { data, w, h }. Throws { code: 'type' } for a file that is not a picture the browser can read,
// and { code: 'size' } when it cannot be made small enough.
export async function shrinkPhoto(file) {
  if (!file || !/^image\//.test(file.type || '')) throw { code: 'type' };
  let src;
  try { src = await decode(file); } catch { throw { code: 'type' }; }
  const sw = src.width || src.naturalWidth || 0, sh = src.height || src.naturalHeight || 0;
  if (!sw || !sh) throw { code: 'type' };
  try {
    for (const [side, quality] of STEPS) {
      const k = Math.min(1, side / Math.max(sw, sh));
      const w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k));
      let data = draw(src, w, h, 'image/webp', quality);
      if (!data.startsWith('data:image/webp;')) data = draw(src, w, h, 'image/jpeg', quality); // this browser cannot write WebP
      if (data.startsWith('data:image/') && data.length <= PHOTO_MAX_CHARS) return { data, w, h };
    }
  } finally {
    if (typeof src.close === 'function') src.close();
  }
  throw { code: 'size' };
}
