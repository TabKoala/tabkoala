#!/bin/sh
# Runs the examples, with one "tabkoala serve" on port 9222. Usage: examples/check.sh ruby php langchain ...
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
serve=
finish() {
  # The server needs its files until it has closed the browser.
  if [ -n "$serve" ]; then
    kill $serve 2>/dev/null || true
    wait $serve || true
  fi
  cd "$root"
  rm -rf "$tmp" || echo "Could not delete $tmp"
}
trap finish EXIT
all='ruby php rust claude-agent-sdk vercel-ai-sdk langchain stagehand browser-use'
test $# -gt 0 || {
  echo "Name the examples to run: $all"; exit 2
}

cp -R "$root/examples" "$tmp/examples"
mkdir "$tmp/js" && cd "$tmp/js"
npm pack --silent "$root/js/tabkoala" "$root/js/tabkoala-mcp"
npm init -y >/dev/null && npm install --silent --no-audit --no-fund ./*.tgz
node node_modules/tabkoala/cli.js serve >"$tmp/serve" &
serve=$!
until grep -q '^CDP endpoint: http://127.0.0.1:9222$' "$tmp/serve"; do
  kill -0 $serve || {
    echo "tabkoala serve did not start"; exit 1
  }
  sleep 1
done

agent() { # The arguments are the npm packages of the example. npx finds the packed tabkoala-mcp in this directory.
  cd "$tmp/js"
  npm install --silent --no-audit --no-fund "$@"
  cp "$tmp/examples/agents/$name.mjs" . && node "$name.mjs"
}

for name; do
  expected='Example Domain'
  cd "$tmp/examples"
  case $name in
  ruby)
    cd ruby
    export GEM_HOME="$tmp/gems"
    gem install --silent --no-document ferrum
    title=$(ruby example.rb)
    ;;
  php)
    cd php
    composer require --quiet --no-interaction chrome-php/chrome
    title=$(php example.php)
    ;;
  rust)
    cd rust
    cargo build --quiet
    title=$(target/debug/tabkoala-example)
    ;;
  # The agent examples use no model and no key.
  claude-agent-sdk)
    expected='tabkoala connected'
    title=$(CLAUDE_CONFIG_DIR="$tmp/claude" agent @anthropic-ai/claude-agent-sdk)
    ;;
  vercel-ai-sdk)
    title=$(agent ai @ai-sdk/mcp)
    ;;
  langchain)
    title=$(agent langchain @langchain/core @langchain/langgraph @langchain/mcp-adapters)
    ;;
  stagehand)
    title=$(agent @browserbasehq/stagehand)
    ;;
  browser-use)
    expected='browser-use connected'
    title=$(ANONYMIZED_TELEMETRY=false uv run --quiet --no-project --python 3.12 --with browser-use==1.0.12 agents/browser-use.py)
    ;;
  *)
    echo "There is no example $name. The examples are: $all"; exit 2
    ;;
  esac
  test "$title" = "$expected" || {
    echo "$name example printed: $title"; exit 1
  }
  echo "$name example ok"
done
# No example may close the browser.
kill -0 $serve
echo "all examples passed"
