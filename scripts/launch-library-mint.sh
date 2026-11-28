#!/bin/sh
set -eu

profile="${XDG_DATA_HOME:-$HOME/.local/share}/hometv/chrome"
app_id=amanaadmhoaemgknljihkipoobmlhbco

launch_chrome() {
    google-chrome-stable "--user-data-dir=$profile" \
        --enable-features=IsolatedWebApps,IsolatedWebAppDevMode \
        --no-first-run --no-default-browser-check "$@"
}

if ! command -v google-chrome-stable >/dev/null; then
    printf '%s\n' 'Install Google Chrome on Mint first.' >&2
    exit 1
fi

case "${1:-}" in
    --setup)
        launch_chrome chrome://iwa-dev/
        exit
        ;;
    --install)
        [ "$#" -eq 2 ] || exit 2
        launch_chrome --no-startup-window "--install-isolated-web-app-from-file=$2"
        exit
        ;;
    '')
        ;;
    *)
        printf '%s\n' 'Usage: launch-library-mint.sh [--setup | --install BUNDLE]' >&2
        exit 2
        ;;
esac

if [ "${XDG_SESSION_TYPE:-x11}" != x11 ] || [ -z "${DISPLAY:-}" ]; then
    printf '%s\n' 'HomeTV fullscreen startup requires a Mint X11 desktop session.' >&2
    exit 1
fi
if ! command -v wmctrl >/dev/null; then
    printf '%s\n' 'Install wmctrl using Mint Software Manager or sudo apt install wmctrl.' >&2
    exit 1
fi

find_window() {
    wmctrl -lp | awk '$5 == "HomeTV" && $6 == "Library" && NF == 6 { print $1, $3 }' |
        while read -r window pid; do
            if [ -r "/proc/$pid/cmdline" ] &&
                tr '\000' '\n' < "/proc/$pid/cmdline" | grep -Fxq -- "--user-data-dir=$profile"; then
                printf '%s\n' "$window"
                return
            fi
        done
}

window=$(find_window)
if [ -z "$window" ]; then
    launch_chrome "--app-id=$app_id" &
    for attempt in $(seq 1 60); do
        window=$(find_window)
        [ -z "$window" ] || break
        sleep 0.5
    done
fi
if [ -z "$window" ]; then
    printf '%s\n' 'HomeTV did not open. Start with --setup and check that HomeTV Library is installed in this profile.' >&2
    exit 1
fi

wmctrl -i -r "$window" -b add,fullscreen
wmctrl -i -a "$window"
