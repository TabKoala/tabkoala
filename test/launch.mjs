import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { devices } from "playwright-core";
import { launch, launchPersistentContext } from "tabkoala";

// test/cloud.mjs runs this and checks the output.
if (process.argv[2] === "cloud") {
  for (const options of JSON.parse(process.env.CLOUD_CASES)) {
    const result = {};
    try {
      const browser = await launch({ cloud: true, ...options });
      const page = await browser.newPage();
      await page.goto("data:text/html,<title>cloud</title>");
      result.title = await page.title();
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the page evaluates this text
      result.size = await page.evaluate("`${innerWidth}x${innerHeight}`");
      await browser.close();
      await browser.close();
    } catch (error) {
      console.error(error);
      result.error = error.message;
      result.code = error.code;
    }
    console.log(`RESULT ${JSON.stringify(result)}`);
  }
  process.exit();
}

// test/killed.mjs ends this by force.
if (process.argv[2] === "wait") {
  await (await (await launch({ args: process.argv.slice(3) })).newPage()).goto("data:text/html,<title>open</title>");
  console.log("ready");
  await new Promise((resolve) => setTimeout(resolve, 600_000));
}

console.log(`node ${process.version}`);
const [one, two] = [await launch(), await launch({ args: ["--lang=en"] })];
for (const browser of [one, two]) {
  const page = await browser.newPage();
  await page.goto("https://example.com");
  assert.equal(await page.title(), "Example Domain");
  // No fixed viewport, unless the caller asks for one.
  assert.equal(page.viewportSize(), null);
  assert.equal((await (await browser.newContext({ locale: "en-US" })).newPage()).viewportSize(), null);
  const viewport = { width: 400, height: 300 };
  assert.deepEqual((await browser.newPage({ viewport })).viewportSize(), viewport);
  assert.equal(await (await browser.newPage({ deviceScaleFactor: 3 })).evaluate("devicePixelRatio"), 3);
  await browser.newPage({ viewport: null });
  await browser.newPage({ screen: { width: 1920, height: 1080 } });
  await browser.newPage(devices["iPhone 15"]);
  await browser.close();
}
const data = mkdtempSync(path.join(os.tmpdir(), "tabkoala-data-"));
for (const saved of [null, "kept"]) {
  const context = await launchPersistentContext(data);
  const page = await context.newPage();
  await page.goto("https://example.com");
  assert.equal(page.viewportSize(), null);
  assert.equal(await page.evaluate(() => localStorage.getItem("check")), saved);
  await page.evaluate(() => localStorage.setItem("check", "kept"));
  await context.close();
  await context.close();
}
const sized = await launchPersistentContext(data, { viewport: { width: 400, height: 300 } });
assert.deepEqual((await sized.newPage()).viewportSize(), { width: 400, height: 300 });
await sized.close();
// @ts-expect-error: the types do not allow the cloud here, and the call must fail.
await assert.rejects(launchPersistentContext(data, { cloud: true }), /cannot use the cloud/);
await assert.rejects(launch({ executablePath: "/nope" }), /executable doesn't exist/);
delete process.env.TABKOALA_BROWSER_PATH;
await assert.rejects(launch(), /not released yet/);
