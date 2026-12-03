import {expect,type Locator,type Page} from '@playwright/test';

export async function expectAudioImportComplete(page: Page, message = 'Audio asset imported.') {
 await expect(page.getByRole('dialog', { name: 'Import audio', exact: true })).toHaveCount(0);
 await expect(page.locator('.statusbar .status-message').first()).toContainText(message);
}

/** Exercise Stage audio drops at the current scene frame, including discard and retry. */
export async function dropAudioOnStage(page: Page, bytes: Uint8Array, name: string, frame: number, layer: string) {
 const stage = page.getByLabel('Drawing stage', { exact: true });
 const dialog = page.getByRole('dialog', { name: 'Import audio', exact: true });
 const read = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
 const before = await read();
 const drop = (names: string[]) => stage.evaluate((element, { bytes, names }) => {
  const dataTransfer = new DataTransfer(), box = element.getBoundingClientRect();
  for (const name of names) dataTransfer.items.add(new File([Uint8Array.from(bytes)], name, { type: 'audio/wav' }));
  element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer,
   clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 }));
 }, { bytes: [...bytes], names });
 await drop([name, 'picture.png']);
 await expect(page.getByRole('alert')).toContainText(/Drop (?:one|only) WAV/);
 await expect(dialog).not.toBeVisible();
 expect(await read()).toBe(before);
 const confirm = async () => {
  await drop([name]);
  await expect(dialog.getByText(`Selected: ${name}`, { exact: true })).toBeVisible();
  await expect(dialog.getByLabel(`Place on timeline at frame ${frame}`, { exact: true })).toBeChecked();
  await expect(dialog.getByText(`Timeline layer: ${layer}. The clip will follow this layer during frame edits.`, { exact: true })).toBeVisible();
 };
 await confirm();
 await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
 await expect(stage).toBeFocused();
 expect(await read()).toBe(before);
 await confirm();
}

export async function importAudioIntoLibraryFolder(page: Page, bytes: Uint8Array) {
 const folder = page.getByRole('button', { name: 'Open library folder Percussion', exact: true });
 await folder.evaluate((element, samples) => {
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(new File([Uint8Array.from(samples)], 'folder.wav', { type: 'audio/wav' }));
  element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
 }, [...bytes]);
 const dialog = page.getByRole('dialog', { name: 'Import audio', exact: true });
 await expect(dialog.getByText('Library folder: Sounds / Percussion', { exact: true })).toBeVisible({ timeout: 3000 });
 await expect(dialog.getByRole('checkbox', { name: /Place on timeline/ })).toHaveCount(0);
 const importButton = dialog.getByRole('button', { name: 'Import audio asset', exact: true });
 await expect(importButton).toBeFocused();
 await importButton.press('Enter');
 await expectAudioImportComplete(page);
 await expect(folder).toBeFocused();
}

export async function dropLibraryAudioBatch(target: Locator, first: Uint8Array, second: Uint8Array, mixed = false) {
 await target.evaluate((element, { first, second, mixed }) => {
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(new File([Uint8Array.from(first)], 'drop-first.wav', { type: 'audio/wav' }));
  dataTransfer.items.add(new File([Uint8Array.from(second)], mixed ? 'picture.png' : 'drop-second.wav',
   { type: mixed ? 'image/png' : 'audio/wav' }));
  element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
 }, { first: [...first], second: [...second], mixed });
}

/** Drop on the Stage center, or on a specific cell in the timeline's second row. */
export async function dropAudioBatch(target: Locator, first: Uint8Array, second: Uint8Array, frame?: number) {
 await target.evaluate((element, { first, second, frame }) => {
  const dataTransfer = new DataTransfer(), box = element.getBoundingClientRect();
  dataTransfer.items.add(new File([Uint8Array.from(first)], 'drop-first.wav', { type: 'audio/wav' }));
  dataTransfer.items.add(new File([Uint8Array.from(second)], 'drop-second.wav', { type: 'audio/wav' }));
  element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer,
   clientX: box.x + (frame === undefined ? box.width / 2 : frame * 18 + 9),
   clientY: box.y + (frame === undefined ? box.height / 2 : 37) }));
 }, { first: [...first], second: [...second], frame });
}

export async function openLibraryAudioBatch(page: Page) {
 const fileMenu = page.getByRole('button', { name: 'File', exact: true });
 await fileMenu.click();
 await page.getByRole('button', { name: 'Import audio to Library…', exact: true }).press('Enter');
 const dialog = page.getByRole('dialog', { name: 'Import audio', exact: true });
 const input = dialog.getByLabel('Audio file');
 await expect(input).toBeFocused();
 await expect(input).toHaveJSProperty('multiple', true, { timeout: 3000 });
 const setFiles = (first: Uint8Array, second: Uint8Array) => input.setInputFiles([
  { name: 'first.wav', mimeType: 'audio/wav', buffer: Buffer.from(first) },
  { name: 'second.wav', mimeType: 'audio/wav', buffer: Buffer.from(second) },
 ]);
 const submit = dialog.getByRole('button', { name: 'Import audio assets', exact: true });
 async function importFiles(first: Uint8Array, second: Uint8Array) {
  await setFiles(first, second);
  await submit.press('Enter');
 }
 return { dialog, importFiles };
}

/** Exercise file drops through the editor's DOM drop handlers, retaining the import confirmation. */
export async function dropFlacOnTimeline(page:Page,bytes:Uint8Array,name:string,frame:number){
 const dialog=page.getByRole('dialog',{name:'Import audio',exact:true});
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
 const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
 const library = page.getByRole('group',{name:'Library browser',exact:true});
 await expect(library).toBeVisible();
 await library.evaluate((element,{bytes,name})=>{
  const dataTransfer=new DataTransfer();dataTransfer.items.add(new File([Uint8Array.from(bytes)],name,{type:'audio/flac'}));
  element.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
 },{bytes:[...bytes],name});
 await expect(dialog.getByText(`Selected: ${name}`,{exact:true})).toBeVisible();
 await expect(dialog.getByLabel(`Place on timeline at frame ${frame+1}`,{exact:true})).not.toBeChecked();
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 const timeline=page.getByLabel('Timeline frames',{exact:true});
 const positionId = (await timeline.getAttribute('aria-describedby'))!.split(' ')[0];
 const position = page.locator(`[id="${positionId}"]`);
 await timeline.press('ArrowRight');
 const beforeDrop = (await position.textContent())!;
 expect(beforeDrop).toContain(`Frame ${frame + 2}`);
 const expectSamePlayhead = () => expect(position).toHaveText(beforeDrop);
 const drop=async(fileName:string)=>timeline.evaluate((element,{bytes,name,frame})=>{
  const dataTransfer=new DataTransfer(),box=element.getBoundingClientRect();
  dataTransfer.items.add(new File([Uint8Array.from(bytes)],name,{type:'audio/flac'}));
  element.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer,clientX:box.x+frame*18+9,clientY:box.y+10}));
 },{bytes:[...bytes],name:fileName,frame});
 await drop('unsupported.txt');await expect(dialog).not.toBeVisible();
 await expect(page.getByRole('alert')).toContainText('FLAC');
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 await drop(name);await expect(dialog.getByText(`Selected: ${name}`,{exact:true})).toBeVisible();
 await expect(page.getByRole('alert')).toHaveCount(0);
 await expect(dialog.getByLabel(`Place on timeline at frame ${frame+1}`,{exact:true})).toBeChecked();
 await expectSamePlayhead();
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 await expect(timeline).toBeFocused();
 await expectSamePlayhead();
 await drop(name);
 return expectSamePlayhead;
}
