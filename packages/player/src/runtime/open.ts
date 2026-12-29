/** Opens web pages. The test window replaces it. @internal */
export const browser = {
  open: (url: string, target: string): void => void window.open(url, target, target === '_blank' ? 'noopener' : undefined),
};
/** Open a web page, in a new tab unless `target` is '_self'. Call it from a click, or browsers block it. */
export function navigateToURL(url: string, target = '_blank'): void {
  if (!/^(https?:|mailto:|tel:|[./#?])/i.test(url)) throw Error(`"${url}" is not a web address.`);
  browser.open(url, target);
}
