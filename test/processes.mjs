// Finds running processes with the text of MARK in their command line.
// Usage: MARK=<text> node processes.mjs <seconds>. Fails if some are still there after that time.
import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export const windows = process.platform === "win32";

// On a busy machine, Windows can list a process for half a minute after it has ended. Those do not count.
// The number of threads does not show it, and GetProcessById() may already say that there is no such process.
const query = String.raw`Get-CimInstance Win32_Process |
  Where-Object { $_.CommandLine -and $_.CommandLine.Replace('\', '/').Contains($env:MARK) } |
  ForEach-Object {
    $item = $_
    $ended = $false
    try {
      $process = [System.Diagnostics.Process]::GetProcessById($item.ProcessId)
      $ended = $process.HasExited -eq $true
      $process.Dispose()
    } catch {
      $ended = $_.Exception.GetBaseException() -is [System.ArgumentException]
    }
    if (-not $ended) { "$($item.ProcessId) parent=$($item.ParentProcessId) threads=$($item.ThreadCount) handles=$($item.HandleCount) $($item.CommandLine)" }
  }`;

export function find() {
  const [file, ...args] = windows ? ["powershell", "-NoProfile", "-Command", query] : ["pgrep", "-f", "--", process.env.MARK];
  const { status, stdout, stderr, error } = spawnSync(file, args, { encoding: "utf8" });
  // pgrep exits with 1 when nothing matches.
  if (error || stderr || status > (windows ? 0 : 1)) throw new Error(`${file} failed: ${error ?? stderr}`);
  return stdout.trim();
}

/** On Windows, seconds is the limit for the browser itself. Its crash handler ends only after Windows has removed the browser. */
export async function noneLeft(what, seconds) {
  for (const start = Date.now(); ; await sleep(100)) {
    const left = find();
    if (!left) return;
    const onlyChildren = windows && left.split(/\r?\n/).every((line) => line.includes("--type="));
    if (Date.now() - start >= (onlyChildren ? 120 : seconds) * 1000) throw new Error(`${what} left processes: ${left}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await noneLeft("launch()", Number(process.argv[2]));
