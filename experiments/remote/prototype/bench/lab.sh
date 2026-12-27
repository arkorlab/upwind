#!/usr/bin/env bash
# Makes one Linux machine look like two: a developer's machine and a remote one, each in its own
# network namespace, joined by the emulated link of ../netem. Needs root, Go, openssh-server, iproute2.
#
#   bench/lab.sh up       start the link, a `remote` user and an SSH server only that link reaches
#   bench/lab.sh net <rtt ms> <Mbit/s, 0 = no limit> <loss %> <jitter ms>
#   bench/lab.sh local <command>    run on the developer's side
#   bench/lab.sh remote <command>   run on the remote side
#   bench/lab.sh down
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
work=${UR_LAB:-/tmp/ur-lab}
node_bin=${UR_NODE_BIN:-$(dirname "$(command -v node)")}
pnpm_bin=$(dirname "$(command -v pnpm)")

case ${1:-} in
  up)
    mkdir -p "$work" /run/sshd
    (cd "$here/netem" && go build -o "$work/netem" .)
    rm -f "$work/control"; mkfifo "$work/control"
    # Both ends of the FIFO stay open, so the emulator does not see an end of input between commands.
    setsid bash -c "exec 3<>'$work/control'; echo \$\$ >'$work/netem.pid'; exec '$work/netem' <&3 >'$work/netem.log' 2>&1" &
    until grep -q ready "$work/netem.log" 2>/dev/null; do sleep 0.05; done
    id remote >/dev/null 2>&1 || useradd -m -s /bin/bash -p '*' remote
    [ -f "$work/key" ] || ssh-keygen -q -t ed25519 -N '' -f "$work/key"
    [ -f "$work/host" ] || ssh-keygen -q -t ed25519 -N '' -f "$work/host"
    install -d -m 700 -o remote -g remote /home/remote/.ssh
    install -m 600 -o remote -g remote "$work/key.pub" /home/remote/.ssh/authorized_keys
    cat >"$work/sshd_config" <<CONF
ListenAddress 10.77.0.2
HostKey $work/host
PidFile $work/sshd.pid
PasswordAuthentication no
MaxSessions 50
MaxStartups 50
SetEnv PATH=$node_bin:$pnpm_bin:/usr/local/bin:/usr/bin:/bin
Subsystem sftp internal-sftp
CONF
    ip netns exec ur-remote /usr/sbin/sshd -f "$work/sshd_config"
    cat >"$work/ssh_config" <<CONF
Host lab
  HostName 10.77.0.2
  User remote
  IdentityFile $work/key
  IdentitiesOnly yes
  UserKnownHostsFile $work/known_hosts
  StrictHostKeyChecking accept-new
  LogLevel ERROR
CONF
    ;;
  net) shift; echo "$*" >"$work/control"; sleep 0.1 ;;
  local) shift; exec ip netns exec ur-local "$@" ;;
  remote) shift; exec ip netns exec ur-remote "$@" ;;
  down)
    kill "$(cat "$work/sshd.pid")" "$(cat "$work/netem.pid")" 2>/dev/null || true
    ip netns del ur-local; ip netns del ur-remote
    ;;
  *) sed -n '2,11p' "$0"; exit 1 ;;
esac
