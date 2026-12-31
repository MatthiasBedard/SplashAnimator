import type { Page } from '@playwright/test';

/** Open a collapsible property section. Sections remember whether they are open, so clicking
 * the title of one that is already open would close it. */
export async function openPropertySection(page: Page, title: string) {
  const summary = page.locator('details.prop-group > summary').filter({ hasText: new RegExp(`^${title}$`) });
  if (!(await summary.evaluate((node) => (node.parentElement as HTMLDetailsElement).open))) await summary.click();
}
