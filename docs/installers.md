# Installers

Windows and Linux packages install the desktop app, a Python virtual environment, and a shortcut that opens at login. The app runs in the signed-in user session. That is required so the keys it holds are delivered to the focused game. It is not a background system service.

Installer **scripts** live in `packaging/`. Built files go to `dist/installers/` (gitignored). Published packages are on [GitHub Releases](https://github.com/Isomkevin/game-night-access-adapter/releases) (tags `adapter-vX.Y.Z`); they are not committed to the repo. Each package copies the current `access_adapter` tree, including the live-tilt window.

```bash
bash packaging/build-installers.sh
```

## Linux

Current packages: [`game-night-access-adapter_0.2.8_amd64.deb`](https://github.com/Isomkevin/game-night-access-adapter/releases/download/adapter-v0.2.8/game-night-access-adapter_0.2.8_amd64.deb), [`game-night-access-adapter-0.2.8-setup.exe`](https://github.com/Isomkevin/game-night-access-adapter/releases/download/adapter-v0.2.8/game-night-access-adapter-0.2.8-setup.exe), and [`game-night-access-adapter-0.2.8-windows.zip`](https://github.com/Isomkevin/game-night-access-adapter/releases/download/adapter-v0.2.8/game-night-access-adapter-0.2.8-windows.zip). Previous versions: [Releases page](https://github.com/Isomkevin/game-night-access-adapter/releases).

| Path | Role |
|------|------|
| `/opt/game-night-access-adapter` | Application and virtual environment |
| `/usr/bin/game-night-access-adapter` | Launcher |
| `/usr/share/applications/game-night-access-adapter.desktop` | Application menu |
| `/etc/xdg/autostart/game-night-access-adapter.desktop` | Open at graphical login |

The package `postinst` creates the virtual environment and installs `requirements.txt`. Android **platform-tools** (`adb`) is copied into `/opt/game-night-access-adapter/platform-tools`. USB debugging on Linux still benefits from distro udev rules (`android-sdk-platform-tools-common`).

Remove the autostart file to stop the window opening at login. User settings stay in `~/.config/game-night-access-adapter/`.

From a git checkout, without building a deb:

```bash
sudo bash packaging/linux/install.sh
sudo bash packaging/linux/uninstall.sh
```

## Windows

Two artifacts, plus an Inno Setup script you can compile on Windows with Inno Setup 6:

| File | How it is produced |
|------|--------------------|
| `game-night-access-adapter-<version>.msi` | GUI Windows Installer wizard (`packaging/windows/build-msi.sh`) |
| `game-night-access-adapter-<version>-windows.zip` | `packaging/windows/build-zip.sh` |
| `game-night-access-adapter-<version>-setup.exe` | 7-Zip SFX. It runs `install.bat` after extract. The builder downloads `7zSD.sfx` from the 7-Zip LZMA SDK (`https://www.7-zip.org/a/lzma2501.7z`) |
| `packaging/windows/game-night-access-adapter.iss` | Compile with `iscc` on Windows |

Prefer the `.msi` on Windows. The copy that was tested on a Windows PC is built with **WiX Toolset 7.0.1** (not Linux `msitools`). It opens the usual installer wizard (license, install, finish) and removes a previous Game Night Access Adapter install first so versions do not conflict. If Python 3 is missing, `post-install.ps1` installs it automatically (winget when available, otherwise the official python.org silent installer for all users). **adb** is included under `platform-tools`. The MSI keeps the `access_adapter/` package folders intact so sensor reads do not open a console window on every ADB poll. `post-install.ps1` also repairs older flattened MSI layouts.

If an older copy is already on the PC, uninstall it from Apps & Features, or run `remove-previous.ps1` as Administrator, then install the new MSI.

`setup.exe` unpacks to a temporary folder that disappears when the installer exits. `post-install.ps1` copies the payload to `C:\Program Files\Game Night Access Adapter` before it creates the virtual environment. Do not run `install.bat` from inside an archive preview; extract the full zip first, or use `setup.exe`.

`install.bat` changes to its own directory, then asks for Administrator. PowerShell scripts are UTF-8 with a BOM and use ASCII punctuation so Windows PowerShell 5.1 can parse them.

After install the window should open. Shortcuts:

- Desktop: Game Night Access Adapter
- Start Menu: Game Night Access Adapter
- Startup folder (all users): same shortcut, so the app also opens at login

If the window does not appear, run `C:\Program Files\Game Night Access Adapter\run-app.cmd`. Install log: `%ProgramData%\GameNightAccessAdapter\install.log`.

Uninstall from that copy's `uninstall.bat`, or from Apps & Features. Settings remain in `%APPDATA%\GameNightAccessAdapter`.

You do not need to install Python or the Android SDK first. The installer installs Python when needed and copies Google platform-tools (`adb`) next to the app.

## Tests

`build-installers.sh` runs both checks after the artifacts exist:

```bash
bash packaging/test-linux-installer.sh dist/installers
bash packaging/test-windows-installers.sh dist/installers
```

The Linux check inspects the deb with `dpkg-deb` and does not install it. The Windows check confirms the zip and `setup.exe` contain the install scripts, the launcher, and `access_adapter`.

## Local API after install

While the app is running:

```bash
curl http://127.0.0.1:8765/api/v1/health
```

See [local-api.md](local-api.md).

## Publishing a release

Installers are build outputs, so they live on [GitHub Releases](https://github.com/Isomkevin/game-night-access-adapter/releases), not in git (`releases/` is gitignored; committing them grew the repo to ~90 MB).

1. Bump `__version__` in `access_adapter/version.py` (adapter) or `version` in `extension/manifest.json` (extension) and merge to `main`.
2. Build: `bash packaging/build-installers.sh` (adapter) or `bash packaging/extension/build.sh` (extension).
3. Copy the built files into `releases/` (adapter) or `releases/extension/` (extension), keeping their names.
4. `gh auth login` once, then `bash scripts/publish-releases.sh --dry-run` to check, and `bash scripts/publish-releases.sh` to publish. Each version becomes one release (`adapter-vX.Y.Z` / `extension-vX.Y.Z`); versions already published are skipped.
5. Update the download links in the root `README.md`.

Publishing a release triggers the installer workflows (`windows-hold-test.yml`, `extension-installers.yml`), which download the files from the release and test them on real runners.
