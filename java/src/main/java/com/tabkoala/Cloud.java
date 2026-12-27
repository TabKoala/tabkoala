package com.tabkoala;

import com.google.gson.Gson;
import com.google.gson.JsonParseException;
import com.microsoft.playwright.BrowserType;
import com.microsoft.playwright.options.Proxy;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UnsupportedEncodingException;
import java.lang.reflect.Field;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

/** Starts and ends the sessions of the TabKoala cloud. */
final class Cloud {
  // The same texts in every language. test/cloud-errors.json has them too.
  private static final Map<String, String> ERRORS = new HashMap<>();

  static {
    ERRORS.put(
        "invalid_key",
        "The API key is not valid. Run \"tabkoala login\" again, or check TABKOALA_API_KEY.");
    ERRORS.put("account_blocked", "This account is blocked. Write to support@tabkoala.com.");
    ERRORS.put("cloud_not_enabled", "This account does not have access to the cloud yet.");
    ERRORS.put("proxy_required", "The cloud needs your own proxy. Set the proxy option.");
    ERRORS.put(
        "invalid_proxy",
        "The proxy address is not valid. Use http, https, socks5 or socks5h, with a host and a port.");
    ERRORS.put(
        "proxy_failed", "The proxy does not work. Check its address, user name and password.");
    ERRORS.put(
        "concurrency_limit",
        "This account cannot run more cloud browsers at the same time. Close one first.");
    ERRORS.put(
        "too_many_requests", "This account started too many cloud browsers. Try again later.");
    ERRORS.put(
        "monthly_limit",
        "This account has used its cloud time for this month. It resets on the 1st (UTC).");
    ERRORS.put("cloud_busy", "All cloud browsers are in use. Try again in a few minutes.");
    ERRORS.put("cloud_disabled", "The cloud is not open at the moment.");
  }

  private Cloud() {}

  static final class Session {
    final String connectUrl;
    private final String key;
    private final String id;

    private Session(String connectUrl, String key, String id) {
      this.connectUrl = connectUrl;
      this.key = key;
      this.id = id;
    }

    /**
     * The session also ends without this, when the connection closes. This waits until the server
     * knows it. A status of 404 means that it has ended already.
     */
    void end() {
      int status;
      try {
        status = request(key, "DELETE", "/v1/sessions/" + id, null, 30).status;
      } catch (TabKoalaException error) {
        status = 0;
      }
      if (status != 404 && (status < 200 || status >= 300)) {
        System.err.println("Could not end the cloud session. It ends when its connection closes.");
      }
    }
  }

  private static final class Reply {
    int status;
    String id;
    String connectUrl;
    String error;
  }

  // Checks the launch options for the cloud, and returns what starts a session with them.
  static Supplier<Session> prepare(BrowserType.LaunchOptions options) {
    List<String> names = new ArrayList<>();
    for (Field field : BrowserType.LaunchOptions.class.getFields()) {
      try {
        if (!field.getName().equals("proxy") && field.get(options) != null)
          names.add(field.getName());
      } catch (IllegalAccessException error) {
        throw new IllegalStateException(error);
      }
    }
    if (!names.isEmpty()) {
      throw new TabKoalaException(
          "unsupported_option",
          "The cloud option works only with the proxy option. Remove: " + String.join(", ", names));
    }
    String proxy = proxyAddress(options.proxy);
    String key = readKey();
    return () -> start(key, proxy);
  }

  private static Session start(String key, String proxy) {
    // The server waits up to 90 seconds for the browser.
    Reply reply =
        request(
            key,
            "POST",
            "/v1/sessions",
            new Gson().toJson(Collections.singletonMap("proxy", proxy)),
            100);
    if (reply.status != 201 || isEmpty(reply.id) || isEmpty(reply.connectUrl)) {
      String text = ERRORS.get(reply.error);
      if (text != null) throw new TabKoalaException(reply.error, text);
      throw new TabKoalaException(
          "unexpected_reply",
          "The TabKoala server sent an unexpected reply (status " + reply.status + ").");
    }
    return new Session(reply.connectUrl, key, reply.id);
  }

  private static boolean isEmpty(String text) {
    return text == null || text.isEmpty();
  }

  private static String proxyAddress(Proxy proxy) {
    if (proxy == null || isEmpty(proxy.server))
      throw new TabKoalaException("proxy_required", ERRORS.get("proxy_required"));
    if (!isEmpty(proxy.bypass))
      throw new TabKoalaException(
          "unsupported_option", "The cloud cannot bypass the proxy. Remove the bypass option.");
    String address = proxy.server.contains("://") ? proxy.server : "http://" + proxy.server;
    if (isEmpty(proxy.username) && isEmpty(proxy.password)) return address;
    if (address.contains("@")) {
      throw new TabKoalaException(
          "unsupported_option",
          "The proxy address already has a user name. Remove it, or the username and password options.");
    }
    int start = address.indexOf("://") + 3;
    return address.substring(0, start)
        + escape(proxy.username)
        + ":"
        + escape(proxy.password)
        + "@"
        + address.substring(start);
  }

  private static String escape(String text) {
    try {
      return text == null
          ? ""
          : URLEncoder.encode(text, "UTF-8")
              .replace("+", "%20")
              .replace("*", "%2A")
              .replace("%7E", "~");
    } catch (UnsupportedEncodingException error) {
      throw new IllegalStateException(error);
    }
  }

  private static String readKey() {
    String key = System.getenv("TABKOALA_API_KEY");
    if (isEmpty(key)) {
      try {
        key =
            new String(
                Files.readAllBytes(Paths.get(Installer.home(), ".tabkoala", "key")),
                StandardCharsets.UTF_8);
      } catch (IOException error) {
        throw new TabKoalaException(
            "no_api_key",
            "The cloud needs an API key. Run \"tabkoala login\", or set TABKOALA_API_KEY.");
      }
    }
    key = key.trim();
    // An HTTP library could repeat a key with a wrong character in its error message.
    if (!key.matches("tk_[0-9a-f]{48}"))
      throw new TabKoalaException("invalid_key", ERRORS.get("invalid_key"));
    return key;
  }

  private static Reply request(String key, String method, String route, String body, int seconds) {
    String api = System.getenv("TABKOALA_API_URL");
    int status;
    String text = "";
    try {
      HttpURLConnection connection =
          (HttpURLConnection)
              new URL((isEmpty(api) ? "https://api.tabkoala.com" : api) + route).openConnection();
      connection.setRequestMethod(method);
      connection.setInstanceFollowRedirects(
          false); // Another server must not get the key or the proxy.
      connection.setConnectTimeout(seconds * 1000);
      connection.setReadTimeout(seconds * 1000);
      connection.setRequestProperty("Authorization", "Bearer " + key);
      connection.setRequestProperty("Content-Type", "application/json");
      connection.setRequestProperty("User-Agent", Installer.AGENT);
      if (body != null) {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        connection.setDoOutput(true);
        // Otherwise Java sends a POST again when the connection breaks, which could start a second
        // session.
        connection.setFixedLengthStreamingMode(bytes.length);
        try (OutputStream output = connection.getOutputStream()) {
          output.write(bytes);
        }
      }
      status = connection.getResponseCode();
      try (InputStream input =
          status < 400 ? connection.getInputStream() : connection.getErrorStream()) {
        if (input != null) text = read(input);
      }
    } catch (IOException error) {
      throw new TabKoalaException("unreachable", "Could not reach the TabKoala server.");
    }
    Reply reply = null;
    try {
      reply = new Gson().fromJson(text, Reply.class);
    } catch (JsonParseException error) {
      // Without a readable reply, the status says enough.
    }
    if (reply == null) reply = new Reply();
    reply.status = status;
    // Java does not return the text of this status after setFixedLengthStreamingMode().
    if (status == 401) reply.error = "invalid_key";
    return reply;
  }

  private static String read(InputStream input) throws IOException {
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    byte[] buffer = new byte[4096];
    for (int count; (count = input.read(buffer)) != -1; ) bytes.write(buffer, 0, count);
    return new String(bytes.toByteArray(), StandardCharsets.UTF_8);
  }
}
