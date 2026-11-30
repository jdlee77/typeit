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

static UINT typeText(const wchar_t *text) {
  INPUT in[128] = {0}; UINT n = 0;
  for (const wchar_t *c = text; *c && n < 120; c++) {
    in[n].type = INPUT_KEYBOARD; in[n].ki.wScan = *c; in[n].ki.dwFlags = KEYEVENTF_UNICODE; n++;
    in[n] = in[n - 1]; in[n].ki.dwFlags |= KEYEVENTF_KEYUP; n++;
  }
  in[n].type = INPUT_KEYBOARD; in[n].ki.wVk = VK_RETURN; n++;
  in[n].type = INPUT_KEYBOARD; in[n].ki.wVk = VK_RETURN; in[n].ki.dwFlags = KEYEVENTF_KEYUP; n++;
  return SendInput(n, in, sizeof(INPUT)) == n;
}

int WINAPI wWinMain(HINSTANCE h, HINSTANCE p, PWSTR cmd, int show) {
  MessageBoxW(NULL,
    L"This test types one line into whatever window you pick.\n\n"
    L"Click OK, then within 5 seconds click into an empty Excel cell (or Notepad).",
    L"typeit test", MB_OK | MB_ICONINFORMATION);
  Sleep(5000);

  wchar_t title[256] = L"(no title)";
  GetWindowTextW(GetForegroundWindow(), title, 256);
  BOOL typed = typeText(L"typeit test 123");
  wchar_t wv2[64]; readWebView2(wv2, 64);

  wchar_t report[1024];
  swprintf(report, 1024,
    L"1. Program ran:            YES\n"
    L"2. Running as admin:       %ls\n"
    L"3. Window in front:        %ls\n"
    L"4. Typing sent:            %ls\n"
    L"5. WebView2 runtime:       %ls\n\n"
    L"Check the cell: it should say \"typeit test 123\" and the cursor should have moved down.\n"
    L"Take a screenshot of this box and the cell and send it back.",
    isAdmin() ? L"yes (should be no)" : L"no (good)", title, typed ? L"YES" : L"BLOCKED", wv2);
  MessageBoxW(NULL, report, L"typeit test - results", MB_OK | MB_ICONINFORMATION);
  return 0;
}
