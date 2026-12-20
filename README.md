# Barbeat

YouTube Music and YouTube on your Windows 11 taskbar, with a Like button, a SponsorBlock skip button and volume control by scrolling.

This project connects three existing open-source apps. **Almost all of the code here is the work of their authors**, and this is an unofficial modified version that none of them made or endorse.

## Credits

| App | Original author | License | What it does here |
| --- | --- | --- | --- |
| [Pear Desktop](https://github.com/pear-devs/pear-desktop) | [th-ch](https://github.com/th-ch), [pear-devs](https://github.com/pear-devs) and contributors | [MIT](pear-desktop/license) | Plays YouTube Music |
| [VacuumTube](https://github.com/shy1132/VacuumTube) | [shy1132](https://github.com/shy1132) and contributors | [MIT](VacuumTube/LICENSE) | Plays YouTube's TV interface |
| [FluentFlyout](https://github.com/unchihugo/FluentFlyout) | [Hugo Li (unchihugo)](https://github.com/unchihugo) and contributors | [GPL-3.0](FluentFlyout/LICENSE) | Shows media in the taskbar and flyout |

If you like this, please star and support the original projects. Segment data comes from [SponsorBlock](https://sponsor.ajay.app/).

Please report problems with this version here, not to the original authors.

## What was added

The first commit holds the unmodified originals, so [comparing with it](../../compare/42a2ba5...main) shows every change. They're based on:

- Pear Desktop [`d0e0f312`](https://github.com/pear-devs/pear-desktop/commit/d0e0f312)
- VacuumTube [`522593f`](https://github.com/shy1132/VacuumTube/commit/522593f)
- FluentFlyout [`c77c3e4`](https://github.com/unchihugo/FluentFlyout/commit/c77c3e4) (v2.18.1)

**Pear Desktop**: a `windows-smtc-bridge` plugin, on by default, that fills in the Windows media controls and runs a local server on `ws://127.0.0.1:9864`.

**VacuumTube**: the same bridge on `ws://127.0.0.1:9865`, with a switch in its settings.

**FluentFlyout**:

- Like and Skip buttons in the flyout, shown only for a connected Pear Desktop or VacuumTube. Skip lights up inside a SponsorBlock segment.
- Titles, covers and controls from those two apps even when Windows has no media session for them.
- The flyout can open while you hover over the taskbar widget, and stays open while you use its buttons. Turn this on in the Taskbar Widget settings.
- Scrolling anywhere on the taskbar changes the volume. You can turn this off on the System settings page.

Other media apps keep working as they do in the original.

**Changed defaults**: VacuumTube's ad blocker and FluentFlyout's start at sign-in are off until you turn them on.

## Use it

There are no downloads yet, so [build the apps](#build-it) first. Then run them from `dist`:

- `dist/FluentFlyout/FluentFlyout.exe`
- `dist/PearDesktop/YouTube Music.exe`
- `dist/VacuumTube/VacuumTube.exe`

To start FluentFlyout when you sign in, run `dist/Install-Startup.ps1`. Run it with `-Remove` to undo that.

The apps aren't code-signed, so Windows may warn you the first time.

### Optional blocking

These are off by default. Turning them on is your choice, and blocking ads may go against YouTube's terms.

| | Pear Desktop | VacuumTube |
| --- | --- | --- |
| Ads and tracking | Plugins > Do Not Track | Settings > Block Ads (ads only) |
| Skip segments automatically | Plugins > SponsorBlock | Settings > SponsorBlock |

#### Blocking rules update themselves

While ad blocking is on, both players check [`adblock-rules.json`](adblock-rules.json) when they start and every 6 hours, so most fixes don't need a new version of the apps. The file only lists names of fields to remove and can't run code. If it can't be downloaded or isn't valid, the last working rules stay in use.

To change the rules, edit the file and raise `version`; players ignore a version they already have. If YouTube changes how ads work altogether, the apps themselves still need an update.

Pear Desktop's "With blocklists" mode uses community lists instead, and now refreshes them daily.

## Privacy

- While ad blocking is on, the players download the rules file from GitHub, which sees your IP address as with any download.
- The local servers only accept connections from your own PC, and refuse any that come from a website.
- To find segments, the bridges send SponsorBlock only the first four characters of a hash of the video ID, so it can't tell which video you're watching. The apps' own automatic skipping, if you turn it on, sends the full ID.
- FluentFlyout's anonymous telemetry works as in the original, and can be turned off in its settings.

## Build it

You need Windows x64, Node.js, pnpm and the .NET 10 SDK. Run each block from the root of this repository in PowerShell.

```powershell
cd pear-desktop
pnpm install
pnpm build
pnpm electron-builder --win dir:x64 -p never
Copy-Item pack/win-unpacked ../dist/PearDesktop -Recurse
```

```powershell
cd VacuumTube
npm ci
npx electron-builder --win dir --x64 -p never
Copy-Item dist/win-unpacked ../dist/VacuumTube -Recurse
```

```powershell
cd FluentFlyout/FluentFlyoutWPF
dotnet publish FluentFlyout.csproj -c "GitHub Release" -r win-x64 -p:Platform=x64 --self-contained true -o ../../dist/FluentFlyout
```

## Bridge protocol

The players send their state as JSON:

```json
{ "type": "state", "app": "pear-desktop", "title": "", "artist": "", "artwork": "https://...", "isPlaying": true, "isLiked": false, "progress": 0, "duration": 0, "sponsorBlockActive": false }
```

`app` is `pear-desktop` or `vacuumtube`, and times are in seconds. They accept commands:

```json
{ "type": "command", "action": "seek", "value": 60 }
```

`action` is `togglePlay`, `next`, `prev`, `seek`, `toggleLike` or `skipSegment`. Only `seek` uses `value`.

## License

Each folder keeps its original license and copyright notices, and the changes in it are under the same license. FluentFlyout is GPL-3.0, so its modified source has to stay available with any build you share.
