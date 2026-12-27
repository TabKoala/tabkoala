"""Command-line tool for TabKoala, the browser for AI agents."""

import argparse
import asyncio
import http.client
import json
import os
import platform
import signal
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path
from urllib.parse import urlsplit

from . import __version__, install, serve

HELP = f"""tabkoala {__version__}

The TabKoala browser is not released yet. To test with another Chromium-based browser,
set TABKOALA_BROWSER_PATH to its executable.

Usage:
  tabkoala --version   Print the version
  tabkoala install     Download the newest browser
  tabkoala login       Sign in with GitHub and save your API key
  tabkoala serve       Start the browser with a CDP endpoint on 127.0.0.1
      --port <number>    Default: 9222. 0 picks a free port
      --headed           Show the browser window
  tabkoala doctor      Print system details for a support request

https://tabkoala.com"""


def _post(url: str, body: dict) -> dict:
    headers = {"content-type": "application/json", "user-agent": f"tabkoala-python/{__version__}"}
    request = urllib.request.Request(url, json.dumps(body).encode(), headers)
    try:
        with urllib.request.urlopen(request, timeout=30) as reply:
            return json.load(reply)
    except urllib.error.HTTPError as error:
        if error.code >= 500:
            raise
        return json.load(error)


def login() -> None:
    """Sign in with GitHub in the browser, and save the API key in ~/.tabkoala/key."""
    api = os.environ.get("TABKOALA_API_URL", "https://api.tabkoala.com")
    start = _post(api + "/auth/device/code", {"client_id": "tabkoala-cli"})
    if "device_code" not in start:
        raise RuntimeError(start.get("error", "unexpected reply"))
    url = start["verification_uri_complete"]
    if urlsplit(url)[:2] != urlsplit(api)[:2]:
        raise RuntimeError("unexpected sign-in address")
    print(
        f"Open this page and check that it shows the code {start['user_code']}:\n{url}\nWaiting for you to approve...", flush=True
    )
    if sys.stdout.isatty():
        webbrowser.open(url)

    wait, deadline = start["interval"], time.monotonic() + start.get("expires_in", 900)
    while True:
        time.sleep(wait)
        try:
            reply = _post(api + "/v1/login", {"device_code": start["device_code"]})
        except (OSError, ValueError, http.client.HTTPException):
            # A network that drops or a server that restarts is no reason to give up while the code is valid.
            if time.monotonic() > deadline:
                raise
            continue
        if "key" in reply:
            break
        error = reply.get("error")
        if error == "slow_down":
            wait += 5
        elif error != "authorization_pending":
            raise RuntimeError({"access_denied": "you chose Cancel", "expired_token": "the code expired"}.get(error, error))

    file = Path.home() / ".tabkoala" / "key"
    file.parent.mkdir(mode=0o700, exist_ok=True)
    file.touch(mode=0o600)
    file.chmod(0o600)  # An existing file keeps its old mode.
    file.write_text(reply["key"] + "\n")
    print(f"Signed in. Your API key is saved in {file}")


def run_until_stopped(work) -> int:
    """Run a coroutine that returns an exit code. SIGINT and SIGTERM cancel it, so it can close the browser."""

    async def run():
        loop, task = asyncio.get_running_loop(), asyncio.current_task()
        signal.signal(signal.SIGTERM, lambda *_: loop.call_soon_threadsafe(task.cancel))  # ty: ignore[missing-union-attribute] - set in a task
        return await work

    try:
        return asyncio.run(run())
    except (KeyboardInterrupt, asyncio.CancelledError):
        return 130
    except Exception as error:  # noqa: BLE001 - top level: print and exit
        print(error, file=sys.stderr)
        return 1


async def _serve(port: int, headless: bool) -> int:
    # With handle_sigint, Ctrl+C would also stop the Playwright driver that close() needs.
    browser, endpoint = await serve(port, headless=headless, handle_sigint=False)
    try:
        closed = asyncio.Event()
        # serve() without a data directory returns a Browser, never a context.
        browser.on("disconnected", lambda _: closed.set())  # ty: ignore[no-matching-overload]
        print(f"CDP endpoint: {endpoint}\nPress Ctrl+C to stop.", flush=True)
        await closed.wait()
    finally:
        await browser.close()
    return 0


def _port(text: str) -> int:
    if not (text.isascii() and text.isdigit() and int(text) <= 65535):
        raise argparse.ArgumentTypeError("must be a number from 0 to 65535")
    return int(text)


def main() -> int:  # noqa: C901, PLR0911 - one branch per command
    """Run tabkoala with the arguments of the command line, and return its exit code."""
    command = sys.argv[1] if len(sys.argv) > 1 else "--help"
    if command in ("--version", "-v"):
        print(__version__)
    elif command == "doctor":
        print(f"tabkoala {__version__}\npython {platform.python_version()}")
        print(f"system {platform.system()} {platform.release()} {platform.machine()}")
    elif command == "install":
        try:
            print(f"Installed: {install()}", file=sys.stderr)
        except KeyboardInterrupt:
            return 130
        except (OSError, ValueError, RuntimeError) as error:
            print(error, file=sys.stderr)
            return 1
    elif command == "login":
        try:
            login()
        except KeyboardInterrupt:
            return 130
        except (OSError, ValueError, RuntimeError) as error:
            print(f"Sign-in failed: {error}", file=sys.stderr)
            return 1
    elif command == "serve":
        parser = argparse.ArgumentParser(prog="tabkoala serve", allow_abbrev=False)
        parser.add_argument("--port", type=_port, default=9222)
        parser.add_argument("--headed", action="store_true")
        args = parser.parse_args(sys.argv[2:])
        return run_until_stopped(_serve(args.port, not args.headed))
    elif command in ("--help", "-h"):
        print(HELP)
    else:
        print(f'Unknown command: {command}. Run "tabkoala --help".', file=sys.stderr)
        return 2
    return 0
