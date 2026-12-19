import ts from 'typescript';
import { expect, test } from 'vitest';
import { validateProject } from '../packages/document/src';
import { buildPlayerTypes } from '../packages/player/player-plugin';
import { scriptInfo } from '../packages/player/src/language/info';
import { createLanguageService, type LanguageReply } from '../packages/player/src/language/service';
import { scriptBrief } from '../apps/editor/src/script-brief';
import { samples } from './player/sample-movies';

test('the sample movies are valid projects without mistakes in their scripts', () => {
  const service = createLanguageService(ts, buildPlayerTypes());
  for (const sample of samples) {
    const project = sample.make();
    validateProject(project);
    service.request({ kind: 'project', info: scriptInfo(project, {}) });
    const { problems } = service.request({ kind: 'check' }) as Extract<LanguageReply, { kind: 'check' }>;
    expect([sample.name, problems]).toEqual([sample.name, []]);
  }
});
test('the text for AI assistants has the API and the project', () => {
  const text = scriptBrief(buildPlayerTypes(), scriptInfo(samples[0].make(), { 'Hero.ts': 'export class Hero {}' }), { name: 'Frames/Frame 1', source: 'stop();' });
  for (const part of ['class MovieClip extends', 'static tone(', 'Scene "Scene 1"', 'Named instances: hills (Hills), world (World), playButton (Play button)', 'Frame labels: title, game, win', 'World (symbol)', '### scripts/Hero.ts', 'Frames/Frame 1'])
    expect(text).toContain(part);
  expect(text).not.toMatch(/@internal|^import /m);
  // It has to fit in a chat.
  expect(text.length).toBeLessThan(100_000);
});
