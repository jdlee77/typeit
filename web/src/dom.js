// Small helpers for building the page.

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue;
    node.setAttribute(name, value === true ? "" : value);
  }
  node.append(...children.flat().filter(c => c != null && c !== false));
  return node;
}

/** Local storage that never throws: private windows, cleared site data and previews can refuse it. */
export const saved = {
  get(key, fallback) {
    try { const text = localStorage.getItem(key); return text == null ? fallback : JSON.parse(text); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  },
};
