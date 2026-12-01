// The Receiver's window, inside the typeit program on the PC (receiver/). It runs the Link (the
// program's Rust side can't talk to PeerJS itself) and asks the program to type each Entry into the
// window in front. See "Receiver" in CONTEXT.md and docs/adr/0001.
import { receiverLink, newReceiver, linkUrl, LISTENING, LINKED, OFFLINE } from "./link.js";
import { textToType } from "./entries.js";
import { qrcode } from "../vendor/qrcode-generator-2.0.4.js";

const PHONE_PAGE = "https://jdlee77.github.io/typeit/web/";
const TARGET_CHECK_MS = 700;

const { invoke } = window.__TAURI__.core;
const $ = id => document.getElementById(id);

let receiver; // { id, secret, name, phoneName? }, kept by the program in its settings folder
let link;
let target = null; // what's in front now: { hwnd, title, app, refusal }
let lastTyped = null; // { hwnd }: Undo on PC only works while the same window is in front
let codeShown = false;

async function start() {
  receiver = await invoke("load_receiver");
  if (!receiver?.id) {
    receiver = newReceiver(await invoke("computer_name"));
    await invoke("save_receiver", { receiver });
  }
  codeShown = !receiver.phoneName; // never linked: show the code straight away
  $("autostart").checked = await invoke("autostart_enabled").catch(() => false);
  startLink();
  checkTarget();
  setInterval(checkTarget, TARGET_CHECK_MS);
  render();
}

function startLink() {
  link = receiverLink({
    receiver,
    onStatus: async (status, phoneName) => {
      if (status === LINKED) {
        const firstEver = !receiver.phoneName;
        if (phoneName !== receiver.phoneName) { receiver = { ...receiver, phoneName }; await invoke("save_receiver", { receiver }); }
        codeShown = false;
        // Start with Windows is on by default, from the first Link (it can be unticked).
        if (firstEver) await setAutostart(true);
      }
      invoke("set_linked", { linked: status === LINKED }).catch(() => {});
      render();
    },
    onEntry,
    onUndo,
    onForget: () => renew(),
  });
}

/** Type an Entry into the window in front, unless it's one typeit mustn't type into. */
async function onEntry({ text, afterKey, keepExact }) {
  const now = await currentTarget();
  if (now.refusal) return { ok: false, text: now.refusal };
  await invoke("type_entry", { text: textToType(text, { keepExact, app: now.app }), afterKey });
  lastTyped = { hwnd: now.hwnd };
  return { ok: true, text: now.title };
}

async function onUndo() {
  const now = await currentTarget();
  if (now.refusal) return { ok: false, text: now.refusal };
  if (!lastTyped || lastTyped.hwnd !== now.hwnd) return { ok: false, text: "a different window is in front on the PC now." };
  await invoke("press_undo");
  lastTyped = null;
  return { ok: true, text: now.title };
}

/** The window in front, and why typeit won't type into it (if it won't). */
async function currentTarget() {
  const w = await invoke("window_in_front");
  let refusal = null;
  if (w.locked) refusal = "the PC is locked.";
  else if (w.own) refusal = "typeit's own window is in front on the PC. Click where the code should go.";
  else if (w.elevated) refusal = `${w.title || "the window in front"} runs as administrator, so Windows won't let typeit type into it.`;
  else if (!w.hwnd) refusal = "no window is in front on the PC. Click where the code should go.";
  return { hwnd: w.hwnd, title: w.title || w.app || "the window in front", app: w.app, refusal };
}

async function checkTarget() {
  try { target = await currentTarget(); } catch { return; }
  link?.setTarget({ title: target.title, refusal: target.refusal });
  renderTarget();
}

/** Forget: a new address and secret, so no phone (and no copy of the old code) can link any more. */
async function renew() {
  link?.stop();
  receiver = newReceiver(receiver.name);
  await invoke("save_receiver", { receiver });
  invoke("set_linked", { linked: false }).catch(() => {});
  codeShown = true;
  lastTyped = null;
  startLink();
  render();
}

async function setAutostart(on) {
  try { await invoke("set_autostart", { on }); } catch (error) { console.error(error); }
  $("autostart").checked = await invoke("autostart_enabled").catch(() => on);
}

// ---- The window -------------------------------------------------------------------------

function render() {
  const status = link?.status();
  const phone = link?.phoneName() || receiver.phoneName || "your phone";
  const line = $("status");
  if (status === LINKED) { line.textContent = `Linked to ${phone}. Scans are typed wherever the cursor is.`; line.className = "status good"; }
  else if (status === OFFLINE) { line.textContent = "Can't reach the linking service. Check this PC is online. Still trying…"; line.className = "status bad"; }
  else if (status === LISTENING) { line.textContent = receiver.phoneName ? `Waiting for ${phone}. Open typeit on it.` : "No phone linked yet."; line.className = "status"; }
  else { line.textContent = "Starting…"; line.className = "status"; }

  $("link-section").hidden = !codeShown;
  $("show-code").hidden = codeShown;
  $("hide-code").hidden = !codeShown || !receiver.phoneName;
  $("forget").hidden = !receiver.phoneName;
  if (codeShown) drawCode();
  renderTarget();
}

function renderTarget() {
  const line = $("target");
  line.hidden = link?.status() !== LINKED || !target;
  if (line.hidden) return;
  // This window is in front whenever you look at it, so only say so if it's something else.
  if (target.refusal && !target.refusal.startsWith("typeit's own")) { line.textContent = `Not typing: ${target.refusal}`; line.className = "target bad"; }
  else { line.textContent = "Click into any window (an Excel cell, a form) and scan: the code is typed there."; line.className = "target"; }
}

let drawnFor = null;
function drawCode() {
  if (drawnFor === receiver.id) return;
  const qr = qrcode(0, "M");
  qr.addData(linkUrl(PHONE_PAGE, receiver));
  qr.make();
  $("qr").innerHTML = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
  drawnFor = receiver.id;
}

// A link would open inside this window; open How it works and the credit in the PC's own browser instead.
for (const a of $("credit").querySelectorAll("a[data-page]")) {
  a.addEventListener("click", event => { event.preventDefault(); invoke("open_page", { page: a.dataset.page }).catch(() => {}); });
}
$("show-code").addEventListener("click", () => { codeShown = true; render(); });
$("hide-code").addEventListener("click", () => { codeShown = false; render(); });
$("autostart").addEventListener("change", event => setAutostart(event.target.checked));
$("forget").addEventListener("click", () => { $("forget-confirm").hidden = false; $("forget").hidden = true; });
$("forget-no").addEventListener("click", () => { $("forget-confirm").hidden = true; $("forget").hidden = false; });
$("forget-yes").addEventListener("click", async () => {
  $("forget-confirm").hidden = true;
  await link.forget();
  receiver = { ...receiver, phoneName: undefined };
  await renew();
});

start().catch(error => {
  $("status").textContent = `typeit couldn't start: ${error}`;
  $("status").className = "status bad";
});
