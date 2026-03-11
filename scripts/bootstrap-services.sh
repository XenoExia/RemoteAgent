#!/bin/sh
set -eu

PROJECT_DIR="/home/xenozy/project/opencode-telegram-bridge"
UNIT_SOURCE_DIR="$PROJECT_DIR/deploy/systemd"
UNIT_TARGET_DIR="$HOME/.config/systemd/user"
TARGET_NAME="opencode-telegram-stack.target"

mkdir -p "$UNIT_TARGET_DIR"
install -m 0644 "$UNIT_SOURCE_DIR/opencode-serve.service" "$UNIT_TARGET_DIR/opencode-serve.service"
install -m 0644 "$UNIT_SOURCE_DIR/opencode-telegram-bridge.service" "$UNIT_TARGET_DIR/opencode-telegram-bridge.service"
install -m 0644 "$UNIT_SOURCE_DIR/$TARGET_NAME" "$UNIT_TARGET_DIR/$TARGET_NAME"

systemctl --user daemon-reload
systemctl --user enable "$TARGET_NAME" >/dev/null
systemctl --user start "$TARGET_NAME"

wait_for_active() {
  service_name="$1"
  attempts=0
  while [ "$attempts" -lt 20 ]; do
    if [ "$(systemctl --user is-active "$service_name" 2>/dev/null || true)" = "active" ]; then
      return 0
    fi
    attempts=$((attempts + 1))
    sleep 1
  done

  printf '%s\n' "Service failed to become active: $service_name" >&2
  systemctl --user status "$service_name" --no-pager >&2 || true
  return 1
}

wait_for_active opencode-serve.service
wait_for_active opencode-telegram-bridge.service
