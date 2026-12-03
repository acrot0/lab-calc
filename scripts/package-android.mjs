#!/usr/bin/env node
/**
 * Package the app as an Android APK.
 *
 * A hand-written script over the Capacitor + Gradle toolchain, for the same
 * reason `package-desktop.mjs` is hand-written over Electron's: the steps are
 * few and the toolchain's own wrappers add more configuration surface than the
 * work needs. What this does is set the environment Gradle expects, run the
 * build, and verify the artefact — the last part being the one that matters,
 * because a Gradle run that "succeeds" can still produce an APK that shows a
 * blank screen.
 *
 * ## The environment Gradle will not find on its own
 *
 * `JAVA_HOME` and `ANDROID_HOME` are read from the machine, not from the
 * repository, and neither is on the PATH of a fresh Git Bash session. Rather
 * than documenting two `export` lines that go stale, the script finds them and
 * says what it found. The JDK path is probed rather than hardcoded because
 * Eclipse Adoptium's directory name carries the full patch version and changes
 * with every update.
 *
 * Usage:
 *   node scripts/package-android.mjs             # build, sync, assemble debug
 *   node scripts/package-android.mjs --release   # release-signed APK
 *   node scripts/package-android.mjs --no-build  # reuse the existing dist/
 *
 * ## Why debug is still the default
 *
 * A debug APK installs and runs; it just is not signed with the key that
 * identifies this application ID, so it cannot be updated in place and stores
 * refuse it. That makes it the right artefact for testing on your own phone and
 * the wrong one for anyone else — hence `--release`, which the release
 * checklist uses and which refuses to proceed without the key.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { androidVersionCode } from '../src/ui/version.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const NO_BUILD = args.includes('--no-build');
const RELEASE = args.includes('--release');

const step = (msg) => console.log(`  ${msg}`);
const die = (msg) => {
  console.error(`\n打包失败: ${msg}\n`);
  process.exit(1);
};

// --------------------------------------------------------- 1. environment

/**
 * Find a JDK.
 *
 * Capacitor 7's Gradle plugin needs JDK 17 or newer. The directory under
 * `Eclipse Adoptium` includes the patch version — `jdk-21.0.12.101-hotspot` —
 * so the newest match is taken rather than a fixed name, which would break on
 * the next JDK update.
 */
function findJdk() {
  const roots = [
    'C:\\Program Files\\Eclipse Adoptium',
    'C:\\Program Files\\Java',
    'C:\\Program Files\\Microsoft',
  ];
  const found = [];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root)) {
      if (!/^jdk/i.test(entry)) continue;
      const home = path.join(root, entry);
      if (fs.existsSync(path.join(home, 'bin', 'java.exe'))) found.push(home);
    }
  }
  if (found.length === 0) return null;
  // Newest first: the version is the first numeric run in the directory name.
  found.sort((a, b) => {
    const v = (s) => (/(\d+)/.exec(path.basename(s))?.[1] ?? '0');
    return Number(v(b)) - Number(v(a));
  });
  return found[0];
}

const JAVA_HOME = process.env.JAVA_HOME ?? findJdk();
if (!JAVA_HOME || !fs.existsSync(path.join(JAVA_HOME, 'bin', 'java.exe'))) {
  die(
    '找不到 JDK。装一个 JDK 17+（winget install EclipseAdoptium.Temurin.21.JDK），\n'
    + '  或设置 JAVA_HOME 指向它。',
  );
}
step(`JDK: ${JAVA_HOME}`);

/**
 * Find the Android SDK.
 *
 * The default install location, then the two environment variables Android's
 * own tools look at — in that order, because a stale variable pointing at a
 * deleted SDK is a common way to get a confusing "SDK not found" from Gradle
 * while a working SDK sits in the default place.
 */
function findSdk() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(process.env.LOCALAPPDATA ?? '', 'Android', 'Sdk'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'platform-tools'))) return c;
  }
  return null;
}

const ANDROID_HOME = findSdk();
if (!ANDROID_HOME) {
  die(
    '找不到 Android SDK。用 sdkmanager 装 platform-tools / platforms / build-tools，\n'
    + '  或设置 ANDROID_HOME 指向 SDK 根目录。',
  );
}
step(`Android SDK: ${ANDROID_HOME}`);

// ------------------------------------------------------------- 2. build

if (!NO_BUILD) {
  /*
   * `--mode desktop` for the same reason the Electron build uses it: a WebView
   * refuses module scripts over its local origin, and a split bundle dies on
   * its first dynamic `import()` with a blank screen. See vite.config.js.
   */
  step('构建前端（desktop 模式，单文件）…');
  execFileSync('npm', ['run', 'build', '--', '--mode', 'desktop'], {
    cwd: ROOT, stdio: 'inherit', shell: true,
  });
}

const distIndex = path.join(ROOT, 'dist', 'index.html');
if (!fs.existsSync(distIndex)) {
  die('dist/index.html 不存在。先跑 npm run build，或去掉 --no-build。');
}

/**
 * Refuse a bundle the WebView cannot run.
 *
 * The same two checks the desktop packager makes, for the same reason, and
 * duplicated rather than shared because the two scripts fail at different
 * points and a shared helper would have to be imported across a boundary that
 * otherwise does not exist. If this ever diverges from the desktop check, one
 * of the two platforms is broken and the other is fine — which is exactly the
 * state that is hard to notice.
 */
const distAssets = fs.readdirSync(path.join(ROOT, 'dist', 'assets'));
const entry = distAssets.find((f) => /^index-.*\.js$/.test(f));
if (!entry) die('dist/assets 里没有 index-*.js 入口。');
const entrySrc = fs.readFileSync(path.join(ROOT, 'dist', 'assets', entry), 'utf8');
if (/import\.meta/.test(entrySrc)) {
  die('入口 bundle 含 import.meta —— WebView 里是语法错误，会白屏。');
}
if (/\bimport\s*\(/.test(entrySrc)) {
  die('入口 bundle 含动态 import() —— WebView 里会被拒绝。');
}
step(`入口 bundle 可作普通脚本运行（${entry}）`);

// -------------------------------------------------------------- 3. sync

const androidDir = path.join(ROOT, 'android');
if (!fs.existsSync(androidDir)) {
  die('android/ 不存在。先跑 npx cap add android。');
}

step('同步到 Android 工程 …');
try {
  execFileSync('npx', ['cap', 'sync', 'android'], { cwd: ROOT, stdio: 'inherit', shell: true });
} catch (e) {
  /*
   * `capacitor.config.ts` is TypeScript, and Capacitor needs the TypeScript
   * package to read it — a dependency that was satisfied locally by hoisting
   * and missing in CI. The error Capacitor gives ("Could not find installation
   * of TypeScript") does not say that it is about a config file the build has
   * always had, so it reads as a broken toolchain rather than a missing entry
   * in `package.json`. Named here because it cost a release run to diagnose.
   */
  die(
    'cap sync 失败。若上面写着 "Could not find installation of TypeScript"，\n'
    + '  说明 typescript 不在 package.json 的 devDependencies 里——\n'
    + '  capacitor.config.ts 需要它，本地可能靠提升侥幸可用。\n'
    + `  （exit ${e.status ?? '?'}）`,
  );
}

// ----------------------------------------------------------- 4. assemble

/*
 * The wrapper is invoked by bare name, with `cwd` set to the Android project.
 *
 * A full path cannot be used: this repository lives under `E:\trae ide data\`,
 * and with `shell: true` the space splits the path — the shell tries to run
 * `E:\trae` and reports "not recognized as an internal or external command",
 * which reads like a missing toolchain rather than an unquoted path. Running
 * `.\\gradlew.bat` from the project directory sidesteps quoting entirely.
 */
const gradlew = process.platform === 'win32' ? '.\\gradlew.bat' : './gradlew';
const pkgVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

/*
 * A release build without the key produces an unsigned APK that Android
 * refuses to install, and it does so at the end of a five-minute Gradle run.
 * Checking here turns that into a sentence before the build starts.
 */
const keystoreProps = path.join(androidDir, 'keystore.properties');
if (RELEASE && !fs.existsSync(keystoreProps)) {
  die(
    '缺少 android/keystore.properties —— 无法做 release 签名。\n'
    + '  该文件与 .jks 已 gitignore，需从备份恢复。见 docs/RELEASE.md。',
  );
}
if (RELEASE) step('Release 签名：已找到 keystore.properties');

const task = RELEASE ? 'assembleRelease' : 'assembleDebug';
step(`Gradle ${task} …`);
try {
  /*
   * Both version properties are passed in, and they do different jobs.
   *
   * `-PappVersion` is the name a person reads. Without it the build reports
   * Capacitor's template value of 1.0 — a number that appears nowhere else in
   * the project, so the APK, the web app, the desktop build and the release tag
   * would all disagree.
   *
   * `-PappVersionCode` is the integer Android actually enforces. It was
   * hard-coded to 1 in build.gradle, which means every release after the first
   * would have been refused as an install — silently, from the user's side.
   * `androidVersionCode` throws rather than emitting a code that collides with
   * a different version, so a version this scheme cannot encode stops the build
   * here rather than at the user's phone.
   */
  execFileSync(gradlew, [
    task, '--no-daemon',
    `-PappVersion=${pkgVersion}`,
    `-PappVersionCode=${androidVersionCode(pkgVersion)}`,
  ], {
    cwd: androidDir,
    stdio: 'inherit',
    shell: true,
    /*
     * The environment is passed through unchanged apart from the two variables
     * Gradle needs. A proxy is deliberately not injected: a machine that can
     * reach Maven Central directly should not be forced through one, and a
     * machine that cannot can set `HTTPS_PROXY` itself — Gradle honours it.
     */
    env: {
      ...process.env,
      JAVA_HOME,
      ANDROID_HOME,
      ANDROID_SDK_ROOT: ANDROID_HOME,
    },
  });
} catch (e) {
  die(
    'Gradle 构建失败。常见原因：\n'
    + '  · JDK 版本低于 21 —— capacitor.build.gradle 固定 sourceCompatibility 21，\n'
    + '    低于它会在 Gradle 跑了几分钟后报 "invalid source release: 21"\n'
    + '  · 首次运行需下载 Gradle 与依赖，网络慢会超时（已设 networkTimeout=120s）\n'
    + '  · 代理未配：设置 HTTPS_PROXY=http://127.0.0.1:7897 后重试\n'
    + `  · 原始错误见上方 Gradle 输出（exit ${e.status ?? '?'}）`,
  );
}

// ------------------------------------------------------------ 5. verify

/**
 * Locate the built APK.
 *
 * `assembleDebug` writes to a path that includes the variant name, and release
 * builds would land elsewhere. Searching for the file rather than composing the
 * path keeps this working if the variant changes, and a missing APK is the one
 * failure that must not be silent.
 */
function findApk(dir) {
  const hits = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.apk')) hits.push(p);
    }
  };
  walk(dir);
  // Newest wins: a stale debug APK from an earlier run must not be reported.
  hits.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return hits[0] ?? null;
}

const apk = findApk(path.join(androidDir, 'app', 'build', 'outputs'));
if (!apk) die('Gradle 跑完了但没有找到 .apk —— 产物路径可能变了。');

/*
 * A release run must produce a *signed* release APK, not merely one whose path
 * says `release`.
 *
 * The failure this catches is the expensive one: Gradle is happy to assemble an
 * unsigned release build, and the result installs nowhere. Finding that out
 * after uploading the asset to a GitHub Release is a release that has to be
 * redone. `apksigner verify` is the tool Android itself uses, and it is in the
 * SDK's build-tools.
 */
function findApksigner() {
  const buildTools = path.join(ANDROID_HOME, 'build-tools');
  if (!fs.existsSync(buildTools)) return null;
  const versions = fs.readdirSync(buildTools).sort().reverse();
  for (const v of versions) {
    const exe = path.join(buildTools, v, process.platform === 'win32' ? 'apksigner.bat' : 'apksigner');
    if (fs.existsSync(exe)) return exe;
  }
  return null;
}

if (RELEASE) {
  const apksigner = findApksigner();
  if (!apksigner) {
    console.warn('  ! 没找到 apksigner，跳过签名校验（build-tools 未安装？）');
  } else {
    let out;
    try {
      /*
       * `shell: true` is required, not stylistic.
       *
       * `apksigner` on Windows is a `.bat`, and Node cannot spawn a batch file
       * directly — `execFileSync` without a shell fails with ENOENT, which is
       * indistinguishable from the tool being absent. The first version of this
       * check omitted it and reported a correctly-signed APK as unsigned.
       *
       * The path is quoted because the shell is what parses it, and this
       * repository lives under a directory with a space in the name: unquoted,
       * apksigner received `E:\trae` as the APK and the rest as stray arguments.
       */
      /*
       * `2>&1` because apksigner does not write the certificate details to a
       * stream consistently across platforms and versions: locally they land on
       * stdout, and on the CI runner they did not — the verification passed,
       * the APK was signed, and the fingerprint line was simply not in what
       * `execFileSync` returned. Merging the streams is what makes the parse
       * independent of that choice.
       */
      out = execFileSync(apksigner, ['verify', '--print-certs', `"${apk}"`, '2>&1'], {
        encoding: 'utf8',
        shell: true,
        env: { ...process.env, JAVA_HOME, ANDROID_HOME, ANDROID_SDK_ROOT: ANDROID_HOME },
      });
    } catch (e) {
      // A non-zero exit from `apksigner verify` IS the failure: it means the
      // package is unsigned or its signature does not validate.
      if (e.status === undefined) {
        // Not an exit code — the process never ran. Reporting that as a bad
        // signature sends the reader looking in the wrong place.
        die(`apksigner 无法执行：${e.message}`);
      }
      die('APK 签名校验失败 —— release 包未正确签名，装不上也发不出去。');
    }
    /*
     * The fingerprint is printed, and compared against the one recorded in
     * `keystore.properties` when that file carries it.
     *
     * Presence of a signature is not enough: an APK signed by *a* key is not
     * the same as one signed by *ours*, and only the second can update an
     * installed copy. The expected value is a comment in the properties file
     * rather than a setting, so a mismatch is reported rather than fatal —
     * a keystore regenerated on purpose should not require editing this script.
     */
    /*
     * Both label forms, because apksigner's output differs by version.
     *
     * Local build-tools 35 prints `Signer #1 certificate SHA-256 digest:`; the
     * CI runner prints `V2 Signer: certificate SHA-256 digest:` for the same
     * package and the same key. Matching only the first reported a correctly
     * signed APK as unverifiable, twice.
     *
     * Anchored on the digest rather than on the label: `[^:]*` covers either
     * prefix, and the value is what is actually being checked.
     */
    const found = /SHA-256 digest:\s*((?:[0-9a-f]{2}:){31}[0-9a-f]{2}|[0-9a-f]{64})/i.exec(out)?.[1];
    // Colons stripped before comparison: apksigner prints the bare 64-hex form
    // and `keystore.properties` records the colon-separated one, so comparing
    // them raw reported a match as a mismatch.
    const actual = found?.replace(/:/g, '').toUpperCase();
    if (!actual) {
      // Printing what came back rather than only the failure: the first
      // version said "the output format may have changed" and gave nothing to
      // check that against, which cost a second release run to diagnose.
      die(`apksigner 通过了但没有报出指纹。它的输出是：\n${out.slice(0, 600)}`);
    }
    const recorded = /SHA-256:\s*((?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2})/.exec(
      fs.readFileSync(keystoreProps, 'utf8'),
    )?.[1]?.replace(/:/g, '').toUpperCase();
    step(`签名校验通过（SHA-256 ${actual}）`);
    if (recorded && recorded !== actual) {
      console.warn(`  ! 与 keystore.properties 记录的指纹不同\n    记录 ${recorded}`);
    }
  }
}

const sizeMb = (fs.statSync(apk).size / 1024 / 1024).toFixed(1);
step(`APK: ${path.relative(ROOT, apk)}（${sizeMb} MB）`);

/*
 * An APK is a zip. Checking that it opens and contains the two files every
 * Android package must have catches a truncated or empty build, which Gradle
 * can report as success when a task is up-to-date from a previous failed run.
 */
const sevenZip = ['C:\\Program Files\\7-Zip\\7z.exe', 'C:\\Program Files (x86)\\7-Zip\\7z.exe']
  .find((c) => fs.existsSync(c));
// 没有 7-Zip 时退到 Windows 自带的 bsdtar（libarchive，能读 zip），
// 免得结构检查被整段跳过——那正是产物不完整最需要被发现的时候。
const tarBin = 'C:\\WINDOWS\\system32\\tar.exe';
const lister = sevenZip
  ? (p) => execFileSync(sevenZip, ['l', p], { encoding: 'utf8' })
  : fs.existsSync(tarBin)
    ? (p) => execFileSync(tarBin, ['-tf', p], { encoding: 'utf8' })
    : null;
if (lister) {
  const listing = lister(apk);
  for (const required of ['AndroidManifest.xml', 'classes.dex']) {
    if (!listing.includes(required)) die(`APK 里没有 ${required} —— 产物不完整。`);
  }
  /*
   * The web assets have to be inside, or the app installs and shows nothing —
   * a 4.6 MB APK of pure Android shell.
   *
   * Matched on a normalised path: 7-Zip lists zip entries with backslashes on
   * Windows, so a check written with forward slashes reports the file missing
   * when it is present. That warning fired on a correct build once.
   */
  const normalised = listing.replace(/\\/g, '/');
  if (!normalised.includes('assets/public/index.html')) {
    die('APK 里没有打包后的 index.html —— cap sync 没有把 dist 复制进去。');
  }
  step('APK 结构检查通过（AndroidManifest.xml / classes.dex / web 资源）');
} else {
  console.warn('  ! 没找到 7-Zip 或 bsdtar，跳过 APK 结构检查');
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
console.log(`\n完成。\n`);
console.log(`  APK:  ${apk}`);
console.log(`  大小: ${sizeMb} MB`);
console.log(`  版本: ${pkg.version}`);
console.log(`  安装: adb install "${apk}"，或把文件传到手机点击安装\n`);
