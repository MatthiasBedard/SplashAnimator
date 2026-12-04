import { expect, it } from 'vitest';
import { publishedFrameTransport, createFrameStopCursor } from '../packages/export-web/src/frame-stops';

it('compiles complete transport statements in order, including comments and automatic semicolons', () => {
  expect(publishedFrameTransport('// Code goes here.\ntimeline.stop();')).toBe('stop');
  expect(publishedFrameTransport('timeline.stop(); /* override */ timeline.play();')).toBe('play');
  expect(publishedFrameTransport('timeline.play()\ntimeline /* newline */ .stop( );')).toBe('stop');
  for (const other of ['// timeline.stop();', '"timeline.stop();"', 'if (false) timeline.stop();',
    'function unused() { timeline.stop(); }', 'timeline.stop(); other();', 'timeline.stop() timeline.play()']) {
    expect(publishedFrameTransport(other)).toBeUndefined();
  }
});

it('stops on first entry, crossed frames and the next loop, without firing twice on resume', () => {
  const stops = createFrameStopCursor([0, 6], 10);
  expect(stops.visit(0)).toBe(0);
  expect(stops.visit(0)).toBeUndefined();
  expect(stops.visit(38)).toBe(6);
  expect(stops.visit(6)).toBeUndefined();
  expect(stops.visit(11)).toBe(10);
  stops.reset();
  expect(stops.visit(0)).toBe(0);
});
