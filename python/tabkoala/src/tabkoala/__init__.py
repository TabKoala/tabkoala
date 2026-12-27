"""TabKoala, the browser for AI agents."""

from __future__ import annotations

import asyncio
import socket
import threading
from collections.abc import Callable
from importlib.metadata import version
from typing import TYPE_CHECKING, Any, Concatenate, Literal, ParamSpec, Protocol, TypeVar, overload

if TYPE_CHECKING:
    from pathlib import Path

    from playwright.async_api import Browser as AsyncBrowser
    from playwright.async_api import BrowserContext as AsyncBrowserContext
    from playwright.async_api import BrowserType as AsyncBrowserType  # noqa: TC004 - see _like()
    from playwright.sync_api import Browser, BrowserContext, BrowserType, ProxySettings  # noqa: TC004 - see _like()

from ._errors import TabKoalaError
from ._install import find_browser, install
from .cloud import NOT_CONNECTED, prepare, start_async

__all__ = [
    "TabKoalaError",
    "install",
    "launch",
    "launch_async",
    "launch_persistent_context",
    "launch_persistent_context_async",
    "serve",
]
__version__ = version("tabkoala")

_thread = threading.local()

_P = ParamSpec("_P")
_R = TypeVar("_R")
_R_co = TypeVar("_R_co", covariant=True)


class _Launch(Protocol[_P, _R_co]):
    """The arguments and the result of Playwright's launch(), and the cloud."""

    @overload
    def __call__(self, *, cloud: Literal[True], proxy: ProxySettings) -> _R_co: ...
    @overload
    def __call__(self, *args: _P.args, **kwargs: _P.kwargs) -> _R_co: ...


# These give a function the signature of a method of Playwright, without a copy of it that would get old. The lambda
# is never called: Playwright is imported only when a browser starts.
def _like(method: Callable[[], Callable[Concatenate[Any, _P], _R]]) -> Callable[[Callable[..., Any]], Callable[_P, _R]]:  # noqa: ARG001
    return lambda function: function


def _like_or_cloud(method: Callable[[], Callable[Concatenate[Any, _P], _R]]) -> Callable[[Callable[..., Any]], _Launch[_P, _R]]:  # noqa: ARG001
    return lambda function: function


def _with_path(options: dict) -> dict:
    return {**options, "executable_path": find_browser(options.get("executable_path"))}


# Playwright's own default is a fixed 1280x720 viewport, which does not match the window or the screen.
def _with_viewport(options: dict) -> dict:
    names = ("viewport", "no_viewport", "screen", "device_scale_factor", "is_mobile")
    if all(options.get(name) is None for name in names):
        return {**options, "no_viewport": True}
    return options


def _own_viewport(method):
    return lambda **options: method(**_with_viewport(options))


def _sync_chromium():
    """Return Playwright's chromium, and a function to call when the browser from it is closed."""
    from playwright.sync_api import sync_playwright

    # Playwright's sync API allows one instance per thread, so the browsers of a thread share it.
    if not getattr(_thread, "browsers", 0):
        _thread.playwright = sync_playwright().start()
        _thread.browsers = 0
    _thread.browsers += 1

    def release():
        _thread.browsers -= 1
        if not _thread.browsers:
            _thread.playwright.stop()

    return _thread.playwright.chromium, release


def _persistent_options(options: dict) -> dict:
    if options.pop("cloud", False):
        raise TabKoalaError("unsupported_option", "launch_persistent_context() cannot use the cloud. Use launch().")
    return _with_path(_with_viewport(options))


@_like(lambda: BrowserType.launch_persistent_context)
def launch_persistent_context(user_data_dir, **options) -> BrowserContext:
    """Takes the arguments of Playwright's chromium.launch_persistent_context() and returns its BrowserContext."""
    options = _persistent_options(options)
    chromium, release = _sync_chromium()
    try:
        context = chromium.launch_persistent_context(user_data_dir, **options)
    except BaseException:
        release()
        raise
    close, closed = context.close, False

    def close_and_release(**kwargs):
        nonlocal closed
        if closed:
            return
        closed = True
        try:
            close(**kwargs)
        finally:
            release()

    context.close = close_and_release
    return context


@_like(lambda: AsyncBrowserType.launch_persistent_context)
async def launch_persistent_context_async(user_data_dir, **options) -> AsyncBrowserContext:
    """The same as launch_persistent_context(), for Playwright's async API."""
    from playwright.async_api import async_playwright

    options = await asyncio.to_thread(_persistent_options, options)
    playwright = await async_playwright().start()
    try:
        context = await playwright.chromium.launch_persistent_context(user_data_dir, **options)
    except BaseException:
        await playwright.stop()
        raise
    close, closed = context.close, False

    async def close_and_stop(**kwargs):
        nonlocal closed
        if closed:
            return
        closed = True
        try:
            await close(**kwargs)
        finally:
            await playwright.stop()

    context.close = close_and_stop
    return context


@_like_or_cloud(lambda: BrowserType.launch)
def launch(**options) -> Browser:
    """Start the browser. Takes the options of Playwright's chromium.launch() and returns its Browser."""
    from playwright.sync_api import Error

    cloud = options.pop("cloud", False)
    start = prepare(options) if cloud else None
    if not cloud:
        options = _with_path(options)
    chromium, release = _sync_chromium()
    session = None
    try:
        if start:
            session, browser = start(), None
            try:
                browser = chromium.connect_over_cdp(session.connect_url)
            except Error:
                pass  # Its text can contain the address, which lets anyone use the session.
            if not browser:
                raise TabKoalaError("connect_failed", NOT_CONNECTED)
        else:
            browser = chromium.launch(**options)
    except BaseException:
        if session:
            session.end()
        release()
        raise
    close, closed = browser.close, False

    def close_and_release(**kwargs):
        nonlocal closed
        if closed:
            return
        closed = True
        try:
            close(**kwargs)
        finally:
            if session:
                session.end()
            release()

    browser.close = close_and_release
    browser.new_context = _own_viewport(browser.new_context)
    browser.new_page = _own_viewport(browser.new_page)
    return browser


@_like_or_cloud(lambda: AsyncBrowserType.launch)
async def launch_async(**options) -> AsyncBrowser:
    """The same as launch(), for Playwright's async API."""
    from playwright.async_api import Error, async_playwright

    cloud = options.pop("cloud", False)
    start = prepare(options) if cloud else None
    if not cloud:
        options = await asyncio.to_thread(_with_path, options)
    playwright, session = await async_playwright().start(), None
    try:
        if start:
            session, browser = await start_async(start), None
            try:
                browser = await playwright.chromium.connect_over_cdp(session.connect_url)
            except Error:
                pass  # Its text can contain the address, which lets anyone use the session.
            if not browser:
                raise TabKoalaError("connect_failed", NOT_CONNECTED)
        else:
            browser = await playwright.chromium.launch(**options)
    except BaseException:
        if session:
            await asyncio.to_thread(session.end)
        await playwright.stop()
        raise
    close, closed = browser.close, False

    async def close_and_stop(**kwargs):
        nonlocal closed
        if closed:
            return
        closed = True
        try:
            await close(**kwargs)
        finally:
            if session:
                await asyncio.to_thread(session.end)
            await playwright.stop()

    browser.close = close_and_stop
    browser.new_context = _own_viewport(browser.new_context)
    browser.new_page = _own_viewport(browser.new_page)
    return browser


async def serve(
    port: int = 9222, user_data_dir: str | Path | None = None, **options: Any
) -> tuple[AsyncBrowser | AsyncBrowserContext, str]:
    """Start the browser with a CDP endpoint on 127.0.0.1. Port 0 picks a free port.

    With user_data_dir, the data stays there, and the first value returned is the BrowserContext of it.
    """
    if options.get("cloud"):
        raise TabKoalaError("unsupported_option", "serve() cannot use the cloud. Use launch().")
    # The browser keeps running without an endpoint when the port is taken, so check first.
    # Another process can still take the port before the browser does.
    try:
        with socket.create_server(("127.0.0.1", port)) as probe:
            port = probe.getsockname()[1]
    except OSError:
        raise TabKoalaError("port_unavailable", f"Port {port} is not available.") from None

    options["args"] = [*(options.get("args") or []), f"--remote-debugging-port={port}"]
    # close() ends the browser in both cases.
    browser = await (launch_persistent_context_async(user_data_dir, **options) if user_data_dir else launch_async(**options))
    # About 30 seconds, the same as the launch limit of Playwright: a busy machine can need more than 5.
    for _ in range(300):
        try:
            _, writer = await asyncio.open_connection("127.0.0.1", port)
            writer.close()
            return browser, f"http://127.0.0.1:{port}"
        except OSError:
            await asyncio.sleep(0.1)
    await browser.close()
    raise TabKoalaError("no_cdp_endpoint", "The browser did not open its CDP endpoint.")
