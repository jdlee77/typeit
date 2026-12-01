// The rules about Entries that need no camera, page or PC (see "Entry", "Repeat" and "After-key" in
// CONTEXT.md), kept here so they're easy to test.

export const AFTER_KEYS = ["enter", "tab", "none"];
export const AFTER_KEY_NAMES = { enter: "Enter", tab: "Tab", none: "Nothing" };

/**
 * A code as it will be typed: line breaks and tabs (a QR code can hold several lines) become single
 * spaces, other invisible control characters are dropped, and spaces at either end are trimmed.
 */
export function cleanCode(raw) {
  return String(raw ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
}

/** Excel is the program in front (by its program file, e.g. "EXCEL.EXE"). */
export const isExcel = app => /^excel\.exe$/i.test(String(app ?? ""));

/**
 * What the Receiver types for an Entry. With "Keep codes exactly as scanned in Excel" on and Excel in
 * front, a leading apostrophe makes Excel keep the code as text: otherwise "00123" becomes 123,
 * "1-2" a date, and long numbers 1.23E+17. Excel doesn't show the apostrophe in the cell.
 */
export function textToType(code, { keepExact, app }) {
  return keepExact && isExcel(app) ? `'${code}` : code;
}

/**
 * The phone's list of Entries this visit (it keeps nothing once the page closes). Each is
 * { id, code, repeat, state: "sending" | "typed" | "refused", note, target, undone }.
 */
export class EntryList {
  #entries = [];
  #nextId = 1;

  get all() { return [...this.#entries]; }
  get latest() { return this.#entries[0] ?? null; }

  /** Add an Entry being sent. A Repeat is the same code as the Entry just before it. */
  add(code) {
    const entry = { id: this.#nextId++, code, repeat: this.latest?.code === code, state: "sending", note: "", target: null, undone: false };
    this.#entries.unshift(entry);
    return entry;
  }

  /** The PC's answer: typed into `target`, or refused with a reason. */
  answer(id, { ok, text }, target) {
    const entry = this.#entries.find(e => e.id === id);
    if (!entry) return;
    entry.state = ok ? "typed" : "refused";
    entry.note = text;
    entry.target = ok ? target : null;
  }

  markUndone(id) {
    const entry = this.#entries.find(e => e.id === id);
    if (entry) entry.undone = true;
  }

  /**
   * Undo on PC is offered only for the newest Entry, once it was typed and not already undone, and
   * only while the same window is in front on the PC (Ctrl+Z elsewhere would undo something else).
   */
  canUndo(currentTarget) {
    const e = this.latest;
    return Boolean(e && e.state === "typed" && !e.undone && currentTarget?.title && e.target?.title === currentTarget.title && !currentTarget.refusal);
  }
}
