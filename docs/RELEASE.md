# Release Runbook

Operational security for signing keys and the tri-platform release process (Web PWA, Tauri v2 Desktop, Capacitor Android). Electron was removed in v3.0.

## 1. Signing Keys (Never Commit)

| Secret | Local Path | Gitignored |
|---|---|---|
| Android keystore | `android/lab-calc-release.jks` | Yes (`android/.gitignore`) |
| Android credentials | `android/keystore.properties` | Yes |
| Tauri updater private key | `~/.tauri/labcalc.key` | Outside repo |

- **Back up offline in ≥2 places**: Losing the Android keystore permanently prevents updating existing `com.labcalc.app` installs (Android has no key revocation); losing the Tauri private key breaks desktop auto-updates.
- **Never commit to any repo** (even private) and **never store as plaintext CI env vars**—use GitHub Actions Secrets only.

### Android Release Certificate Fingerprints (`CN=acrot0`, RSA 4096, valid to 2056-09-20)
```
SHA-256  62:10:CE:17:86:74:A0:85:1D:77:5D:EB:42:88:1A:37:BE:20:78:B9:37:60:C2:5E:BF:9B:5E:F5:92:7C:CD:08
SHA-1    B8:2E:6B:A6:7F:FB:8D:34:31:37:FE:50:C3:AD:26:F3:69:C0:DB:D1
```
Verify: `keytool -list -v -keystore android/lab-calc-release.jks -storepass <password>`

## 2. Tri-Platform Builds
- **Web PWA**: `npm run build && npm run smoke` (auto-deployed via `.github/workflows/deploy.yml`).
- **Tauri v2 Desktop**: `npm run package:tauri` (outputs in `src-tauri/target/release/bundle/`, auto-updater reads `latest.json` from GitHub Releases).
- **Android APK (Native ESM)**: `npm run package:android -- --release` (`versionCode` derives automatically from `package.json` via `src/ui/version.mjs`; Gradle fails loudly if missing; `apksigner verify` validates certificate fingerprint).

## 3. Version Bump & Release Checklist
Update three manifests together (enforced by `scripts/release-preflight.mjs`):
1. `package.json` (`version`)
2. `src-tauri/tauri.conf.json` (`version`)
3. `src-tauri/Cargo.toml` (`version`) — missing this breaks Tauri auto-update detection silently.

Sync lockfiles (`npm install --package-lock-only` and Cargo build), write `docs/releases/vX.Y.Z.md` (≥400 bytes, including signing fingerprints), then run:
```bash
npm run verify && npm test && npm run build && npm run smoke
git tag vX.Y.Z && git push origin vX.Y.Z
```
`.github/workflows/release.yml` validates tag/version match, verifies `TAURI_SIGNING_PRIVATE_KEY`, builds Android APK + Tauri NSIS + `.sig` + `latest.json` as a draft, runs `node scripts/release-preflight.mjs --ci-release --strict`, and publishes only when every expected asset is present.
