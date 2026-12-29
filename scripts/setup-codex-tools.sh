#!/usr/bin/env bash
# Codex Cloud, Linux x86_64. No root privileges, downloaded scripts or shell hooks.
set -euo pipefail
umask 077
[[ $(uname -sm) == "Linux x86_64" ]] || { echo 'Unsupported RTK target' >&2; exit 1; }
version=1.4.0
asset=rtk-oss-x86_64-unknown-linux-musl.tar.gz
archive_sha=73a40ba6c7a1c4d2dc92f59976dfb043203e52d714d20efc906297a254a7a838
binary_sha=faf20ef02acf73d62a9201936423a556f02ca4735277d87bea4523dcbc76daf2
dest="$HOME/.local/bin"
config="${XDG_CONFIG_HOME:-$HOME/.config}/rtk/config.toml"
verify() { printf '%s  %s\n' "$1" "$2" | sha256sum --check --status || { echo "RTK checksum mismatch: $2" >&2; exit 1; }; }
mkdir -p "$dest"
if [[ ! -e "$dest/rtk" && ! -L "$dest/rtk" ]]; then
  tmp=$(mktemp -d "$dest/.rtk.XXXXXXXX")
  trap 'rm -rf -- "$tmp"' EXIT
  archive=${RTK_ARCHIVE:-"$tmp/$asset"}
  if [[ -z ${RTK_ARCHIVE:-} ]]; then
    curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
      --max-time 60 "https://github.com/rtk-ai/rtk/releases/download/v$version/$asset" -o "$archive"
  fi
  verify "$archive_sha" "$archive"
  tar -xOzf "$archive" rtk > "$tmp/rtk"
  verify "$binary_sha" "$tmp/rtk"
  chmod 755 "$tmp/rtk"
  ln "$tmp/rtk" "$dest/rtk"
fi
verify "$binary_sha" "$dest/rtk"
if [[ ! -e "$config" && ! -L "$config" ]]; then
  mkdir -p "$(dirname "$config")"
  (set -C; printf '[telemetry]\nenabled = false\n[retriever]\nmode = "disabled"\n' > "$config")
fi
export PATH="$dest:$PATH"
rtk --version
state=$(rtk config)
for pair in 'telemetry enabled = false' 'retriever mode = "disabled"'; do
  section=${pair%% *}
  grep -A1 -Fx "[$section]" <<< "$state" | grep -Fxq "${pair#* }" || {
    echo "Check $section settings in $config before using RTK. Existing settings preserved." >&2
    exit 1
  }
done
