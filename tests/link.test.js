import { test } from "node:test";
import assert from "node:assert/strict";
import {
  receiverLink, scannerLink, newReceiver, newPhoneId, linkUrl, receiverFromText, broadcastTransport,
  LISTENING, LINKED, FORGOTTEN, BUSY, UNREACHABLE,
} from "../web/src/link.js";

const FAST = { heartbeatMs: 100, silenceMs: 400, answerMs: 1000, retryMs: 100, maxRetryMs: 200, helloMs: 1000 };
const until = async (check, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) { if (Date.now() > end) throw new Error("timed out"); await new Promise(r => setTimeout(r, 10)); }
};

/** A Receiver that types into a pretend window, and records what it typed. */
function startReceiver(receiver, extra = {}) {
  const typed = [];
  const statuses = [];
  const link = receiverLink({
    receiver, transport: broadcastTransport(), options: FAST,
    onEntry: async entry => { typed.push(entry); return { ok: true, text: "Book1 - Excel" }; },
    onUndo: async () => ({ ok: true, text: "Book1 - Excel" }),
    onStatus: s => statuses.push(s),
    ...extra,
  });
  return { link, typed, statuses };
}

function startPhone(receiver, extra = {}) {
  const statuses = [];
  const targets = [];
  const link = scannerLink({
    receiver, phoneId: newPhoneId(), phoneName: "Test phone", transport: broadcastTransport(), options: FAST,
    onStatus: s => statuses.push(s), onTarget: t => targets.push(t), ...extra,
  });
  return { link, statuses, targets, last: () => statuses.at(-1) };
}

test("the QR code's address carries the Receiver, and nothing else reads as one", () => {
  const receiver = newReceiver("DESK-PC 7");
  const url = linkUrl("https://jdlee77.github.io/typeit/", receiver);
  assert.ok(url.startsWith("https://jdlee77.github.io/typeit/#link="));
  assert.deepEqual(receiverFromText(url), receiver);
  assert.equal(receiverFromText("https://example.com/"), null);
  assert.equal(receiverFromText(url.replace(/\.[^.]+\.DESK/, ".short.DESK")), null, "secret too short");
  assert.equal(receiverFromText("SN-4471-ABCD"), null);
});

test("a phone with the code links, sees where Entries go, and its Entries are typed", async () => {
  const receiver = newReceiver("DESK-PC");
  const pc = startReceiver(receiver);
  await until(() => pc.statuses.includes(LISTENING));
  pc.link.setTarget({ title: "Book1 - Excel", refusal: null });
  const phone = startPhone(receiver);
  await until(() => phone.last() === LINKED && pc.link.status() === LINKED);
  assert.equal(pc.link.phoneName(), "Test phone");
  await until(() => phone.targets.some(t => t?.title === "Book1 - Excel"));

  const answer = await phone.link.send({ text: "SN-4471", afterKey: "enter", keepExact: true });
  assert.deepEqual(answer, { ok: true, text: "Book1 - Excel" });
  assert.deepEqual(pc.typed, [{ text: "SN-4471", afterKey: "enter", keepExact: true }]);
  assert.deepEqual(await phone.link.undo(), { ok: true, text: "Book1 - Excel" });
  phone.link.stop(); pc.link.stop();
});

test("a phone with the wrong secret can't type, and is told the PC doesn't know it", async () => {
  const receiver = newReceiver("DESK-PC");
  const pc = startReceiver(receiver);
  await until(() => pc.statuses.includes(LISTENING));
  const impostor = startPhone({ ...receiver, secret: newReceiver("x").secret });
  await until(() => impostor.last() === FORGOTTEN);
  assert.equal(pc.link.status(), LISTENING);
  assert.deepEqual(pc.typed, []);
  pc.link.stop();
});

test("a second phone is turned away while one is linked", async () => {
  const receiver = newReceiver("DESK-PC");
  const pc = startReceiver(receiver);
  await until(() => pc.statuses.includes(LISTENING));
  const first = startPhone(receiver);
  await until(() => first.last() === LINKED);
  const second = startPhone(receiver);
  await until(() => second.last() === BUSY);
  assert.equal(first.link.status(), LINKED);
  first.link.stop(); pc.link.stop();
});

test("Forget on the PC tells a linked phone", async () => {
  const receiver = newReceiver("DESK-PC");
  const pc = startReceiver(receiver);
  await until(() => pc.statuses.includes(LISTENING));
  const phone = startPhone(receiver);
  await until(() => phone.last() === LINKED);
  await pc.link.forget();
  await until(() => phone.last() === FORGOTTEN);
});

test("Forget on the phone tells the PC", async () => {
  const receiver = newReceiver("DESK-PC");
  let forgotten = false;
  const pc = startReceiver(receiver, { onForget: () => { forgotten = true; } });
  await until(() => pc.statuses.includes(LISTENING));
  const phone = startPhone(receiver);
  await until(() => phone.last() === LINKED);
  await phone.link.forget();
  await until(() => forgotten);
  pc.link.stop();
});

test("with no Receiver running, the phone keeps trying, then links once it starts", async () => {
  const receiver = newReceiver("DESK-PC");
  const phone = startPhone(receiver);
  await until(() => phone.last() === UNREACHABLE);
  const pc = startReceiver(receiver);
  await until(() => phone.last() === LINKED, 5000);
  phone.link.stop(); pc.link.stop();
});

test("a message replayed, forged, or readable by others is never acted on", async () => {
  // Sit on the Receiver's end of the connection: keep what the phone sends, and a way to feed messages in.
  const receiver = newReceiver("DESK-PC");
  const real = broadcastTransport();
  const fromPhone = [];
  let feed = null;
  const spying = {
    listen: (id, handlers) => real.listen(id, { ...handlers, onConnection: conn => handlers.onConnection({
      ...conn,
      onMessage: fn => { feed = fn; conn.onMessage(m => { fromPhone.push(m); fn(m); }); },
    }) }),
    connect: id => real.connect(id),
  };
  const typed = [];
  const pc = receiverLink({ receiver, transport: spying, options: FAST,
    onEntry: async entry => { typed.push(entry.text); return { ok: true, text: "" }; }, onUndo: async () => ({ ok: true, text: "" }) });
  await until(() => pc.status() === LISTENING);
  const phone = startPhone(receiver);
  await until(() => phone.last() === LINKED);
  await phone.link.send({ text: "ONCE", afterKey: "none", keepExact: false });
  assert.deepEqual(typed, ["ONCE"]);

  const entryBox = fromPhone.at(-1);
  feed(entryBox); // replayed
  feed({ sealed: entryBox.sealed, body: entryBox.body.slice(0, -4) + "AAAA" }); // changed
  feed({ type: "entry", id: 99, text: "FORGED", afterKey: "none" }); // not sealed
  await new Promise(r => setTimeout(r, 200));
  assert.deepEqual(typed, ["ONCE"]);

  assert.ok(fromPhone.every(m => typeof m.sealed === "string"), "everything the phone sends is sealed");
  assert.ok(fromPhone.every(m => !JSON.stringify(m).includes("ONCE")), "the code never travels readable");
  phone.link.stop(); pc.stop();
});
