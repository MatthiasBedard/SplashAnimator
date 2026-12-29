/** Ready-made code, as in Flash's Code Snippets panel. `${1:name}` is a field to fill in. */
export interface CodeSnippet {
  group: 'Timeline' | 'Mouse and touch' | 'Keyboard and gamepad' | 'Animation' | 'Objects' | 'Games' | 'Sound and data';
  title: string;
  code: string;
}
export const codeSnippets: readonly CodeSnippet[] = [
  { group: 'Timeline', title: 'Stop at this frame', code: 'stop();' },
  { group: 'Timeline', title: 'Click to go to a frame and play', code: `\${1:playButton}.on('click', () => {
  gotoAndPlay(\${2:2});
});` },
  { group: 'Timeline', title: 'Click to go to a frame and stop', code: `\${1:nextButton}.on('click', () => {
  gotoAndStop(\${2:2});
});` },
  { group: 'Timeline', title: 'Click to go to a scene', code: `\${1:startButton}.on('click', () => {
  root.gotoAndPlay(1, '\${2:Scene 2}');
});` },
  { group: 'Timeline', title: 'Do something on every frame', code: `on('enterFrame', () => {
  \${0:// Runs once for every frame.}
});` },
  { group: 'Timeline', title: 'Wait, then go on', code: `stop();
await delay(\${1:1000});
play();` },

  { group: 'Mouse and touch', title: 'Click an object', code: `\${1:playButton}.on('click', (event) => {
  \${0:trace('Clicked at', event.stageX, event.stageY);}
});` },
  { group: 'Mouse and touch', title: 'Change on mouse over', code: `\${1:box}.on('rollOver', () => { \${1:box}.alpha = 0.6; });
\${1:box}.on('rollOut', () => { \${1:box}.alpha = 1; });` },
  { group: 'Mouse and touch', title: 'Drag and drop', code: `\${1:box}.on('mouseDown', () => \${1:box}.startDrag());
stage.on('mouseUp', () => \${1:box}.stopDrag());` },
  { group: 'Mouse and touch', title: 'Follow the mouse', code: `stage.on('update', () => {
  \${1:hero}.x += (stage.mouseX - \${1:hero}.x) * 0.15;
  \${1:hero}.y += (stage.mouseY - \${1:hero}.y) * 0.15;
});` },
  { group: 'Mouse and touch', title: 'Custom mouse cursor', code: `Mouse.hide();
\${1:cursor}.mouseEnabled = false;
stage.on('update', () => {
  \${1:cursor}.x = stage.mouseX;
  \${1:cursor}.y = stage.mouseY;
});` },
  { group: 'Mouse and touch', title: 'Click to open a web page', code: `\${1:linkButton}.on('click', () => {
  navigateToURL('\${2:https://example.com}');
});` },

  { group: 'Keyboard and gamepad', title: 'Move with the arrow keys', code: `const \${2:speed} = \${3:300}; // Pixels per second.
stage.on('update', (event) => {
  if (Keyboard.isDown('ArrowLeft')) \${1:hero}.x -= \${2:speed} * event.delta;
  if (Keyboard.isDown('ArrowRight')) \${1:hero}.x += \${2:speed} * event.delta;
  if (Keyboard.isDown('ArrowUp')) \${1:hero}.y -= \${2:speed} * event.delta;
  if (Keyboard.isDown('ArrowDown')) \${1:hero}.y += \${2:speed} * event.delta;
});` },
  { group: 'Keyboard and gamepad', title: 'Move with keys, gamepad or touch', code: `// Arrow keys, WASD, the left stick and the D-pad all work.
const \${2:speed} = \${3:300}; // Pixels per second.
stage.on('update', (event) => {
  \${1:hero}.x += Input.axis('left', 'right') * \${2:speed} * event.delta;
  \${1:hero}.y += Input.axis('up', 'down') * \${2:speed} * event.delta;
});` },
  { group: 'Keyboard and gamepad', title: 'When a key is pressed', code: `stage.on('keyDown', (event) => {
  if (event.key === '\${1: }') {
    \${0:trace('Space was pressed.');}
  }
});` },
  { group: 'Keyboard and gamepad', title: 'Name your own controls', code: `Input.map({ \${1:jump}: ['Space', 'KeyW', 'pad:a', 'mouse'] });
stage.on('update', () => {
  if (Input.pressed('\${1:jump}')) \${0:trace('Jump!');}
});` },
  { group: 'Keyboard and gamepad', title: 'Show touch controls on phones', code: `addTouchControls({ jump: '\${1:Jump}' });` },

  { group: 'Animation', title: 'Bend an armature to the mouse', code: `const arm = getArmature('\${1:Armature}');
stage.on('mouseMove', () => {
  arm.reach('\${2:Bone_2}', { x: mouseX, y: mouseY });
});` },
  { group: 'Animation', title: 'Tween to a position', code: `Tween.to(\${1:box}, { x: \${2:400}, y: \${3:200} }, \${4:600}, { ease: Ease.\${5:cubic}.out });` },
  { group: 'Animation', title: 'Fade in', code: `\${1:box}.alpha = 0;
Tween.to(\${1:box}, { alpha: 1 }, \${2:500});` },
  { group: 'Animation', title: 'Fade out and remove', code: `await Tween.to(\${1:box}, { alpha: 0 }, \${2:500});
\${1:box}.remove();` },
  { group: 'Animation', title: 'Rotate continuously', code: `stage.on('update', (event) => {
  \${1:box}.rotation += \${2:90} * event.delta;
});` },

  { group: 'Objects', title: 'Add a symbol from the library', code: `const \${1:enemy} = library.create('\${2:Enemy}');
\${1:enemy}.x = \${3:100};
\${1:enemy}.y = \${4:100};
addChild(\${1:enemy});` },
  { group: 'Objects', title: 'Draw a shape', code: `const \${1:dot} = new Shape();
\${1:dot}.graphics.beginFill(\${2:0x4a90d9});
\${1:dot}.graphics.drawCircle(0, 0, \${3:20});
\${1:dot}.graphics.endFill();
addChild(\${1:dot});` },
  { group: 'Objects', title: 'Add text', code: `const \${1:label} = new TextField('\${2:Hello}', { size: \${3:32}, color: \${4:0x222222} });
\${1:label}.x = 20;
\${1:label}.y = 20;
addChild(\${1:label});` },
  { group: 'Objects', title: 'Symbol class (for a .ts file)', code: `/** Choose this class in the symbol's properties in the Library. */
export class \${1:Hero} extends MovieClip {
  speed = \${2:200};

  constructor() {
    super();
    this.on('update', (event) => this.update(event.delta));
  }
  update(seconds: number) {
    \${0:this.x += this.speed * seconds;}
  }
}` },

  { group: 'Games', title: 'Check if two objects touch', code: `stage.on('update', () => {
  if (\${1:hero}.hitTestObject(\${2:coin})) {
    \${0:trace('Touching!');}
  }
});` },
  { group: 'Games', title: 'Score that is shown in a text field', code: `let score = 0;
function addScore(points: number) {
  score += points;
  \${1:scoreText}.text = String(score);
}
addScore(0);` },
  { group: 'Games', title: 'Spawn something every second', code: `const \${1:spawner} = setInterval(() => {
  const \${2:enemy} = library.create('\${3:Enemy}');
  \${2:enemy}.x = random.range(0, stage.stageWidth);
  addChild(\${2:enemy});
}, \${4:1000});` },
  { group: 'Games', title: 'Platform game movement', code: `const physics = new Physics({ gravity: 1800 });
const body = physics.add(\${1:hero});
physics.addStatic(\${2:ground});
stage.on('update', () => {
  body.vx = Input.axis('left', 'right') * 320;
  if (Input.pressed('jump') && body.onGround) body.vy = -760;
});` },
  { group: 'Games', title: 'Camera that follows the hero', code: `const camera = new Camera(\${1:world});
camera.follow(\${2:hero}, { smoothing: \${3:0.15} });` },
  { group: 'Games', title: 'Burst of particles', code: `const \${1:sparks} = new ParticleEmitter({ speed: [60, 260], life: [0.3, 0.8], colors: [\${2:0xffd257}], gravityY: 500 });
addChild(\${1:sparks});
\${1:sparks}.x = \${3:200};
\${1:sparks}.y = \${4:200};
\${1:sparks}.burst(\${5:40});` },
  { group: 'Games', title: 'Pause the game', code: `stage.on('update', () => {
  if (Input.pressed('pause')) stage.timeScale = stage.timeScale ? 0 : 1;
});` },

  { group: 'Sound and data', title: 'Play a sound from the library', code: `new Sound('\${1:pop}').play();` },
  { group: 'Sound and data', title: 'Loop music', code: `new Sound('\${1:music}').play({ loop: true, volume: \${2:0.6} });` },
  { group: 'Sound and data', title: 'Save and load the high score', code: `const save = SharedObject.getLocal('\${1:my-game}');
save.data.best = Math.max(save.data.best ?? 0, \${2:score});
save.flush();
trace('Best score:', save.data.best);` },
];
/** The code with its fields filled with their examples. */
export function snippetText(code: string): string {
  return code.replace(/\$\{\d+:([^}]*)\}/g, '$1');
}
