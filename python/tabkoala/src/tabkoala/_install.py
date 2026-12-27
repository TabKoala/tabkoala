"""Downloads the browser and remembers where it is. All TabKoala packages and apps share ~/.tabkoala/browsers."""

from __future__ import annotations

import hashlib
import http.client
import json
import os
import platform
import queue
import re
import shutil
import subprocess
import sys
import sysconfig
import tempfile
import threading
import time
import urllib.error
import urllib.request
from importlib.metadata import version
from pathlib import Path
from urllib.parse import urlsplit

from ._errors import TabKoalaError

_NOT_RELEASED = (
    "The TabKoala browser is not released yet. "
    "To test with another Chromium-based browser, set TABKOALA_BROWSER_PATH to its executable."
)
_FAILED = "Could not download the TabKoala browser. Try again, or set TABKOALA_BROWSER_PATH to a browser."
_BAD_LIST = "The list of TabKoala browsers is not valid."
_IDLE = 60  # A download fails after this many seconds without data.


def _folder() -> Path:
    return Path.home() / ".tabkoala" / "browsers"


# For requests that must reach only the server they are sent to: the list of browsers, and the cloud with its key.
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ARG002 - the signature of the base class
        return None


def _open(address: str, follow: bool, headers: dict | None = None):
    sent = {"user-agent": f"tabkoala-python/{version('tabkoala')}", **(headers or {})}
    request = urllib.request.Request(address, headers=sent)
    return urllib.request.build_opener(*([] if follow else [NoRedirect])).open(request, timeout=_IDLE)


def _system() -> str:
    # On Windows, platform.machine() names the machine, not this program.
    machine = sysconfig.get_platform().rpartition("-")[2] if os.name == "nt" else platform.machine().lower()
    arch = {"x86_64": "x64", "amd64": "x64", "aarch64": "arm64", "win32": "ia32"}.get(machine, machine)
    return f"{sys.platform}-{arch}"


# The list is not trusted: everything that is used from it is checked here. Only a list on this computer may use http.
def _read(data: object, local: bool) -> dict:
    files = data.get("files") if isinstance(data, dict) else None
    number = data.get("version") if isinstance(data, dict) else None
    if not isinstance(files, dict) or not isinstance(number, str) or not re.fullmatch(r"\d+(\.\d+)*", number, re.ASCII):
        raise TabKoalaError("invalid_browser_list", _BAD_LIST)
    system = _system()
    if system not in files:
        raise TabKoalaError("unsupported_system", f"There is no TabKoala browser for {system} yet.")
    entry = files[system] if isinstance(files[system], dict) else {}
    executable, sha256, url = (entry.get("executable"), entry.get("sha256"), entry.get("url"))
    if not isinstance(executable, str) or not re.fullmatch(r"[\w ./-]+", executable, re.ASCII):
        raise TabKoalaError("invalid_browser_list", _BAD_LIST)
    schemes = ("https://", "http://") if local else ("https://",)
    if executable.startswith("/") or ".." in executable or not isinstance(url, str) or not url.startswith(schemes):
        raise TabKoalaError("invalid_browser_list", _BAD_LIST)
    if not isinstance(sha256, str) or not re.fullmatch("[0-9a-f]{64}", sha256):
        raise TabKoalaError("invalid_browser_list", _BAD_LIST)
    size = entry.get("size")
    return {
        "version": number,
        "url": url,
        "sha256": sha256,
        "executable": executable,
        "size": size if isinstance(size, int) else 0,
    }


def _chunks(address: str, follow: bool, stopped: threading.Event | None, headers: dict | None = None):  # noqa: C901 - two loops around one queue
    """The reply in pieces. It ends at once when stopped is set, also while it waits for the server.

    A blocked read cannot be woken up on every system, so another thread reads, and is left behind.
    """
    pieces, left = queue.Queue(4), threading.Event()

    def put(piece) -> None:
        while not left.is_set():
            try:
                return pieces.put(piece, timeout=0.1)
            except queue.Full:
                pass  # Look again whether the reader has left.

    def read() -> None:
        try:
            with _open(address, follow, headers) as reply:
                while (chunk := reply.read1(1 << 20)) and not left.is_set():
                    put(chunk)
                # read1() does not report a reply that ends too early.
                if reply.length:
                    raise TabKoalaError("download_failed", _FAILED)
            put(None)
        except BaseException as error:  # noqa: BLE001 - raised again by the reader
            put(error)

    threading.Thread(target=read, daemon=True).start()
    try:
        while True:
            if stopped and stopped.is_set():
                raise TabKoalaError("download_failed", _FAILED)
            try:
                piece = pieces.get(timeout=0.1)
            except queue.Empty:
                continue
            if piece is None:
                return
            if isinstance(piece, BaseException):
                raise piece
            yield piece
    finally:
        left.set()


def _download(entry: dict, file: Path, on_progress=None, stopped=None) -> None:
    digest, got, shown = hashlib.sha256(), 0, 0
    try:
        with open(file, "wb") as output:
            # The checksum is of the bytes of the file.
            for chunk in _chunks(entry["url"], True, stopped, {"accept-encoding": "identity"}):
                digest.update(chunk)
                output.write(chunk)
                got += len(chunk)
                percent = min(100, got * 100 // entry["size"]) if entry["size"] > 0 else 0
                if on_progress:
                    on_progress(percent)
                if percent >= shown + 10:
                    shown = percent - percent % 10
                    print(f"{shown}%", end=" ", file=sys.stderr, flush=True)
    except (OSError, http.client.HTTPException) as error:
        raise TabKoalaError("download_failed", _FAILED) from error
    if shown:
        print(file=sys.stderr)
    if digest.hexdigest() != entry["sha256"]:
        raise TabKoalaError("damaged_download", "The downloaded TabKoala browser is damaged: its checksum is wrong.")


def _installed(home: Path) -> tuple[str, str] | None:
    try:
        current = json.loads((home / "current.json").read_text(encoding="utf-8"))
        file = home / current["executable"]
        if file.is_file():
            return current["version"], str(file)
    except (OSError, ValueError, KeyError, TypeError):
        pass  # Nothing is installed.
    return None


# A program that was ended by force leaves its directory behind, with the unfinished download in it.
def _clean(home: Path) -> None:
    for directory in home.iterdir():
        try:
            old = time.time() - (directory / "download.tar.gz").stat().st_mtime >= 3600
        except OSError:
            continue  # Not an unfinished download, or another program has removed it just now.
        if old:
            shutil.rmtree(directory, ignore_errors=True)


# An antivirus program on Windows can hold a file open for a moment, so a rename is tried again.
def _replace(source: Path, target: Path) -> None:
    for tries in range(21):
        try:
            os.replace(source, target)
            return
        except PermissionError:
            if tries == 20:
                raise
            time.sleep(0.1)


def install(on_progress=None, stopped=None) -> str:
    """Download the newest browser, unless it is there already, and return the path of its executable.

    on_progress is called with the percent done. A set threading.Event in stopped ends the download.
    """
    address = os.environ.get("TABKOALA_DOWNLOAD_URL") or "https://tabkoala.com/browser.json"
    try:
        data = json.loads(b"".join(_chunks(address, False, stopped)))
    except urllib.error.HTTPError as error:
        if error.code == 404:
            raise TabKoalaError("not_released", _NOT_RELEASED) from None
        raise TabKoalaError("download_failed", _FAILED) from None
    except (OSError, ValueError, http.client.HTTPException) as error:
        raise TabKoalaError("download_failed", _FAILED) from error
    entry = _read(data, urlsplit(address).hostname == "127.0.0.1")
    home = _folder()
    home.mkdir(parents=True, exist_ok=True)
    _clean(home)
    old = _installed(home)
    if old and old[0] == entry["version"]:
        return old[1]

    # A new directory every time: nothing has to be renamed, and nothing of another program is in the way.
    directory = Path(tempfile.mkdtemp(prefix=f"{entry['version']}-", dir=home))
    executable = directory / entry["executable"]
    try:
        print(f"Downloading TabKoala {entry['version']}...", file=sys.stderr, flush=True)
        archive = directory / "download.tar.gz"
        _download(entry, archive, on_progress, stopped)
        # Git Bash has its own tar, which does not take paths with a drive letter.
        tar = str(Path(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "tar.exe")) if os.name == "nt" else "tar"
        try:
            subprocess.run(
                [tar, "-xf", str(archive), "-C", str(directory)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE
            )
        except (OSError, subprocess.CalledProcessError) as error:
            raise TabKoalaError("download_failed", _FAILED) from error
        archive.unlink()
        if not executable.is_file():
            raise TabKoalaError("invalid_browser_list", _BAD_LIST)
        # Only this makes the new browser the one that starts.
        current = home / f"current-{directory.name}.tmp"
        current.write_text(
            json.dumps({"version": entry["version"], "executable": f"{directory.name}/{entry['executable']}"}), encoding="utf-8"
        )
        _replace(current, home / "current.json")
    except BaseException:
        shutil.rmtree(directory, ignore_errors=True)
        raise
    return str(executable)


def find_browser(executable_path=None, on_progress=None, stopped=None) -> str:
    """The executable to start: the given one, TABKOALA_BROWSER_PATH, the installed one, or a new download."""
    given = executable_path or os.environ.get("TABKOALA_BROWSER_PATH")
    if given:
        return str(given)
    found = _installed(_folder())
    return found[1] if found else install(on_progress, stopped)
