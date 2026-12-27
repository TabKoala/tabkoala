package tabkoala

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"runtime"
	"strings"
	"testing"

	"github.com/mxschmitt/playwright-go"
)

// must(value, err)(t) is the value, and ends the test on an error.
func must[T any](value T, err error) func(*testing.T) T {
	return func(t *testing.T) T {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return value
	}
}

func closeTwice(t *testing.T, closing func() error) {
	t.Helper()
	for range 2 {
		if err := closing(); err != nil {
			t.Fatalf("close: %v", err)
		}
	}
}

func TestLaunch(t *testing.T) {
	fmt.Println(runtime.Version())
	one := must(Launch())(t)
	two := must(Launch(LaunchOptions{BrowserTypeLaunchOptions: playwright.BrowserTypeLaunchOptions{Args: []string{"--lang=en"}}}))(t)
	for name, browser := range map[string]playwright.Browser{"first": one, "second": two} {
		t.Run(name, func(t *testing.T) {
			checkViewports(t, browser)
			closeTwice(t, func() error { return browser.Close() })
		})
	}
}

// Pages have no fixed viewport, unless the caller asks for one.
func checkViewports(t *testing.T, browser playwright.Browser) {
	page := must(browser.NewPage())(t)
	must(page.Goto("https://example.com"))(t)
	if title := must(page.Title())(t); title != "Example Domain" {
		t.Fatalf("title: %s", title)
	}
	if size := page.ViewportSize(); size.Width != 0 || must(page.Evaluate("`${innerWidth}x${innerHeight}`"))(t) == "1280x720" {
		t.Fatalf("viewport of NewPage(): %v", size)
	}
	context := must(browser.NewContext(playwright.BrowserNewContextOptions{Locale: playwright.String("en-US")}))(t)
	if size := must(context.NewPage())(t).ViewportSize(); size.Width != 0 {
		t.Fatalf("viewport of NewContext(): %v", size)
	}
	for _, item := range []struct {
		name    string
		options playwright.BrowserNewPageOptions
		script  string
		want    any
	}{
		{"viewport", playwright.BrowserNewPageOptions{Viewport: &playwright.Size{Width: 400, Height: 300}}, "`${innerWidth}x${innerHeight}`", "400x300"},
		{"device scale factor", playwright.BrowserNewPageOptions{DeviceScaleFactor: playwright.Float(3)}, "devicePixelRatio", 3},
		{"no viewport", playwright.BrowserNewPageOptions{NoViewport: playwright.Bool(true)}, "1", 1},
		{"screen", playwright.BrowserNewPageOptions{Screen: &playwright.Size{Width: 1920, Height: 1080}}, "1", 1},
	} {
		t.Run(item.name, func(t *testing.T) {
			page := must(browser.NewPage(item.options))(t)
			if got := must(page.Evaluate(item.script))(t); got != item.want {
				t.Fatalf("%s: %v, not %v", item.script, got, item.want)
			}
		})
	}
}

func TestLaunchPersistentContext(t *testing.T) {
	data := t.TempDir()
	for _, item := range []struct {
		name  string
		saved any
	}{{"new data", nil}, {"kept data", "kept"}} {
		t.Run(item.name, func(t *testing.T) {
			context := must(LaunchPersistentContext(data))(t)
			page := must(context.NewPage())(t)
			must(page.Goto("https://example.com"))(t)
			if size := page.ViewportSize(); size.Width != 0 {
				t.Fatalf("viewport: %v", size)
			}
			if value := must(page.Evaluate("localStorage.getItem('check')"))(t); value != item.saved {
				t.Fatalf("saved data: %v", value)
			}
			must(page.Evaluate("localStorage.setItem('check', 'kept')"))(t)
			closeTwice(t, func() error { return context.Close() })
		})
	}
	t.Run("own viewport", func(t *testing.T) {
		option := playwright.BrowserTypeLaunchPersistentContextOptions{Viewport: &playwright.Size{Width: 400, Height: 300}}
		context := must(LaunchPersistentContext(data, option))(t)
		if size := must(context.NewPage())(t).ViewportSize(); size.Width != 400 {
			t.Fatalf("viewport: %v", size)
		}
		closeTwice(t, func() error { return context.Close() })
	})
}

func TestLaunchFails(t *testing.T) {
	t.Setenv("TABKOALA_BROWSER_PATH", "")
	for _, item := range []struct {
		name, want string
		path       *string
	}{
		{"wrong path", "executable doesn't exist", playwright.String("/nope")},
		{"no path", "not released yet", nil},
	} {
		t.Run(item.name, func(t *testing.T) {
			_, err := Launch(LaunchOptions{BrowserTypeLaunchOptions: playwright.BrowserTypeLaunchOptions{ExecutablePath: item.path}})
			if err == nil || !strings.Contains(err.Error(), item.want) {
				t.Fatalf("error: %v", err)
			}
		})
	}
}

// test/cloud.mjs runs this and checks the output.
func TestCloud(t *testing.T) {
	if os.Getenv("CLOUD_CASES") == "" {
		t.Skip("needs test/cloud.mjs")
	}
	var cases []struct {
		Proxy    *playwright.Proxy
		Headless *bool
	}
	if err := json.Unmarshal([]byte(os.Getenv("CLOUD_CASES")), &cases); err != nil {
		t.Fatal(err)
	}
	for _, item := range cases {
		result := map[string]any{}
		browser, err := Launch(LaunchOptions{
			BrowserTypeLaunchOptions: playwright.BrowserTypeLaunchOptions{Proxy: item.Proxy, Headless: item.Headless},
			Cloud:                    true,
		})
		if err != nil {
			result["error"] = err.Error()
			var own *Error
			if errors.As(err, &own) {
				result["code"] = own.Code
			}
		} else {
			page := must(browser.NewPage())(t)
			must(page.Goto("data:text/html,<title>cloud</title>"))(t)
			result["title"] = must(page.Title())(t)
			result["size"] = must(page.Evaluate("`${innerWidth}x${innerHeight}`"))(t)
			for range 2 {
				if err := browser.Close(); err != nil {
					t.Errorf("close: %v", err)
				}
			}
		}
		fmt.Printf("RESULT %s\n", must(json.Marshal(result))(t))
	}
}

// test/install.mjs runs this. It ends the process, so that nothing goes to stdout.
func TestInstall(t *testing.T) {
	if flag.Arg(0) != "install" {
		t.Skip("needs test/install.mjs")
	}
	path, err := Install()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Fprintln(os.Stderr, "Installed:", path)
	os.Exit(0)
}
