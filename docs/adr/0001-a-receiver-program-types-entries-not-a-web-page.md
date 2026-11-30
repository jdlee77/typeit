# A Receiver program on the computer types Entries; the computer side is not a web page

Entries must land wherever the cursor is (Excel, web forms, anything), as a USB barcode scanner would. A web page can't type into other programs, and can't even write the clipboard while it is in the background, so the computer side is a small Windows program, the Receiver. It runs without admin rights (a portable .exe, run as the user), joins the Link itself the same way scanit's pages do (PeerJS's public server introduces the two, then WebRTC carries Entries directly), and types each Entry with Windows' ordinary typing feature. This is unlike scanit's ADR 0002, which turned down a helper program; that helper would have had to talk to a web page over the local Wi-Fi, which browsers block. Here the Receiver joins the Link itself, so that problem doesn't arise.

## Considered Options

- **An Excel add-in** that writes into the selected cell: no .exe, but Entries only go into Excel. Kept as the fallback if work PCs won't run an unapproved .exe.
- **Copy to the clipboard and paste by hand**: no install, but a background page can't write the clipboard, and pressing Ctrl+V after every scan defeats the purpose.

## Consequences

- One download per computer; unsigned at first, so Windows shows a "protected your PC" warning the first time, and companies that only allow approved programs block it entirely.
- It can't type into a program that was started "as administrator".
- Windows first; a Mac Receiver would be separate work.
