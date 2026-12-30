#!/bin/sh
# Starts the virtual display, then replaces itself with the command, so that signals reach it
# (xvfb-run would not forward them).
set -e

number="${DISPLAY#:}"

# left behind when the container is stopped: Xvfb would refuse to start
rm -f "/tmp/.X${number}-lock" "/tmp/.X11-unix/X${number}"

Xvfb "$DISPLAY" -screen 0 1280x720x24 -nolisten tcp >/dev/null 2>&1 &

tries=0
until [ -e "/tmp/.X11-unix/X${number}" ]; do
  tries=$((tries + 1))
  if [ "$tries" -gt 50 ]; then
    echo "Xvfb did not start on display $DISPLAY" >&2
    exit 1
  fi
  sleep 0.1
done

exec "$@"
