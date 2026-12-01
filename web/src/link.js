// The Link between a Scanner (the phone) and a Receiver (the PC): see "Link" and "Forget" in
// CONTEXT.md, and docs/adr/0002 for why every message is sealed.
//
// The Receiver listens at a permanent address on PeerJS's free public server. Its QR code carries
// that address and a secret. The phone keeps both, and connects whenever it's open; the two then
// talk directly (WebRTC). Every message after the first is encrypted and signed (AES-GCM) with a key
// from the secret, and carries this connection's two random numbers and a count, so a message can't
// be forged, read, or replayed from another connection or out of order.
//
// Used by both web/index.html (the phone) and web/receiver.html (inside the Receiver program).
// Nothing here touches the page; the caller says what to do with an Entry.

// Where a Link stands. Receiver: LISTENING, LINKED or OFFLINE. Scanner: CONNECTING, LINKED,
// UNREACHABLE (keeps trying), or FORGOTTEN and BUSY (stops trying).
export const LISTENING = "listening"; // waiting for its phone
export const OFFLINE = "offline"; // can't reach the linking service; trying again
export const CONNECTING = "connecting";
export const LINKED = "linked";
export const UNREACHABLE = "unreachable"; // the PC isn't answering (typeit not running, or offline); trying again
export const FORGOTTEN = "forgotten"; // the PC chose Forget, or no longer knows this phone
export const BUSY = "busy"; // another phone is linked to that PC

const DEFAULTS = { heartbeatMs: 4000, silenceMs: 12000, answerMs: 10000, retryMs: 3000, maxRetryMs: 15000, helloMs: 8000 };
const ID_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const ID_LENGTH = 16;
const SECRET_BYTES = 32;

// ---- Identity: what the QR code carries --------------------------------------------------

const randomBytes = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
const randomId = (length = ID_LENGTH) => [...randomBytes(length)].map(b => ID_LETTERS[b % ID_LETTERS.length]).join("");

export const toBase64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromBase64url = text => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

/** A new Receiver: a permanent address, a secret, and the name the phone shows for it. */
export function newReceiver(name) {
  return { id: randomId(), secret: toBase64url(randomBytes(SECRET_BYTES)), name: String(name || "This PC").slice(0, 60) };
}

/** The address the Receiver's QR code holds: the phone page, with the Receiver after #link=. */
export function linkUrl(phonePage, { id, secret, name }) {
  const url = new URL(phonePage);
  url.hash = `link=${id}.${secret}.${encodeURIComponent(name)}`;
  return url.href;
}

/** The Receiver in a scanned QR code or an opened address, or null if it isn't one. */
export function receiverFromText(text) {
  const match = String(text ?? "").trim().match(/#link=([A-Z0-9]+)\.([A-Za-z0-9_-]+)\.(.*)$/);
  if (!match) return null;
  const [, id, secret, encodedName] = match;
  if (id.length !== ID_LENGTH || ![...id].every(c => ID_LETTERS.includes(c))) return null;
  try { if (fromBase64url(secret).length !== SECRET_BYTES) return null; } catch { return null; }
  let name;
  try { name = decodeURIComponent(encodedName); } catch { return null; }
  return { id, secret, name: name.slice(0, 60) || "PC" };
}

const peerId = id => `typeit-r-${id}`;

/** A lasting id for this phone. */
export const newPhoneId = () => randomId();

// ---- Sealing ------------------------------------------------------------------------------

const keyFor = secret => globalThis.crypto.subtle.importKey("raw", fromBase64url(secret), "AES-GCM", false, ["encrypt", "decrypt"]);

async function seal(key, message) {
  const iv = randomBytes(12);
  const sealed = await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(message)));
  return { sealed: toBase64url(iv), body: toBase64url(new Uint8Array(sealed)) };
}

/** The message inside, or null if it wasn't sealed with this key (forged, changed, or the wrong secret). */
async function unseal(key, box) {
  if (typeof box?.sealed !== "string" || typeof box?.body !== "string") return null;
  try {
    const plain = await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64url(box.sealed) }, key, fromBase64url(box.body));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
}

/**
 * One connection's sealed conversation. Each side numbers what it sends; the other accepts only
 * messages from the other side, for this connection, numbered higher than the last.
 */
function conversation(key, me, session) {
  let sent = 0, heard = 0;
  return {
    seal: message => seal(key, { ...message, from: me, session, n: ++sent }),
    async unseal(box) {
      const message = await unseal(key, box);
      if (!message || message.from === me || message.session !== session || !(message.n > heard)) return null;
      heard = message.n;
      return message;
    },
  };
}

/** Runs async message handlers one after another, in the order messages arrived. */
function inOrder() {
  let last = Promise.resolve();
  return job => { last = last.then(job, job); return last; };
}

// ---- The Receiver's side ------------------------------------------------------------------

/**
 * Listens for this Receiver's phone, for as long as it runs.
 * onEntry({ text, afterKey, keepExact }) types an Entry and resolves to { ok, text } for the phone.
 * onUndo() does the same for Undo on PC. onForget() runs when the phone chose Forget.
 * onStatus(status, phoneName) reports each change.
 */
export function receiverLink({ receiver, transport = defaultTransport(), onEntry, onUndo, onForget = () => {}, onStatus = () => {}, options = {} }) {
  const o = { ...DEFAULTS, ...options };
  const keyReady = keyFor(receiver.secret);
  let status = null, phoneName = null;
  let active = null; // { conn, talk, lastHeard }
  let listener = null, retry = null, heartbeat = null, stopped = false;
  let target = null;
  const setStatus = next => { if (next === status) return; status = next; onStatus(next, phoneName); };

  listen();

  function listen() {
    if (stopped) return;
    listener = transport.listen(peerId(receiver.id), {
      onOpen: () => { if (!active) setStatus(LISTENING); },
      onConnection: accept,
      onError: () => {
        if (stopped) return;
        listener?.close();
        listener = null;
        if (!active) setStatus(OFFLINE);
        clearTimeout(retry);
        retry = setTimeout(listen, o.retryMs);
      },
    });
  }

  async function accept(conn) {
    const key = await keyReady;
    const challenge = randomId();
    const queue = inOrder();
    let talk = null;
    const helloTimer = setTimeout(() => { if (!talk) conn.close(); }, o.helloMs);

    conn.onMessage(box => queue(async () => {
      if (stopped) return;
      if (!talk) {
        // The first message must be the phone's hello, sealed with this secret and answering this challenge.
        const hello = await unseal(key, box);
        if (!hello || hello.type !== "hello" || hello.from !== "phone" || hello.challenge !== challenge || typeof hello.nonce !== "string") {
          conn.send({ type: "unknown" }); // not sealed: the phone can't read anything sealed if its secret is wrong
          return setTimeout(() => conn.close(), 300);
        }
        clearTimeout(helloTimer);
        talk = conversation(key, "receiver", challenge + hello.nonce);
        const phoneId = String(hello.phoneId ?? "");
        if (active && active.phoneId !== phoneId && Date.now() - active.lastHeard < o.silenceMs) {
          conn.send(await talk.seal({ type: "busy" }));
          return setTimeout(() => conn.close(), 300);
        }
        active?.conn.close();
        active = { conn, talk, phoneId, lastHeard: Date.now() };
        phoneName = String(hello.phoneName || "Phone").slice(0, 60);
        conn.send(await talk.seal({ type: "welcome", name: receiver.name }));
        conn.send(await talk.seal({ type: "target", target }));
        startHeartbeat();
        status = null; // report LINKED even if the same phone is back
        return setStatus(LINKED);
      }
      const mine = active;
      if (mine?.conn !== conn) return;
      const message = await talk.unseal(box);
      if (!message) return;
      if (message.type === "forget") { // acted on even if the phone closed the connection meanwhile
        if (active === mine) dropPhone();
        return onForget();
      }
      if (active !== mine) return;
      mine.lastHeard = Date.now();
      if (message.type === "entry") {
        const answer = await safely(() => onEntry({ text: String(message.text ?? ""), afterKey: message.afterKey, keepExact: Boolean(message.keepExact) }),
          "The PC couldn't type that Entry.");
        await reply({ type: "answer", id: message.id, ...answer });
      } else if (message.type === "undo") {
        const answer = await safely(() => onUndo(), "The PC couldn't undo.");
        await reply({ type: "answer", id: message.id, ...answer });
      }
    }));
    conn.onClose(() => { if (active?.conn === conn) dropPhone(); });
    conn.send({ type: "challenge", challenge });
  }

  async function safely(job, failure) {
    try {
      const answer = await job();
      return { ok: Boolean(answer?.ok), text: String(answer?.text ?? "") };
    } catch (error) {
      console.error(error);
      return { ok: false, text: failure };
    }
  }

  async function reply(message) {
    if (!active) return;
    try { active.conn.send(await active.talk.seal(message)); } catch { /* the phone went away */ }
  }

  function startHeartbeat() {
    clearInterval(heartbeat);
    heartbeat = setInterval(() => {
      if (!active) return;
      if (Date.now() - active.lastHeard > o.silenceMs) return dropPhone();
      reply({ type: "ping" });
    }, o.heartbeatMs);
  }

  /** The phone went away (or chose Forget); wait for it (or another phone with the secret) to come back. */
  function dropPhone() {
    clearInterval(heartbeat);
    const conn = active?.conn;
    active = null;
    try { conn?.close(); } catch { /* closed */ }
    if (!stopped) setStatus(listener ? LISTENING : OFFLINE);
  }

  return {
    status: () => status,
    phoneName: () => phoneName,
    /** Tell the phone where Entries will be typed: { title, refusal } or null. */
    setTarget(next) {
      if (JSON.stringify(next ?? null) === JSON.stringify(target)) return;
      target = next ?? null;
      reply({ type: "target", target });
    },
    /** Forget: tell the phone (if it's here) and stop. The caller makes a new Receiver to listen again. */
    async forget() {
      await reply({ type: "forget" });
      this.stop();
    },
    stop() {
      stopped = true;
      clearInterval(heartbeat); clearTimeout(retry);
      const conn = active?.conn;
      active = null;
      setTimeout(() => { try { conn?.close(); } catch { /* closed */ } listener?.close(); }, 300);
    },
  };
}

// ---- The Scanner's side -------------------------------------------------------------------

/**
 * Keeps this phone linked to one Receiver while it runs, reconnecting whenever the Link drops.
 * phoneId: this phone's own lasting id, so the Receiver lets it back in at once after a drop.
 * onStatus(status, detail) reports each change; onTarget(target) where Entries will be typed
 * ({ title, refusal } or null).
 */
export function scannerLink({ receiver, phoneId, phoneName = "Phone", transport = defaultTransport(), onStatus = () => {}, onTarget = () => {}, options = {} }) {
  const o = { ...DEFAULTS, ...options };
  const keyReady = keyFor(receiver.secret);
  let status = null, conn = null, talk = null, lastHeard = 0;
  let heartbeat = null, retry = null, retryMs = o.retryMs, stopped = false;
  let nextId = 1;
  const waiting = new Map(); // message id -> resolve
  const setStatus = (next, detail) => { status = next; onStatus(next, detail); };

  setStatus(CONNECTING);
  connect();

  async function connect() {
    if (stopped) return;
    let c;
    try {
      c = await transport.connect(peerId(receiver.id));
    } catch {
      return tryAgainLater();
    }
    if (stopped) return c.close();
    const key = await keyReady;
    const queue = inOrder();
    let session = null;
    const helloTimer = setTimeout(() => { if (status !== LINKED) { c.close(); tryAgainLater(); } }, o.helloMs);

    c.onMessage(box => queue(async () => {
      if (stopped) return;
      if (!session) {
        if (box?.type === "unknown") { clearTimeout(helloTimer); return finish(FORGOTTEN); }
        if (box?.type !== "challenge" || typeof box.challenge !== "string") return;
        const nonce = randomId();
        session = conversation(key, "phone", box.challenge + nonce);
        c.send(await seal(key, { type: "hello", from: "phone", challenge: box.challenge, nonce, phoneId, phoneName }));
        return;
      }
      if (box?.type === "unknown") { clearTimeout(helloTimer); return finish(FORGOTTEN); }
      const message = await session.unseal(box);
      if (!message) return;
      lastHeard = Date.now();
      if (message.type === "welcome") {
        clearTimeout(helloTimer);
        conn = c; talk = session; retryMs = o.retryMs;
        startHeartbeat();
        setStatus(LINKED, message.name);
      } else if (message.type === "busy") {
        clearTimeout(helloTimer);
        finish(BUSY);
      } else if (message.type === "target") {
        onTarget(message.target ?? null);
      } else if (message.type === "answer") {
        waiting.get(message.id)?.({ ok: Boolean(message.ok), text: String(message.text ?? "") });
        waiting.delete(message.id);
      } else if (message.type === "forget") {
        finish(FORGOTTEN);
      }
    }));
    c.onClose(() => { if (c === conn) lost(); });
  }

  function tryAgainLater() {
    if (stopped) return;
    if (status !== UNREACHABLE) setStatus(UNREACHABLE);
    clearTimeout(retry);
    retry = setTimeout(connect, retryMs);
    retryMs = Math.min(o.maxRetryMs, retryMs * 1.5);
  }

  function startHeartbeat() {
    clearInterval(heartbeat);
    heartbeat = setInterval(() => {
      if (!conn) return;
      if (Date.now() - lastHeard > o.silenceMs) return lost();
      sendSealed({ type: "ping" });
    }, o.heartbeatMs);
  }

  async function sendSealed(message) {
    try { conn.send(await talk.seal(message)); return true; } catch { return false; }
  }

  function answerAll(text) {
    for (const resolve of waiting.values()) resolve({ ok: false, text });
    waiting.clear();
  }

  function lost() {
    if (stopped || !conn) return;
    clearInterval(heartbeat);
    try { conn.close(); } catch { /* closed */ }
    conn = null; talk = null;
    answerAll("The Link dropped before the PC answered, so it may not have been typed. Check the PC.");
    setStatus(CONNECTING);
    clearTimeout(retry);
    retry = setTimeout(connect, 500);
  }

  function finish(next) {
    stopped = true;
    clearInterval(heartbeat); clearTimeout(retry);
    answerAll("Not linked.");
    try { conn?.close(); } catch { /* closed */ }
    conn = null; talk = null;
    setStatus(next);
  }

  function ask(message) {
    if (status !== LINKED || !conn) return Promise.resolve({ ok: false, text: "Not linked, so not typed." });
    const id = nextId++;
    return new Promise(resolve => {
      waiting.set(id, resolve);
      setTimeout(() => {
        if (!waiting.has(id)) return;
        waiting.delete(id);
        resolve({ ok: false, text: "The PC didn't answer, so it may not have been typed. Check the PC." });
      }, o.answerMs);
      sendSealed({ ...message, id }).then(sent => {
        if (!sent && waiting.has(id)) { waiting.delete(id); resolve({ ok: false, text: "Not sent: the Link dropped." }); }
      });
    });
  }

  return {
    status: () => status,
    /** Type an Entry on the PC; resolves to { ok, text }. Never throws. */
    send: ({ text, afterKey, keepExact }) => ask({ type: "entry", text, afterKey, keepExact }),
    /** Undo on PC (Ctrl+Z); resolves to { ok, text }. */
    undo: () => ask({ type: "undo" }),
    /** Forget: tell the PC if it's linked, then stop. */
    async forget() {
      if (status === LINKED && await sendSealed({ type: "forget" })) await new Promise(r => setTimeout(r, 300)); // let it arrive before closing
      finish(FORGOTTEN);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(heartbeat); clearTimeout(retry);
      answerAll("Not linked.");
      try { conn?.close(); } catch { /* closed */ }
    },
  };
}

// ---- Transports: how the two reach each other ---------------------------------------------
// A transport has listen(id, { onOpen, onConnection, onError }) -> { close() } and
// connect(id) -> Promise<connection>; a connection has send(message), onMessage(fn), onClose(fn), close().

/** PeerJS (vendored), unless a test asked for the stand-in. */
export function defaultTransport() {
  return globalThis.__typeitTestTransport ? broadcastTransport() : peerTransport();
}

let peerReady;
/** Load the vendored PeerJS library once. */
function loadPeer() {
  peerReady ??= new Promise((resolve, reject) => {
    if (globalThis.Peer) return resolve(globalThis.Peer);
    const script = Object.assign(document.createElement("script"), { src: new URL("../vendor/peerjs-1.5.5.min.js", import.meta.url).href });
    script.onload = () => resolve(globalThis.Peer);
    script.onerror = () => { peerReady = null; reject(new Error("Couldn't load the linking library.")); };
    document.head.append(script);
  });
  return peerReady;
}

const wrapPeerConnection = (c, peer) => ({
  send: message => c.send(message),
  onMessage: fn => c.on("data", fn),
  onClose: fn => { c.on("close", fn); c.on("error", fn); },
  close: () => { try { c.close(); } catch { /* closed */ } peer?.destroy(); },
});

export function peerTransport() {
  return {
    listen(id, { onOpen, onConnection, onError }) {
      let peer, closed = false;
      loadPeer().then(Peer => {
        if (closed) return;
        peer = new Peer(id);
        peer.on("open", () => onOpen?.());
        peer.on("connection", c => c.on("open", () => onConnection(wrapPeerConnection(c))));
        peer.on("disconnected", () => { if (!closed) try { peer.reconnect(); } catch { /* destroyed */ } });
        // "unavailable-id" (an earlier run still holds the address for a moment), "network", "server-error"…
        peer.on("error", error => { if (!closed && !["peer-unavailable"].includes(error?.type)) onError?.(error); });
      }, error => onError?.(error));
      return { close() { closed = true; peer?.destroy(); } };
    },
    async connect(id) {
      const Peer = await loadPeer();
      return new Promise((resolve, reject) => {
        const peer = new Peer();
        const timer = setTimeout(() => { peer.destroy(); reject(new Error("timed out")); }, 15000);
        peer.on("error", error => { clearTimeout(timer); peer.destroy(); reject(error); });
        peer.on("open", () => {
          const c = peer.connect(id, { reliable: true });
          c.on("open", () => { clearTimeout(timer); resolve(wrapPeerConnection(c, peer)); });
        });
      });
    },
  };
}

/**
 * A stand-in for tests: both sides in one place reach each other through a BroadcastChannel, so tests
 * needn't reach PeerJS's server. Same behaviour as far as the Link can tell.
 */
export function broadcastTransport() {
  const me = randomId();
  // Node (the unit tests) would otherwise stay running while a channel is open.
  const open = name => { const channel = new BroadcastChannel(name); channel.unref?.(); return channel; };
  const connection = (channel, other, ownsChannel) => {
    const messageFns = [], closeFns = [];
    let closed = false;
    const shut = () => { if (closed) return; closed = true; channel.removeEventListener("message", listen); if (ownsChannel) channel.close(); };
    const listen = event => {
      const { from, to, kind, data } = event.data ?? {};
      if (from !== other || to !== me) return;
      if (kind === "msg") messageFns.forEach(fn => fn(data));
      if (kind === "close") { shut(); closeFns.forEach(fn => fn()); }
    };
    channel.addEventListener("message", listen);
    return {
      send: data => { if (closed) throw new Error("closed"); channel.postMessage({ from: me, to: other, kind: "msg", data }); },
      onMessage: fn => messageFns.push(fn),
      onClose: fn => closeFns.push(fn),
      close: () => {
        if (closed) return;
        try { channel.postMessage({ from: me, to: other, kind: "close" }); } catch { /* channel closed */ }
        shut();
      },
    };
  };
  return {
    listen(id, { onOpen, onConnection }) {
      const channel = open(`typeit-link:${id}`);
      channel.addEventListener("message", event => {
        const { from, kind } = event.data ?? {};
        if (kind !== "open") return;
        channel.postMessage({ from: me, to: from, kind: "accept" });
        onConnection(connection(channel, from, false));
      });
      setTimeout(() => onOpen?.(), 0);
      return { close() { channel.close(); } };
    },
    connect(id) {
      const channel = open(`typeit-link:${id}`);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { channel.close(); reject(new Error("no Receiver")); }, 1000);
        channel.addEventListener("message", function accepted(event) {
          const { from, to, kind } = event.data ?? {};
          if (kind !== "accept" || to !== me) return;
          clearTimeout(timer);
          channel.removeEventListener("message", accepted);
          resolve(connection(channel, from, true));
        });
        channel.postMessage({ from: me, kind: "open" });
      });
    },
  };
}
