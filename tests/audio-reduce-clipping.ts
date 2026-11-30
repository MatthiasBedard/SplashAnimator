import {expect,type Page} from '@playwright/test';
import {audioFadeFixture} from './audio-fade-preset';

export function audioClippingFixture(){
 const {project,bytes}=audioFadeFixture();project.audioMasterGain=.75;
 project.audioClips![0].gain=4;
 project.audioClips!.push({...project.audioClips![0],id:'negative-clip',gain:-1});
 return {project,bytes};
}

export async function rejectClippedAudioExport(page: Page) {
  await page.evaluate(() => {
    Reflect.set(window, 'clippedAudioPickerCalls', 0);
    Reflect.set(window, 'showSaveFilePicker', async () => {
      Reflect.set(window, 'clippedAudioPickerCalls', Number(Reflect.get(window, 'clippedAudioPickerCalls')) + 1);
      throw Error('A clipped export opened a file picker.');
    });
  });
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  const guard = dialog.getByRole('checkbox', { name: 'Stop export if the mix clips', exact: true });
  await expect(guard).not.toBeChecked();
  await guard.check();
  await dialog.getByLabel('Use project folder WAV files').check();
  await dialog.getByLabel('Audio output sample rate').selectOption('48000');
  await dialog.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(dialog.getByText(/Peak 1\.125 · 24000 clipped samples/)).toBeVisible();
  let downloads = 0;
  const track = () => { downloads++; };
  page.on('download', track);
  for (const name of ['Download prepared WAV', 'Save prepared WAV to file...', 'Download prepared Opus', 'Save prepared Opus to file...']) {
    await dialog.getByRole('button', { name, exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('24000 channel samples would clip (peak 1.125)');
    await expect(dialog.getByRole('status')).toContainText('Audio export stopped.');
  }
  page.off('download', track);
  expect(downloads).toBe(0);
  expect(await page.evaluate(() => Reflect.get(window, 'clippedAudioPickerCalls'))).toBe(0);
  await expect(dialog.getByRole('button', { name: 'Play audio', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
}

export async function reduceDraftClipping(page:Page){
 const open=async()=>{await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();};
 const snapshot=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project);
 await open();const dialog=page.getByRole('dialog',{name:'Edit audio clips',exact:true});
 const preview=dialog.getByRole('button',{name:'Preview draft audio',exact:true});
 const prepare=async()=>{await dialog.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();};
 const reduce=dialog.getByRole('button',{name:'Reduce draft clipping',exact:true});
 await dialog.getByRole('button',{name:'Preview clip 1 solo',exact:true}).click();await prepare();
 await expect(dialog.getByText(/Peak 1.500/)).toBeVisible();await expect(reduce).toHaveCount(0);
 await dialog.getByRole('button',{name:'Return to audio edits',exact:true}).click();
 await preview.click();await prepare();await expect(dialog.getByText(/Peak 1.125 · 4000 clipped samples/)).toBeVisible();
 await dialog.getByLabel('Audio range last frame',{exact:true}).fill('12');await prepare();await expect(reduce).toHaveCount(0);
 await dialog.getByLabel('Audio range last frame',{exact:true}).fill('24');await prepare();await reduce.press('Enter');
 await expect(preview).toBeFocused();await expect(dialog.getByLabel('Scene master volume (%)',{exact:true})).toHaveValue('66');
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();await open();
 await expect(dialog.getByLabel('Scene master volume (%)',{exact:true})).toHaveValue('75');
 await preview.click();await prepare();await reduce.click();
 await preview.click();await prepare();await expect(dialog.getByText(/Peak 0.990 · 0 clipped samples/)).toBeVisible();await expect(reduce).toHaveCount(0);
 await dialog.getByRole('button',{name:'Play audio',exact:true}).click();await expect(dialog.getByRole('button',{name:'Stop audio',exact:true})).toBeEnabled();
 await dialog.getByRole('button',{name:'Return to audio edits',exact:true}).click();
 await dialog.getByRole('button',{name:'Apply audio clips',exact:true}).click();await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
 const expected=await snapshot();expect(expected.audioMasterGain).toBe(.66);
 expect(expected.audioClips).toEqual(audioClippingFixture().project.audioClips);
 await page.getByLabel('Drawing stage',{exact:true}).press('Control+z');expect((await snapshot()).audioMasterGain).toBe(.75);
 await page.keyboard.press('Control+Shift+z');expect(await snapshot()).toEqual(expected);
 return expected;
}
