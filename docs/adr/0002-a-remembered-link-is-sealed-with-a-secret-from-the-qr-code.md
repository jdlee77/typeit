# A remembered Link is sealed with a secret from the QR code

Scanning the Receiver's QR code once must be enough: after that, the Scanner and Receiver link on their own. But anything that links to the Receiver can type into the PC, so "remembered" must not mean "anyone who knows the Receiver's address". The QR code therefore carries the Receiver's permanent address on the linking service and a long random secret. Both devices keep the secret, and every message between them (each Entry, the Target window, Forget) is encrypted and signed with it. PeerJS's public server, which introduces the two devices, never sees the secret, so neither it nor anyone else who learns the address can type into the PC or read what is scanned.

## Considered Options

- **A new one-time code at every Link, as in scanit**: safe without a stored secret, but means scanning the PC's screen every morning.
- **Remember only the address, and trust the encrypted WebRTC connection**: WebRTC encrypts the connection, but the linking service sets it up, so a dishonest or compromised service could put itself in the middle and type into the PC.

## Consequences

- Anyone who photographs the QR code can link until the PC chooses Forget, so the Receiver shows the code only while linking a new phone.
- Forget on the PC makes a new secret (and address), so a forgotten phone, or a copied code, can never link again.
- Entries can't be read or changed by the linking service, the network or anyone in between; the secret never leaves the two devices except in the QR code.
