package com.tabkoala;

import com.google.gson.Gson;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParseException;
import com.google.gson.JsonParser;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Downloads the browser and remembers where it is. All TabKoala packages and apps share
 * ~/.tabkoala/browsers.
 */
final class Installer {
  private static final String NOT_RELEASED =
      "The TabKoala browser is not released yet. "
          + "To test with another Chromium-based browser, set TABKOALA_BROWSER_PATH to its executable.";
  private static final String FAILED =
      "Could not download the TabKoala browser. Try again, or set TABKOALA_BROWSER_PATH to a browser.";
  private static final String BAD_LIST = "The list of TabKoala browsers is not valid.";
  private static final int IDLE = 60_000; // A download fails after this long without data.
  static final String AGENT = "tabkoala-java/0.1.0";

  private Installer() {}

  private static final class Entry {
    String version;
    String url;
    String sha256;
    String executable;
    long size;
  }

  // The variable first: containers and CI change it, and Java does not look at it.
  static String home() {
    String home =
        System.getenv(System.getProperty("os.name").startsWith("Windows") ? "USERPROFILE" : "HOME");
    return home == null || home.isEmpty() ? System.getProperty("user.home") : home;
  }

  private static Path folder() {
    return Paths.get(home(), ".tabkoala", "browsers");
  }

  static Path find(Path given) {
    if (given != null && !given.toString().isEmpty()) return given;
    String path = System.getenv("TABKOALA_BROWSER_PATH");
    if (path != null && !path.isEmpty()) return Paths.get(path);
    String[] current = installed(folder());
    return current != null ? Paths.get(current[1]) : install();
  }

  static Path install() {
    String address = System.getenv("TABKOALA_DOWNLOAD_URL");
    if (address == null || address.isEmpty()) address = "https://tabkoala.com/browser.json";
    String list = fetchList(address);
    boolean local;
    try {
      local = "127.0.0.1".equals(URI.create(address).getHost());
    } catch (IllegalArgumentException error) {
      throw new TabKoalaException("download_failed", FAILED, error);
    }
    Entry entry = read(list, local);
    Path home = folder();
    Path directory = null;
    boolean done = false;
    try {
      Files.createDirectories(home);
      clean(home);
      String[] old = installed(home);
      if (old != null && old[0].equals(entry.version)) return Paths.get(old[1]);

      // A new directory every time: nothing has to be renamed, and nothing of another program is in
      // the way.
      directory = Files.createTempDirectory(home, entry.version + "-");
      Path executable = directory.resolve(entry.executable);
      System.err.println("Downloading TabKoala " + entry.version + "...");
      Path archive = directory.resolve("download.tar.gz");
      download(entry, archive);
      unpack(archive, directory);
      Files.delete(archive);
      if (!Files.isRegularFile(executable))
        throw new TabKoalaException("invalid_browser_list", BAD_LIST);
      // Only this makes the new browser the one that starts.
      Map<String, String> content = new HashMap<>();
      content.put("version", entry.version);
      content.put("executable", directory.getFileName() + "/" + entry.executable);
      Path current = home.resolve("current-" + directory.getFileName() + ".tmp");
      Files.write(current, new Gson().toJson(content).getBytes(StandardCharsets.UTF_8));
      replace(current, home.resolve("current.json"));
      done = true;
      return executable;
    } catch (IOException error) {
      throw new TabKoalaException("download_failed", FAILED, error);
    } finally {
      if (!done && directory != null) delete(directory.toFile());
    }
  }

  private static HttpURLConnection open(String address, boolean follow) throws IOException {
    HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
    connection.setInstanceFollowRedirects(follow);
    connection.setConnectTimeout(IDLE);
    connection.setReadTimeout(IDLE);
    connection.setRequestProperty("User-Agent", AGENT);
    return connection;
  }

  private static String fetchList(String address) {
    try {
      HttpURLConnection connection = open(address, false);
      int status = connection.getResponseCode();
      if (status == 404) throw new TabKoalaException("not_released", NOT_RELEASED);
      if (status != 200) throw new TabKoalaException("download_failed", FAILED);
      StringBuilder text = new StringBuilder();
      try (InputStreamReader reader =
          new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8)) {
        char[] buffer = new char[4096];
        for (int count; (count = reader.read(buffer)) != -1; ) text.append(buffer, 0, count);
      }
      return text.toString();
    } catch (IOException | ClassCastException error) {
      throw new TabKoalaException("download_failed", FAILED, error);
    }
  }

  private static String text(JsonObject object, String name) {
    JsonElement value = object.get(name);
    return value != null && value.isJsonPrimitive() && value.getAsJsonPrimitive().isString()
        ? value.getAsString()
        : "";
  }

  // The list is not trusted: everything that is used from it is checked here. Only a list on this
  // computer may use http.
  private static Entry read(String list, boolean local) {
    JsonElement root;
    try {
      root = JsonParser.parseString(list);
    } catch (JsonParseException error) {
      throw new TabKoalaException("download_failed", FAILED, error);
    }
    if (!root.isJsonObject()) throw new TabKoalaException("invalid_browser_list", BAD_LIST);
    Entry entry = new Entry();
    entry.version = text(root.getAsJsonObject(), "version");
    JsonElement files = root.getAsJsonObject().get("files");
    if (!entry.version.matches("[0-9]+(\\.[0-9]+)*") || files == null || !files.isJsonObject())
      throw new TabKoalaException("invalid_browser_list", BAD_LIST);
    String system = system();
    JsonElement file = files.getAsJsonObject().get(system);
    if (file == null)
      throw new TabKoalaException(
          "unsupported_system", "There is no TabKoala browser for " + system + " yet.");
    if (!file.isJsonObject()) throw new TabKoalaException("invalid_browser_list", BAD_LIST);
    JsonObject item = file.getAsJsonObject();
    entry.url = text(item, "url");
    entry.sha256 = text(item, "sha256");
    entry.executable = text(item, "executable");
    JsonElement size = item.get("size");
    if (size != null && size.isJsonPrimitive() && size.getAsJsonPrimitive().isNumber())
      entry.size = size.getAsLong();
    boolean secure = entry.url.startsWith("https://") || (local && entry.url.startsWith("http://"));
    if (!Pattern.matches("[A-Za-z0-9_ ./-]+", entry.executable)
        || entry.executable.startsWith("/")
        || entry.executable.contains("..")
        || !secure
        || !entry.sha256.matches("[0-9a-f]{64}")) {
      throw new TabKoalaException("invalid_browser_list", BAD_LIST);
    }
    return entry;
  }

  // The same names as process.platform and process.arch of Node.js, for this program.
  private static String system() {
    String os = System.getProperty("os.name");
    String platform =
        os.startsWith("Windows") ? "win32" : os.startsWith("Mac") ? "darwin" : "linux";
    String arch = System.getProperty("os.arch");
    if (arch.equals("amd64") || arch.equals("x86_64")) arch = "x64";
    if (arch.equals("aarch64")) arch = "arm64";
    return platform + "-" + arch;
  }

  private static void download(Entry entry, Path file) {
    MessageDigest hash;
    try {
      hash = MessageDigest.getInstance("SHA-256");
    } catch (NoSuchAlgorithmException error) {
      throw new IllegalStateException(error);
    }
    try {
      HttpURLConnection connection = open(entry.url, true);
      connection.setRequestProperty(
          "Accept-Encoding", "identity"); // The checksum is of the bytes of the file.
      if (connection.getResponseCode() != 200)
        throw new TabKoalaException("download_failed", FAILED);
      long length = connection.getContentLengthLong();
      long got = 0;
      long shown = 0;
      try (InputStream input = connection.getInputStream();
          OutputStream output = Files.newOutputStream(file)) {
        byte[] buffer = new byte[1 << 16];
        for (int count; (count = input.read(buffer)) != -1; ) {
          hash.update(buffer, 0, count);
          output.write(buffer, 0, count);
          got += count;
          long percent = entry.size > 0 ? Math.min(100, got * 10 / entry.size * 10) : 0;
          if (percent > shown) System.err.print((shown = percent) + "% ");
        }
      }
      // Java does not report a reply that ends too early.
      if (length >= 0 && got != length) throw new TabKoalaException("download_failed", FAILED);
      if (shown > 0) System.err.println();
    } catch (IOException | ClassCastException error) {
      throw new TabKoalaException("download_failed", FAILED, error);
    }
    StringBuilder hex = new StringBuilder();
    for (byte value : hash.digest()) hex.append(String.format("%02x", value & 0xff));
    if (!hex.toString().equals(entry.sha256)) {
      throw new TabKoalaException(
          "damaged_download", "The downloaded TabKoala browser is damaged: its checksum is wrong.");
    }
  }

  private static void unpack(Path archive, Path directory) throws IOException {
    // Git Bash has its own tar, which does not take paths with a drive letter.
    String tar =
        System.getProperty("os.name").startsWith("Windows")
            ? System.getenv("SystemRoot") + "\\System32\\tar.exe"
            : "tar";
    ProcessBuilder builder =
        new ProcessBuilder(tar, "-xf", archive.toString(), "-C", directory.toString())
            .redirectErrorStream(true);
    Process process = builder.start();
    // Nothing may go to the standard output of this program.
    try (InputStream output = process.getInputStream()) {
      byte[] buffer = new byte[4096];
      for (int count; (count = output.read(buffer)) != -1; ) System.err.write(buffer, 0, count);
    }
    try {
      int code = process.waitFor();
      if (code != 0)
        throw new TabKoalaException(
            "download_failed", FAILED, new IOException("tar exited with " + code));
    } catch (InterruptedException error) {
      process.destroy();
      Thread.currentThread().interrupt();
      throw new TabKoalaException("download_failed", FAILED, error);
    }
  }

  private static String[] installed(Path home) {
    try {
      JsonElement root =
          JsonParser.parseString(
              new String(Files.readAllBytes(home.resolve("current.json")), StandardCharsets.UTF_8));
      if (!root.isJsonObject()) return null;
      String executable = text(root.getAsJsonObject(), "executable");
      Path file = home.resolve(executable);
      if (executable.isEmpty() || !Files.isRegularFile(file)) return null;
      return new String[] {text(root.getAsJsonObject(), "version"), file.toString()};
    } catch (IOException | JsonParseException | IllegalArgumentException error) {
      return null; // Nothing is installed.
    }
  }

  // A program that was ended by force leaves its directory behind, with the unfinished download in
  // it.
  private static void clean(Path home) {
    File[] directories = home.toFile().listFiles(File::isDirectory);
    if (directories == null) return;
    for (File directory : directories) {
      File archive = new File(directory, "download.tar.gz");
      // 0 means that there is no such file, also when another program has taken it away just now.
      long changed = archive.lastModified();
      if (changed > 0 && System.currentTimeMillis() - changed >= 3_600_000) delete(directory);
    }
  }

  private static void delete(File file) {
    // A link is removed, never what it points to.
    if (!Files.isSymbolicLink(file.toPath())) {
      File[] children = file.listFiles();
      if (children != null) for (File child : children) delete(child);
    }
    file.delete();
  }

  // An antivirus program on Windows can hold a file open for a moment, so a rename is tried again.
  private static void replace(Path source, Path target) throws IOException {
    for (int tries = 0; ; tries++) {
      try {
        try {
          Files.move(source, target, StandardCopyOption.ATOMIC_MOVE);
        } catch (AtomicMoveNotSupportedException error) {
          Files.move(source, target, StandardCopyOption.REPLACE_EXISTING);
        }
        return;
      } catch (IOException error) {
        if (tries == 20) throw error;
        try {
          Thread.sleep(100);
        } catch (InterruptedException interrupted) {
          Thread.currentThread().interrupt();
          throw error;
        }
      }
    }
  }
}
