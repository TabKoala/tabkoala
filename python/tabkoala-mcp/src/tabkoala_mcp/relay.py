"""Where the Playwright MCP server connects to for a browser."""

import asyncio
import os
import secrets
import sys
from urllib.parse import urlsplit

from tabkoala import TabKoalaError
from tabkoala.cloud import NOT_CONNECTED, prepare, start_async


async def _copy(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
    except OSError:
        pass  # The other side has closed the connection.
    finally:
        writer.close()


def prepare_cloud(given: dict):
    """Check the options and the environment, and return what starts a cloud session."""
    local = [f"--{name}" for name in given if name not in ("cloud", "isolated")]
    if local:
        raise RuntimeError(f"These options do not work with --cloud: {', '.join(local)}")
    proxy = os.environ.get("TABKOALA_PROXY")
    if not proxy:
        raise RuntimeError(
            "The cloud needs your own proxy. Set TABKOALA_PROXY to its address, for example http://user:password@host:port"
        )
    start_session = prepare({"proxy": {"server": proxy}})

    async def start():
        session = await start_async(start_session)
        return session.connect_url, lambda: asyncio.to_thread(session.end)

    return start


class Relay:
    """The Playwright MCP server connects here when the agent first needs a browser, and again after the agent closed it.

    So no browser runs, and no cloud time is used, before that. It also never sees the real address, which it would put
    into error messages.

    start is a coroutine function. It returns the address of a browser, and a coroutine function that ends it.
    """

    def __init__(self, start):  # noqa: D107 - the class docstring says what start is
        self._start = start
        self._token = secrets.token_hex(16)
        self._one = asyncio.Lock()
        self._connections = set()

    async def open(self) -> dict:
        """Return the environment for the Playwright MCP server."""
        self._server = await asyncio.start_server(self._connect, "127.0.0.1", 0)
        port = self._server.sockets[0].getsockname()[1]
        return {
            # In the environment, other users of this computer cannot read it. The time limit is longer than a session takes to start.
            "PLAYWRIGHT_MCP_CDP_ENDPOINT": f"ws://127.0.0.1:{port}/?token={self._token}",
            "PLAYWRIGHT_MCP_CDP_TIMEOUT": "120000",
        }

    async def close(self) -> None:
        """Stop listening, and wait until every browser has ended."""
        self._server.close()
        await asyncio.gather(*self._connections, return_exceptions=True)

    async def _connect(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        self._connections.add(asyncio.current_task())
        try:
            head = await reader.readuntil(b"\r\n\r\n")
            first, *headers = head.decode("latin-1").split("\r\n")
            if first == f"GET /?token={self._token} HTTP/1.1":
                # There is one browser at a time, so the one before must have ended.
                async with self._one:
                    await self._forward(headers, reader, writer)
        except (OSError, asyncio.IncompleteReadError, asyncio.LimitOverrunError):
            pass  # A client that goes away or sends no request gets no answer.
        finally:
            writer.close()
            self._connections.discard(asyncio.current_task())

    async def _forward(self, headers: list, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        end = None
        try:
            connect_url, end = await self._start()
            url = urlsplit(connect_url)
            secure = url.scheme == "wss"
            try:
                browser_reader, browser = await asyncio.open_connection(
                    url.hostname, url.port or (443 if secure else 80), ssl=secure or None
                )
            except OSError:
                browser = None
            if not browser:
                raise TabKoalaError("connect_failed", NOT_CONNECTED)
            lines = [f"GET {url.path or '/'}{'?' + url.query if url.query else ''} HTTP/1.1", f"Host: {url.netloc}"]
            lines += [line for line in headers if not line.lower().startswith("host:")]
            browser.write("\r\n".join(lines).encode("latin-1"))
            await asyncio.gather(_copy(reader, browser), _copy(browser_reader, writer))
        except Exception as error:  # noqa: BLE001 - every error goes to the agent
            # The Playwright MCP server passes this text on to the agent.
            print(error, file=sys.stderr)
            text = str(error).encode()
            writer.write(b"HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: %d\r\n\r\n%s" % (len(text), text))
            await writer.drain()
        finally:
            if end:
                await end()
