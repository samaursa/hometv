#!/bin/sh
set -eu

fail() {
    printf '%s\n' "$*" >&2
    exit 1
}

case "${1:-}" in
    '' | --verify) [ "$#" -le 1 ] || fail 'Usage: sh HomeTV-Mint.run [--verify]' ;;
    *) fail 'Usage: sh HomeTV-Mint.run [--verify]' ;;
esac

umask 077
stage=$(mktemp -d)
desktop_temp=
trap 'rm -rf -- "$stage"; if [ -n "$desktop_temp" ]; then rm -f -- "$desktop_temp"; fi' EXIT
trap 'exit 1' HUP INT TERM
payload_line=$(LC_ALL=C awk '/^__HOMETV_PAYLOAD__$/ { print NR + 1; exit }' "$0")
[ -n "$payload_line" ] || fail 'The installer payload is missing.'
tail -n "+$payload_line" "$0" > "$stage/payload.tar.gz"
if ! printf '%s  %s\n' '@PAYLOAD_SHA256@' "$stage/payload.tar.gz" | sha256sum -c --status; then
    fail 'The installer payload is damaged. Copy the complete installer again.'
fi
tar -xzf "$stage/payload.tar.gz" -C "$stage" HomeTV-Library.swbn launch-library-mint.sh
bundle="$stage/HomeTV-Library.swbn"
launcher="$stage/launch-library-mint.sh"

if [ "${1:-}" = --verify ]; then
    printf '%s\n' 'Installer payload verified.'
    exit
fi

[ "$(uname -s)" = Linux ] || fail 'Run this installer on Linux Mint.'
[ "$(id -u)" -ne 0 ] || fail 'Run the installer as your normal desktop user.'
if [ "${XDG_SESSION_TYPE:-x11}" != x11 ] || [ -z "${DISPLAY:-}" ]; then
    fail 'Sign in to a Mint X11 desktop session, then run the installer there.'
fi
command -v google-chrome-stable >/dev/null || fail 'Install Google Chrome, then run this installer again.'
if ! command -v wmctrl >/dev/null; then
    printf '%s' 'Install the Mint fullscreen helper (wmctrl) now? [y/N] '
    read -r answer || answer=
    case "$answer" in
        y | Y | yes | YES) sudo apt-get install -y wmctrl ;;
        *) fail 'Fullscreen startup requires wmctrl.' ;;
    esac
fi
if ! command -v wmctrl >/dev/null || ! wmctrl -m >/dev/null; then
    fail 'Could not connect to the X11 window manager.'
fi

data="${XDG_DATA_HOME:-$HOME/.local/share}/hometv"
autostart="${XDG_CONFIG_HOME:-$HOME/.config}/autostart"
mkdir -p -- "$data"
exec 9>"$data/mint-install.lock"
flock -n 9 || fail 'A HomeTV installer is already running for this user.'

installed_bundle() {
    for installed in "$data"/chrome/Default/iwa/*/main.swbn; do
        if [ -f "$installed" ] && cmp -s -- "$bundle" "$installed"; then
            return 0
        fi
    done
    return 1
}

has_installed_bundle() {
    for installed in "$data"/chrome/Default/iwa/*/main.swbn; do
        [ ! -f "$installed" ] || return 0
    done
    return 1
}

if ! installed_bundle; then
    if has_installed_bundle; then
        # Chrome's command-line installer rejects an app whose signed ID already exists.
        update_bundle="$data/HomeTV-Library-update.swbn"
        install -m 600 "$bundle" "$update_bundle"
        printf '%s\n' 'An older HomeTV is installed. Close its window if it is open.' \
            'In the Chrome IWA Developer Tool window, select Update beside HomeTV Library.' \
            "Choose this file: $update_bundle"
        sh "$launcher" --setup 9>&- > "$data/install-chrome.log" 2>&1 &
        for attempt in $(seq 1 300); do
            installed_bundle && break
            sleep 1
        done
        installed_bundle || fail "Chrome did not finish updating HomeTV. Retry with Update and select $update_bundle, then run this installer again."
    else
        printf '%s\n' 'Installing HomeTV in its dedicated Chrome profile.'
        sh "$launcher" --install "$bundle" 9>&- > "$data/install-chrome.log" 2>&1 &
        for attempt in $(seq 1 60); do
            installed_bundle && break
            sleep 0.5
        done
        installed_bundle || fail "Chrome did not confirm installation of the bundled version. Chrome log at $data/install-chrome.log"
    fi
fi

printf '%s\n' 'Opening HomeTV fullscreen.'
sh "$launcher" 9>&- || fail 'Chrome installed HomeTV but the window could not be made fullscreen. Login startup has not been added.'

# Prepare files on the same filesystems as their destinations before replacing them.
install -m 700 "$launcher" "$data/launch-library-mint.sh.new"
mv -f -- "$data/launch-library-mint.sh.new" "$data/launch-library-mint.sh"
mkdir -p -- "$autostart"
desktop_temp=$(mktemp "$autostart/.hometv-library.XXXXXX")
entry_path=$(printf '%s' "$data/launch-library-mint.sh" | sed 's/\\/\\\\\\\\/g; s/["$`]/\\\\&/g; s/%/%%/g')
cat > "$desktop_temp" <<EOF
[Desktop Entry]
Type=Application
Name=HomeTV Library
Comment=Open HomeTV fullscreen when you sign in
Exec=/bin/sh "$entry_path"
Terminal=false
EOF
mv -f -- "$desktop_temp" "$autostart/hometv-library.desktop"
desktop_temp=
printf '%s\n' 'HomeTV is open and will launch fullscreen at login. Press Alt+F4 to return to the desktop.'
exit
__HOMETV_PAYLOAD__
