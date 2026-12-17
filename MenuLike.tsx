import React, { useLayoutEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Canvas, RoundedRect } from '@shopify/react-native-skia';

declare const queueMicrotask: (callback: () => void) => void;

// Like a list of goal cards: each card has a small Skia progress bar.
export const CARDS = 50;
// Each card rendered 3 times while its data loaded.
const RENDERS = 3;
const WIDTH = 300;

const Bar = ({ progress }: { progress: number }) => (
  <Canvas style={{ width: WIDTH, height: 8 }}>
    <RoundedRect x={0} y={0} width={WIDTH} height={8} r={4} color="#e5e5e5" />
    <RoundedRect x={0} y={0} width={WIDTH * progress} height={8} r={4} color="#1f9d77" />
  </Canvas>
);

const Card = ({ index, version }: { index: number; version: number }) => (
  <View style={{ paddingVertical: 4 }}>
    <Text>Goal {index + 1}</Text>
    <Bar progress={((index * 7 + version * 3) % 10) / 10} />
  </View>
);

// Mounts the cards, renders them twice more, then calls onDone once the queued
// worklets (one per canvas redraw) have been sent to the UI thread.
export const MenuLike = ({ onDone }: { onDone: () => void }) => {
  const [version, setVersion] = useState(0);
  useLayoutEffect(() => {
    if (version < RENDERS - 1) {
      setVersion(version + 1);
    } else {
      queueMicrotask(onDone);
    }
  }, [version, onDone]);
  return (
    <View>
      {Array.from({ length: CARDS }, (_, index) => (
        <Card key={index} index={index} version={version} />
      ))}
    </View>
  );
};
