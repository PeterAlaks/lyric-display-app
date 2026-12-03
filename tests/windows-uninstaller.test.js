import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const installerScript = fs.readFileSync(path.join(projectRoot, 'build', 'installer.nsh'), 'utf8');
const credentialScript = fs.readFileSync(
  path.join(projectRoot, 'build', 'remove-lyricdisplay-credentials.ps1'),
  'utf8'
);

test('Windows user-data deletion is opt-in and confined to the uninstaller', () => {
  const customInstallMacro = installerScript.match(/!macro customInstall\b[\s\S]*?!macroend/)?.[0];

  assert.match(installerScript, /!ifdef BUILD_UNINSTALLER[\s\S]*Function un\.UserDataPage/);
  assert.match(installerScript, /StrCpy \$DeleteUserDataSelection \$\{BST_UNCHECKED\}/);
  assert.match(
    installerScript,
    /\$\{If\} \$DeleteUserDataSelection == \$\{BST_CHECKED\}[\s\S]*RMDir \/r "\$APPDATA\\LyricDisplay"/
  );
  assert.ok(customInstallMacro);
  assert.doesNotMatch(customInstallMacro, /DeleteUserDataSelection/);
});

test('Windows upgrades retain electron-builder atomic replacement of the install directory', () => {
  assert.doesNotMatch(installerScript, /!macro\s+customRemoveFiles\b/);
});

const macroBody = (name) => installerScript.match(new RegExp(`!macro ${name}\\b[\\s\\S]*?!macroend`))?.[0];

test('Windows updates reuse the existing install scope instead of offering the install mode page', () => {
  const installMode = macroBody('customInstallMode');

  assert.ok(installMode, 'customInstallMode must be defined to skip the per-user/per-machine page');
  // In-app updates (--updated) and a newer installer run over one existing copy both replace it in place.
  assert.match(installMode, /\$\{If\} \$SetupKind != "install"\s+!insertmacro ForceExistingInstallScope/);
  assert.match(
    macroBody('ForceExistingInstallScope'),
    /\$installMode == "all"[\s\S]*StrCpy \$isForceMachineInstall "1"[\s\S]*StrCpy \$isForceCurrentInstall "1"/
  );
  const detect = macroBody('DetectSetupKind');
  assert.match(detect, /\$\{If\} \$\{isUpdated\}\s+StrCpy \$SetupKind "update"/);
  assert.match(
    detect,
    /\$hasPerMachineInstallation != \$hasPerUserInstallation\s+\$\{AndIf\} \$\{FileExists\} "\$INSTDIR\\\$\{APP_EXECUTABLE_FILENAME\}"\s+StrCpy \$SetupKind "update"/
  );
  assert.match(detect, /\$ExistingVersion == "\$\{VERSION\}"[\s\S]*StrCpy \$SetupKind "reinstall"/);
});

test('Windows installer words every update screen as an update instead of a fresh install', () => {
  // Fresh installs retain MUI's localized title; update callbacks apply the runtime caption.
  assert.match(installerScript, /!ifndef BUILD_UNINSTALLER[\s\S]*Caption "\$\(\^SetupCaption\)"/);
  const pages = macroBody('customPageAfterChangeDir');
  assert.match(pages, /Function \.onVerifyInstDir[\s\S]*SendMessage \$HWNDPARENT \$\{WM_SETTEXT\} 0 "STR:\$SetupCaption"/);
  assert.match(pages, /Function FirewallPage[\s\S]*SendMessage \$HWNDPARENT \$\{WM_SETTEXT\} 0 "STR:\$SetupCaption"/);
  for (const [define, variable] of [
    ['MUI_PAGE_HEADER_TEXT', 'ProgressTitle'],
    ['MUI_PAGE_HEADER_SUBTEXT', 'ProgressSubtitle'],
    ['MUI_INSTFILESPAGE_FINISHHEADER_TEXT', 'ProgressDoneTitle'],
    ['MUI_INSTFILESPAGE_ABORTHEADER_TEXT', 'ProgressAbortTitle'],
    ['MUI_FINISHPAGE_TITLE', 'FinishTitle'],
    ['MUI_FINISHPAGE_TEXT', 'FinishText'],
    ['MUI_FINISHPAGE_RUN_TEXT', 'FinishRunText'],
  ]) {
    assert.match(pages, new RegExp(`!define ${define} "\\$${variable}"`), define);
  }
  // A newer installer run by hand still shows the folder page; it becomes the update confirmation.
  assert.match(pages, /Function \.onVerifyInstDir\s+\$\{If\} \$SetupKind != "install"/);

  const wording = macroBody('SetSetupWording');
  assert.match(wording, /StrCpy \$FinishTitle "\$\(MUI_TEXT_FINISH_INFO_TITLE\)"/, 'fresh installs keep stock MUI wording');
  assert.match(wording, /\$SetupKind == "update"[\s\S]*StrCpy \$SetupCaption "\$\{PRODUCT_NAME\} Update"/);
  assert.match(wording, /StrCpy \$ProgressTitle "Updating"/);
  assert.match(wording, /StrCpy \$FinishTitle "\$\{PRODUCT_NAME\} Has Been Updated"/);
  assert.match(wording, /\$SetupKind == "reinstall"[\s\S]*StrCpy \$ProgressTitle "Reinstalling"/);
  assert.match(macroBody('customInit'), /!insertmacro DetectSetupKind\s+!insertmacro SetSetupWording/);
});

test('Windows firewall consent defaults on, preserves navigation state, and skips unattended updates', () => {
  assert.match(installerScript, /Allow LyricDisplay through Windows Firewall \(recommended\)/);
  assert.match(installerScript, /!macro customInit\s+StrCpy \$FirewallSelection \$\{BST_CHECKED\}/);
  assert.match(installerScript, /\$\{NSD_SetState\} \$FirewallCheckbox \$FirewallSelection/);
  assert.match(installerScript, /\$\{NSD_GetState\} \$FirewallCheckbox \$FirewallSelection/);
  // Rules are keyed to the executable path, so an update in place keeps them without asking again.
  assert.match(
    installerScript,
    /Function FirewallPage\s+StrCpy \$FirewallPageShown "0"\s+(?:; In-app updates skip the folder page[\s\S]*?SendMessage \$HWNDPARENT \$\{WM_SETTEXT\} 0 "STR:\$SetupCaption"\s+\$\{EndIf\}\s+)?\$\{If\} \$\{isUpdated\}\s+Abort\s+\$\{EndIf\}[\s\S]*\$\{If\} \$SetupKind != "install"\s+\$\{AndIf\} \$INSTDIR == \$ExistingInstallDir\s+Abort[\s\S]*StrCpy \$FirewallPageShown "1"/
  );
  const install = macroBody('customInstall');
  // Only a consent page the user actually saw may add rules (never silent runs or in-place updates).
  assert.match(install, /\$\{If\} \$FirewallPageShown == "1"\s+\$\{AndIf\} \$FirewallSelection == \$\{BST_CHECKED\}\s+!insertmacro ConfigureFirewall "Add"/);
  const uninstall = macroBody('customUnInstall');
  assert.match(uninstall, /\$\{IfNot\} \$\{isUpdated\}[\s\S]*!insertmacro ConfigureFirewall "Remove"/);
});

test('Windows per-machine uninstall removes the per-user shortcut Electron adds for notifications', () => {
  const uninstall = macroBody('customUnInstall');
  assert.match(uninstall, /\$\{IfNot\} \$\{isUpdated\}[\s\S]*!insertmacro RemoveNotificationShortcut/);
  // Updates keep it (with its toast activator), and a separate per-user install owns the same path.
  assert.match(
    macroBody('RemoveNotificationShortcut'),
    /\$installMode == "all"\s+ReadRegStr \$0 HKCU "\$\{INSTALL_REGISTRY_KEY\}" InstallLocation\s+\$\{If\} \$0 == ""\s+SetShellVarContext current\s+Delete "\$SMPROGRAMS\\\$\{SHORTCUT_NAME\}\.lnk"\s+SetShellVarContext all/
  );
});

test('Windows firewall rules are scoped to each executable, repeatable, and removed without touching other rules', {
  skip: process.platform !== 'win32',
}, () => {
  const scriptPath = path.join(projectRoot, 'build', 'configure-firewall.ps1').replaceAll("'", "''");
  const harness = `
    $ErrorActionPreference = 'Stop'
    . '${scriptPath}'
    $script:rules = @([pscustomobject]@{ Name = 'Unrelated'; Program = 'C:\\other.exe' })
    $script:created = 0
    $script:updated = 0
    function Get-NetFirewallRule { param($PolicyStore, $ErrorAction) $script:rules }
    function New-NetFirewallRule {
      param($Name, $DisplayName, $PolicyStore, $Direction, $Action, $Enabled, $Profile, $Program, $Protocol, $EdgeTraversalPolicy, $ErrorAction)
      if ($PolicyStore -ne 'PersistentStore' -or $Direction -ne 'Inbound' -or $Action -ne 'Allow' -or
          $Enabled -ne 'True' -or $Profile -ne 'Any' -or $EdgeTraversalPolicy -ne 'Block' -or
          $Protocol -notin @('TCP', 'UDP')) { throw 'Incorrect rule scope' }
      $script:rules += [pscustomobject]@{ Name = $Name; Program = $Program }
      $script:created++
    }
    function Set-NetFirewallRule {
      param($Name, $PolicyStore, $Direction, $Action, $Enabled, $Profile, $Program, $Protocol, $EdgeTraversalPolicy, $ErrorAction)
      if (@($script:rules | Where-Object Name -eq $Name).Count -ne 1) { throw 'Missing rule to update' }
      $script:updated++
    }
    function Remove-NetFirewallRule {
      param([Parameter(ValueFromPipeline)]$InputObject)
      process { $script:rules = @($script:rules | Where-Object Name -ne $InputObject.Name) }
    }
    $first = "C:\\Users\\O'Brien\\LyricDisplay\\LyricDisplay.exe"
    $second = 'C:\\Program Files\\LyricDisplay\\LyricDisplay.exe'
    Set-LyricDisplayFirewall Add $first
    Set-LyricDisplayFirewall Add $first.ToUpperInvariant()
    if ($script:created -ne 2 -or $script:updated -ne 2) { throw 'Repeated install duplicated rules' }
    Set-LyricDisplayFirewall Add $second
    Set-LyricDisplayFirewall Remove $first
    Set-LyricDisplayFirewall Remove $first
    if ($script:rules.Count -ne 3 -or @($script:rules | Where-Object Program -eq $second).Count -ne 2) {
      throw 'Cleanup affected another installation'
    }
    Set-LyricDisplayFirewall Remove $second
    if ($script:rules.Count -ne 1 -or $script:rules[0].Name -ne 'Unrelated') { throw 'Cleanup affected unrelated rules' }
    function New-NetFirewallRule { throw 'Simulated firewall policy denial' }
    $failed = $false
    try { Set-LyricDisplayFirewall Add $first } catch { $failed = $true }
    if (-not $failed) { throw 'Firewall failure was suppressed' }
  `;
  const result = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand',
    Buffer.from(harness, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('Windows cleanup covers current, legacy, and local application data', () => {
  assert.match(
    installerScript,
    /\$installMode == "all"[\s\S]*SetShellVarContext current[\s\S]*RMDir \/r "\$APPDATA\\LyricDisplay"[\s\S]*SetShellVarContext all/
  );

  for (const expectedPath of [
    '$APPDATA\\LyricDisplay',
    '$APPDATA\\lyric-display-app',
    '$APPDATA\\lyricdisplay-ndi',
    '$LOCALAPPDATA\\LyricDisplay',
    '$DOCUMENTS\\LyricDisplay',
  ]) {
    assert.ok(installerScript.includes(`RMDir /r "${expectedPath}"`), expectedPath);
  }
});

test('Windows cleanup explicitly warns before removing app-created documents', () => {
  assert.match(
    installerScript,
    /This also removes lyrics, imported songs and setlists\. Files saved elsewhere are not removed\./
  );
  assert.match(
    installerScript,
    /\$\{If\} \$DeleteUserDataSelection == \$\{BST_CHECKED\}[\s\S]*RMDir \/r "\$DOCUMENTS\\LyricDisplay"/
  );
});

test('the NSIS uninstaller embeds credential cleanup for every LyricDisplay service', () => {
  assert.match(
    installerScript,
    /File \/oname=\$PLUGINSDIR\\remove-lyricdisplay-credentials\.ps1/
  );
  assert.match(
    installerScript,
    /powershell\.exe[\s\S]*-File "\$PLUGINSDIR\\remove-lyricdisplay-credentials\.ps1"/
  );

  for (const servicePrefix of [
    'LyricDisplay/',
    'LyricDisplayAuthTokens/',
    'LyricDisplayProviderKeys/',
  ]) {
    assert.ok(credentialScript.includes(`'${servicePrefix}'`), servicePrefix);
  }
});
