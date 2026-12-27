// npm install @browserbasehq/stagehand
// Stagehand starts the browser itself, with its own arguments and its own extension.
import { localBrowser, Stagehand } from "@browserbasehq/stagehand";

const browser = await localBrowser.launch({ executablePath: process.env.TABKOALA_BROWSER_PATH, headless: true });
try {
  // act(), extract() and observe() need a model: { browser, model: { modelName, apiKey } }. They are not tested.
  const stagehand = await Stagehand.create({ browser, logging: { level: "off" } });
  const [page] = await browser.context.pages();
  await page.goto("https://example.com");
  console.log(await page.title());
  await stagehand.close();
} finally {
  await browser.close();
}
