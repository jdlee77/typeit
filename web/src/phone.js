// The Scanner: the phone page. Lists the PCs this phone knows (each a Receiver it linked to by
// scanning its QR code), and scans codes for one of them, which types each Entry where its cursor is.
// The phone keeps only the PCs it knows and its settings; Entries are gone once the page closes.
import { el, saved } from "./dom.js";
import { createScanner } from "./scanner.js";
import { scannerLink, receiverFromText, newPhoneId, LINKED, CONNECTING, UNREACHABLE, FORGOTTEN, BUSY } from "./link.js";
import { cleanCode, EntryList, AFTER_KEYS, AFTER_KEY_NAMES } from "./entries.js";

export const RECEIVER_DOWNLOAD = "https://github.com/jdlee77/typeit/releases/download/receiver/typeit.exe";

const app = document.getElementById("app");
const PCS = "typeit-pcs", SETTINGS = "typeit-settings", PHONE_ID = "typeit-phone-id";

const pcs = () => saved.get(PCS, []);
const savePcs = list => saved.set(PCS, list);
const settings = () => ({ afterKey: "enter", keepExact: true, ...saved.get(SETTINGS, {}) });
const saveSettings = changes => saved.set(SETTINGS, { ...settings(), ...changes });
const phoneId = (() => { let id = saved.get(PHONE_ID, null); if (!id) { id = newPhoneId(); saved.set(PHONE_ID, id); } return id; })();
const phoneName = /iPhone/.test(navigator.userAgent) ? "iPhone" : /iPad/.test(navigator.userAgent) ? "iPad"
  : /Android/.test(navigator.userAgent) ? "Android phone" : "Phone";

/** Remember a PC (replacing it if this phone already knew it). */
function rememberPc(pc) {
  savePcs([pc, ...pcs().filter(p => p.id !== pc.id)]);
}
const forgetPc = id => savePcs(pcs().filter(p => p.id !== id));

let leave = () => {}; // closes the camera and the Link of the screen being left

function show(...children) {
  leave();
  leave = () => {};
  app.replaceChildren(...children);
  window.scrollTo(0, 0);
}

// ---- Start ------------------------------------------------------------------------------

/** Opened from a Receiver's QR code (the phone's camera app opens its address): remember that PC. */
function start() {
  const pc = receiverFromText(location.href);
  if (pc) {
    rememberPc(pc);
    history.replaceState(null, "", location.pathname + location.search);
    return scanFor(pc);
  }
  const list = pcs();
  return list.length === 1 ? scanFor(list[0]) : home();
}
window.addEventListener("hashchange", () => { if (receiverFromText(location.href)) start(); });

// ---- PCs --------------------------------------------------------------------------------

function home() {
  const list = pcs();
  show(
    el("h1", {}, "typeit"),
    el("p", {}, "Scan barcodes with this phone and have them typed on your PC, wherever its cursor is."),
    list.length
      ? el("ul", { class: "pcs" }, list.map(pc => {
        const button = el("button", { type: "button", class: "pc" }, el("span", { class: "name" }, pc.name), el("span", { class: "meta" }, "Scan ›"));
        button.addEventListener("click", () => scanFor(pc));
        return el("li", {}, button);
      }))
      : el("p", { class: "meta" }, "No PC linked yet."),
    linkButton(list.length ? "Link another PC" : "Link a PC"),
    el("p", { class: "small" }, "On the PC, run ", el("a", { href: RECEIVER_DOWNLOAD }, "typeit for Windows"),
      " (no install, no admin rights). It shows a code to scan here."),
  );
}

function linkButton(label) {
  const button = el("button", { type: "button", class: "wide" }, label);
  button.addEventListener("click", linkPc);
  return button;
}

/** Scan a Receiver's QR code. */
function linkPc() {
  const problem = el("p", { role: "alert", class: "error" });
  const scanner = createScanner({
    codes: "link",
    onRead(read) {
      const pc = receiverFromText(read.raw);
      if (!pc) {
        problem.textContent = "That isn't a typeit code. Scan the code the typeit program shows on the PC.";
        return scanner.scan();
      }
      rememberPc(pc);
      scanFor(pc);
    },
  });
  const startButton = el("button", { type: "button", class: "wide" }, "Start camera");
  startButton.addEventListener("click", () => { startButton.hidden = true; scanner.scan(); });
  show(
    backLink(),
    el("h1", {}, "Link a PC"),
    el("p", {}, "Scan the code the typeit program shows on the PC. If it isn't showing one, click ",
      el("strong", {}, "Link a phone"), " in it."),
    problem,
    startButton,
    scanner.element,
  );
  leave = () => scanner.stop();
}

function backLink() {
  const back = el("a", { href: "#", class: "back" }, "PCs");
  back.addEventListener("click", event => { event.preventDefault(); home(); });
  return back;
}

// ---- Scanning for one PC ----------------------------------------------------------------

function scanFor(pc) {
  const entries = new EntryList();
  let status = CONNECTING, target = null, scanning = false, undoing = false;

  const statusLine = el("p", { class: "status", role: "status" });
  const statusActions = el("div", { class: "row wrap" });
  const targetLine = el("p", { class: "target" });
  const startButton = el("button", { type: "button", class: "wide scan" });
  const list = el("ul", { class: "entries", "aria-live": "polite" });
  const undoButton = el("button", { type: "button", class: "secondary" }, "Undo on PC (Ctrl+Z)");
  const typed = el("input", { type: "text", autocomplete: "off", autocapitalize: "off", spellcheck: "false", "aria-label": "Code to type", placeholder: "Or type a code" });
  const typeButton = el("button", { type: "submit" }, "Send");
  const typeForm = el("form", { class: "row type-form" }, typed, typeButton);

  const scanner = createScanner({
    onRead(read) {
      const code = cleanCode(read.raw);
      if (code) send(code);
      if (scanning) scanner.scan(); // keep scanning: the same code is ignored until out of view for 2 s
    },
  });

  let link = null; // reports its first status while being made, before this is set
  link = scannerLink({
    receiver: pc,
    phoneId,
    phoneName,
    onStatus(next) {
      status = next;
      if (next !== LINKED) stopScanning();
      render();
    },
    onTarget(next) { target = next; render(); },
  });

  async function send(code) {
    const entry = entries.add(code);
    render();
    const { afterKey, keepExact } = settings();
    const answer = await link.send({ text: code, afterKey, keepExact });
    entries.answer(entry.id, answer, answer.ok ? { title: answer.text } : null);
    if (!answer.ok) navigator.vibrate?.([80, 60, 80]);
    render();
  }

  function startScanning() { scanning = true; scanner.scan(); render(); }
  function stopScanning() { if (!scanning) return; scanning = false; scanner.stop(); }

  startButton.addEventListener("click", () => (scanning ? (stopScanning(), render()) : startScanning()));
  typeForm.addEventListener("submit", event => {
    event.preventDefault();
    const code = cleanCode(typed.value);
    if (!code || status !== LINKED) return;
    typed.value = "";
    send(code);
  });
  undoButton.addEventListener("click", async () => {
    const latest = entries.latest;
    if (!entries.canUndo(target) || undoing) return;
    undoing = true; render();
    const answer = await link.undo();
    undoing = false;
    if (answer.ok) entries.markUndone(latest.id);
    else latest.undoNote = `Undo not done: ${answer.text}`;
    render();
  });

  function render() {
    const linked = status === LINKED;
    const { text, tone } = statusText(status, pc.name);
    statusLine.textContent = text;
    statusLine.className = `status ${tone}`;
    statusActions.replaceChildren(...(link ? statusButtons(status, pc, link) : []));

    targetLine.hidden = !linked;
    if (target?.refusal) { targetLine.textContent = `Not typing: ${target.refusal}`; targetLine.className = "target bad"; }
    else { targetLine.replaceChildren("Typing into: ", el("strong", {}, target?.title || "…")); targetLine.className = "target"; }

    startButton.textContent = scanning ? "Stop scanning" : linked ? "Start scanning" : "Start scanning (once linked)";
    startButton.disabled = !linked;
    typeButton.disabled = !linked;
    undoButton.disabled = !linked || undoing || !entries.canUndo(target);

    list.replaceChildren(...entries.all.map(entryItem));
  }

  show(
    backLink(),
    el("h1", {}, pc.name),
    statusLine,
    statusActions,
    targetLine,
    startButton,
    scanner.element,
    typeForm,
    el("div", { class: "row wrap entries-head" }, el("h2", {}, "Entries"), undoButton),
    list,
    el("p", { class: "small" }, "Entries stay on this screen only until you leave it."),
    settingsPanel(pc, link),
  );
  render();
  leave = () => { stopScanning(); link.stop(); };
}

function statusText(status, name) {
  switch (status) {
    case LINKED: return { text: `Linked to ${name}`, tone: "good" };
    case CONNECTING: return { text: `Linking to ${name}…`, tone: "" };
    case UNREACHABLE: return { text: `Can't reach ${name}. Check typeit is running on it and both are online. Still trying…`, tone: "bad" };
    case FORGOTTEN: return { text: `${name} doesn't know this phone any more: it chose Forget, or shows a new code. Scan its code again.`, tone: "bad" };
    case BUSY: return { text: `Another phone is linked to ${name}. Close typeit on that phone, then try again.`, tone: "bad" };
    default: return { text: "", tone: "" };
  }
}

function statusButtons(status, pc, link) {
  const tryAgain = el("button", { type: "button", class: "secondary" }, "Try again");
  tryAgain.addEventListener("click", () => scanFor(pc));
  if (status === BUSY) return [tryAgain];
  if (status === FORGOTTEN) {
    const rescan = el("button", { type: "button" }, "Scan its code again");
    rescan.addEventListener("click", () => { link.stop(); forgetPc(pc.id); linkPc(); });
    return [rescan, tryAgain];
  }
  return [];
}

function entryItem(entry) {
  const state = entry.state === "sending" ? el("span", { class: "meta" }, "Sending…")
    : entry.state === "typed" ? el("span", { class: "good" }, "✓ Typed into ", entry.target?.title ?? "the PC")
    : el("span", { class: "bad" }, "✗ ", entry.note);
  return el("li", { class: `entry ${entry.state}` },
    el("span", { class: "code" }, entry.code),
    el("span", { class: "tags" },
      entry.repeat && el("span", { class: "tag" }, "Repeat"),
      entry.undone && el("span", { class: "tag" }, "Undone")),
    el("span", { class: "detail" }, state),
    entry.undoNote && el("span", { class: "detail bad" }, entry.undoNote));
}

function settingsPanel(pc, link) {
  const current = settings();
  const afterKeys = el("fieldset", { class: "choices" }, el("legend", {}, "After each Entry, press"),
    AFTER_KEYS.map(key => {
      const input = el("input", { type: "radio", name: "after-key", value: key, checked: current.afterKey === key });
      input.addEventListener("change", () => saveSettings({ afterKey: key }));
      return el("label", { class: "choice" }, input, AFTER_KEY_NAMES[key]);
    }));
  const keepExact = el("input", { type: "checkbox", checked: current.keepExact });
  keepExact.addEventListener("change", () => saveSettings({ keepExact: keepExact.checked }));

  const forgetButton = el("button", { type: "button", class: "secondary danger" }, `Forget ${pc.name}`);
  const confirm = el("div", { class: "problem", hidden: true },
    el("p", {}, `Forget ${pc.name}? To scan for it again you'll need to scan its code again.`));
  const yes = el("button", { type: "button" }, "Forget");
  const no = el("button", { type: "button", class: "secondary" }, "Keep");
  confirm.append(el("div", { class: "row" }, yes, no));
  forgetButton.addEventListener("click", () => { confirm.hidden = false; forgetButton.hidden = true; });
  no.addEventListener("click", () => { confirm.hidden = true; forgetButton.hidden = false; });
  yes.addEventListener("click", async () => { await link.forget(); forgetPc(pc.id); home(); });

  return el("details", { class: "settings" }, el("summary", {}, "Settings"),
    afterKeys,
    el("label", { class: "choice" }, keepExact, "Keep codes exactly as scanned in Excel"),
    el("p", { class: "small" }, "Excel turns codes such as 00123 into 123, and 1-2 into a date. With this on, typeit stops it (by typing an apostrophe first, which Excel doesn't show)."),
    forgetButton, confirm);
}

// ---- Offline ----------------------------------------------------------------------------

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch(() => { /* works without, just not offline */ });
}

start();
