"""Check a packaged backend: it starts, imports a PDF, typesets it, and stops with its parent.

    python scripts/smoke.py path/to/refit-backend
"""

import base64
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

program = Path(sys.argv[1]).resolve()
sample = Path(__file__).resolve().parent.parent / "tests" / "jake.pdf"
assert (program.parent / ("tectonic.exe" if os.name == "nt" else "tectonic")).is_file(), "no bundled Tectonic"

with socket.socket() as s:
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]


def call(path: str, body: bytes | None = None, kind: str = "application/json") -> dict:
    request = urllib.request.Request(f"http://127.0.0.1:{port}{path}", body, {"Content-Type": kind})
    with urllib.request.urlopen(request, timeout=600) as response:
        return json.load(response)


with tempfile.TemporaryDirectory() as data:
    env = {**os.environ, "RESUME_DATA_DIR": data, "RESUME_PORT": str(port),
           "PATH": str(program.parent) + os.pathsep + os.environ["PATH"]}
    backend = subprocess.Popen([str(program)], env=env, stdin=subprocess.PIPE, cwd=program.parent)
    try:
        for _ in range(120):
            try:
                health = call("/health")
                break
            except OSError:
                assert backend.poll() is None, "the backend exited early"
                time.sleep(0.5)
        else:
            sys.exit("the backend never answered")
        assert health["tectonic"], health
        form = (b'--x\r\nContent-Disposition: form-data; name="file"; filename="jake.pdf"\r\n'
                b"Content-Type: application/pdf\r\n\r\n" + sample.read_bytes() + b"\r\n--x--\r\n")
        imported = call("/import", form, "multipart/form-data; boundary=x")
        assert imported["data"]["header"]["name"], imported
        pdf = call("/compile", json.dumps({"data": imported["data"]}).encode())["pdf"]
        assert base64.b64decode(pdf).startswith(b"%PDF")
        backend.stdin.close()  # what happens when the app ends
        backend.wait(timeout=30)
    finally:
        if backend.poll() is None:
            backend.kill()
print("Smoke test passed")
