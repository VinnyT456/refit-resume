"""Build the self-contained backend that a release carries, with Tectonic beside it.

    cd backend && uv run --with pyinstaller==6.22.3 python scripts/package.py

Writes frontend/src-tauri/sidecar/. `--tectonic PATH` uses an archive you already have.
"""

import argparse
import hashlib
import io
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
SIDECAR = BACKEND.parent / "frontend" / "src-tauri" / "sidecar"
VERSION = "0.17.0"
# Official builds, which carry their own libraries (a Homebrew copy would not run elsewhere).
TECTONIC = {
    ("Darwin", "arm64"): ("aarch64-apple-darwin.tar.gz", "a3f1cac7c5678f01661a92212f58480ae3b0634115d880dbc59e2953ded45667"),
    ("Darwin", "x86_64"): ("x86_64-apple-darwin.tar.gz", "7c90ef5b6ddb1eb1937e4337add5237b79338e4b9676459fa91187d24d6cdf80"),
    ("Windows", "AMD64"): ("x86_64-pc-windows-msvc.zip", "f61ce51f0b0ade1015b7de7ef368541c5424e9756ecbd0d7af97d6d48030845f"),
}


def tectonic(local: str | None) -> tuple[str, bytes]:
    """The program's file name and contents, from a verified release archive."""
    asset, digest = TECTONIC[platform.system(), platform.machine()]
    if local:
        archive = Path(local).read_bytes()
    else:
        url = f"https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40{VERSION}/tectonic-{VERSION}-{asset}"
        with urllib.request.urlopen(url, timeout=300) as response:
            archive = response.read()
    if hashlib.sha256(archive).hexdigest() != digest:
        sys.exit(f"Checksum mismatch for tectonic-{VERSION}-{asset}")
    if asset.endswith(".zip"):
        with zipfile.ZipFile(io.BytesIO(archive)) as z:
            return "tectonic.exe", z.read("tectonic.exe")
    with tarfile.open(fileobj=io.BytesIO(archive)) as t:
        return "tectonic", t.extractfile("tectonic").read()


def main() -> None:
    args = argparse.ArgumentParser()
    args.add_argument("--tectonic")
    name, program = tectonic(args.parse_args().tectonic)
    subprocess.run([
        sys.executable, "-m", "PyInstaller", "--noconfirm", "--onedir", "--name", "refit-backend",
        "--add-data", f"{BACKEND / 'app' / 'templates'}{os.pathsep}app/templates",
        "--distpath", str(BACKEND / "dist"), "--workpath", str(BACKEND / "build"), "--specpath", str(BACKEND / "build"),
        str(BACKEND / "refit_backend.py"),
    ], cwd=BACKEND, check=True)
    shutil.rmtree(SIDECAR, ignore_errors=True)
    shutil.copytree(BACKEND / "dist" / "refit-backend", SIDECAR)
    (SIDECAR / name).write_bytes(program)
    (SIDECAR / name).chmod(0o755)
    print(f"Sidecar ready in {SIDECAR}")


if __name__ == "__main__":
    main()
