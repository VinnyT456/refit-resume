"""The backend as the built desktop app starts it: it serves until that app goes away."""

import os
import signal
import socket
import threading
import time

import uvicorn

from .main import app


def _leave_with_the_app() -> None:
    # The app holds the other end of stdin and never writes. It closes however the app ends.
    while os.read(0, 1024):
        pass
    os.kill(os.getpid(), signal.SIGTERM)


def _taken(port: int) -> bool:
    with socket.socket() as s:
        return s.connect_ex(("127.0.0.1", port)) == 0


def main() -> None:
    threading.Thread(target=_leave_with_the_app, daemon=True).start()
    port = int(os.environ.get("RESUME_PORT", 8756))
    # Someone else may have it: the last launch still closing, or dev.sh. Take over when they let go.
    while _taken(port):
        time.sleep(0.3)
    uvicorn.run(app, host="127.0.0.1", port=port)


if __name__ == "__main__":
    main()
