# Plugins

Plugins add to Splash Animator, much as extensions and JSFL commands did for Flash:

- **Commands** in the Commands menu, which can change the open document as one Undo step.
- **Exporters** in the Export window, for formats the editor doesn't have.
- **Panels** in the Window menu, small pages that stay open next to your work.
- **Script libraries**: TypeScript files a plugin adds to a project's scripts folder, for game code.

Plugins run in a sandbox. A plugin's code sees nothing of the editor, your files, your browser's storage or the network. It can read the open document and ask the editor for a few things; anything more it has to ask for in its plugin.json, and you allow it when you enable the plugin.

Plugins are not available on Android.

## Using plugins

### Installing

**Desktop app.** Each plugin is a folder with a `plugin.json` in it, inside the plugin folder. The plugin folder is `plugins` beside the app (create it if needed). To use another folder, for example because the app's folder is read-only, open **File > Preferences > Plugins** and choose one; **Use default** goes back. Open **Window > Plugins…** to see the plugins; **Scan again** looks for new ones.

**Browser.** Open **Window > Plugins…**, choose **Install from folder…** and pick the plugin's folder, the one with `plugin.json` in it. The plugin is kept in this browser, with its files; **Remove** deletes it. To update a plugin, install the new version over it.

### Enabling, and what a plugin may do

New plugins start disabled. Before you tick **Enable**, the Plugins window shows what the plugin can do:

- **Can**: every plugin can read the open document. A plugin may also ask to *change the open document* and to *add and change files in the project's scripts folder*.
- **Network**: the only sites its code and its panels may connect to. Most plugins need none.

The choice is kept for each plugin folder (or for the browser). When a new version of a plugin asks for more than you allowed, it is turned off until you enable it again.

Only enable plugins you trust: a plugin you allow to change the document can change all of it. Undo takes back each change, and each one is named after the plugin in the history.

### Running plugins

- **Commands** appear in the **Commands** menu. While one runs, the status bar shows it with a **Stop** button.
- **Exporters** appear under **Plugins** in the Export window's format list, with their own settings. **Cancel export** stops them.
- **Panels** are listed in the **Window** menu. Choose one again to close it.
- **Script libraries**: **Add to project** in the Plugins window copies the library's files into the scripts folder of the open project (save the project to a folder first). If a file is already there and differs, you choose to replace it or keep yours.
- **Commands > Run command file…** runs a script file once, like a command: it can change the document, has no network access and stops when it finishes. Only run files you trust.

**Stop** in the Plugins window ends a running plugin; it starts again the next time you use it. **Reload** reads it again from its folder after you change it. **Output** shows what it printed and its errors.

## Writing a plugin

A plugin is a folder:

```
my-plugin/
  plugin.json    what the plugin is, may do and adds
  main.js        its code (any name; plugin.json says which)
  panel.html     a panel, if it has one
  library/*.ts   script library files, if it has any
```

The examples in [`packages/plugin-api/examples`](../packages/plugin-api/examples) are complete plugins to start from. Install one as described above to try it.

| Example | Shows |
| --- | --- |
| `layout-tools` | Commands that change the document: arrange the selection in a grid, center it on the stage, add a border layer. Forms and storage. |
| `sprite-sheet` | An exporter: renders frames and packs them into one image with a JSON atlas, using `OffscreenCanvas`. |
| `document-stats` | A panel and the code behind it, talking both ways; listening to document and selection changes. |
| `game-kit` | A script library: `StateMachine`, `Cooldown` and `Typewriter` for game scripts. No code of its own. |

### plugin.json

```json
{
  "id": "example.layout-tools",
  "name": "Layout Tools",
  "version": "1.0.0",
  "apiVersion": 1,
  "description": "Arrange the selected shapes in a grid.",
  "author": "Your name",
  "homepage": "https://example.com/layout-tools",
  "main": "main.js",
  "permissions": ["document.write"],
  "network": [],
  "contributes": {
    "commands": [{ "id": "arrange-grid", "title": "Arrange in grid…", "description": "Lay out the selected shapes in rows." }],
    "exporters": [],
    "panels": [],
    "scriptLibraries": []
  }
}
```

| Field | |
| --- | --- |
| `id` | Lowercase names joined by dots, such as `yourname.layout-tools`. Each name starts with a letter and may have digits and dashes. Two plugins with one id are both left out. |
| `name`, `version` | Shown in the Plugins window. |
| `apiVersion` | `1`. |
| `description`, `author`, `homepage` | Optional. `homepage` is an `https` address. |
| `main` | The plugin's code, a `.js` file of the package. Needed when the plugin has commands or exporters. |
| `permissions` | `document.write` (change the open document) and `scripts.write` (add and change files in the project's scripts folder). |
| `network` | Up to 8 origins the plugin may connect to, such as `https://api.example.com` or `wss://live.example.com:8443`. `http` and `ws` only for `localhost` and `127.0.0.1`. |
| `contributes.commands` | `{ id, title, description? }`. The title is the menu item. |
| `contributes.exporters` | `{ id, title, description?, options }`. `options` are form fields (below), shown in the Export window. |
| `contributes.panels` | `{ id, title, html, width?, height? }`. `html` is a file of the package; sizes are 160 to 1600 pixels. |
| `contributes.scriptLibraries` | `{ id, title, description?, files: [{ from, to }] }`. `from` is a `.ts` file of the package, `to` its place below the scripts folder, such as `kit/Input.ts`. |

Command, exporter, panel, library and field ids are short lowercase names such as `arrange-grid`. Unknown fields are an error, so a typo doesn't go unnoticed: the Plugins window lists problems under **Problems**.

### The code

`main` runs in a worker of its own when the plugin is first used. It has one global, `splash`, and no access to the page, the DOM or the editor's storage. Register every command and exporter of plugin.json when the code starts:

```js
splash.commands.register('arrange-grid', async () => {
  const project = await splash.document.get();
  // ...change project...
  await splash.document.update(project, 'Arrange in grid');
});
```

Everything that reaches the editor returns a promise. Throw an `Error` to stop a command and show its message to the user. `console.log` and the other console methods print to the plugin's **Output**, with uncaught errors.

Types for every call are in [`packages/plugin-api/splash-plugin.d.ts`](../packages/plugin-api/splash-plugin.d.ts). Copy it next to your code and start the code with

```js
// @ts-check
/// <reference path="splash-plugin.d.ts" />
```

for checking and completion in editors such as VS Code, or write TypeScript and compile it to one `.js` file.

#### The document

`splash.document.get()` gives the whole document as the editor saves it: the stage size, `layers` (top first), each with `keys` (keyframes, from frame 0), each with `shapes`, plus `symbols` and `assets`. Frames count from 0 in the API, while the timeline shows them from 1.

To change the document, change what `get()` gave and pass it to `splash.document.update(project, label)`. It becomes one Undo step named after your plugin and the label. `splash.document.edit(label, change)` does both:

```js
await splash.document.edit('Center on stage', project => {
  for (const shape of project.layers[0].keys[0].shapes) shape.x = (project.width - shape.width) / 2;
});
```

The editor checks the document and refuses one it cannot open, with the reason. It also refuses a change when the document changed since your `get()` (read it again), while a symbol is being edited, and while the editor is busy, for example exporting. A change needs the `document.write` permission.

Shapes have many more fields than the common ones (gradients, filters, text runs, bones...). Keep fields you don't know. New parts need every required field and new ids: `splash.create` makes them.

```js
const box = splash.create.rectangle({ x: 20, y: 20, width: 200, height: 100, fill: '#ff8800', cornerRadius: 8 });
const line = splash.create.line({ x1: 0, y1: 0, x2: 100, y2: 50, stroke: '#000000', strokeWidth: 2 });
const hero = splash.create.instance(project.symbols[0], { x: 100, y: 100, instanceName: 'hero' });
project.layers.unshift(splash.create.layer('New layer', [box, line, hero]));
```

`splash.util.keyAt(layer, frame)` gives the keyframe a layer shows at a frame. On a Merge Drawing layer (`drawingMode: 'merge'`), touching paint is joined by the editor's own tools; a plugin should change paint there only if it knows what it does.

#### Selection, rendering and the movie

- `splash.selection.get()` gives `{ layerId, frame, shapeIds }`; `splash.selection.set({ layerId?, frame?, shapeIds? })` changes them. Shapes must be on that layer at that frame; a shape in a group selects its group.
- `splash.document.info()` gives the name, stage size, frame rate, length, current frame and layer, without the artwork.
- `splash.render.frame({ frame?, scale?, transparent? })` gives a PNG of a frame as bytes.
- `splash.export.player({ format?: 'html' | 'web-folder', scaleMode? })` publishes the movie with the Splash player and the Export window's settings, and gives its files.

#### Forms

`splash.ui.form({ title, description?, submitLabel?, fields })` asks the user for settings and gives the values by field id, or `null` when they cancel. Fields:

| `type` | Also |
| --- | --- |
| `text` | `default`, `maxLength`, `placeholder` |
| `textarea` | `default`, `maxLength` |
| `number` | `default`, `min`, `max`, `step` |
| `checkbox` | `default` |
| `select` | `options: [{ value, label }]`, `default` |
| `color` | `default` (`#rrggbb`) |

Each field has an `id`, a `label` and an optional `hint`. Exporter options use the same fields. `splash.ui.notify(message, { error? })` shows a message in the status bar.

#### Exporters

An exporter gets the values of its options and the frame range chosen in the Export window (from 0), and returns files:

```js
splash.exporters.register('frames-list', async ({ options, range }) => {
  const info = await splash.document.info();
  const lines = [];
  for (let frame = range.start; frame <= range.end; frame++) lines.push(`Frame ${frame + 1}`);
  return { files: [{ path: `${info.name}.txt`, data: lines.join('\n') }] };
});
```

`data` is text, a `Uint8Array` or an `ArrayBuffer`. One file is saved as it is when it is an image, sound, video, text, data or ZIP file (`png`, `jpg`, `webp`, `gif`, `svg`, `json`, `txt`, `csv`, `xml`, `html`, `css`, `md`, `wav`, `ogg`, `mp3`, `webm`, `mp4`, `atlas`, `fnt`, `zip`...); other files, and several files, are saved as a ZIP. Paths are plain names separated by `/`. Exporters run while the editor is busy, so they cannot change the document.

Plugins run in a worker, so `OffscreenCanvas`, `createImageBitmap`, `CompressionStream` and WebAssembly are there to make images and files.

#### Panels

A panel is an HTML file shown in a window of its own, in a sealed frame. Its text and controls follow the editor's theme, and these colors are there to use: `--splash-text`, `--splash-background`, `--splash-surface`, `--splash-line`, `--splash-accent`, `--splash-accent-text`, `--splash-brand`, `--splash-on-brand`, and the font `--splash-font`.

A panel can't use the plugin API itself: it talks to the plugin's code. In the panel, `splashPanel.post(data)` sends to the code, and `splashPanel.onMessage(handler)` hears what the code sends. In the code:

```js
splash.on('panelmessage', async ({ panel, data }) => {
  if (data.type === 'ready') await splash.ui.postMessage(panel, await splash.document.info());
});
splash.on('panelclose', ({ panel }) => { /* stop listening for changes */ });
```

The panel's page loads after it opens, so let the panel send a first message when it is ready, and answer that. `splash.ui.openPanel(id)` opens a panel from the code. Panels may have inline scripts and styles and use images and fonts from `data:` and `blob:` addresses, and from the plugin's network origins. They cannot load other pages or open windows.

#### Events

`splash.on(event, handler)` and `splash.off(event, handler)`:

| Event | Data |
| --- | --- |
| `documentchange` | `{ revision }`: the document changed. Sent once edits rest for a moment. |
| `selectionchange` | `{ layerId, frame, shapeIds }`. Also sent for each frame while the movie plays. |
| `panelmessage` | `{ panel, data }`: a panel of the plugin sent `data`. |
| `panelclose` | `{ panel }` |

Listening keeps the plugin running, so listen while a panel is open rather than all the time.

#### Script libraries

A script library copies TypeScript files into a project's scripts folder, where every script can use what they export by name, as with the project's own class files. The files use the Splash player API like any project script. A library needs no code; `splash.scripts.list()`, `read(path)` and `write(path, text)` (with the `scripts.write` permission) let code work with the scripts folder too.

#### Storage and the network

`splash.storage.get(key)`, `set(key, value)`, `delete(key)` and `keys()` keep JSON values for the plugin, 1 MiB in all, between sessions. Each plugin has its own.

`fetch`, `WebSocket` and `EventSource` reach only the origins in `network`, and only after the user allowed them by enabling the plugin.

#### Debugging

- Open **Output** in the Plugins window: it shows what the plugin printed, why it stopped, and each error with the file and line it came from. The user sees only the error's message.
- **Reload** reads the plugin again after you change its files. In the browser, install the new version from its folder.
- Problems with plugin.json are listed under **Problems** in the Plugins window, with the field.
- Your browser's developer tools show the plugin's worker too, as a worker named after the plugin.

### Limits

| | |
| --- | --- |
| plugin.json | 16 KiB |
| Code (`main`) | 4 MiB |
| Each panel or library file | 1 MiB |
| A package | 16 MiB |
| Storage | 1 MiB for each plugin |
| An export | 512 MiB, 4096 files |
| Contributions | 64 commands, 16 exporters, 8 panels, 8 libraries of up to 64 files |

## How the sandbox works

- A plugin's code runs in a web worker inside a frame with the `sandbox` attribute and no `allow-same-origin`: the frame has no origin, so it cannot reach the editor's page, its storage, its cookies or its desktop functions. It talks to the editor only through one message port, and the editor checks every call, its arguments and the plugin's permissions before doing anything.
- The frame's content security policy allows code only from itself and closes the network (`connect-src`) except for the plugin's declared origins. Origins below `localhost` (the desktop app's own addresses) can never be declared.
- Panels are a sealed page inside a second sealed page. The outer page's policy lets no frame load an address, so a panel cannot navigate away to send data out.
- In the desktop app the sandbox pages come from the app's own `splash-plugin` address, which serves them only to the main window, with the same policy as a header.
- Plugin files are read from the plugin folder when a plugin is first used, without following links, and checked against plugin.json. In the browser they are kept in the browser's IndexedDB.
- Stopping a plugin removes its frame, which ends its worker at once, even in an endless loop. The editor stays usable while a plugin works.
- What a sandbox cannot stop: a plugin you allow to change the document can change all of it, and a panel could use WebRTC, which content security policy does not cover, to reach the network. Enable plugins you trust.

## Working with an AI assistant

Give the assistant `splash-plugin.d.ts`, this guide and an example close to what you want, and say what the plugin should do. Ask it for the plugin.json and the code, then install the folder, enable the plugin and read **Output** when something goes wrong. For game scripts, use **Copy for AI** in the Script Editor instead.
