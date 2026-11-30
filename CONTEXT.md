# typeit

Turns a phone into a barcode scanner for a Windows computer: each code the phone reads is typed wherever the computer's cursor is, as if typed on the keyboard.

## Language

**Scanner**:
The phone running typeit's page, used as the computer's barcode scanner. It keeps nothing: once an Entry is typed, the phone's list is only a view of what was sent.
_Avoid_: phone scanner, remote, client

**Receiver**:
The small program on the computer that the Scanner links to, and that types each Entry into the window in front.
_Avoid_: helper, host, server, desktop app

**Link**:
The connection between a Scanner and a Receiver. Made once by scanning the Receiver's QR code; after that the two remember each other and link on their own until either side chooses Forget.
_Avoid_: pair, session, connection

**Entry**:
One code the Scanner read (or that was typed by hand on the phone), as typed by the Receiver, followed by the After-key.
_Avoid_: scan, read, paste

**After-key**:
What the Receiver presses after each Entry: Enter (the default), Tab, or nothing.
_Avoid_: suffix, terminator

**Target window**:
The window in front on the computer, the one an Entry will be typed into. Its title is shown on the Scanner.
_Avoid_: focus, active app

**Repeat**:
An Entry whose code is the same as the one before it, read more than 2 seconds later. Typed like any other Entry, but marked in the Scanner's list. The same code read again within 2 seconds is ignored and is not an Entry.
_Avoid_: duplicate
