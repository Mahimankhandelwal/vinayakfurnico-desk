// Small helpers for building and patching the page without a framework.
// Text always goes in as text nodes, so stored names and notes can never become markup.

export const $ = (sel, root = document) => root.querySelector(sel);

// h('button', { class: 'btn', type: 'button', onclick: fn }, 'Save')
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'hidden' || k === 'disabled' || k === 'checked' || k === 'required' || k === 'selected') el[k] = !!v;
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, kids);
  return el;
}
function append(el, kids) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) append(el, k);
    else el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export function text(el, value) {
  const s = String(value == null ? '' : value);
  if (el.textContent !== s) el.textContent = s;
}
export function attr(el, name, value) {
  if (value === null || value === undefined || value === false) { if (el.hasAttribute(name)) el.removeAttribute(name); return; }
  const s = value === true ? '' : String(value);
  if (el.getAttribute(name) !== s) el.setAttribute(name, s);
}

// Keeps the children of parent in step with list. A row that is already there is patched in place and
// only moved when its position changed, so a field someone is typing in is never rebuilt.
export function sync(parent, list, key, make, patch) {
  const old = new Map();
  for (const el of Array.from(parent.children)) if (el.dataset.key !== undefined) old.set(el.dataset.key, el);
  let prev = null;
  for (const item of list) {
    const k = String(key(item));
    let el = old.get(k);
    if (el) old.delete(k);
    else { el = make(item); el.dataset.key = k; }
    if (patch) patch(el, item);
    const want = prev ? prev.nextElementSibling : parent.firstElementChild;
    if (want !== el) parent.insertBefore(el, want);
    prev = el;
  }
  for (const el of old.values()) el.remove();
}

export const isTyping = (el) => document.activeElement === el;
let idSeq = 0;
export const uid = (p) => p + '-' + (++idSeq);

// A set of radio buttons drawn as one segmented control.
export function segmented({ name, legend, options, value, onchange }) {
  const set = h('fieldset', { class: 'seg' }, h('legend', { class: 'visually-hidden' }, legend));
  for (const o of options) {
    const id = name + '-' + o.id;
    set.append(
      h('input', { type: 'radio', name, id, value: o.id, checked: o.id === value, onchange: () => onchange(o.id) }),
      h('label', { for: id }, o.label),
    );
  }
  return set;
}
export function setSegmented(set, value) {
  for (const input of set.querySelectorAll('input')) input.checked = input.value === value;
}
// A product photo, or a quiet tile with the first letter when a piece has no photo yet.
export function photo(item, size) {
  if (item.img) return h('img', { src: item.img, alt: '', width: size, height: size, loading: 'lazy', decoding: 'async' });
  return h('span', { class: 'nophoto', 'aria-hidden': 'true' }, item.name.slice(0, 1).toUpperCase());
}
// Keeps a photo holder in step with a piece: src is what to show now ('' while an uploaded photo is on its way,
// or when the piece has none). An uploaded photo is shown whole; the catalogue photos fill their square.
export function paintPhoto(holder, item, src, size) {
  const letter = (item.name.slice(0, 1) || '?').toUpperCase();
  const mark = src ? (src.startsWith('data:') ? 'pic:' + item.pic : src) : 'none:' + letter;
  if (holder.dataset.shows === mark) return;
  holder.dataset.shows = mark;
  holder.classList.toggle('is-whole', src.startsWith('data:'));
  holder.replaceChildren(src
    ? h('img', { src, alt: '', width: size, height: size, loading: 'lazy', decoding: 'async' })
    : h('span', { class: 'nophoto', 'aria-hidden': 'true' }, letter));
}
export async function copyText(s) {
  try { await navigator.clipboard.writeText(s); return true; } catch { return false; }
}
