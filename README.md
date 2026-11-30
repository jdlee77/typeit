# typeit

Turns a phone into a barcode scanner for a Windows computer: each code the phone reads is typed wherever the computer's cursor is (an Excel cell, a web form, anything), followed by Enter. Terms such as Scanner, Receiver and Entry are defined in `CONTEXT.md`; why the computer side is a small program rather than a web page is in `docs/adr/`.

The phone and computer link the same way scanit's Phone scanner does (`src/phone-link.js` from [scanit](https://github.com/jdlee77/scanit)).

## Status: checking that a work PC will run it

### Receiver test (current)

`receiver-test/` is a small Tauri app built the same way the real Receiver will be. GitHub builds it on a Windows machine with Microsoft's compiler on every change, and puts it at a stable download link:

<https://github.com/jdlee77/typeit/releases/download/receiver-test/typeit-receiver-test.exe>

Run it on the PC (no install, no admin rights). It shows whether the WebView2 runtime works, whether the network reaches the linking service and allows a direct phone connection, and, after **Start typing test**, types `SN-4471-ABCD-xyz-0987` four times into the window you click into, with a 5, 2, 1 and then 0 ms pause between keys, each followed by Enter.

### First test program

The C test program below was flagged by Windows Defender as a virus when downloaded in a browser (a false alarm: it types into other programs and reads the window in front, as keyloggers also do, and is small and unsigned). The receiver test replaces it.

Before building the Receiver, `test-exe/typeit-test.exe` (42 KB, no install, no admin rights) checks that a work PC will run an unsigned program, let it type into Excel, and has the WebView2 runtime. Download it, double-click it (if Windows says "protected your PC", choose **More info → Run anyway**), click OK, then click into an empty Excel cell within 5 seconds. It types `SN-4471-ABCD-xyz-0987` four times, one character at a time with a 5, 2, 1 and then 0 ms pause between keys, each followed by Enter, and shows what it found and how long each line took.

To rebuild it on Linux (needs `gcc-mingw-w64-x86-64`), from `test-exe/`:

```bash
x86_64-w64-mingw32-windres typeit-test.rc -O coff -o typeit-test.res && x86_64-w64-mingw32-gcc -municode -mwindows -Os -s -static typeit-test.c typeit-test.res -o typeit-test.exe -ladvapi32 -luser32 -lwinmm
```
