import os
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path


def _start(port):
    return subprocess.Popen([sys.executable, "-m", "app.serve"], cwd=Path(__file__).parents[1], stdin=subprocess.PIPE,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=os.environ | {"RESUME_PORT": str(port)})


def _answers(port):
    for _ in range(200):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=1).close()
            return True
        except OSError:
            time.sleep(0.1)
    return False


def test_it_waits_for_the_port_and_stops_when_the_app_goes_away(data_dir):
    holder = socket.socket()
    holder.bind(("127.0.0.1", 0))
    holder.listen(64)
    port = holder.getsockname()[1]
    waiting, child = _start(port), _start(port)
    try:
        time.sleep(3)
        assert child.poll() is None
        waiting.stdin.close()  # the app quits while its backend is still waiting
        waiting.wait(timeout=30)
        holder.close()
        assert _answers(port)
        child.stdin.close()
        child.wait(timeout=30)
    finally:
        holder.close()
        waiting.kill()
        child.kill()
