# Start the browser first: tabkoala serve
# Then: uv run --with browser-use==1.0.12 browser-use.py
import asyncio

from browser_use import Browser


async def main():
    browser = Browser(cdp_url="http://127.0.0.1:9222")
    # Connecting needs no key.
    await browser.start()
    print("browser-use connected")
    await browser.stop()

    # A task for the agent needs a key: pass this browser to browser_use.Agent with a model. Not tested.


asyncio.run(main())
