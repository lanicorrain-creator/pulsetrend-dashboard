# PulseTrend

Crypto market dashboard with CoinCards, PulseNews, watchlists, notes, and NOVA views.

## Download the Mac application

Use the downward-arrow Download button in the toolbar at the top of the Nxcode preview panel. Extract the downloaded project ZIP and open `Mac-Applications`.

- `PulseTrend-Apple-Silicon.tar.gz` is the application for Macs with Apple chips.
- `PulseTrend-Intel.tar.gz` is the application for Intel Macs.

Extract the matching archive and follow `START-HERE.txt` or the included `READ-ME.txt`. The archive contains the compiled `.app`, not just the source code. Keep the `.app` inside the archive until extraction so its permissions and symbolic links are preserved.

These exports are **not Apple Developer ID signed or notarized**. The included consent-based helper adds a local ad-hoc signature and clears quarantine on the adjacent exported app only; it does not disable system-wide security. Actual Mac launch, installed audio, and live exchange access remain unverified in this non-Mac environment.

The app bundles its dashboard locally but still requires internet access for market data and external services. Browser data does not automatically migrate into the desktop app. Existing desktop app identity and saved-data location are unchanged.

## GitHub project copy

This repository contains the application source, public assets, tests, desktop packaging, deployment files, existing web and desktop builds, and the compiled Mac application packages and download assets. Private credentials, local platform state, and installed dependencies are excluded.

The Mac archives and download parts use **Git LFS**. Install Git LFS before cloning, or retrieve the large files after an existing clone:

```sh
git lfs install
git lfs pull
```

GitHub source ZIPs may contain large-file pointers rather than the application archives; cloning with Git LFS retrieves the actual packages. The included Mac packages are the existing exports, not a new desktop release of the latest source changes.

## Development and reproducible exports

```sh
npm ci
npm run dev -- --host 0.0.0.0
npm test
npm run electron:export:mac
```

Desktop builds use `desktop-dist`, separately from the web build in `dist`. Mac export builds both CPU architectures and writes application archives into `Mac-Applications`. Move existing archives to a safe location before creating another export.

For Apple Developer ID signing and notarization, build on macOS using your own Apple Developer credentials. No signing credential or personal exchange credential is included in these application packages.
