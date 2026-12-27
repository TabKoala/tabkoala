"""Sessions of the TabKoala cloud. The cloud is not open yet."""

from __future__ import annotations

import asyncio
import contextlib
import http.client
import json
import os
import re
import sys
import urllib.error
import urllib.request
from collections.abc import Callable
from importlib.metadata import version
from pathlib import Path
from typing import NamedTuple
from urllib.parse import quote

from ._errors import TabKoalaError
from ._install import NoRedirect

NOT_CONNECTED = "Could not connect to the cloud browser."

# The same texts in every language. test/cloud-errors.json has them too.
_ERRORS = {
    "invalid_key": 'The API key is not valid. Run "tabkoala login" again, or check TABKOALA_API_KEY.',
    "account_blocked": "This account is blocked. Write to support@tabkoala.com.",
    "cloud_not_enabled": "This account does not have access to the cloud yet.",
    "proxy_required": "The cloud needs your own proxy. Set the proxy option.",
    "invalid_proxy": "The proxy address is not valid. Use http, https, socks5 or socks5h, with a host and a port.",
    "proxy_failed": "The proxy does not work. Check its address, user name and password.",
    "concurrency_limit": "This account cannot run more cloud browsers at the same time. Close one first.",
    "too_many_requests": "This account started too many cloud browsers. Try again later.",
    "monthly_limit": "This account has used its cloud time for this month. It resets on the 1st (UTC).",
    "cloud_busy": "All cloud browsers are in use. Try again in a few minutes.",
    "cloud_disabled": "The cloud is not open at the moment.",
}


class Session(NamedTuple):
    """A started session: where to connect, and how to end it."""

    connect_url: str
    end: Callable[[], None]


def _read_key() -> str:
    key = os.environ.get("TABKOALA_API_KEY")
    if not key:
        try:
            key = (Path.home() / ".tabkoala" / "key").read_text()
        except (OSError, ValueError):
            key = None
    if key is None:
        raise TabKoalaError("no_api_key", 'The cloud needs an API key. Run "tabkoala login", or set TABKOALA_API_KEY.')
    key = key.strip()
    # An HTTP library would repeat a key with a wrong character in its error message.
    if not re.fullmatch("tk_[0-9a-f]{48}", key):
        raise TabKoalaError("invalid_key", _ERRORS["invalid_key"])
    return key


def _proxy_address(proxy: dict) -> str:
    server, username, password = (proxy.get("server"), proxy.get("username") or "", proxy.get("password") or "")
    if not server:
        raise TabKoalaError("proxy_required", _ERRORS["proxy_required"])
    if proxy.get("bypass"):
        raise TabKoalaError("unsupported_option", "The cloud cannot bypass the proxy. Remove the bypass option.")
    address = server if "://" in server else f"http://{server}"
    if not username and not password:
        return address
    if "@" in address:
        raise TabKoalaError(
            "unsupported_option", "The proxy address already has a user name. Remove it, or the username and password options."
        )
    return address.replace("://", f"://{quote(username, safe='')}:{quote(password, safe='')}@", 1)


def _request(key: str, method: str, route: str, body: dict | None, seconds: int) -> tuple[int, dict]:
    url = (os.environ.get("TABKOALA_API_URL") or "https://api.tabkoala.com") + route
    headers = {
        "authorization": f"Bearer {key}",
        "content-type": "application/json",
        "user-agent": f"tabkoala-python/{version('tabkoala')}",
    }
    reply = None
    try:
        # An address without a scheme fails here, with a ValueError.
        request = urllib.request.Request(url, json.dumps(body).encode() if body else None, headers, method=method)
        try:
            reply = urllib.request.build_opener(NoRedirect).open(request, timeout=seconds)
        except urllib.error.HTTPError as error:
            reply = error
        with reply:
            text = reply.read()
    except (OSError, ValueError, http.client.HTTPException):
        reply = None
    if reply is None:
        raise TabKoalaError("unreachable", "Could not reach the TabKoala server.")
    try:
        data = json.loads(text)
    except ValueError:
        data = None
    return int(reply.status or 0), data if isinstance(data, dict) else {}


async def start_async(start: Callable[[], Session]) -> Session:
    """Start a session in a thread, and end it if the caller is cancelled before it has the session."""
    # A future and not a task: asyncio.run() cancels the tasks that are left, and this one must finish.
    starting = asyncio.get_running_loop().run_in_executor(None, start)
    try:
        return await asyncio.shield(starting)
    except asyncio.CancelledError:
        # The thread runs on. Without a session there is nothing to end.
        with contextlib.suppress(RuntimeError):
            await asyncio.to_thread((await starting).end)
        raise


def prepare(options: dict) -> Callable[[], Session]:
    """Check the launch options for the cloud, and return a function that starts a session with them."""
    names = [name for name, value in options.items() if name != "proxy" and value is not None]
    if names:
        raise TabKoalaError(
            "unsupported_option", f"The cloud option works only with the proxy option. Remove: {', '.join(names)}"
        )
    address = _proxy_address(options.get("proxy") or {})
    key = _read_key()

    def start() -> Session:
        # The server waits up to 90 seconds for the browser.
        status, body = _request(key, "POST", "/v1/sessions", {"proxy": address}, 100)
        if status != 201 or not body.get("id") or not body.get("connectUrl"):
            code = str(body.get("error"))
            if code in _ERRORS:
                raise TabKoalaError(code, _ERRORS[code])
            raise TabKoalaError("unexpected_reply", f"The TabKoala server sent an unexpected reply (status {status}).")

        def end() -> None:
            # The session also ends without this, when the connection closes. This waits until the server knows it.
            # A status of 404 means that it has ended already.
            try:
                status = _request(key, "DELETE", f"/v1/sessions/{body['id']}", None, 30)[0]
            except TabKoalaError:
                status = 0
            if not (200 <= status < 300 or status == 404):
                sys.stderr.write("Could not end the cloud session. It ends when its connection closes.\n")

        return Session(body["connectUrl"], end)

    return start
