package tabkoala

// Downloads the browser and remembers where it is. All TabKoala packages and apps share ~/.tabkoala/browsers.

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

var (
	versionFormat    = regexp.MustCompile(`^[0-9]+(\.[0-9]+)*$`)
	executableFormat = regexp.MustCompile(`^[A-Za-z0-9_ ./-]+$`)
	sha256Format     = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

const (
	agent = "tabkoala-go/0.1.0"
	idle  = 60 * time.Second // A download fails after this long without data.
)

type entry struct {
	URL        string `json:"url"`
	SHA256     string `json:"sha256"`
	Executable string `json:"executable"`
	Size       any    `json:"size"` // Only for the progress, so a wrong one does not matter.
}

type current struct {
	Version    string `json:"version"`
	Executable string `json:"executable"`
}

func homeDir() (string, error) {
	if home, err := os.UserHomeDir(); err == nil {
		return home, nil
	}
	account, err := user.Current()
	if err != nil {
		return "", err
	}
	return account.HomeDir, nil
}

func folder() (string, error) {
	home, err := homeDir()
	return filepath.Join(home, ".tabkoala", "browsers"), err
}

const (
	notReleased = "The TabKoala browser is not released yet. " +
		"To test with another Chromium-based browser, set TABKOALA_BROWSER_PATH to its executable."
	failed  = "Could not download the TabKoala browser. Try again, or set TABKOALA_BROWSER_PATH to a browser."
	badList = "The list of TabKoala browsers is not valid."
)

// cause is what the network or the disk reported.
func downloadError(cause error) error {
	return &Error{Code: "download_failed", Message: failed, Err: cause}
}

func listError() error { return &Error{Code: "invalid_browser_list", Message: badList} }

func findBrowser(given *string) (string, error) {
	if given != nil && *given != "" {
		return *given, nil
	}
	if path := os.Getenv("TABKOALA_BROWSER_PATH"); path != "" {
		return path, nil
	}
	if home, err := folder(); err == nil {
		if found, ok := installed(home); ok {
			return found.Executable, nil
		}
	}
	return Install()
}

// Install downloads the newest browser, unless it is there already, and returns the path of its executable.
func Install() (string, error) {
	address := os.Getenv("TABKOALA_DOWNLOAD_URL")
	if address == "" {
		address = "https://tabkoala.com/browser.json"
	}
	version, item, err := newest(address)
	if err != nil {
		return "", err
	}
	home, err := folder()
	if err != nil {
		return "", err
	}
	if err = os.MkdirAll(home, 0o755); err != nil {
		return "", err
	}
	clean(home)
	if old, ok := installed(home); ok && old.Version == version {
		return old.Executable, nil
	}

	// A new directory every time: nothing has to be renamed, and nothing of another program is in the way.
	directory, err := os.MkdirTemp(home, version+"-")
	if err != nil {
		return "", err
	}
	executable, err := unpack(home, directory, version, item)
	if err != nil {
		_ = os.RemoveAll(directory) // The error of the download matters more.
		return "", err
	}
	return executable, nil
}

func unpack(home, directory, version string, item entry) (string, error) {
	fmt.Fprintf(os.Stderr, "Downloading TabKoala %s...\n", version)
	archive := filepath.Join(directory, "download.tar.gz")
	if err := download(item, archive); err != nil {
		return "", err
	}
	// Git Bash has its own tar, which does not take paths with a drive letter.
	tar := "tar"
	if runtime.GOOS == "windows" {
		tar = filepath.Join(os.Getenv("SystemRoot"), "System32", "tar.exe")
	}
	command := exec.Command(tar, "-xf", archive, "-C", directory)
	command.Stdout, command.Stderr = os.Stderr, os.Stderr
	if err := command.Run(); err != nil {
		return "", downloadError(err)
	}
	if err := os.Remove(archive); err != nil {
		return "", err
	}
	executable := filepath.Join(directory, filepath.FromSlash(item.Executable))
	if !isFile(executable) {
		return "", listError()
	}
	// Only this makes the new browser the one that starts.
	name := filepath.Base(directory)
	content, err := json.Marshal(current{Version: version, Executable: name + "/" + item.Executable})
	if err != nil {
		return "", err
	}
	temporary := filepath.Join(home, "current-"+name+".tmp")
	if err = os.WriteFile(temporary, content, 0o644); err != nil {
		return "", err
	}
	return executable, replace(temporary, filepath.Join(home, "current.json"))
}

// A response that is cancelled after a time without data.
type response struct {
	*http.Response
	alive func() // Starts that time again.
	close func()
}

func get(address string, follow bool, headers ...string) (response, error) {
	ctx, cancel := context.WithCancel(context.Background())
	timer := time.AfterFunc(idle, cancel)
	alive := func() { timer.Reset(idle) }
	stop := func() { timer.Stop(); cancel() }
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		stop()
		return response{}, err
	}
	request.Header.Set("User-Agent", agent)
	for i := 0; i+1 < len(headers); i += 2 {
		request.Header.Set(headers[i], headers[i+1])
	}
	client := http.Client{}
	if !follow {
		client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	}
	reply, err := client.Do(request)
	if err != nil {
		stop()
		return response{}, err
	}
	return response{reply, alive, func() { _ = reply.Body.Close(); stop() }}, nil
}

// newest reads the list. It is not trusted: everything that is used from it is checked here.
func newest(address string) (string, entry, error) {
	var item entry
	reply, err := get(address, false)
	if err != nil {
		return "", item, downloadError(err)
	}
	defer reply.close()
	if reply.StatusCode == http.StatusNotFound {
		return "", item, &Error{Code: "not_released", Message: notReleased}
	}
	var list struct {
		Version string                     `json:"version"`
		Files   map[string]json.RawMessage `json:"files"`
	}
	if reply.StatusCode != http.StatusOK {
		return "", item, downloadError(fmt.Errorf("status %d", reply.StatusCode))
	}
	if err = json.NewDecoder(reply.Body).Decode(&list); err != nil {
		return "", item, downloadError(err)
	}
	if !versionFormat.MatchString(list.Version) || list.Files == nil {
		return "", item, listError()
	}
	system := system()
	raw, ok := list.Files[system]
	if !ok {
		return "", item, &Error{Code: "unsupported_system", Message: "There is no TabKoala browser for " + system + " yet."}
	}
	if json.Unmarshal(raw, &item) != nil {
		return "", item, listError()
	}
	// Only a list on this computer may use http.
	parsed, err := url.Parse(address)
	local := err == nil && parsed.Hostname() == "127.0.0.1"
	secure := strings.HasPrefix(item.URL, "https://") || (local && strings.HasPrefix(item.URL, "http://"))
	if !executableFormat.MatchString(item.Executable) || strings.HasPrefix(item.Executable, "/") ||
		strings.Contains(item.Executable, "..") || !secure || !sha256Format.MatchString(item.SHA256) {
		return "", item, listError()
	}
	return list.Version, item, nil
}

// The same names as process.platform and process.arch of Node.js, for this program.
func system() string {
	platform, arch := runtime.GOOS, runtime.GOARCH
	if platform == "windows" {
		platform = "win32"
	}
	if arch == "amd64" {
		arch = "x64"
	}
	return platform + "-" + arch
}

type progress struct {
	alive     func()
	size, got int64
	shown     int64
}

func (p *progress) Write(data []byte) (int, error) {
	p.alive()
	p.got += int64(len(data))
	if p.size > 0 {
		if percent := min(100, p.got*10/p.size*10); percent > p.shown {
			p.shown = percent
			fmt.Fprintf(os.Stderr, "%d%% ", percent)
		}
	}
	return len(data), nil
}

func download(item entry, file string) error {
	// The checksum is of the bytes of the file.
	reply, err := get(item.URL, true, "Accept-Encoding", "identity")
	if err != nil {
		return downloadError(err)
	}
	defer reply.close()
	if reply.StatusCode != http.StatusOK {
		return downloadError(fmt.Errorf("status %d", reply.StatusCode))
	}
	output, err := os.Create(file)
	if err != nil {
		return err
	}
	hash := sha256.New()
	size, _ := item.Size.(float64)
	meter := &progress{alive: reply.alive, size: int64(size)}
	_, err = io.Copy(io.MultiWriter(output, hash, meter), reply.Body)
	if closeErr := output.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return downloadError(err)
	}
	if meter.shown > 0 {
		fmt.Fprintln(os.Stderr)
	}
	if hex.EncodeToString(hash.Sum(nil)) != item.SHA256 {
		return &Error{Code: "damaged_download", Message: "The downloaded TabKoala browser is damaged: its checksum is wrong."}
	}
	return nil
}

func isFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}

func installed(home string) (current, bool) {
	var found current
	content, err := os.ReadFile(filepath.Join(home, "current.json"))
	if err != nil || json.Unmarshal(content, &found) != nil || found.Executable == "" {
		return found, false
	}
	found.Executable = filepath.Join(home, filepath.FromSlash(found.Executable))
	return found, isFile(found.Executable)
}

// A program that was ended by force leaves its directory behind, with the unfinished download in it.
func clean(home string) {
	entries, err := os.ReadDir(home)
	if err != nil {
		return
	}
	for _, item := range entries {
		directory := filepath.Join(home, item.Name())
		info, err := os.Stat(filepath.Join(directory, "download.tar.gz"))
		if err == nil && time.Since(info.ModTime()) >= time.Hour {
			_ = os.RemoveAll(directory) // A later install tries again.
		}
	}
}

// An antivirus program on Windows can hold a file open for a moment, so a rename is tried again.
func replace(source, target string) error {
	err := os.Rename(source, target)
	for tries := 0; err != nil && tries < 20; tries++ {
		time.Sleep(100 * time.Millisecond)
		err = os.Rename(source, target)
	}
	return err
}
