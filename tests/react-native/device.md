# React Native device verification

`fixtures/react-native-bare` builds a React Native 0.82.1 application with Fabric and Hermes. The shipment preview contains a pressable dispatch action, a controlled text field, a receipt and a scrollable route. The iOS application opens a native `UIViewController` and the Android application opens a `FragmentActivity`. Ordinary launch shows the native shipment page. A valid debug-only Prevue launch mounts the RN preview below its native heading. The release entry is `index.js`.

Run the commands from the repository root. Choose a dedicated booted Simulator or Emulator. Set `IOS_UDID` to its Simulator UDID or `ANDROID_SERIAL` to its adb serial. The renderer holds an exclusive device lease while it is running.

```sh
npm --prefix plugin/rn-runtime ci
npm --prefix fixtures/react-native-bare ci
```

## iOS Simulator

Install Xcode, CocoaPods, `idb` and `idb_companion`. `idb ui describe-all --udid "$IOS_UDID" --json` must be able to read the selected simulator for the interaction checks. The Podfile uses the prebuilt React Native core. Open the generated workspace when building in Xcode.

```sh
(cd fixtures/react-native-bare/ios && pod install)
xcodebuild -workspace fixtures/react-native-bare/ios/PrevueNativeFixture.xcworkspace \
  -scheme PrevueNativeFixture -configuration Debug \
  -destination "platform=iOS Simulator,id=$IOS_UDID" \
  -derivedDataPath .cache/prevue-native-ios build
xcrun simctl install "$IOS_UDID" \
  .cache/prevue-native-ios/Build/Products/Debug-iphonesimulator/PrevueNativeFixture.app
node tests/react-native/device.mjs ios "$IOS_UDID"
node tests/react-native/device.mjs ios "$IOS_UDID" --refresh
```

The fixture selects display `1` for the iPhone Duo primary screen. For another simulator, omit the `display` property in `prevue.native.json` to use the device default, or choose a display ID reported by `simctl io`. `PREVUE_METRO_PORT` reaches the application through `simctl launch` at runtime.

## Android Emulator

Install the Android SDK platform 36, build tools 36.0.0, NDK 27.1.12297006, CMake and a supported JDK. Set `ANDROID_HOME` and include its `platform-tools` directory on `PATH`. The Gradle wrapper builds one ABI for the selected emulator.

```sh
ABI="$(adb -s "$ANDROID_SERIAL" shell getprop ro.product.cpu.abi | tr -d '\r')"
(cd fixtures/react-native-bare/android && ./gradlew :app:assembleDebug "-PreactNativeArchitectures=$ABI")
adb -s "$ANDROID_SERIAL" install -r \
  fixtures/react-native-bare/android/app/build/outputs/apk/debug/app-debug.apk
node tests/react-native/device.mjs android "$ANDROID_SERIAL"
node tests/react-native/device.mjs android "$ANDROID_SERIAL" --refresh
```

The renderer passes the fixture's explicit debug activity a loopback Metro address and installs a pair of temporary `adb reverse` mappings on the selected device. Android text dispatch uses adb's printable ASCII input. The keyboard and full device chrome are part of native captures.

## Evidence

The harness opens the client through `plugin/bin/prevue rn`, reads real PNG headers and accessibility hierarchies, and checks the same preview and generation in the response. It measures five warm foreground `render` commands. `elapsedMs` includes CLI startup, device capture, tree extraction and IPC. `captureMs` comes from the renderer. It checks coordinate selection, tap, typing, scrolling and reset by comparing accessible text or element bounds.

To reproduce the Android latency check, keep the emulator booted with the same installed Debug build, project and Metro cache for both revisions. Select each revision's CLI with `PREVUE_BIN` and use separate output directories. Each timed frame must contain a new PNG and tree with the shipment text and dispatch button. The report includes each sample and the nearest-rank CLI P50/P95. The command fails if the CLI P50 exceeds the budget.

```sh
node tests/react-native/device.mjs android "$ANDROID_SERIAL" \
  --warm-runs 15 --max-warm-p50-ms 2000 --output .cache/android-warm/after
```

For a byte-for-byte device reference, open a shipment preview, focus it and let the screen settle. The checker captures the framebuffer again when the renderer writes the next PNG. It also compares the entire tree with an independent UI Automator dump to a regular file. Run it again after a tap, text input, reset or scroll to check that state.

An optional third argument names a directory for the verified PNG, tree JSON and independent XML dump. Use a different directory for each revision and state when comparing them.

```sh
plugin/bin/prevue rn show fixtures/react-native-bare/Shipment.preview.tsx --platform android --device "$ANDROID_SERIAL"
plugin/bin/prevue rn focus 0 --on --project fixtures/react-native-bare --platform android
plugin/rn-runtime/node_modules/.bin/tsx tests/react-native/android-reference.mts "$ANDROID_SERIAL" fixtures/react-native-bare
plugin/bin/prevue rn stop --project fixtures/react-native-bare --platform android
```

`--refresh` creates its own temporary preview under the fixture, edits the TSX, introduces a syntax error, verifies the stale image generation and saves a working revision. It removes the temporary preview and shuts down the platform session on completion. Native source or dependency changes require rebuilding and reinstalling the debug host.

Use `--samples 10` to repeat the complete tap, text entry, reset and scroll sequence. Each iteration starts at the top of the same shipment. With `--refresh --samples 10`, the harness makes ten distinct edits, checks the new generation, text and changed PNG after every save, then verifies that a syntax error retains the last verified PNG and a valid edit recovers. The JSON reports contain the individual interaction and save times in milliseconds.

The default evidence directory is `.cache/react-native-device/<platform>`. Pass `--output path` to keep screenshots, UI trees and JSON timing reports elsewhere. Each harness invocation uses the selected project/platform session and stops it at the end. `PREVUE_BIN` can select the full path to another checkout's `plugin/bin/prevue`.

`--build-change` adds and removes a temporary native source input and asserts `NATIVE_BUILD_REQUIRED` with the last valid image. Run this check last. Rebuild and reinstall the fixture before opening another session on that device.

### Memory with two native worktrees

Open the same shipment fixture in two Git worktrees with its development dependencies installed. Use one CLI build and the same `PREVUE_HOME`. Set `RN_APP_A` and `RN_APP_B` to the absolute fixture directories. The checker reads the active sessions, the host process table, the selected emulator's app memory and the selected simulator's app process.

```sh
plugin/bin/prevue rn show "$RN_APP_A/Shipment.preview.tsx" --platform android --device "$ANDROID_SERIAL"
plugin/bin/prevue rn focus 0 --on --project "$RN_APP_A" --platform android
plugin/rn-runtime/node_modules/.bin/tsx tests/react-native/device-memory.mts android "$ANDROID_SERIAL" "$RN_APP_A"
plugin/bin/prevue rn show "$RN_APP_B/Shipment.preview.tsx" --platform ios --device "$IOS_UDID"
plugin/bin/prevue rn focus 0 --on --project "$RN_APP_B" --platform ios
plugin/rn-runtime/node_modules/.bin/tsx tests/react-native/device-memory.mts \
  android "$ANDROID_SERIAL" "$RN_APP_A" ios "$IOS_UDID" "$RN_APP_B"
plugin/bin/prevue rn stop --project "$RN_APP_A" --platform android
plugin/bin/prevue rn render --project "$RN_APP_B" --platform ios
plugin/rn-runtime/node_modules/.bin/tsx tests/react-native/device-memory.mts ios "$IOS_UDID" "$RN_APP_B"
plugin/bin/prevue rn stop --project "$RN_APP_B" --platform ios
```

`totalDaemonTreeRssKiB` sums the host RSS of each selected daemon and its descendants, including Metro. Shared pages can appear in multiple process RSS counters. `appRssKiB` measures the app process on the device. Android also supplies `appPssKiB`, which apportions shared pages between processes.

## Embedded native entry

After installing Debug by following the platform instructions, run the matching command. It launches the native landing page, then opens a Prevue session and verifies that the native heading and the RN shipment preview appear in one device accessibility hierarchy. It saves screenshots and accessibility data for both screens.

```sh
node tests/react-native/device-brownfield.mjs ios "$IOS_UDID"
node tests/react-native/device-brownfield.mjs android "$ANDROID_SERIAL"
```

On iOS the native parent installs a child `UIViewController` backed by `RCTRootViewFactory`. The simulator's debug-only Metro port selects `index.preview`. On Android a valid loopback address in the debug intent selects that entry and mounts a `ReactFragment`. An ordinary Debug launch can load `index.js` from the project's usual Metro server after the native button is tapped.

To verify the production path, build the same sample with the `Release` configuration in Xcode or `:app:assembleRelease` in Gradle. Install the Release app on the selected simulator or a locally signed release APK on the selected emulator. The release test intentionally launches it with a debug port, opens the normal shipment screen from the native button and checks both the native heading and the ordinary RN screen. Restore the Debug build before running preview tests again.

```sh
node tests/react-native/device-brownfield.mjs ios "$IOS_UDID" --release
node tests/react-native/device-brownfield.mjs android "$ANDROID_SERIAL" --release
```

`index.preview.js` imports the generated registry and debug host. Production `index.js` registers the ordinary shipment component. The two installable modes share their identifier, so install them one at a time on the selected fixture device.
