package tabkoala

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"time"

	"github.com/mxschmitt/playwright-go"
)

// The same texts in every language. test/cloud-errors.json has them too.
var cloudErrors = map[string]string{
	"invalid_key":       `The API key is not valid. Run "tabkoala login" again, or check TABKOALA_API_KEY.`,
	"account_blocked":   "This account is blocked. Write to support@tabkoala.com.",
	"cloud_not_enabled": "This account does not have access to the cloud yet.",
	"proxy_required":    "The cloud needs your own proxy. Set the proxy option.",
	"invalid_proxy":     "The proxy address is not valid. Use http, https, socks5 or socks5h, with a host and a port.",
	"proxy_failed":      "The proxy does not work. Check its address, user name and password.",
	"concurrency_limit": "This account cannot run more cloud browsers at the same time. Close one first.",
	"too_many_requests": "This account started too many cloud browsers. Try again later.",
	"monthly_limit":     "This account has used its cloud time for this month. It resets on the 1st (UTC).",
	"cloud_busy":        "All cloud browsers are in use. Try again in a few minutes.",
	"cloud_disabled":    "The cloud is not open at the moment.",
}

func cloudError(code string) error { return &Error{Code: code, Message: cloudErrors[code]} }

var keyFormat = regexp.MustCompile(`^tk_[0-9a-f]{48}$`)

func launchCloud(option playwright.BrowserTypeLaunchOptions) (playwright.Browser, error) {
	start, err := prepareSession(option)
	if err != nil {
		return nil, err
	}
	// The driver first: its download takes a while, and a session counts from the moment it exists.
	pw, err := runPlaywright()
	if err != nil {
		return nil, err
	}
	connectURL, end, err := start()
	if err != nil {
		return nil, errors.Join(err, pw.Stop())
	}
	connected, err := pw.Chromium.ConnectOverCDP(connectURL)
	if err != nil {
		// The error can contain the address, which lets anyone use the session.
		end()
		return nil, errors.Join(&Error{Code: "connect_failed", Message: "Could not connect to the cloud browser."}, pw.Stop())
	}
	return &browser{Browser: connected, playwright: pw, end: end}, nil
}

// Checks the launch options for the cloud, and returns a function that starts a session with them.
func prepareSession(option playwright.BrowserTypeLaunchOptions) (func() (string, func(), error), error) {
	var names []string
	for fields, i := reflect.ValueOf(option), 0; i < fields.NumField(); i++ {
		if name := fields.Type().Field(i).Name; name != "Proxy" && !fields.Field(i).IsZero() {
			names = append(names, name)
		}
	}
	if len(names) > 0 {
		return nil, &Error{Code: "unsupported_option", Message: "The cloud option works only with the proxy option. Remove: " + strings.Join(names, ", ")}
	}
	proxy, err := proxyAddress(option.Proxy)
	if err != nil {
		return nil, err
	}
	key, err := readKey()
	if err != nil {
		return nil, err
	}

	return func() (string, func(), error) { return startSession(key, proxy) }, nil
}

func startSession(key, proxy string) (string, func(), error) {
	// The server waits up to 90 seconds for the browser.
	status, reply, err := request(key, http.MethodPost, "/v1/sessions", map[string]string{"proxy": proxy}, 100*time.Second)
	if err != nil {
		return "", nil, err
	}
	if status != http.StatusCreated || reply.ID == "" || reply.ConnectURL == "" {
		if text, known := cloudErrors[reply.Error]; known {
			return "", nil, &Error{Code: reply.Error, Message: text}
		}
		return "", nil, &Error{Code: "unexpected_reply", Message: fmt.Sprintf("The TabKoala server sent an unexpected reply (status %d).", status)}
	}
	// The session also ends without this, when the connection closes. This waits until the server knows it.
	// A status of 404 means that it has ended already.
	end := func() {
		status, _, err := request(key, http.MethodDelete, "/v1/sessions/"+reply.ID, nil, 30*time.Second)
		if err != nil || (status >= 300 && status != http.StatusNotFound) {
			fmt.Fprintln(os.Stderr, "Could not end the cloud session. It ends when its connection closes.")
		}
	}
	return reply.ConnectURL, end, nil
}

func proxyAddress(proxy *playwright.Proxy) (string, error) {
	if proxy == nil || proxy.Server == "" {
		return "", cloudError("proxy_required")
	}
	text := func(value *string) string {
		if value == nil {
			return ""
		}
		return *value
	}
	if text(proxy.Bypass) != "" {
		return "", &Error{Code: "unsupported_option", Message: "The cloud cannot bypass the proxy. Remove the bypass option."}
	}
	address := proxy.Server
	if !strings.Contains(address, "://") {
		address = "http://" + address
	}
	username, password := text(proxy.Username), text(proxy.Password)
	if username == "" && password == "" {
		return address, nil
	}
	if strings.Contains(address, "@") {
		return "", &Error{Code: "unsupported_option", Message: "The proxy address already has a user name. Remove it, or the username and password options."}
	}
	escape := func(value string) string { return strings.ReplaceAll(url.QueryEscape(value), "+", "%20") }
	return strings.Replace(address, "://", "://"+escape(username)+":"+escape(password)+"@", 1), nil
}

func readKey() (string, error) {
	key := os.Getenv("TABKOALA_API_KEY")
	if key == "" {
		home, err := homeDir()
		var file []byte
		if err == nil {
			file, err = os.ReadFile(filepath.Join(home, ".tabkoala", "key"))
		}
		if err != nil {
			return "", &Error{Code: "no_api_key", Message: `The cloud needs an API key. Run "tabkoala login", or set TABKOALA_API_KEY.`}
		}
		key = string(file)
	}
	key = strings.TrimSpace(key)
	// An HTTP library could repeat a key with a wrong character in its error message.
	if !keyFormat.MatchString(key) {
		return "", cloudError("invalid_key")
	}
	return key, nil
}

type sessionReply struct {
	ID         string `json:"id"`
	ConnectURL string `json:"connectUrl"`
	Error      string `json:"error"`
}

func request(key, method, route string, body any, limit time.Duration) (int, sessionReply, error) {
	var reply sessionReply
	unreachable := &Error{Code: "unreachable", Message: "Could not reach the TabKoala server."}
	api := os.Getenv("TABKOALA_API_URL")
	if api == "" {
		api = "https://api.tabkoala.com"
	}
	var content bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&content).Encode(body); err != nil {
			return 0, reply, err
		}
	}
	call, err := http.NewRequest(method, api+route, &content)
	if err != nil {
		return 0, reply, unreachable
	}
	call.Header.Set("Authorization", "Bearer "+key)
	call.Header.Set("Content-Type", "application/json")
	call.Header.Set("User-Agent", agent)
	client := http.Client{
		Timeout: limit,
		// Another server must not get the key or the proxy.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	response, err := client.Do(call)
	if err != nil {
		return 0, reply, unreachable
	}
	defer func() { _ = response.Body.Close() }()
	_ = json.NewDecoder(response.Body).Decode(&reply) // Without a readable reply, the status says enough.
	return response.StatusCode, reply, nil
}
