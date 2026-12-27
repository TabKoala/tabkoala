"""MCP server for TabKoala, the browser for AI agents."""

from __future__ import annotations

import asyncio
import json
import os
import re
import sys
import threading
import urllib.request
from importlib.metadata import version
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright._impl._driver import compute_driver_executable, get_driver_env
from tabkoala import serve
from tabkoala._install import find_browser
from tabkoala.cli import run_until_stopped

from .relay import Relay, prepare_cloud

__version__ = version("tabkoala-mcp")

HELP = f"""tabkoala-mcp {__version__}

Starts the browser and connects the Playwright MCP server to it over stdio.

  --headed                  Show the browser window
  --user-data-dir <path>    Where the browser keeps its data. Default: ~/.tabkoala/mcp
  --isolated                Keep no data: start fresh every time
  --proxy-server <proxy>    Send the browser's traffic through this proxy
  --proxy-bypass <domains>  Domains that do not use the proxy
  --executable-path <path>  Start this browser
  --sandbox, --no-sandbox   Turn the sandbox of the browser on or off
  --cloud                   Use a cloud browser, through the proxy in TABKOALA_PROXY. The cloud is not open yet

Options of the Playwright MCP server that are about pages and output work too. The others stop the server, because
it could not apply them: https://playwright.dev/docs/getting-started-mcp"""


async def _start_server(args: list, env: dict) -> asyncio.subprocess.Process:
    # The same as "python -m playwright mcp", without a process in between that a signal would not pass.
    # It talks to the client directly over the inherited stdio.
    # It sets a fixed viewport for a headless browser. Without that, the page has the size of its window.
    env = {**get_driver_env(), **env, "PLAYWRIGHT_MCP_HEADLESS": "false"}
    return await asyncio.create_subprocess_exec(*compute_driver_executable(), "mcp", *args, env=env)


# The Playwright MCP server connects to a browser that is already running, so it would silently drop every option about
# how to start one, and a proxy that is dropped shows the user's own address. So only these go to it.
_PASSED_ON = {
    "--allow-unrestricted-file-access",
    "--allowed-hosts",
    "--allowed-origins",
    "--bind",
    "--blocked-origins",
    "--caps",
    "--codegen",
    "--console-level",
    "--file-paths",
    "--host",
    "--idle-timeout",
    "--ignore-roots",
    "--image-responses",
    "--init-page",
    "--init-script",
    "--no-webmcp",
    "--output-dir",
    "--output-max-size",
    "--port",
    "--redact-url-params",
    "--save-session",
    "--secrets",
    "--snapshot-boxes",
    "--snapshot-mode",
    "--test-id-attribute",
    "--timeout-action",
    "--timeout-navigation",
    "--timeout-settle",
}
_FLAGS = ("cloud", "headed", "headless", "isolated", "sandbox", "no-sandbox")
_VALUED = ("user-data-dir", "executable-path", "proxy-server", "proxy-bypass")


# Variables with no option of the same name, which change nothing about the browser.
_HARMLESS_VARIABLES = ("extension-token", "ping-timeout-ms", "secrets-file", "webmcp")


def _read_environment(environment: dict) -> dict:
    # The Playwright MCP server would read these in place of the arguments.
    given = {}
    for variable, value in environment.items():
        if not variable.startswith("PLAYWRIGHT_MCP_") or not value:
            continue
        name = variable.removeprefix("PLAYWRIGHT_MCP_").lower().replace("_", "-")
        if name in _VALUED:
            given[name] = value
        elif name in _FLAGS:
            given[name] = value not in ("false", "0")
        elif f"--{name}" not in _PASSED_ON and name not in _HARMLESS_VARIABLES:
            raise RuntimeError(f"tabkoala-mcp does not support {variable}. Unset it.")
    return given


def _read_options(args: list, environment: dict) -> tuple[dict, list]:
    # An argument wins over the variable.
    given, passed = _read_environment(environment), []
    items = iter(args)
    for arg in items:
        option, equals, value = arg.partition("=")
        name = option.removeprefix("--")
        if name in _FLAGS:
            given[name] = True
        elif name in _VALUED:
            given[name] = value if equals else next(items, "")
            if not given[name]:
                raise RuntimeError(f"{option} needs a value.")
        elif not arg.startswith("-") or option in _PASSED_ON:
            passed.append(arg)
        else:
            raise RuntimeError(f"tabkoala-mcp does not support {option}, because it starts the browser itself.")
    return given, passed


# --proxy-server is one address, with the user name and password in it. Playwright takes them apart.
def _proxy(server: str | None, bypass: str | None) -> dict | None:
    if not server:
        if bypass:
            raise RuntimeError("--proxy-bypass needs --proxy-server.")
        return None
    url = urlsplit(server if "://" in server else f"http://{server}")
    proxy = {"server": f"{url.scheme}://{url.netloc.rpartition('@')[2]}"}
    if bypass:
        proxy["bypass"] = bypass
    if url.username:
        proxy.update(username=unquote(url.username), password=unquote(url.password or ""))
    return proxy


class _Local:
    def __init__(self, given: dict):
        if given.get("isolated") and given.get("user-data-dir"):
            raise RuntimeError("Use --isolated or --user-data-dir, not both.")
        default = Path.home() / ".tabkoala" / "mcp"
        self._data = None if given.get("isolated") else Path(given.get("user-data-dir", default)).resolve()
        self._executable = given.get("executable-path")
        self._options: dict = {"headless": not given.get("headed"), "handle_sigint": False}
        if proxy := _proxy(given.get("proxy-server"), given.get("proxy-bypass")):
            self._options["proxy"] = proxy
        if given.get("sandbox") or given.get("no-sandbox"):
            self._options["chromium_sandbox"] = not given.get("no-sandbox")
        self._percent, self._stopped = 0, threading.Event()
        # The download starts at once, so that it is done, or well on its way, when the agent first needs the browser.
        self._fetch()

    def _fetch(self) -> None:
        self._path = self._failure = None
        self._percent = 0
        self._known = known = threading.Event()  # Set when it is clear whether there is a download.

        def progress(percent: int) -> None:
            self._percent = percent
            known.set()

        def work():
            try:
                self._path = find_browser(self._executable, on_progress=progress, stopped=self._stopped)
            except Exception as error:  # noqa: BLE001 - kept for the next tool call
                self._failure = error
            finally:
                known.set()

        # A daemon thread does not keep the program running when the client has left.
        self._download = threading.Thread(target=work, daemon=True)
        self._download.start()

    async def start(self):
        # A tool call cannot wait for a download: the client gives up. It only waits to learn whether there is one, and
        # the list of browsers can take some seconds.
        await asyncio.to_thread(self._known.wait, 10)
        if self._failure:
            error = self._failure
            self._fetch()
            raise error
        if not self._path:
            raise RuntimeError(f"The TabKoala browser is being downloaded ({self._percent}%). Try again in a minute.")
        try:
            browser, endpoint = await serve(0, user_data_dir=self._data, executable_path=self._path, **self._options)
        except Exception as error:
            # Chrome refuses a data directory that another browser is using. On Windows it only ends, with exit code 21.
            if not self._data or not re.search(
                r"ProcessSingleton|SingletonLock|existing browser session|exitCode=21\b", str(error), re.IGNORECASE
            ):
                raise
            raise RuntimeError(
                f"Another browser is using {self._data}. Close it, or start tabkoala-mcp with --isolated."
            ) from None

        def read() -> str:
            with urllib.request.urlopen(f"{endpoint}/json/version") as reply:
                return json.load(reply)["webSocketDebuggerUrl"]

        return await asyncio.to_thread(read), browser.close

    async def stop(self) -> None:
        """End a download that is still running, and give it time to delete what it made."""
        self._stopped.set()
        # Unpacking cannot be stopped, and takes some seconds.
        await asyncio.to_thread(self._download.join, 30)


async def _run(args: list) -> int:
    given, passed = _read_options(args, dict(os.environ))
    if given.get("cloud"):
        local, start = None, prepare_cloud(given)
        # The Playwright MCP server does not need them.
        for name in ("TABKOALA_PROXY", "TABKOALA_API_KEY"):
            os.environ.pop(name, None)
    else:
        local = _Local(given)
        start = local.start
    # What these say is already in the browser that the server connects to.
    for name in _FLAGS + _VALUED:
        os.environ.pop(f"PLAYWRIGHT_MCP_{name.upper().replace('-', '_')}", None)
    relay, server = Relay(start), None
    env = await relay.open()
    try:
        server = await _start_server(passed, env)
        return await server.wait()
    finally:
        if server and server.returncode is None:
            server.terminate()
            await server.wait()
        if local:
            await local.stop()
        await relay.close()


def main() -> int:
    """Run tabkoala-mcp with the arguments of the command line, and return its exit code."""
    args = sys.argv[1:]
    if "--version" in args:
        print(__version__)
        return 0
    if "--help" in args or "-h" in args:
        print(HELP)
        return 0
    return run_until_stopped(_run(args))
