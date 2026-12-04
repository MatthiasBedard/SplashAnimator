export const defaultEncoderSource = 'https://pypi.org/pypi/imageio-ffmpeg/json';
const key = 'splash-video-encoder-source';

export function encoderSource() {
  return localStorage.getItem(key) || defaultEncoderSource;
}

export function saveEncoderSource(value: string) {
  const url = new URL(value.trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.hash)
    throw Error('Enter an HTTPS release metadata URL without credentials or a fragment.');
  localStorage.setItem(key, url.href);
  return url.href;
}
