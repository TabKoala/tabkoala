#!/bin/sh
# Pack, install and run every package from its built artifact. Needs Node.js, uv, .NET, a JDK and Go.
# The browser is not released yet, so Google Chrome stands in for it. Needs a network connection.
# TEST_JAVA is the java that runs the Java check. CSHARP_RUNS is how often the C# check runs.
set -eu
root=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
pids=
finish() {
  for pid in $pids; do kill "$pid" 2>/dev/null || true; done
  rm -rf "$tmp" || echo "Could not delete $tmp"
}
trap finish EXIT
export TABKOALA_BROWSER_PATH="${TABKOALA_BROWSER_PATH:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
test -x "$TABKOALA_BROWSER_PATH" || {
  echo "Set TABKOALA_BROWSER_PATH to a Chromium-based browser."; exit 1
}

# On Windows this runs in Git Bash, without the checks that need Unix signals or file modes.
windows='' scripts=bin separator=: grace=0 home=$HOME mvnw=./mvnw
case $(uname) in MINGW* | MSYS*)
  windows=1 scripts=Scripts separator=';' grace=10
  root=$(cygpath -m "$root") tmp=$(cygpath -ml "$tmp") home=$(cygpath -m "$HOME")
  # Without an unzip command, ./mvnw downloads the .tar.gz and then compares it with the checksum of the .zip.
  mvnw=./mvnw.cmd
  ;;
esac

install_js() {
  mkdir "$tmp/js" && cd "$tmp/js"
  npm pack --silent "$root/js/tabkoala" "$root/js/tabkoala-mcp"
  npm init -y >/dev/null && npm install --silent --no-audit --no-fund ./*.tgz
  cp "$root/test/browser.mjs" "$root/test/processes.mjs" "$root/test/launch.mjs" \
    "$root/test/commands.mjs" "$root/test/cloud.mjs" "$root/test/cloud-errors.json" "$root/test/killed.mjs" "$root/test/install.mjs" "$root/test/mcp-download.mjs" .
  node "$root/test/readme.mjs" js "$tmp/js/readme.mjs"
}

install_python() {
  for name in tabkoala tabkoala-mcp; do
    uv build --quiet --wheel "$root/python/$name" --out-dir "$tmp/wheels"
  done
  uv venv --quiet "$tmp/py"
  uv pip install --quiet --python "$tmp/py" "$tmp"/wheels/*.whl
  node "$root/test/readme.mjs" python "$tmp/readme.py"
}

install_csharp() {
  # No build processes that keep running afterwards.
  export MSBUILDDISABLENODEREUSE=1 UseSharedCompilation=false DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1
  dotnet pack "$root/csharp" -v quiet --artifacts-path "$tmp/csharp-pack" -o "$tmp/nuget"
  mkdir "$tmp/csharp" && cp "$root"/test/csharp/* "$tmp/csharp"
  # A new package folder, so that an older build of the same version is not used.
  mkdir -p "$home/.nuget/packages"
  NUGET_PACKAGES="$tmp/nuget-packages" dotnet build "$tmp/csharp" -v quiet -o "$tmp/csharp/out" \
    "-p:RestoreAdditionalProjectSources=$tmp/nuget" "-p:RestoreFallbackFolders=$home/.nuget/packages"
  mkdir "$tmp/csreadme" && cp "$root/test/csharp/Launch.csproj" "$tmp/csreadme"
  node "$root/test/readme.mjs" csharp "$tmp/csreadme/Program.cs"
  NUGET_PACKAGES="$tmp/nuget-packages" dotnet build "$tmp/csreadme" -v quiet -o "$tmp/csreadme/out" \
    "-p:RestoreAdditionalProjectSources=$tmp/nuget" "-p:RestoreFallbackFolders=$home/.nuget/packages"
}

install_java() {
  (cd "$root/java" && $mvnw -q -B clean package dependency:build-classpath "-Dmdep.outputFile=$tmp/classpath")
  mkdir "$tmp/java"
  classpath="$root/java/target/tabkoala-0.1.0.jar$separator$(cat "$tmp/classpath")"
  javac --release 8 -cp "$classpath" -d "$tmp/java" "$root/test/Launch.java"
  printf '%s\n' "$tmp/java$separator$classpath" >"$tmp/classpath"
  mkdir "$tmp/javareadme"
  node "$root/test/readme.mjs" java "$tmp/javareadme/Readme.java"
  javac --release 8 -cp "$classpath" -d "$tmp/javareadme" "$tmp/javareadme/Readme.java"
  env -u TABKOALA_BROWSER_PATH "${TEST_JAVA:-java}" -cp "$(cat "$tmp/classpath")" Launch bare
}

install_go() {
  cd "$root/go" && go vet ./... && go test -c -o "$tmp/go.test.exe" .
  mkdir "$tmp/goreadme" && cd "$tmp/goreadme"
  node "$root/test/readme.mjs" go main.go
  printf 'module readme\n\ngo 1.22\n\nrequire github.com/TabKoala/tabkoala/go v0.0.0\n\nreplace github.com/TabKoala/tabkoala/go => %s\n' "$root/go" >go.mod
  go mod tidy && go build -o "$tmp/goreadme.exe" .
}

timed() { # $1 = language. How long installing its package takes is part of the time from nothing to the first page.
  start=$(date +%s)
  "install_$1"
  echo $(($(date +%s) - start)) >"$tmp/$1.seconds"
}

# Playwright puts the browser profile in the temporary directory. With its own directory for each check,
# the command line of a browser shows which check started it.
own_tmp() { # $1 = name
  export MARK="$tmp/t/$1/"
  mkdir -p "$MARK"
  export TMPDIR="$MARK" TEMP="$MARK" TMP="$MARK"
}

limit() { # Runs a command for at most 5 minutes. macOS has no timeout command.
  if command -v timeout >/dev/null; then timeout 300 "$@"; else perl -e 'alarm shift; exec @ARGV' 300 "$@"; fi
}

check_launch() { # $1 = name, the rest = launch() check
  name=$1 && shift
  own_tmp "$name"
  # Chrome can hang in a macOS system call when it starts on a very busy machine.
  limit "$@" || {
    echo "$name launch failed, or took over 5 minutes"; exit 1
  }
  node "$root/test/processes.mjs" $grace
  echo "$name launch ok"
}

check_cloud() { # $1 = name, the rest = arguments of cloud.mjs
  name=$1 && shift
  own_tmp "$name-cloud"
  limit node "$tmp/js/cloud.mjs" "$@" || {
    echo "$name cloud failed, or took over 5 minutes"; exit 1
  }
  node "$root/test/processes.mjs" $grace
  echo "$name cloud ok"
}

check_cli() { # $1 = name, $2 = bin directory, $3 and $4 = ports of the fake servers
  bin=$2 port=$3 deny=$4
  work="$tmp/check-$1" && mkdir "$work"
  test "$("$bin/tabkoala" --version)" = "0.1.0"
  test "$("$bin/tabkoala-mcp" --version)" = "0.1.0"
  "$bin/tabkoala" doctor | grep -q '^system '
  "$bin/tabkoala" --help >"$work/help"
  "$bin/tabkoala" serve --help >"$work/serve-help"
  "$bin/tabkoala-mcp" --help >"$work/mcp-help"
  if "$bin/tabkoala" nope 2>/dev/null; then
    echo "unknown command must fail"; exit 1
  fi

  mkdir "$work/home"
  HOME="$work/home" TABKOALA_API_URL=http://127.0.0.1:$port "$bin/tabkoala" login >"$work/out"
  grep -q ABCD2345 "$work/out"
  test "$(cat "$work/home/.tabkoala/key")" = "tk_$(printf '1%.0s' $(seq 48))"
  # shellcheck disable=SC2012 # one file with a known name
  test "$(ls -l "$work/home/.tabkoala/key" | cut -c1-10)" = "-rw-------"
  if HOME="$work/none" TABKOALA_API_URL=http://127.0.0.1:$deny "$bin/tabkoala" login >/dev/null 2>"$work/err"; then
    echo "a cancelled login must fail"; exit 1
  fi
  grep -q 'you chose Cancel' "$work/err"
  test ! -e "$work/none/.tabkoala/key"
}

check_commands() { # The same arguments as check_cli
  if [ -z "$windows" ]; then check_cli "$@"; fi
  (own_tmp "$1-serve" && node "$tmp/js/browser.mjs" "$2" serve) &
  serve=$!
  (own_tmp "$1-mcp" && node "$tmp/js/browser.mjs" "$2" mcp) &
  mcp=$!
  failed=0
  wait $serve || failed=1
  wait $mcp || failed=1
  test $failed = 0
  echo "$1 commands ok"
}

# Runs each argument as a command at the same time as the others. Sets any_failed if one of them fails.
# Do not call it with || or in a condition: the shell then goes on after an error inside the commands.
any_failed=0
together() {
  jobs=
  for command; do
    (eval "$command") &
    jobs="$jobs $!"
  done
  for job in $jobs; do wait "$job" || any_failed=1; done
}

for port in 8797 8799; do
  node "$root/test/fake-server.mjs" $port &
  pids="$pids $!"
  DENY=1 node "$root/test/fake-server.mjs" $((port + 1)) &
  pids="$pids $!"
done

# No check may ask the real website for a browser.
export TABKOALA_DOWNLOAD_URL=http://127.0.0.1:8797/browser.json

node "$root/test/registry.mjs"
together 'timed js' 'timed python' 'timed csharp' 'timed java' 'timed go'
test $any_failed = 0
# shellcheck disable=SC2016 # together evaluates these commands later
together \
  'check_launch js node "$tmp/js/launch.mjs"' \
  'check_launch python "$tmp/py/$scripts/python" "$root/test/launch.py"' \
  'for run in $(seq ${CSHARP_RUNS:-1}); do check_launch csharp dotnet "$tmp/csharp/out/Launch.dll"; done' \
  'check_launch java "${TEST_JAVA:-java}" -cp "$(cat "$tmp/classpath")" Launch' \
  'check_launch go "$tmp/go.test.exe"' \
  'check_commands js "$tmp/js/node_modules/.bin" 8797 8798' \
  'check_commands python "$tmp/py/$scripts" 8799 8800'
# Afterwards, so that they do not slow down the checks above. They also run when one of those failed.
# shellcheck disable=SC2016 # together evaluates these commands later
together \
  'check_cloud js launch node "$tmp/js/launch.mjs" cloud' \
  'check_cloud python launch "$tmp/py/$scripts/python" "$root/test/launch.py" cloud' \
  'check_cloud python-async launch "$tmp/py/$scripts/python" "$root/test/launch.py" cloud-async' \
  'check_cloud csharp launch dotnet "$tmp/csharp/out/Launch.dll" cloud' \
  'check_cloud java launch "${TEST_JAVA:-java}" -cp "$(cat "$tmp/classpath")" Launch cloud' \
  'check_cloud go launch "$tmp/go.test.exe" -test.run TestCloud' \
  'check_cloud js-mcp mcp "$tmp/js/node_modules/.bin"' \
  'check_cloud python-mcp mcp "$tmp/py/$scripts"' \
  '(own_tmp js-install && CLIENT=js node "$tmp/js/install.mjs" node "$tmp/js/node_modules/tabkoala/cli.js" install -- node "$tmp/js/launch.mjs")' \
  '(own_tmp python-install && CLIENT=python node "$tmp/js/install.mjs" "$tmp/py/$scripts/tabkoala" install -- "$tmp/py/$scripts/python" "$root/test/launch.py")' \
  '(own_tmp csharp-install && CLIENT=csharp node "$tmp/js/install.mjs" dotnet "$tmp/csharp/out/Launch.dll" install -- dotnet "$tmp/csharp/out/Launch.dll")' \
  '(own_tmp java-install && CLIENT=java node "$tmp/js/install.mjs" "${TEST_JAVA:-java}" -cp "$(cat "$tmp/classpath")" Launch install -- "${TEST_JAVA:-java}" -cp "$(cat "$tmp/classpath")" Launch)' \
  '(own_tmp js-mcp-download && node "$tmp/js/mcp-download.mjs" "$tmp/js/node_modules/.bin")' \
  '(own_tmp python-mcp-download && node "$tmp/js/mcp-download.mjs" "$tmp/py/$scripts")' \
  '(own_tmp go-install && CLIENT=go node "$tmp/js/install.mjs" "$tmp/go.test.exe" -test.run TestInstall install)'
# After everything else, so that the times are not slowed down.
node "$root/test/fromzero.mjs" "$tmp" \
  js node "$tmp/js/readme.mjs" -- \
  python "$tmp/py/$scripts/python" "$tmp/readme.py" -- \
  csharp dotnet "$tmp/csreadme/out/Launch.dll" -- \
  java "${TEST_JAVA:-java}" -cp "$tmp/javareadme$separator$(cat "$tmp/classpath")" Readme -- \
  go "$tmp/goreadme.exe" || any_failed=1
# The install commands of the READMEs, as written, against a fresh clone.
# On Windows, "bash" alone can be the one of WSL.
if [ -n "$windows" ]; then TEST_BASH=$(cygpath -m "$(command -v bash)") && export TEST_BASH; fi
(own_tmp clone && node "$root/test/clone.mjs" "$tmp/clone") || any_failed=1
# Reports only, never fails. Skipped on macOS, where Chrome stays open.
if [ "$(uname)" != Darwin ]; then (own_tmp killed && node "$tmp/js/killed.mjs"); fi
test $any_failed = 0 || {
  echo "some checks failed"; exit 1
}
if [ -z "$windows" ]; then
  for help in help serve-help mcp-help; do cmp "$tmp/check-js/$help" "$tmp/check-python/$help"; done
fi
echo "all checks passed"
