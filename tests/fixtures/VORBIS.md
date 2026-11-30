# Vorbis import fixture

`import-tone.ogg` is synthetic audio generated locally with FFmpeg 9.1:

```
ffmpeg -f lavfi -i sine=frequency=440:sample_rate=48000:duration=0.24 -ac 2 -c:a libvorbis -q:a 4 import-tone.ogg
ffmpeg -i import-tone.ogg -f s16le -c:a pcm_s16le import-tone-vorbis.pcm
```

The reference PCM is stereo signed little-endian 16-bit at 48 kHz, with 11,392 frames. The final Ogg granule is 11,520; decoding discards the initial 128-sample window. Browser/native acceptance compares every output sample with this independently decoded reference, allowing at most three PCM16 levels for codec rounding. There is no third-party recorded content in these fixtures.
