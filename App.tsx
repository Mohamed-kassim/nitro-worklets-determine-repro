import React, { useCallback, useEffect, useRef, useState } from 'react';
import { SafeAreaView, ScrollView, Text } from 'react-native';
import { Skia } from '@shopify/react-native-skia';
import { createSerializable, runOnUISync, scheduleOnUI } from 'react-native-worklets';
import { NitroModules } from 'react-native-nitro-modules';
import { CARDS, MenuLike } from './MenuLike';

declare const performance: { now(): number };
declare const queueMicrotask: (callback: () => void) => void;

const COUNT = 500;
const ROUNDS = 7;

// A plain class instance: not plain JSON, so worklets asks every custom serializer
// about it. Neither Nitro nor Skia owns it.
class Point {
  constructor(public x: number, public y: number) {}
}

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

// Fresh objects every round: worklets caches what it already serialized.
const time = (make: (i: number) => object, send: (value: object) => void) => {
  const runs: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const values = Array.from({ length: COUNT }, (_, i) => make(i));
    const start = performance.now();
    for (const value of values) {
      send(value);
    }
    runs.push(performance.now() - start);
  }
  // The first round warms up; report the median of the others.
  return median(runs.slice(1));
};

// What a Skia canvas does on every redraw: schedule a worklet that captures a new
// Skia object. Worklets serializes the queued worklets in one microtask, so stop
// the clock in a microtask queued after that one.
const timeScheduleOnUI = async () => {
  const runs: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const paths = Array.from({ length: COUNT }, () => Skia.Path.Make());
    const start = performance.now();
    for (const path of paths) {
      scheduleOnUI(() => {
        'worklet';
        void path;
      });
    }
    await new Promise<void>(resolve => queueMicrotask(resolve));
    runs.push(performance.now() - start);
  }
  return median(runs.slice(1));
};

const runBenchmark = async () => {
  const registry = (
    globalThis as unknown as { __customSerializationRegistry: { name: string }[] }
  ).__customSerializationRegistry.map(entry => entry.name);
  const serialize = (value: object) => {
    createSerializable(value);
  };
  const path = Skia.Path.Make() as unknown as Record<string, unknown>;
  // A real HybridObject must still reach the UI runtime through Nitro's pack()/unpack().
  const proxy = NitroModules;
  const uiResult = runOnUISync(() => {
    'worklet';
    return `${proxy.name} ${proxy.version}`;
  });
  const lines = [
    `HybridObject on the UI runtime: ${uiResult} (JS: ${proxy.name} ${proxy.version})`,
    `serializers, in order: ${JSON.stringify(registry)}`,
    `Skia path has dispose: ${typeof path.dispose}, equals: ${typeof path.equals}`,
    `${COUNT} class instances, createSerializable: ${time(i => new Point(i, i), serialize).toFixed(1)} ms`,
    `${COUNT} Skia paths, createSerializable: ${time(() => Skia.Path.Make(), serialize).toFixed(1)} ms`,
    `${COUNT} Skia paths, scheduleOnUI (until the queue is flushed): ${(await timeScheduleOnUI()).toFixed(1)} ms`,
  ];
  // Real apps keep a much bigger JS heap, and every unbox() allocates. Run again
  // with about 60 MB of objects kept alive.
  const ballast = Array.from({ length: 600_000 }, (_, i) => ({ i, s: `item ${i}` }));
  lines.push(
    `with a big heap (${ballast.length} live objects):`,
    `${COUNT} class instances, createSerializable: ${time(i => new Point(i, i), serialize).toFixed(1)} ms`,
    `${COUNT} Skia paths, createSerializable: ${time(() => Skia.Path.Make(), serialize).toFixed(1)} ms`,
  );
  lines.forEach(line => console.log(`REPRO ${line}`));
  return lines;
};

type Registry = { name: string; determine: (value: object) => boolean }[];

const MENU_ROUNDS = 9;

export default function App() {
  const [lines, setLines] = useState<string[]>(['running…']);
  const [open, setOpen] = useState(false);
  const opened = useRef<{ start: number; resolve: (ms: number) => void } | null>(null);

  const onDone = useCallback(() => {
    const current = opened.current;
    if (current) {
      current.resolve(performance.now() - current.start);
    }
  }, []);

  useEffect(() => {
    const wait = (ms: number) => new Promise<void>(resolve => setTimeout(() => resolve(), ms));
    const openMenu = () =>
      new Promise<number>(resolve => {
        opened.current = { start: performance.now(), resolve };
        setOpen(true);
      });

    const run = async () => {
      await wait(2000);
      const micro = await runBenchmark();
      setLines(micro);

      // Count Nitro's determine() calls and Hermes GCs for every open.
      const registry = (globalThis as unknown as { __customSerializationRegistry: Registry })
        .__customSerializationRegistry;
      const nitro = registry[0];
      const original = nitro.determine;
      let calls = 0;
      let determineMs = 0;
      nitro.determine = value => {
        calls++;
        const start = performance.now();
        const result = original(value);
        determineMs += performance.now() - start;
        return result;
      };
      const gcStats = () => {
        const stats = (
          globalThis as unknown as {
            HermesInternal?: { getInstrumentedStats?: () => Record<string, number> };
          }
        ).HermesInternal?.getInstrumentedStats?.();
        return { count: stats?.js_numGCs ?? NaN, time: (stats?.js_gcTime ?? NaN) * 1000 };
      };

      const statKeys = Object.keys(
        (globalThis as unknown as { HermesInternal?: { getInstrumentedStats?: () => object } })
          .HermesInternal?.getInstrumentedStats?.() ?? {},
      ).filter(key => /gc/i.test(key));
      console.log(`REPRO hermes gc stats: ${statKeys.join(', ')}`);
      const perOpen: string[] = [];
      const gcCounts: number[] = [];
      const gcTimes: number[] = [];
      const determineTimes: number[] = [];
      for (let round = 0; round < MENU_ROUNDS; round++) {
        calls = 0;
        determineMs = 0;
        const gcBefore = gcStats();
        await openMenu();
        // Skia sends some redraws after the first frame, so count over a fixed window.
        await wait(1500);
        const gcAfter = gcStats();
        gcCounts.push(gcAfter.count - gcBefore.count);
        gcTimes.push(gcAfter.time - gcBefore.time);
        determineTimes.push(determineMs);
        perOpen.push(
          `${calls} determine (${determineMs.toFixed(0)} ms inside), ${gcCounts[round]} GCs (${gcTimes[round].toFixed(0)} ms)`,
        );
        setOpen(false);
        await wait(500);
      }
      nitro.determine = original;
      const menu = [
        `menu-like open: ${CARDS} cards with a Skia bar, 3 renders each`,
        `per open, median of ${MENU_ROUNDS - 1}: ${median(determineTimes.slice(1)).toFixed(0)} ms inside Nitro determine(), ${median(gcCounts.slice(1))} GCs, ${median(gcTimes.slice(1)).toFixed(0)} ms of GC`,
        ...perOpen.map((line, i) => `open ${i + 1}: ${line}`),
      ];
      menu.forEach(line => console.log(`REPRO ${line}`));
      setLines([...micro, ...menu]);
    };
    run();
  }, []);

  return (
    <SafeAreaView style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 64 }}>
        {lines.map(line => (
          <Text key={line} style={{ fontSize: 14, marginBottom: 8 }}>
            {line}
          </Text>
        ))}
        {open && <MenuLike onDone={onDone} />}
      </ScrollView>
    </SafeAreaView>
  );
}
