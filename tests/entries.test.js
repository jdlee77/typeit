import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanCode, isExcel, textToType, EntryList } from "../web/src/entries.js";

test("a code is typed on one line, without invisible characters", () => {
  assert.equal(cleanCode("  SN-4471 "), "SN-4471");
  assert.equal(cleanCode("line one\r\nline two\tend"), "line one line two end");
  assert.equal(cleanCode("A\u0000B\u001bC\u007f"), "ABC");
  assert.equal(cleanCode(null), "");
});

test("Excel is recognised by its program file", () => {
  assert.ok(isExcel("EXCEL.EXE"));
  assert.ok(isExcel("excel.exe"));
  assert.ok(!isExcel("notepad.exe"));
  assert.ok(!isExcel("EXCEL.EXE.bak"));
  assert.ok(!isExcel(undefined));
});

test("in Excel, keeping codes exactly as scanned types an apostrophe first", () => {
  assert.equal(textToType("00123", { keepExact: true, app: "EXCEL.EXE" }), "'00123");
  assert.equal(textToType("00123", { keepExact: false, app: "EXCEL.EXE" }), "00123");
  assert.equal(textToType("00123", { keepExact: true, app: "notepad.exe" }), "00123");
});

test("a Repeat is the same code as the Entry just before it", () => {
  const list = new EntryList();
  assert.equal(list.add("A").repeat, false);
  assert.equal(list.add("A").repeat, true);
  assert.equal(list.add("B").repeat, false);
  assert.equal(list.add("A").repeat, false);
  assert.deepEqual(list.all.map(e => e.code), ["A", "B", "A", "A"]);
});

test("Undo on PC is offered only for the newest typed Entry, in the same window", () => {
  const list = new EntryList();
  const excel = { title: "Book1 - Excel", refusal: null };
  const first = list.add("A");
  assert.equal(list.canUndo(excel), false, "still sending");
  list.answer(first.id, { ok: true, text: "Book1 - Excel" }, { title: "Book1 - Excel" });
  assert.equal(list.canUndo(excel), true);
  assert.equal(list.canUndo({ title: "Untitled - Notepad", refusal: null }), false, "another window in front");
  assert.equal(list.canUndo({ title: "Book1 - Excel", refusal: "the PC is locked." }), false);
  list.markUndone(first.id);
  assert.equal(list.canUndo(excel), false, "already undone");
  const second = list.add("B");
  list.answer(second.id, { ok: false, text: "the PC is locked." }, null);
  assert.equal(list.canUndo(excel), false, "newest was refused");
  assert.equal(list.latest.state, "refused");
});
