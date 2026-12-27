#!/bin/bash
# Prepares a fresh Debian machine to run dev servers. It holds no secret and opens no port.
set -euo pipefail
[ -f /var/lib/upwind-remote-ready ] && exit 0
version=v24.24.0
cd /tmp
file=node-$version-linux-x64.tar.xz
curl -fsSLO "https://nodejs.org/dist/$version/$file"
curl -fsSL "https://nodejs.org/dist/$version/SHASUMS256.txt" | grep " $file\$" | sha256sum -c -
apt-get update -q && apt-get install -qy xz-utils git
tar -xJf "$file" -C /usr/local --strip-components=1
npm install -g pnpm@10.28.0
# A dev server watches one directory each, and several worktrees pass the default.
echo 'fs.inotify.max_user_watches=1048576' >/etc/sysctl.d/90-upwind-remote.conf
sysctl -q --system
touch /var/lib/upwind-remote-ready
