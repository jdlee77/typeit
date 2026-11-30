// typeit test: checks, on a work PC, everything the real Receiver will need.
// 1) the .exe runs at all (no admin, not blocked), 2) it can read the window in front,
// 3) it can type into that window, 4) the WebView2 runtime the real app uses is present.
#include <windows.h>
#include <stdio.h>

static void readWebView2(wchar_t *out, DWORD n) {
  const wchar_t *key = L"\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
  struct { HKEY root; const wchar_t *base; } places[] = {
    { HKEY_LOCAL_MACHINE, L"SOFTWARE\\WOW6432Node" }, { HKEY_LOCAL_MACHINE, L"SOFTWARE" }, { HKEY_CURRENT_USER, L"Software" } };
  for (int i = 0; i < 3; i++) {
    wchar_t path[256]; DWORD size = n * sizeof(wchar_t);
    swprintf(path, 256, L"%ls%ls", places[i].base, key);
    if (RegGetValueW(places[i].root, path, L"pv", RRF_RT_REG_SZ, NULL, out, &size) == ERROR_SUCCESS && wcscmp(out, L"0.0.0.0")) return;
  }
  wcscpy(out, L"NOT FOUND");
}

static BOOL isAdmin(void) {
  HANDLE token; TOKEN_ELEVATION e; DWORD size;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) return FALSE;
  BOOL ok = GetTokenInformation(token, TokenElevation, &e, sizeof e, &size);
  CloseHandle(token);
  return ok && e.TokenIsElevated;
}

// One key event per SendInput call, with a pause between keys: a burst of events all at once is
// dropped by some programs (Windows 11 Notepad typed only the first two letters of a burst).
static int sent, wanted;
static void key(WORD vk, WORD scan, DWORD flags, int pauseMs) {
  INPUT in = {0};
  in.type = INPUT_KEYBOARD; in.ki.wVk = vk; in.ki.wScan = scan; in.ki.dwFlags = flags;
  wanted++; sent += SendInput(1, &in, sizeof in);
  Sleep(pauseMs);
}
static void press(WORD vk, int pauseMs) { key(vk, 0, 0, pauseMs); key(vk, 0, KEYEVENTF_KEYUP, pauseMs); }

// Way A: real keys, as a USB scanner or keyboard sends them (Shift held for capitals and symbols).
static void typeRealKeys(const wchar_t *text, int pauseMs) {
  for (const wchar_t *c = text; *c; c++) {
    SHORT k = VkKeyScanW(*c);
    if (k == -1) { key(0, *c, KEYEVENTF_UNICODE, pauseMs); key(0, *c, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, pauseMs); continue; }
    BOOL shift = (k >> 8) & 1;
    if (shift) key(VK_SHIFT, 0, 0, pauseMs);
    press(LOBYTE(k), pauseMs);
    if (shift) key(VK_SHIFT, 0, KEYEVENTF_KEYUP, pauseMs);
  }
  press(VK_RETURN, pauseMs);
}

// Way B: each character sent as itself (works for any letter, but some programs handle it worse).
static void typeCharacters(const wchar_t *text, int pauseMs) {
  for (const wchar_t *c = text; *c; c++) { key(0, *c, KEYEVENTF_UNICODE, pauseMs); key(0, *c, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, pauseMs); }
  press(VK_RETURN, pauseMs);
}

int WINAPI wWinMain(HINSTANCE h, HINSTANCE p, PWSTR cmd, int show) {
  MessageBoxW(NULL,
    L"This test types two lines into whatever window you pick.\n\n"
    L"Click OK, then within 5 seconds click into an empty Excel cell (or Notepad).\nIt types two lines, about 1 second each.",
    L"typeit test", MB_OK | MB_ICONINFORMATION);
  Sleep(5000);

  wchar_t title[256] = L"(no title)";
  GetWindowTextW(GetForegroundWindow(), title, 256);
  typeRealKeys(L"Line A: real keys ABC-123", 10);
  Sleep(300);
  typeCharacters(L"Line B: characters ABC-123", 10);
  wchar_t typed[64]; swprintf(typed, 64, L"%d of %d key events accepted", sent, wanted);
  wchar_t wv2[64]; readWebView2(wv2, 64);

  wchar_t report[1024];
  swprintf(report, 1024,
    L"1. Program ran:            YES\n"
    L"2. Running as admin:       %ls\n"
    L"3. Window in front:        %ls\n"
    L"4. Typing:                 %ls\n"
    L"5. WebView2 runtime:       %ls\n\n"
    L"Check: there should be two full lines, each ending with Enter:\n  Line A: real keys ABC-123\n  Line B: characters ABC-123\n"
    L"Take a screenshot of this box and the cell and send it back.",
    isAdmin() ? L"yes (should be no)" : L"no (good)", title, typed, wv2);
  MessageBoxW(NULL, report, L"typeit test - results", MB_OK | MB_ICONINFORMATION);
  return 0;
}
