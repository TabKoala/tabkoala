// Package tabkoala starts TabKoala, the browser for AI agents.
package tabkoala

import (
	"errors"
	"io"
	"os"
	"sync"

	"github.com/mxschmitt/playwright-go"
)

type browser struct {
	playwright.Browser
	playwright *playwright.Playwright
	end        func() // Ends a cloud session.
	once       sync.Once
	closeErr   error
}

// LaunchOptions are the options of Playwright's Chromium.Launch, and Cloud.
type LaunchOptions struct {
	playwright.BrowserTypeLaunchOptions
	// Cloud runs the browser in the cloud, through the proxy in Proxy. No other option works with it.
	// The cloud is not open yet.
	Cloud bool
}

// Launch starts the browser and returns Playwright's Browser.
//
// The first call downloads the Playwright driver, but no browser, to the user's cache directory.
func Launch(options ...LaunchOptions) (playwright.Browser, error) {
	if len(options) == 0 {
		options = make([]LaunchOptions, 1)
	}
	option := options[0].BrowserTypeLaunchOptions
	if options[0].Cloud {
		return launchCloud(option)
	}
	path, err := findBrowser(option.ExecutablePath)
	if err != nil {
		return nil, err
	}
	option.ExecutablePath = &path

	pw, err := runPlaywright()
	if err != nil {
		return nil, err
	}
	launched, err := pw.Chromium.Launch(option)
	if err != nil {
		return nil, errors.Join(err, pw.Stop())
	}
	return &browser{Browser: launched, playwright: pw, end: func() {}}, nil
}

// LaunchPersistentContext takes the arguments of Playwright's Chromium.LaunchPersistentContext and returns its BrowserContext.
func LaunchPersistentContext(userDataDir string, options ...playwright.BrowserTypeLaunchPersistentContextOptions) (playwright.BrowserContext, error) {
	var option playwright.BrowserTypeLaunchPersistentContextOptions
	if len(options) > 0 {
		option = options[0]
	}
	option.NoViewport = ownViewport([]playwright.BrowserNewContextOptions{{
		Viewport: option.Viewport, NoViewport: option.NoViewport, Screen: option.Screen,
		DeviceScaleFactor: option.DeviceScaleFactor, IsMobile: option.IsMobile,
	}}).NoViewport
	path, err := findBrowser(option.ExecutablePath)
	if err != nil {
		return nil, err
	}
	option.ExecutablePath = &path

	pw, err := runPlaywright()
	if err != nil {
		return nil, err
	}
	launched, err := pw.Chromium.LaunchPersistentContext(userDataDir, option)
	if err != nil {
		return nil, errors.Join(err, pw.Stop())
	}
	return &persistent{BrowserContext: launched, playwright: pw}, nil
}

type persistent struct {
	playwright.BrowserContext
	playwright *playwright.Playwright
	once       sync.Once
	closeErr   error
}

func (c *persistent) Close(options ...playwright.BrowserContextCloseOptions) error {
	c.once.Do(func() { c.closeErr = errors.Join(c.BrowserContext.Close(options...), c.playwright.Stop()) })
	return c.closeErr
}

func runPlaywright() (*playwright.Playwright, error) {
	run := &playwright.RunOptions{SkipInstallBrowsers: true, Stdout: io.Discard, Stderr: os.Stderr}
	if pw, err := playwright.Run(run); err == nil {
		return pw, nil
	}
	if err := playwright.Install(run); err != nil {
		return nil, err
	}
	return playwright.Run(run)
}

func (b *browser) Close(options ...playwright.BrowserCloseOptions) error {
	b.once.Do(func() {
		b.closeErr = b.Browser.Close(options...)
		b.end()
		b.closeErr = errors.Join(b.closeErr, b.playwright.Stop())
	})
	return b.closeErr
}

func (b *browser) NewContext(options ...playwright.BrowserNewContextOptions) (playwright.BrowserContext, error) {
	return b.Browser.NewContext(ownViewport(options))
}

func (b *browser) NewPage(options ...playwright.BrowserNewPageOptions) (playwright.Page, error) {
	context := make([]playwright.BrowserNewContextOptions, len(options))
	for i, option := range options {
		context[i] = playwright.BrowserNewContextOptions(option)
	}
	return b.Browser.NewPage(playwright.BrowserNewPageOptions(ownViewport(context)))
}

// Playwright's own default is a fixed 1280x720 viewport, which does not match the window or the screen.
func ownViewport(options []playwright.BrowserNewContextOptions) playwright.BrowserNewContextOptions {
	var option playwright.BrowserNewContextOptions
	if len(options) > 0 {
		option = options[0]
	}
	if option.Viewport == nil && option.NoViewport == nil && option.Screen == nil && option.DeviceScaleFactor == nil && option.IsMobile == nil {
		option.NoViewport = playwright.Bool(true)
	}
	return option
}
