# typeit

By [Jon Lee](https://jdlee77.github.io/).

Turns a phone into a barcode scanner for a Windows PC: each code the phone reads is typed wherever the PC's cursor is (an Excel cell, a web form, anything), followed by Enter, as a USB barcode scanner would. Terms such as Scanner, Receiver, Link and Entry are defined in `CONTEXT.md`; the decisions behind the design are in `docs/adr/`.

## Using it

1. **On the PC**, download [typeit.exe](https://github.com/jdlee77/typeit/releases/download/receiver/typeit.exe) and run it. There's nothing to install and it needs no admin rights. It shows a QR code.
2. **On the phone**, scan that code with the camera. It opens typeit's phone page (<https://jdlee77.github.io/typeit/web/>) and links to the PC. Add the page to the home screen to open it like an app.
3. Click into a cell on the PC, tap **Start scanning** on the phone, and scan. The phone shows which window the codes are going into, and a ✓ or ✗ for each one.

After the first time, the two remember each other: open typeit on the phone and it links on its own while typeit runs on the PC (it starts with Windows unless you untick that). Either side can **Forget** the other; then the code has to be scanned again.

Settings on the phone: what to press after each code (Enter, Tab or nothing), and **Keep codes exactly as scanned in Excel**, on by default, which stops Excel turning `00123` into `123` or `1-2` into a date (typeit types an apostrophe first when Excel is in front; Excel doesn't show it). **Undo on PC (Ctrl+Z)** undoes the newest Entry while the same window is still in front.

## How it's put together

- `receiver/`: **typeit**, the Receiver, a small Tauri program. Its Rust side (`src/main.rs`) types each Entry one character at a time (10 ms between key events; see below), reads the window in front, keeps the Receiver's address and secret in the user's settings folder, shows the icon by the clock and starts with Windows (the user's own Run key, so no admin rights). Its window is `web/receiver.html`.
- `web/`: the pages, published on GitHub Pages and also built into the Receiver.
  - `index.html`, `src/phone.js`: the Scanner (the phone page).
  - `help.html`: How it works, the guide for people using typeit, linked at the bottom of the phone page and the Receiver's window.
  - `receiver.html`, `src/receiver.js`: the Receiver's window, which runs the Link on the PC.
  - `src/link.js`: the Link, used by both. The phone and PC find each other through PeerJS's free public server, then talk directly (WebRTC). Every message is encrypted and signed with a secret from the QR code (`docs/adr/0002`).
  - `src/entries.js`: the rules about Entries (cleaning a code, Repeats, Excel's apostrophe, when Undo is offered), kept apart so they're easy to test.
  - `src/scanner.js`, `src/scan-reading.js`: the camera and code reader, copied from [scanit](https://github.com/jdlee77/scanit).
  - `sw.js`, `manifest.webmanifest`: opening the phone page with no signal, and adding it to the home screen.
  - `vendor/`: PeerJS 1.5.5, qrcode-generator 2.0.4 and zxing-wasm 3.1.6, copied in.
- `receiver-test/`, `test-exe/`: the test programs that checked a work PC would run typeit (see below).

GitHub builds typeit.exe on a Windows machine with Microsoft's compiler on every change to `receiver/` or `web/` (`.github/workflows/receiver.yml`), and runs the tests on every push. GitHub Pages publishes the repository from `main` as it is: the phone page is `web/`, and the root `index.html` forwards there, keeping a QR code's `#link=`.

## Trying the pages on your computer

```bash
python3 -m http.server 8790 --directory web
```

Then open <http://localhost:8790>. The camera needs `https` or `localhost`.

## Tests

```bash
npm test
```

The unit tests (`tests/`, Node's built-in runner, Node 22 or later) link a pretend phone to a pretend Receiver and check that Entries are typed, that a wrong secret, a replayed or changed message, or a second phone can't type, and that Forget works from either side; and the Entry rules.

To check the Receiver compiles for Windows from Linux (`rustup target add x86_64-pc-windows-gnu` once):

```bash
cargo check --release --target x86_64-pc-windows-gnu --manifest-path receiver/Cargo.toml
```

## Checking a work PC will run it

Before typeit was built, two test programs checked that a work PC would run it.

### What the tests found

- Typing all at once loses keys: Windows 11 Notepad kept only the first two letters of a burst. Keys must go one at a time with a pause.
- Real key presses and plain characters both work, but real key presses follow Caps Lock and the keyboard layout, so the Receiver sends plain characters.
- Too short a pause types **wrong** characters, not just missing ones: at 2 ms and less, Notepad doubled and replaced characters. 5 ms was the fastest that typed correctly; the Receiver uses **10 ms**, which also worked in Excel, for a safety margin (about 0.4 s for a 20-character code).
- The C test program was flagged as a virus when downloaded; the Tauri receiver test, built by GitHub with Microsoft's compiler, downloaded and ran.


The current receiver test is at <https://github.com/jdlee77/typeit/releases/download/receiver-test/typeit-receiver-test.exe>; `test-exe/` holds the first (C) test program.
