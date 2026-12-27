package com.tabkoala;

import com.microsoft.playwright.Browser;
import com.microsoft.playwright.BrowserContext;
import com.microsoft.playwright.BrowserType;
import com.microsoft.playwright.Playwright;
import com.microsoft.playwright.PlaywrightException;
import com.microsoft.playwright.options.ViewportSize;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.Proxy;
import java.nio.file.Path;
import java.util.Collections;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;

/** Starts the TabKoala browser. */
public final class TabKoala {
  private TabKoala() {}

  /** The options of Playwright's chromium().launch(), and cloud. */
  public static class LaunchOptions extends BrowserType.LaunchOptions {
    /** Whether the browser runs in the cloud. */
    public boolean cloud;

    /** Options for a browser on this computer. */
    public LaunchOptions() {}

    /**
     * Run the browser in the cloud, through the proxy of setProxy(). No other option works with it.
     * The cloud is not open yet.
     *
     * @param cloud whether to run it there
     * @return these options
     */
    public LaunchOptions setCloud(boolean cloud) {
      this.cloud = cloud;
      return this;
    }
  }

  /**
   * Start the browser with the default options.
   *
   * @return Playwright's browser
   */
  public static Browser launch() {
    return launch(null);
  }

  /**
   * Start the browser. Takes the options of Playwright's chromium().launch(), or LaunchOptions, and
   * returns Playwright's Browser.
   *
   * @param options what to start, or null
   * @return Playwright's browser
   */
  public static Browser launch(BrowserType.LaunchOptions options) {
    if (options instanceof LaunchOptions && ((LaunchOptions) options).cloud) {
      return launchCloud(options);
    }
    BrowserType.LaunchOptions used = copy(options, new BrowserType.LaunchOptions());
    used.executablePath = Installer.find(used.executablePath);
    Playwright playwright = createPlaywright();
    try {
      return wrap(playwright.chromium().launch(used), playwright, () -> {});
    } catch (RuntimeException | Error error) {
      playwright.close();
      throw error;
    }
  }

  /**
   * Start a browser that keeps its data in userDataDir, with the default options.
   *
   * @param userDataDir where the browser keeps its data
   * @return Playwright's context
   */
  public static BrowserContext launchPersistentContext(Path userDataDir) {
    return launchPersistentContext(userDataDir, null);
  }

  /**
   * Takes the arguments of Playwright's chromium().launchPersistentContext() and returns its
   * BrowserContext.
   *
   * @param userDataDir where the browser keeps its data
   * @param options what to start, or null
   * @return Playwright's context
   */
  public static BrowserContext launchPersistentContext(
      Path userDataDir, BrowserType.LaunchPersistentContextOptions options) {
    BrowserType.LaunchPersistentContextOptions used =
        copy(options, new BrowserType.LaunchPersistentContextOptions());
    used.viewportSize =
        viewport(used.viewportSize, used.screenSize, used.deviceScaleFactor, used.isMobile);
    used.executablePath = Installer.find(used.executablePath);
    Playwright playwright = createPlaywright();
    try {
      return wrap(playwright.chromium().launchPersistentContext(userDataDir, used), playwright);
    } catch (RuntimeException | Error error) {
      playwright.close();
      throw error;
    }
  }

  private static BrowserContext wrap(BrowserContext context, Playwright playwright) {
    return (BrowserContext)
        Proxy.newProxyInstance(
            TabKoala.class.getClassLoader(),
            new Class<?>[] {BrowserContext.class},
            (proxy, method, args) -> {
              if (method.getName().equals("equals")) return proxy == args[0];
              try {
                return method.invoke(context, args);
              } catch (InvocationTargetException error) {
                throw error.getCause();
              } finally {
                if (method.getName().equals("close")) playwright.close();
              }
            });
  }

  /**
   * Download the newest browser, unless it is there already, and return the path of its executable.
   *
   * @return the executable
   */
  public static Path install() {
    return Installer.install();
  }

  private static Playwright createPlaywright() {
    // Without this variable, Playwright for Java downloads its own browsers.
    return Playwright.create(
        new Playwright.CreateOptions()
            .setEnv(Collections.singletonMap("PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD", "1")));
  }

  private static Browser launchCloud(BrowserType.LaunchOptions options) {
    Supplier<Cloud.Session> start = Cloud.prepare(options);
    // The driver first: it takes a while to start, and a session counts from the moment it exists.
    Playwright playwright = createPlaywright();
    Cloud.Session session = null;
    boolean connected = false;
    try {
      session = start.get();
      Browser browser =
          wrap(playwright.chromium().connectOverCDP(session.connectUrl), playwright, session::end);
      connected = true;
      return browser;
    } catch (PlaywrightException error) {
      // Its text can contain the address, which lets anyone use the session.
      throw new TabKoalaException("connect_failed", "Could not connect to the cloud browser.");
    } finally {
      if (!connected) abandon(session, playwright);
    }
  }

  // The session first: closing Playwright can fail, and the session counts until it has ended.
  private static void abandon(Cloud.Session session, Playwright playwright) {
    if (session != null) session.end();
    try {
      playwright.close();
    } catch (RuntimeException error) {
      // The error of the launch matters more.
    }
  }

  // Passes everything to Playwright's browser, also what later Playwright versions add to Browser.
  private static Browser wrap(Browser browser, Playwright playwright, Runnable end) {
    AtomicBoolean ended = new AtomicBoolean();
    return (Browser)
        Proxy.newProxyInstance(
            TabKoala.class.getClassLoader(),
            new Class<?>[] {Browser.class},
            (proxy, method, args) -> {
              Object first = args == null ? null : args[0];
              switch (method.getName()) {
                case "newContext":
                  Browser.NewContextOptions context =
                      copy((Browser.NewContextOptions) first, new Browser.NewContextOptions());
                  context.viewportSize =
                      viewport(
                          context.viewportSize,
                          context.screenSize,
                          context.deviceScaleFactor,
                          context.isMobile);
                  return browser.newContext(context);
                case "newPage":
                  Browser.NewPageOptions page =
                      copy((Browser.NewPageOptions) first, new Browser.NewPageOptions());
                  page.viewportSize =
                      viewport(
                          page.viewportSize,
                          page.screenSize,
                          page.deviceScaleFactor,
                          page.isMobile);
                  return browser.newPage(page);
                case "close":
                  try {
                    return call(browser, method, args);
                  } finally {
                    // The session first: closing Playwright can fail.
                    if (!ended.getAndSet(true)) end.run();
                    playwright.close();
                  }
                case "equals":
                  return proxy == first;
                default:
                  return call(browser, method, args);
              }
            });
  }

  private static Object call(Browser browser, Method method, Object[] args) throws Throwable {
    try {
      return method.invoke(browser, args);
    } catch (InvocationTargetException error) {
      throw error.getCause();
    }
  }

  // Playwright's own default is a fixed 1280x720 viewport, which does not match the window or the
  // screen. An empty value turns it off, unless the caller set one of these.
  private static Optional<ViewportSize> viewport(Optional<ViewportSize> given, Object... others) {
    for (Object other : others) {
      if (other != null) return given;
    }
    return given != null ? given : Optional.empty();
  }

  // Options are copied before a value is set in them: the object belongs to the caller.
  // Playwright's options have public fields and no copy method.
  private static <T> T copy(T from, T to) {
    if (from == null) return to;
    try {
      for (Field field : to.getClass().getFields()) {
        if (!Modifier.isStatic(field.getModifiers())) field.set(to, field.get(from));
      }
    } catch (IllegalAccessException error) {
      throw new IllegalStateException(error);
    }
    return to;
  }
}
