import com.microsoft.playwright.Browser;
import com.microsoft.playwright.BrowserContext;
import com.microsoft.playwright.BrowserType;
import com.microsoft.playwright.Page;
import com.microsoft.playwright.PlaywrightException;
import com.microsoft.playwright.options.Proxy;
import com.microsoft.playwright.options.ViewportSize;
import com.tabkoala.TabKoala;
import com.tabkoala.TabKoalaException;
import com.google.gson.Gson;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.Objects;

/** Run it once with TABKOALA_BROWSER_PATH, and once without it and with the argument "bare". test/cloud.mjs uses "cloud". */
public class Launch {
  static void check(boolean ok, String what) {
    if (!ok) throw new AssertionError(what);
  }

  static void fails(String text, BrowserType.LaunchOptions options) {
    try {
      TabKoala.launch(options);
    } catch (RuntimeException error) {
      check(error.getMessage().contains(text), error.getMessage());
      return;
    }
    throw new AssertionError("launch() must fail with: " + text);
  }

  static class CloudCase {
    Proxy proxy;
    Boolean headless;
    boolean interrupted;
  }

  static void closeInterrupted(Browser browser) {
    Thread.currentThread().interrupt();
    try {
      browser.close();
    } catch (PlaywrightException error) {
      System.err.println(error.getMessage());
    } finally {
      Thread.interrupted();
    }
  }

  // test/cloud.mjs checks the output.
  static void cloud() {
    for (CloudCase item : new Gson().fromJson(System.getenv("CLOUD_CASES"), CloudCase[].class)) {
      Map<String, Object> result = new HashMap<>();
      try {
        BrowserType.LaunchOptions options = new TabKoala.LaunchOptions().setCloud(true).setProxy(item.proxy);
        options.headless = item.headless;
        Browser browser = TabKoala.launch(options);
        Page page = browser.newPage();
        page.navigate("data:text/html,<title>cloud</title>");
        result.put("title", page.title());
        result.put("size", page.evaluate("`${innerWidth}x${innerHeight}`"));
        if (item.interrupted) closeInterrupted(browser);
        browser.close();
        browser.close();
      } catch (RuntimeException error) {
        error.printStackTrace();
        result.put("error", error.getMessage());
        if (error instanceof TabKoalaException)
          result.put("code", ((TabKoalaException) error).getCode());
      }
      System.out.println("RESULT " + new Gson().toJson(result));
    }
  }

  public static void main(String[] args) {
    // test/install.mjs runs this.
    if (args.length > 0 && args[0].equals("install")) {
      try {
        System.err.println("Installed: " + TabKoala.install());
      } catch (RuntimeException error) {
        System.err.println(error.getMessage());
        System.exit(1);
      }
      return;
    }
    if (args.length > 0 && args[0].equals("cloud")) {
      cloud();
      return;
    }
    if (args.length > 0) {
      fails("not released yet", null);
      return;
    }
    System.out.println("java " + System.getProperty("java.version"));
    Browser one = TabKoala.launch();
    BrowserType.LaunchOptions options = new BrowserType.LaunchOptions().setArgs(Arrays.asList("--lang=en"));
    Browser two = TabKoala.launch(options);
    check(options.executablePath == null, "the caller's launch options must not change");
    for (Browser browser : Arrays.asList(one, two)) {
      Page page = browser.newPage();
      page.navigate("https://example.com");
      check(page.title().equals("Example Domain"), "title");
      // No fixed viewport, unless the caller asks for one.
      check(page.viewportSize() == null, "viewport of newPage()");
      Browser.NewContextOptions context = new Browser.NewContextOptions().setLocale("en-US");
      check(browser.newContext(context).newPage().viewportSize() == null, "viewport of newContext()");
      check(context.viewportSize == null, "the caller's context options must not change");
      ViewportSize small = browser.newPage(new Browser.NewPageOptions().setViewportSize(400, 300)).viewportSize();
      check(small.width == 400 && small.height == 300, "own viewport");
      Page sharp = browser.newPage(new Browser.NewPageOptions().setDeviceScaleFactor(3));
      check(sharp.evaluate("devicePixelRatio").equals(3), "device scale factor");
      browser.newPage(new Browser.NewPageOptions().setViewportSize(null));
      browser.newPage(new Browser.NewPageOptions().setScreenSize(1920, 1080));
      browser.close();
      browser.close();
      check(!browser.isConnected(), "closed");
    }
    try (Browser browser = TabKoala.launch()) {
      check(browser.isConnected() && browser.equals(browser), "connected");
    }
    Path data;
    try {
      data = Files.createTempDirectory("tabkoala-data-");
    } catch (IOException error) {
      throw new AssertionError(error);
    }
    for (Object saved : new Object[] {null, "kept"}) {
      BrowserContext context = TabKoala.launchPersistentContext(data);
      Page page = context.newPage();
      page.navigate("https://example.com");
      check(page.viewportSize() == null, "viewport of the persistent context");
      check(Objects.equals(page.evaluate("localStorage.getItem('check')"), saved), "saved data");
      page.evaluate("localStorage.setItem('check', 'kept')");
      context.close();
      context.close();
    }
    BrowserType.LaunchPersistentContextOptions sized = new BrowserType.LaunchPersistentContextOptions().setViewportSize(400, 300);
    try (BrowserContext context = TabKoala.launchPersistentContext(data, sized)) {
      check(context.newPage().viewportSize().width == 400, "own viewport of the persistent context");
    }
    check(sized.executablePath == null, "the caller's persistent options must not change");
    fails("executable doesn't exist", new BrowserType.LaunchOptions().setExecutablePath(Paths.get("/nope")));
  }
}
