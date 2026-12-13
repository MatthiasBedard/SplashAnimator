import {createCollisionQueries,type CollisionLibrary} from './movie-collision';
import { blendModes } from '../../document/src/blend-modes';
import variant from '@jitl/quickjs-singlefile-browser-release-sync';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import { createMovieStage, movieClipEvents, movieEffectDefaults } from './movie-clip';
import { createScriptTimelineRuntime } from './timeline';
import { readFrameLabels, validateFrameLabels } from '../../document/src/frame-labels';
import { isDynamicTextBinding, isDynamicTextInstanceName } from '../../document/src/dynamic-text';
import { scriptFrameFactoryStart, scriptFrameFactoryEnd } from './script-execution-host';
import type { CompiledScriptProgram } from './compile-program';

self.onmessage = async ({
  data,
}: MessageEvent<Pick<CompiledScriptProgram, 'frames' | 'config'>&{collisions:CollisionLibrary}>) => {
  self.onmessage = null;
  try {
    const module = await newQuickJSWASMModuleFromVariant(variant);
    const vm = module.newContext();
    vm.runtime.setMemoryLimit(16 * 1024 * 1024);
    vm.runtime.setMaxStackSize(512 * 1024);
    let deadline = 0,
      checks = 0;
    vm.runtime.setInterruptHandler(() => ++checks > 512 || performance.now() > deadline);
    function evaluate(code: string) {
      deadline = performance.now() + 500;
      checks = 0;
      const result = vm.evalCode(code, 'movie-clip.js');
      try {
        if (result.error) {
          const msg = vm.getProp(result.error, 'message');
          try {
            throw Error(vm.getString(msg).slice(0, 2000));
          } finally {
            msg.dispose();
          }
        }
        if (vm.typeof(result.value) === 'string') {
          const value = vm.getString(result.value);
          if (value.length > 256 * 1024) throw Error('Movie Clip response exceeded its budget.');
          return JSON.parse(value);
        }
      } finally {
        result.dispose();
      }
    }
    const frames = data.frames.map(
      (f) =>
        '[' +
        f.frame +
        ',' +
        scriptFrameFactoryStart +
        '\n' +
        f.source +
        scriptFrameFactoryEnd +
        ']',
    );
    evaluate(`const dispatch=(()=>{
      const host=(${createScriptTimelineRuntime})(${JSON.stringify(data.config)},${readFrameLabels},${validateFrameLabels});
      const movie=(${createMovieStage})(${JSON.stringify(movieClipEvents)},${JSON.stringify(blendModes.map(([name]) => name))},${JSON.stringify(movieEffectDefaults)},(${createCollisionQueries})(${JSON.stringify(data.collisions??[])}));
      const frames=new Map([${frames.join(',')}]), state={}, input=Object.freeze({});
      const cameraBindings=Object.create(null);
      const camera=Object.freeze({setTarget(variable,name){
        if(!(${isDynamicTextBinding})(variable) || (name!=='' && !(${isDynamicTextInstanceName})(name)))
          throw Error('Invalid camera target binding.');
        cameraBindings[variable]=name;
      }});
      return step=>{
        let budget=100000;
        const before=host.api.currentFrame;
        const changes=movie.step(step,()=>{
          if(step.enter)frames.get(before)?.(movie.stage,host.runtime,camera)(host.api,state,input,undefined,()=>{if(--budget<0)throw Error('Movie Clip work limit exceeded.');});
        });
        if(step.tick&&host.api.currentFrame===before)host.advance();
        return JSON.stringify({frame:host.api.currentFrame,playing:host.api.playing,changes,cameraBindings});
      };
    })();`);
    self.onmessage = ({ data }) => {
      try {
        const input = JSON.stringify(data);
        if (input.length > 512 * 1024) throw Error('Too many interactive Movie Clips.');
        self.postMessage(evaluate('dispatch(' + input + ')'));
      } catch (error) {
        self.postMessage({ error: String(error).slice(0, 2000) });
        self.close();
      }
    };
    self.postMessage({ ready: true });
  } catch (error) {
    self.postMessage({ error: String(error).slice(0, 2000) });
    self.close();
  }
};
