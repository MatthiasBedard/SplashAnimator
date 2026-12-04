"""Stage the pinned FFmpeg build in the desktop resource bundle."""
import hashlib
import json
import os
import platform
import shutil
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

VERSION = "0.6.0"
WHEELS = {
    ("windows", "x86_64"): ("win_amd64", "02fa47c83703c37df6bfe4896aab339013f62bf02c5ebf2dce6da56af04ffc0a"),
    ("windows", "x86"): ("win32", "196faa79366b4a82f95c0f4053191d2013f4714a715780f0ad2a68ff37483cc2"),
    ("darwin", "x86_64"): ("macosx_10_9_intel.macosx_10_9_x86_64", "9d2baaf867088508d4a3458e61eeb30e945c4ad8016025545f66c4b5aaef0a61"),
    ("darwin", "aarch64"): ("macosx_11_0_arm64", "b1ae3173414b5fc5f538a726c4e48ea97edc0d2cdc11f103afee655c463fa742"),
    ("linux", "x86_64"): ("manylinux2014_x86_64", "c7e46fcec401dd990405049d2e2f475e2b397779df2519b544b8aab515195282"),
    ("linux", "aarch64"): ("manylinux2014_aarch64", "1d47bebd83d2c5fc770720d211855f208af8a596c82d17730aa51e815cdee6dc"),
}

def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(chunk)
    return value.hexdigest()

def main():
    system = os.environ.get("TAURI_ENV_PLATFORM", platform.system()).lower()
    machine = os.environ.get("TAURI_ENV_ARCH", platform.machine()).lower()
    system = {"macos": "darwin", "win32": "windows"}.get(system, system)
    arch = {"amd64": "x86_64", "arm64": "aarch64", "i686": "x86"}.get(machine, machine)
    if (system, arch) not in WHEELS:
        sys.exit(f"No bundled video encoder available for {system} {arch}.")
    tag, checksum = WHEELS[system, arch]
    resources = Path(__file__).resolve().parents[1] / "apps/editor/src-tauri/resources/video-encoder"
    resources.mkdir(parents=True, exist_ok=True)
    program = resources / ("ffmpeg.exe" if system == "windows" else "ffmpeg")
    stamp = resources / "version.txt"
    if program.is_file() and stamp.is_file() and stamp.read_text().splitlines() == [checksum, digest(program)]:
        return
    filename = f"imageio_ffmpeg-{VERSION}-py3-none-{tag}.whl"
    with urllib.request.urlopen(f"https://pypi.org/pypi/imageio-ffmpeg/{VERSION}/json", timeout=30) as response:
        metadata = json.load(response)
    url = next(item["url"] for item in metadata["urls"] if item["filename"] == filename)
    with tempfile.TemporaryDirectory(dir=resources.parent) as directory:
        stage = Path(directory)
        wheel = stage / filename
        with urllib.request.urlopen(url, timeout=120) as response, wheel.open("wb") as target:
            shutil.copyfileobj(response, target)
        if digest(wheel) != checksum:
            sys.exit("The downloaded video encoder package failed its SHA-256 check.")
        with zipfile.ZipFile(wheel) as archive:
            binaries = [name for name in archive.namelist() if name.startswith("imageio_ffmpeg/binaries/ffmpeg-")]
            if len(binaries) != 1:
                sys.exit("The video encoder package has an unexpected layout.")
            output = stage / program.name
            with archive.open(binaries[0]) as source, output.open("wb") as target:
                shutil.copyfileobj(source, target)
            for name in archive.namelist():
                if "license" in Path(name).name.lower() or "copying" in Path(name).name.lower():
                    (resources / Path(name).name).write_bytes(archive.read(name))
        output.chmod(0o755)
        output.replace(program)
        stamp.write_text(checksum + "\n" + digest(program) + "\n")

if __name__ == "__main__":
    main()
