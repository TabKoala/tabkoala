# gem install ferrum
require "ferrum"

browser = Ferrum::Browser.new(url: "http://127.0.0.1:9222")
page = browser.create_page
page.go_to("https://example.com")
puts page.title
page.close
browser.quit # Only disconnects. "tabkoala serve" keeps the browser open.
