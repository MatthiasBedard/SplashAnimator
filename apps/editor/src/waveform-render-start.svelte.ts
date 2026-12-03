// Let an overlapping mix finish during a pan. A full viewport jump can skip it.
export function waveformRenderStart(visibleStart: () => number, columns: () => number, loading: () => boolean) {
  let start = $state<number>();
  $effect(() => {
    const first = visibleStart();
    if (start === undefined || !loading() || Math.abs(first - start) >= columns()) start = first;
  });
  return () => start ?? visibleStart();
}

// A pan can reverse before the mix finishes. Keep whichever render covers more of the current view.
export function preferWaveformRange(visibleStart: number, incomingStart: number, paintedStart?: number) {
  return paintedStart === undefined || Math.abs(incomingStart - visibleStart) <= Math.abs(paintedStart - visibleStart);
}
