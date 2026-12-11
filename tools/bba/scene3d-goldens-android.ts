// Regenerates fixtures/scene3d/goldens/*.android.png: runs the Scene3DGoldenRenderTest instrumentation test
// (android/library/src/androidTest) on a connected device or emulator and pulls the PNGs it writes. Set
// ANDROID_SERIAL when more than one device is connected, JAVA_HOME if no JDK is on the PATH (defaults to Android
// Studio's bundled one), and ANDROID_HOME if the SDK is not in ~/Library/Android/sdk.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TEST_PACKAGE = "com.brainblast.animator.test";

function main(): void {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
  const sdk = process.env.ANDROID_HOME ?? join(homedir(), "Library/Android/sdk");
  const adb = join(sdk, "platform-tools/adb");
  const studioJdk = "/Applications/Android Studio.app/Contents/jbr/Contents/Home";
  const env: NodeJS.ProcessEnv = { ...process.env, ...(process.env.JAVA_HOME || !existsSync(studioJdk) ? {} : { JAVA_HOME: studioJdk }) };
  const devices = execFileSync(adb, ["devices"], { encoding: "utf8" })
    .split("\n").slice(1).filter((l) => /\tdevice$/.test(l)).map((l) => l.split("\t")[0]!);
  const serial = process.env.ANDROID_SERIAL ?? (devices.length === 1 ? devices[0] : undefined);
  if (!serial) throw new Error(`Connect one device or set ANDROID_SERIAL (connected: ${devices.join(", ") || "none"})`);
  env.ANDROID_SERIAL = serial;
  execFileSync(
    "./gradlew",
    [
      ":library:connectedDebugAndroidTest",
      "-Pandroid.testInstrumentationRunnerArguments.class=com.brainblast.animator.Scene3DGoldenRenderTest",
      "-Pandroid.injected.androidTest.leaveApksInstalledAfterRun=true",
      "-q",
    ],
    { cwd: join(root, "android"), env, stdio: "inherit" },
  );
  const outDir = join(root, "fixtures/scene3d/goldens");
  const remote = `/sdcard/Android/data/${TEST_PACKAGE}/files/goldens/.`;
  execFileSync(adb, ["-s", serial, "pull", remote, outDir], { stdio: "inherit" });
  for (const f of readdirSync(outDir).filter((f) => f.endsWith(".android.png"))) console.log(`Wrote fixtures/scene3d/goldens/${f}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
