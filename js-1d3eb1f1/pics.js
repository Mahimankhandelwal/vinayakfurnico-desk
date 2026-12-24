// Uploaded photos, fetched once each and kept while the desk is open.
import { bus } from './state.js';
import { loadPhoto } from './store.js';

const got = new Map();     // 'id:mark' -> the picture as text, or '' when the document has none
const waiting = new Set();
const failed = new Map();  // 'id:mark' -> when the last try failed, so a dead connection is not asked over and over
const RETRY_MS = 20000;

// The picture to show for a piece right now: its uploaded photo once that has arrived, the catalogue photo it
// came with otherwise, or '' when there is nothing to show yet.
export function photoOf(it) {
  if (!it.pic) return it.img || '';
  const key = it.id + ':' + it.pic;
  if (got.has(key)) return got.get(key) || it.img || '';
  if (!waiting.has(key) && Date.now() - (failed.get(key) || 0) > RETRY_MS) {
    waiting.add(key);
    loadPhoto(it.id)
      .then((data) => { got.set(key, data); failed.delete(key); })
      .catch(() => { failed.set(key, Date.now()); })
      .finally(() => { waiting.delete(key); bus.render(); });
  }
  return '';
}
// A photo that was just saved is known already; no need to fetch it back.
export function rememberPhoto(id, mark, data) { got.set(id + ':' + mark, data); }
export function forgetPhotos() { got.clear(); failed.clear(); }
