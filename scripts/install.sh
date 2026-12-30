#!/bin/sh
# Manual: sh install.sh [--release v0.2.0] [--target /path/to/htdr.AppImage]
# Updater: --source verified-package --sha256 digest --target existing-install --wait-pid PID --restart [--ready-file PATH]
# Trust model: HTTPS GitHub Releases + SHA-256, not an independent publisher signature.
set -eu

fail() { printf '%s\n' "htdr: $*" >&2; exit 1; }
source_file= checksum= target= wait_pid= release= ready_file= restart=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --source|--sha256|--target|--wait-pid|--release|--ready-file)
      [ "$#" -ge 2 ] || fail "Missing value for $1"
      case "$1" in
        --source) source_file=$2;; --sha256) checksum=$2;; --target) target=$2;;
        --wait-pid) wait_pid=$2;; --release) release=$2;; --ready-file) ready_file=$2;;
      esac
      shift 2;;
    --restart) restart=1; shift;;
    --help) printf '%s\n' 'Usage: sh install.sh [--release vX.Y.Z] [--target PATH] [--restart]' 'Close htdr before manual installation. Existing backups and user libraries are preserved.'; exit 0;;
    *) fail "Unknown option: $1";;
  esac
done

case "$(uname -s)/$(uname -m)" in
  Linux/x86_64) platform=linux; triple=x86_64-unknown-linux-gnu; suffix=.AppImage;;
  Linux/aarch64|Linux/arm64) platform=linux; triple=aarch64-unknown-linux-gnu; suffix=.AppImage;;
  Darwin/arm64) platform=macos; triple=aarch64-apple-darwin; suffix=.app.tar.gz;;
  Darwin/x86_64) platform=macos; triple=x86_64-apple-darwin; suffix=.app.tar.gz;;
  *) fail 'Unsupported platform or architecture';;
esac
if [ -z "$target" ]; then
  if [ "$platform" = macos ]; then target=$HOME/Applications/htdr.app
  else target=${XDG_DATA_HOME:-$HOME/.local/share}/htdr/htdr.AppImage; fi
fi
case "$target" in /*) ;; *) fail 'Target must be an absolute path';; esac
[ ! -L "$target" ] || fail 'Target must not be a symbolic link'
if [ "$platform" = macos ]; then
  [ "${target##*/}" = htdr.app ] || fail 'macOS target must be named htdr.app'
fi

download_dir= stage= lock= backup= installed=0 had_previous=0
relaunch_target() {
  if [ "$platform" = macos ]; then open "$target" || true
  else env -u APPDIR -u APPIMAGE -u LD_LIBRARY_PATH -u LD_PRELOAD "$target" >"$parent/htdr-launch.log" 2>&1 & fi
}
finish() {
  code=$?
  trap - EXIT HUP INT TERM
  if [ "$code" -ne 0 ]; then
    if [ "$installed" -eq 1 ]; then
      if [ -e "$target" ]; then mv "$target" "$target.failed.$(date +%s).$$"; fi
      if [ "$had_previous" -eq 1 ]; then mv "$backup" "$target"; fi
      printf '%s\n' 'htdr: Installation failed; previous installation restored.' >&2
    fi
    if [ "$restart" -eq 1 ] && [ -e "$target" ]; then
      relaunch_target
    fi
  fi
  if [ -n "$stage" ] && [ -d "$stage" ]; then rm -rf "$stage" || true; fi
  if [ -n "$download_dir" ] && [ -d "$download_dir" ]; then rm -rf "$download_dir" || true; fi
  if [ -n "$lock" ] && [ -d "$lock" ]; then rmdir "$lock" 2>/dev/null || true; fi
  exit "$code"
}
trap finish EXIT
trap 'exit 1' HUP INT TERM

if [ -z "$source_file" ]; then
  [ -z "$checksum" ] || fail '--sha256 requires --source'
  command -v curl >/dev/null || fail 'curl is required'
  base=https://github.com/Mind-Ext/htdr
  if [ -z "$release" ]; then
    resolved=$(curl --proto '=https' --proto-redir '=https' -fsSL -o /dev/null -w '%{url_effective}' "$base/releases/latest")
    case "$resolved" in "$base"/releases/tag/*) release=${resolved##*/};; *) fail 'Unexpected release redirect';; esac
  fi
  version=${release#v}
  printf '%s\n' "$version" | LC_ALL=C grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' || fail 'Expected a stable release tag'
  asset=htdr-$version-$triple$suffix
  download_dir=$(mktemp -d "${TMPDIR:-/tmp}/htdr-download.XXXXXXXX")
  chmod 700 "$download_dir"
  source_file=$download_dir/$asset
  url=$base/releases/download/$release/$asset
  curl --proto '=https' --proto-redir '=https' -fsSL "$url" -o "$source_file"
  checksum=$(curl --proto '=https' --proto-redir '=https' -fsSL "$url.sha256")
fi
[ -f "$source_file" ] || fail 'Package does not exist'
printf '%s\n' "$checksum" | LC_ALL=C grep -Eq '^[a-f0-9]{64}$' || fail 'A SHA-256 digest is required'
if command -v sha256sum >/dev/null; then actual=$(sha256sum "$source_file")
else actual=$(shasum -a 256 "$source_file"); fi
actual=${actual%% *}
[ "$actual" = "$checksum" ] || fail 'SHA-256 verification failed; installation unchanged'

parent=$(dirname "$target")
mkdir -p "$parent"
[ -w "$parent" ] || fail 'Installation is not writable; choose a per-user location'
lock=$parent/.htdr-install-lock
mkdir "$lock" 2>/dev/null || fail "Another installation is active (lock: $lock)"

# Prepare beside the target so the final rename stays on the same filesystem.
stage=$(mktemp -d "$parent/.htdr-stage.XXXXXXXX")
chmod 700 "$stage"
if [ "$platform" = macos ]; then
  tar -tzf "$source_file" >"$stage/entries"
  awk '/(^\/|(^|\/)\.\.($|\/))/ {exit 1} !/^htdr\.app(\/|$)/ {exit 1}' "$stage/entries" || fail 'Invalid app archive paths'
  tar -xzf "$source_file" -C "$stage"
  replacement=$stage/htdr.app
  [ -x "$replacement/Contents/MacOS/htdr" ] || fail 'Archive has no htdr executable'
  [ -f "$replacement/Contents/Resources/dist/daemon.mjs" ] || fail 'Archive has no daemon bundle'
else
  replacement=$stage/htdr.AppImage
  cp "$source_file" "$replacement"
  chmod 755 "$replacement"
  magic=$(od -An -tx1 -N4 "$replacement" | tr -d ' \n')
  [ "$magic" = 7f454c46 ] || fail 'Package is not an ELF AppImage'
fi

if [ -n "$wait_pid" ]; then
  case "$wait_pid" in *[!0-9]*|'') fail 'Invalid parent PID';; esac
  [ "$wait_pid" -gt 1 ] || fail 'Invalid parent PID'
fi

# Signal the tray that all preflight/staging checks succeeded so it can exit safely.
if [ -n "$ready_file" ]; then
  printf 'ready\n' >"$ready_file"
fi

if [ -n "$wait_pid" ]; then
  attempts=0
  while kill -0 "$wait_pid" 2>/dev/null; do
    attempts=$((attempts + 1))
    [ "$attempts" -le 120 ] || fail 'Timed out waiting for htdr to exit'
    sleep 1
  done
fi
# Neither mode terminates another tray instance or an independently launched CLI daemon.
if command -v pgrep >/dev/null && pgrep -u "$(id -u)" -x htdr >/dev/null; then fail 'Quit htdr before installing'; fi

backup=$target.backup.$(date +%s).$$
[ ! -e "$backup" ] || fail 'Backup path already exists'
if [ -e "$target" ]; then mv "$target" "$backup"; had_previous=1; fi
installed=1
mv "$replacement" "$target"
# Smoke-test the installed CLI before considering the replacement successful.
if [ "$platform" = macos ]; then
  "$target/Contents/MacOS/htdr" --version
else
  env -u APPDIR -u APPIMAGE -u LD_LIBRARY_PATH -u LD_PRELOAD "$target" --appimage-extract-and-run --version
fi
installed=0

# Retain only the most recent backup and remove the staged download package.
for old in "$target".backup.*; do
  if [ -e "$old" ] && [ "$old" != "$backup" ]; then
    rm -rf "$old" || true
  fi
done
if [ -n "$wait_pid" ] && [ -f "$source_file" ]; then
  rm -f "$source_file" || true
fi

printf '%s\n' "htdr installed at $target"
if [ "$had_previous" -eq 1 ]; then printf '%s\n' "Previous version retained at $backup"; fi
if [ "$restart" -eq 1 ]; then
  relaunch_target
fi
