; Кинетика (до 1.16 — Winch Control) — установщик для Windows (Inno Setup 6)
; Собирается в GitHub Actions: ISCC /DAPPVER=1.16 installer.iss

#ifndef APPVER
  #define APPVER "0.0"
#endif

[Setup]
AppId={{423B2E6A-A63E-453B-9544-A76C26C7BFB3}
AppName=Кинетика
AppVersion={#APPVER}
AppVerName=Кинетика {#APPVER}
AppPublisher=VIDEO LAND
DefaultDirName={autopf}\Kinetika
DefaultGroupName=Кинетика
UsePreviousGroup=no
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\installer-out
OutputBaseFilename=Kinetika_Setup_{#APPVER}
SetupIconFile=icon.ico
UninstallDisplayIcon={app}\Kinetika.exe
UninstallDisplayName=Кинетика {#APPVER}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
VersionInfoVersion={#APPVER}
VersionInfoProductName=Kinetika

[Languages]
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"

[Tasks]
Name: "desktopicon"; Description: "Ярлык на рабочем столе"; GroupDescription: "Ярлыки:"

[Files]
Source: "..\desktop\dist\win-unpacked\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "README.txt"; DestDir: "{app}"; Flags: ignoreversion

[InstallDelete]
; 1.14 была без окна-оболочки: движок с папкой _internal лежал прямо в {app}
Type: filesandordirs; Name: "{app}\_internal"
; 1.14–1.15 назывались Winch Control: убрать старый exe, движок и ярлыки
Type: files; Name: "{app}\WinchControl.exe"
Type: files; Name: "{app}\resources\engine\WinchEngine.exe"
Type: files; Name: "{autodesktop}\Winch Control.lnk"
Type: filesandordirs; Name: "{autoprograms}\Winch Control"

[Icons]
Name: "{group}\Кинетика"; Filename: "{app}\Kinetika.exe"
Name: "{group}\Папка шоу (Документы)"; Filename: "{userdocs}\Кинетика"
Name: "{group}\Удалить Кинетику"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Кинетика"; Filename: "{app}\Kinetika.exe"; Tasks: desktopicon

[Run]
; Art-Net (UDP 6454) — разрешить сразу, в том числе в «общественных» сетях: на площадке сеть часто неопознанная
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Winch Control (Art-Net)"""; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Kinetika (Art-Net)"""; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Kinetika (Art-Net)"" dir=in action=allow program=""{app}\resources\engine\KinetikaEngine.exe"" enable=yes profile=any"; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Kinetika (Art-Net)"" dir=out action=allow program=""{app}\resources\engine\KinetikaEngine.exe"" enable=yes profile=any"; Flags: runhidden
Filename: "{app}\Kinetika.exe"; Description: "Запустить Кинетику"; Flags: nowait postinstall skipifsilent
; обновление из программы (/UPDATE=1, тихо): запустить новую версию сразу, от имени обычного пользователя
Filename: "{app}\Kinetika.exe"; Flags: nowait runasoriginaluser; Check: IsUpdate

[UninstallRun]
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Kinetika (Art-Net)"""; Flags: runhidden; RunOnceId: "fwdel"
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Winch Control (Art-Net)"""; Flags: runhidden; RunOnceId: "fwdelold"

[UninstallDelete]
Type: filesandordirs; Name: "{localappdata}\Kinetika"
Type: filesandordirs; Name: "{localappdata}\Winch Control"

[Code]
function IsUpdate: Boolean;
begin
  Result := ExpandConstant('{param:UPDATE|0}') = '1';
end;
