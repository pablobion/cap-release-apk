# CapReleaseAPK

[Português](./README.md) | [Español](./README.es.md)

CLI to generate **signed APK and AAB** for Capacitor projects with a single command — interactive prompts + build.

```bash
npx cap-release-apk init   # configure keystore and patch Gradle (interactive)
npx cap-release-apk build  # cap sync + gradlew assembleRelease (run the web build first)
npm run apk                # = cap-release-apk build (APK to cap-apk-outputs/)
npm run aab                # = cap-release-apk build --aab (AAB to cap-apk-outputs/)
```

Works with any Capacitor project that has `android/` on Windows, macOS and Linux.

It also supports **Godot** projects: it creates the keystore and configures the export preset (see [Godot projects](#4-godot-projects)).

## What it does

Automates the manual signing flow:

1. Creates the keystore (`*.jks`) via `keytool` (RSA 2048)
2. Creates `android/keystore.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`)
3. Creates `android/keystore.properties.example` (without passwords, safe to commit)
4. Applies an idempotent patch to `android/app/build.gradle` for `signingConfigs.release`
5. Updates `.gitignore` (root and `android/`) with `*.jks`, `*.keystore`, `keystore.properties`
6. Adds `scripts.apk = "cap-release-apk build"` and `scripts.aab = "cap-release-apk build --aab"` to the host `package.json`
7. On `build`, runs `npx cap sync android` → `gradlew assembleRelease` (APK → `cap-apk-outputs/`) or `gradlew bundleRelease` with `--aab`/`--bundle` (AAB → `cap-apk-outputs/`) — the web build must be done beforehand by the project (e.g. `npm run build`)

On first run it asks interactive questions (`@clack/prompts`); afterwards a single command rebuilds the APK or AAB.

## Requirements

- **Node** ≥ 18
- Capacitor project with `android/` created (`npx cap add android`) and `capacitor.config.*`
- **JDK 17+** (AGP 8+) with `java` and `keytool` on `PATH`
- **Android SDK** with `ANDROID_HOME`/`ANDROID_SDK_ROOT` or `sdk.dir` in `android/local.properties`
- **Gradle Wrapper** (`android/gradlew` or `android/gradlew.bat` on Windows)

## Installation

```bash
npm i -D cap-release-apk
```

Exposes three equivalent binaries: `apk`, `cap-apk` (compatibility) and `cap-release-apk`.

## Usage

### 1. Initialize — `npx cap-release-apk init`

```bash
npx cap-release-apk init
# aliases
npx apk init
npx cap-apk init
```

First, `init` asks for the **project type**: Capacitor (Android) or Godot (Android). For Godot, see section 4. With `--yes`, the type is detected from the presence of `project.godot`.

Capacitor prompts (skipped if already passed via CLI):

| Field | Default | Notes |
|---|---|---|
| `storeFile` | `android/app/release.jks` | keystore path |
| `keyAlias` | `release` | key alias |
| `storePassword` | *(required, ≥6 chars)* | `password` input |
| `keyPassword` | `= storePassword` | Enter to reuse |
| `dname` | `CN=CapReleaseAPK, OU=Mobile, O=App, C=BR` | Distinguished Name |
| `validity` | `10000` days | ~27 years |
| `keyAlg` / `keysize` | `RSA` / `2048` | fixed, shown as `note` |

If the file does not exist, it asks whether to generate it via:

```bash
keytool -genkeypair -v -keystore <storeFile> -alias <alias> -keyalg RSA -keysize 2048 -validity <days> -storepass <pass> -keypass <pass> -dname "<dname>"
```

`init` behavior:

- If `storeFile` is inside `android/app/`, only the filename is written to `keystore.properties`; otherwise a path relative to `android/` (e.g. `../my-keystore.jks`) or an absolute path (if outside the project) is written. The `build.gradle` resolves it via `rootProject.file()` with a `file()` fallback for bare filenames.
- Idempotent patch to `android/app/build.gradle`: injects `keystore.properties` loader before `android {`, `signingConfigs.release` block and `signingConfig signingConfigs.release` in `buildTypes.release`.
- Updates `.gitignore` (uncomments if present as `# *.jks`).
- Does not overwrite `scripts.apk` or `scripts.aab` if they already exist.

#### Non-interactive mode (`--yes` / CI)

```bash
npx cap-release-apk init --yes \
  --storeFile android/app/release.jks \
  --keyAlias release \
  --storePassword "$CAP_APK_STORE_PASSWORD" \
  --keyPassword "$CAP_APK_KEY_PASSWORD"
```

With `--yes` it also reads environment variables:

`CAP_APK_STORE_FILE`, `CAP_APK_STORE_PASSWORD`, `CAP_APK_KEY_ALIAS`, `CAP_APK_KEY_PASSWORD`, `CAP_APK_DNAME`, `CAP_APK_VALIDITY`

If `keystore.properties` already exists, `--yes` reuses valid values as defaults.

### 2. Build APK or AAB — `npx cap-release-apk build`

| Command | What it does | Output |
|---|---|---|
| `npx cap-release-apk init` | configures keystore + Gradle patch | `android/keystore.properties` |
| `npx cap-release-apk build` | builds signed release APK | `android/app/build/outputs/apk/release/` + `cap-apk-outputs/` |
| `npx cap-release-apk build --aab` (or `--bundle`) | builds signed release AAB | `android/app/build/outputs/bundle/release/` + `cap-apk-outputs/` |
| `npx cap-release-apk doctor` | checks environment/config | terminal report |
| `npm run apk` | shortcut for `cap-release-apk build` | same as APK above |
| `npm run aab` | shortcut for `cap-release-apk build --aab` | same as AAB above |

```bash
npx cap-release-apk build          # release → assembleRelease (requires keystore.properties)
npx cap-release-apk build --aab    # release → bundleRelease (requires keystore.properties)
npx cap-release-apk build --debug  # debug → assembleDebug (no keystore required)
npx cap-release-apk build --aab --debug # debug → bundleDebug (no keystore required)
npx cap-release-apk build --verbose # full Gradle output
npx cap-release-apk build --clean   # runs gradlew clean before building
# via scripts added by init (pass flags with --)
npm run apk
npm run apk -- --debug
npm run apk -- --verbose
npm run apk -- --clean
npm run aab
npm run aab -- --debug
npm run aab -- --verbose
npm run aab -- --clean
```

Steps:

1. Checks (`java`, `keystore.properties`, `gradlew`, `build.gradle`)
2. `npx cap sync android` (fallback `npx cap sync`)
3. `gradlew assembleRelease` or `gradlew bundleRelease` with `--aab` (`gradlew.bat` on Windows) with 300s timeout; `--clean` runs `gradlew clean` first; auto-recovery on incremental-state failure (package-aware-r.txt)
4. Locates `android/app/build/outputs/apk/release/app-release.apk` (or `debug/app-debug.apk`) or `android/app/build/outputs/bundle/release/app-release.aab` (or `debug/app-debug.aab`), prints size and copies to `cap-apk-outputs/`

### 3. Diagnostics — `npx cap-release-apk doctor`

```bash
npx cap-release-apk doctor
```

Checks and reports (exit `0` ok, `1` on issues):

- Node ≥ 18
- `java -version` (JDK 17+ recommended)
- `keytool` available
- `ANDROID_HOME` / `ANDROID_SDK_ROOT` or `sdk.dir` in `android/local.properties`
- `android/` and `gradlew`/`gradlew.bat`
- `capacitor.config.*`
- `keystore.properties` exists and points to a valid keystore (tolerates `.jks`/`.keystore`)
- `build.gradle` contains `signingConfigs` + `keystoreProperties`

### 4. Godot projects

Choose **Godot (Android)** in the first `init` question (or use `--yes` inside a project with `project.godot`). Run the command in the Godot project folder or a subfolder. `init`:

- Creates the keystore at `android-keystore/release.jks` (default) or validates an existing keystore
- Writes `keystore/release`, `keystore/release_user` and `keystore/release_password` into the Android preset in `export_presets.cfg`. If there is no Android preset, it shows the steps to fill it in the editor
- Adds `*.jks` and `*.keystore` to the root `.gitignore`

The CLI does not export Godot builds. Export with Godot:

```bash
godot --headless --export-release "Android" build/app-release.apk
```

Without prompts (e.g. CI):

```bash
npx cap-release-apk init --yes --storePassword "$CAP_APK_STORE_PASSWORD"
```

For Godot, `init` does not add `apk`/`aab` scripts to `package.json`, and there is no `build` command for Godot.

## CI

Keep `*.jks` out of Git. Use Secrets and restore in CI:

```yaml
- uses: actions/setup-java@v4
  with:
    distribution: temurin
    java-version: '17'
- uses: android-actions/setup-android@v3

- name: Setup keystore
  env:
    CAP_APK_STORE_PASSWORD: ${{ secrets.CAP_APK_STORE_PASSWORD }}
    CAP_APK_KEY_PASSWORD: ${{ secrets.CAP_APK_KEY_PASSWORD }}
  run: |
    echo "$KEYSTORE_BASE64" | base64 -d > android/app/release.jks
    npx cap-release-apk init --yes --storeFile android/app/release.jks --keyAlias release --storePassword "$CAP_APK_STORE_PASSWORD" --keyPassword "$CAP_APK_KEY_PASSWORD"

- run: npx cap-release-apk build
```

> Do not generate a new keystore in CI for releases — use a stable one stored as a base64 secret.

## Security

- `android/keystore.properties` contains passwords in plain text — **never commit it**. `init` already adds `keystore.properties`, `*.jks` and `*.keystore` to `.gitignore`.
- Only commit `android/keystore.properties.example` (passwords as `***`).
- In CI, inject passwords via `CAP_APK_STORE_PASSWORD` / `CAP_APK_KEY_PASSWORD` (Secrets).
- Back up the `.jks` securely — losing it prevents updating the app on the Play Store with the same signature.
- The Gradle patch reads passwords only if `keystore.properties` exists; otherwise `signingConfig` remains empty.
- In Godot projects, `export_presets.cfg` stores the passwords in plain text. Review it before committing.

## Limitations

- Produces **APK** (`assembleRelease` / `assembleDebug`) and **AAB** (`bundleRelease` / `bundleDebug` with `--aab`/`--bundle`).
- Supports only **Groovy DSL** (`android/app/build.gradle`). No Kotlin DSL (`build.gradle.kts`) support.
- `RSA 2048` is fixed for `keytool`; `validity` and `dname` are configurable.
- Requires an existing `android/` (`npx cap add android`) — Capacitor only.
- **Godot** projects: the CLI creates the keystore and configures the export preset, but does not export. Use `godot --headless --export-release`.

## License

MIT — see [LICENSE](./LICENSE).
