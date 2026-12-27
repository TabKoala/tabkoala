import asyncio
import json
import os
import platform
import sys
import tempfile
import traceback

from playwright.sync_api import Browser, ViewportSize
from tabkoala import launch, launch_async, launch_persistent_context, launch_persistent_context_async


def fails(text, **options):
    try:
        launch(**options)
    except Exception as error:  # noqa: BLE001 - the check looks at the error
        assert text in str(error), error
    else:
        raise AssertionError("launch() must fail")


def check_sync():
    one, two = (launch(), launch(args=["--lang=en"]))  # Two browsers at once in one thread.
    for browser in (one, two):
        page = browser.new_page()
        page.goto("https://example.com")
        assert page.title() == "Example Domain"
        # No fixed viewport, unless the caller asks for one.
        assert page.viewport_size is None
        assert browser.new_context(locale="en-US").new_page().viewport_size is None
        viewport: ViewportSize = {"width": 400, "height": 300}
        assert browser.new_page(viewport=viewport).viewport_size == viewport
        assert browser.new_page(device_scale_factor=3).evaluate("devicePixelRatio") == 3
        browser.new_page(no_viewport=True)
        browser.new_page(screen={"width": 1920, "height": 1080})
        browser.new_page(viewport=viewport, device_scale_factor=2, is_mobile=True, has_touch=True)
        browser.close()
        browser.close()


async def check_async():
    async with await launch_async() as browser:
        page = await browser.new_page()
        await page.goto("https://example.com")
        assert await page.title() == "Example Domain"
        assert page.viewport_size is None
        assert await (await browser.new_page(device_scale_factor=3)).evaluate("devicePixelRatio") == 3


def check_persistent(data):
    for saved in (None, "kept"):
        context = launch_persistent_context(data)
        page = context.new_page()
        page.goto("https://example.com")
        assert page.viewport_size is None
        assert page.evaluate("localStorage.getItem('check')") == saved
        page.evaluate("localStorage.setItem('check', 'kept')")
        context.close()
        context.close()
    sized = launch_persistent_context(data, viewport={"width": 400, "height": 300})
    assert sized.new_page().viewport_size == {"width": 400, "height": 300}
    sized.close()
    try:
        # The types do not allow the cloud here, and the call must fail.
        launch_persistent_context(data, cloud=True)  # ty: ignore[unknown-argument]
    except RuntimeError as error:
        assert "cannot use the cloud" in str(error), error
    else:
        raise AssertionError("launch_persistent_context() must refuse the cloud")


async def check_persistent_async(data):
    context = await launch_persistent_context_async(data)
    page = await context.new_page()
    await page.goto("https://example.com")
    assert await page.evaluate("localStorage.getItem('check')") == "kept"
    await context.close()


def cloud_sync(options):
    browser = launch(cloud=True, **options)
    page = browser.new_page()
    page.goto("data:text/html,<title>cloud</title>")
    result = {"title": page.title(), "size": page.evaluate("`${innerWidth}x${innerHeight}`")}
    browser.close()
    browser.close()
    return result


async def cloud_async(options):
    browser = await launch_async(cloud=True, **options)
    page = await browser.new_page()
    await page.goto("data:text/html,<title>cloud</title>")
    result = {"title": await page.title(), "size": await page.evaluate("`${innerWidth}x${innerHeight}`")}
    await browser.close()
    await browser.close()
    return result


# Never called. The type check reads it: the functions have the arguments of Playwright's.
def check_types() -> None:
    browser: Browser = launch(headless=True, args=["--lang=en"])
    launch(cloud=True, proxy={"server": "http://proxy:8080"})
    launch_persistent_context("data", viewport={"width": 400, "height": 300}).close()
    browser.close()
    launch(headles=True)  # ty: ignore[no-matching-overload]


# test/cloud.mjs runs this and checks the output.
if sys.argv[1:]:
    for options in json.loads(os.environ["CLOUD_CASES"]):
        try:
            result = cloud_sync(options) if sys.argv[1] == "cloud" else asyncio.run(cloud_async(options))
        except Exception as error:  # noqa: BLE001 - the check looks at the error
            traceback.print_exc()
            result = {"error": str(error), "code": getattr(error, "code", None)}
        print("RESULT", json.dumps(result), flush=True)
    sys.exit()

print("python", platform.python_version(), flush=True)
check_sync()
with launch() as browser:  # Playwright starts again after the last browser closed.
    assert browser.is_connected()
fails("executable doesn't exist", executable_path="/nope")
asyncio.run(check_async())  # Fails if the sync Playwright is still running.
data = tempfile.mkdtemp(prefix="tabkoala-data-")
check_persistent(data)
asyncio.run(check_persistent_async(data))
del os.environ["TABKOALA_BROWSER_PATH"]
fails("not released yet")
