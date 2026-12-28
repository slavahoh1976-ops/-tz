"""Проверка в сборке: если Python не достучался до файлового сервера GitHub, обновление скачивается запасными способами."""
import os, subprocess, sys, urllib.request
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import winch_control as w

url = 'https://github.com/slavahoh1976-ops/-tz/releases/download/winch-v1.20/Kinetika_Setup_1.20.exe'
size = 84143004
ok = []

# 1) upd_download, когда Python «отбит» (как у пользователя: WinError 10061) — должен выручить curl.exe
real = urllib.request.build_opener
def refused(*a):
    raise OSError('[WinError 10061] test: refused')
urllib.request.build_opener = refused
try:
    path = os.path.join(os.environ['TEMP'], 'k_fb.exe')
    name = w.upd_download(url, path, size)
    print('upd_download ->', name, os.path.getsize(path))
    ok.append(name)
except Exception as e:
    print('upd_download failed:', e)
finally:
    urllib.request.build_opener = real

# 2) отдельно BITS и PowerShell — для отчёта
ps = os.path.join(os.environ['SystemRoot'], 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
for only, cmd in (('BITS', 'Start-BitsTransfer -Source "%s" -Destination "%s"'),
                  ('PowerShell', '[Net.ServicePointManager]::SecurityProtocol=3072;Invoke-WebRequest -UseBasicParsing -Uri "%s" -OutFile "%s"')):
    path = os.path.join(os.environ['TEMP'], 'k_%s.exe' % only)
    r = subprocess.run([ps, '-NoProfile', '-NonInteractive', '-Command', '$ProgressPreference="SilentlyContinue";' + cmd % (url, path)],
                       capture_output=True, text=True)
    good = r.returncode == 0 and os.path.exists(path) and os.path.getsize(path) == size
    print(only, '->', 'OK' if good else 'failed: ' + (r.stderr or '')[-300:])
    if good:
        ok.append(only)

print('FALLBACKS OK:', ok)
if 'curl.exe' not in ok:
    sys.exit('curl.exe fallback failed')
