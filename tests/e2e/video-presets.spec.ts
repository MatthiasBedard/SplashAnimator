import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { newProject } from '../../packages/document/src';
import { openExportSettings } from './export-settings';

test('video presets and custom settings reach the IVF encoder and supersample at the original output size', async ({page}) => {
  const project = newProject();
  project.width = 40; project.height = 32; project.duration = 3;
  await page.addInitScript(p => {
    localStorage.setItem('splash-recovery-v1', JSON.stringify({project:p, folder:null, manifest:null}));
    const configure = VideoEncoder.prototype.configure;
    VideoEncoder.prototype.configure = function(config) {
      document.documentElement.dataset.encodedBitrate = String(config.bitrate);
      return configure.call(this,config);
    };
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function(src: CanvasImageSource, ...coords: number[]) {
      if (src instanceof HTMLCanvasElement && src.width === 80 && src.height === 64 && this.canvas.width === 40 && this.canvas.height === 32)
        document.documentElement.dataset.downsampled = 'yes';
      return Reflect.apply(draw,this,[src,...coords]);
    };
  },project);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  const dialog = await openExportSettings(page);
  await dialog.getByLabel('Export format',{exact:true}).selectOption('ivf');
  const preset = dialog.getByLabel('Video preset');
  await preset.selectOption('small');
  const advanced = dialog.locator('.video-advanced');
  await expect(advanced).not.toHaveAttribute('open','');
  await advanced.locator('summary').click();
  await expect(advanced.getByLabel('Anti-aliasing')).toHaveValue('1');
  await expect(advanced.getByLabel('Video target bitrate')).toHaveValue('1000000');
  await preset.selectOption('high');
  await expect(advanced.getByLabel('Anti-aliasing')).toHaveValue('2');
  await expect(advanced.getByLabel('Video target bitrate')).toHaveValue('12000000');
  await advanced.getByLabel('Video target bitrate').selectOption('custom');
  await advanced.getByLabel('Custom bitrate').fill('100000001');
  await dialog.getByRole('button',{name:'Export IVF video…'}).click();
  await expect(page.getByRole('alert')).toContainText('bitrate');
  await advanced.getByLabel('Custom bitrate').fill('2750000');
  await advanced.getByLabel('Video keyframe interval').fill('2');
  await expect(preset).toHaveValue('custom');
  const [download] = await Promise.all([page.waitForEvent('download'),dialog.getByRole('button',{name:'Export IVF video…'}).click()]);
  const bytes = await readFile((await download.path())!);
  expect([bytes.readUInt16LE(12),bytes.readUInt16LE(14)]).toEqual([40,32]);
  await expect(page.locator('html')).toHaveAttribute('data-downsampled','yes');
  await expect(page.locator('html')).toHaveAttribute('data-encoded-bitrate','2750000');
});
