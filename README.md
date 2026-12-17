# Nitro `determine()` cost with Skia canvases

Repro for [margelo/nitro#2101](https://github.com/margelo/nitro/issues/2101).

Worklets asks every registered custom serializer whether it owns each non-plain object it sends to another runtime. Nitro registers first, so its `determine()` runs for every Skia object a canvas sends on redraw. Each call does `boxedNitroProxy.unbox()` and `isHybridObject()` natively.

`MenuLike.tsx` renders 50 small Skia progress bars 3 times, like a list of cards loading. The app counts Nitro `determine()` calls, the time spent inside them, and Hermes GCs for each open.

Versions: React Native 0.86.3, react-native-nitro-modules 0.37.1, react-native-worklets 0.10.4, react-native-reanimated 4.5.5, @shopify/react-native-skia 2.11.2.

## Run

```sh
bun install
cd android && ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a && cd ..
adb install -r android/app/build/outputs/apk/release/app-release.apk
adb logcat -s ReactNativeJS | grep REPRO
```

Then apply the fix and build again (delete `android/app/build/generated/assets` first, so Gradle bundles the JS again):

```sh
patch -p1 < nitro-determine-fix.patch
```

## Results

Galaxy A16, Release build, median of 8 opens:

| per open | stock Nitro | with `nitro-determine-fix.patch` |
|---|---|---|
| Nitro `determine()` calls | 400 | 400 |
| time inside `determine()` | 247 ms | 0 ms |
| Hermes GCs | 251 | 208 |

The app also checks that a real HybridObject still reaches the UI runtime (`runOnUISync` reading `NitroModules.version`).

## Why one `unbox()` is so slow here

Most of the cost is `setExternalMemoryPressure()`, which Nitro's `HybridObject::toObject()` calls on every cache hit. Hermes made unchanged and zero amounts a no-op in [facebook/hermes#2202](https://github.com/facebook/hermes/pull/2202), but the Hermes that React Native 0.86 and 0.87 ship doesn't have it yet. `nitro-native-fix.patch` skips the call when the size didn't change. It is only an experiment to show this: with it alone, the time inside `determine()` drops from 247 ms to 2 ms.

The app also prints a few micro-benchmarks (`createSerializable` / `scheduleOnUI` on 500 values). Those show only 1–2 µs per call: the cost appears when many Skia objects are alive.
