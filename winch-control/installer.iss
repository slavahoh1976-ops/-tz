; Winch Control — установщик для Windows (Inno Setup 6)
; Собирается в GitHub Actions: ISCC /DAPPVER=1.14 installer.iss

#ifndef APPVER
  #define APPVER "0.0"
#endif

[Setup]
AppId={{423B2E6A-A63E-453B-9544-A76C26C7BFB3}
AppName=Winch Control
AppVersion={#APPVER}
AppVerName=Winch Control {#APPVER}
AppPublisher=VIDEO LAND
DefaultDirName={autopf}\Winch Control
DefaultGroupName=Winch Control
DisableProgramGroupPage=yes
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir=..\installer-out
OutputBaseFilename=WinchControl_Setup_{#APPVER}
SetupIconFile=icon.ico
UninstallDisplayIcon={app}\WinchControl.exe
UninstallDisplayName=Winch Control {#APPVER}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
VersionInfoVersion={#APPVER}
VersionInfoProductName=Winch Control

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

[Icons]
Name: "{group}\Winch Control"; Filename: "{app}\WinchControl.exe"
Name: "{group}\Папка шоу (Документы)"; Filename: "{userdocs}\Winch Control"
Name: "{group}\Удалить Winch Control"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Winch Control"; Filename: "{app}\WinchControl.exe"; Tasks: desktopicon

[Run]
; Art-Net (UDP 6454) — разрешить сразу, в том числе в «общественных» сетях: на площадке сеть часто неопознанная
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Winch Control (Art-Net)"""; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Winch Control (Art-Net)"" dir=in action=allow program=""{app}\resources\engine\WinchEngine.exe"" enable=yes profile=any"; Flags: runhidden
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall add rule name=""Winch Control (Art-Net)"" dir=out action=allow program=""{app}\resources\engine\WinchEngine.exe"" enable=yes profile=any"; Flags: runhidden
Filename: "{app}\WinchControl.exe"; Description: "Запустить Winch Control"; Flags: nowait postinstall skipifsilent
; обновление из программы (/UPDATE=1, тихо): запустить новую версию сразу, от имени обычного пользователя
Filename: "{app}\WinchControl.exe"; Flags: nowait runasoriginaluser; Check: IsUpdate

[UninstallRun]
Filename: "{sys}\netsh.exe"; Parameters: "advfirewall firewall delete rule name=""Winch Control (Art-Net)"""; Flags: runhidden; RunOnceId: "fwdel"

[UninstallDelete]
Type: filesandordirs; Name: "{localappdata}\Winch Control"

[Code]
function IsUpdate: Boolean;
begin
  Result := ExpandConstant('{param:UPDATE|0}') = '1';
end;
