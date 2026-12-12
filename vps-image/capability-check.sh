#!/usr/bin/env bash
set +e
echo "TOYIN_MACHINE_CAPABILITIES"
. /etc/os-release 2>/dev/null
echo "OS=${ID:-unknown} VERSION=${VERSION_ID:-unknown}"
echo "ARCH=$(uname -m)"
echo "UID=$(id -u)"
echo "SYSTEMD=$([ -d /run/systemd/system ] && echo yes || echo no)"
echo "SUPERVISOR=$(command -v supervisorctl >/dev/null 2>&1 && supervisorctl status >/dev/null 2>&1 && echo yes || echo no)"
echo "KVM=$([ -e /dev/kvm ] && echo yes || echo no)"
echo "DOCKER_CLI=$(command -v docker >/dev/null 2>&1 && echo yes || echo no)"
echo "DOCKER_SOCKET=$([ -S /var/run/docker.sock ] && echo yes || echo no)"
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  echo "DOCKER_DAEMON=yes"
  docker info --format 'DOCKER_CGROUP_DRIVER={{.CgroupDriver}} DOCKER_CGROUP_VERSION={{.CgroupVersion}}' 2>/dev/null
  docker run --rm hello-world >/dev/null 2>&1 && echo "DOCKER_RUN=yes" || echo "DOCKER_RUN=no"
  PROBE_NET="toyin-capability-probe-$$"
  docker network create "$PROBE_NET" >/dev/null 2>&1 && echo "DOCKER_NETWORK=yes" || echo "DOCKER_NETWORK=no"
  docker run --rm --network "$PROBE_NET" alpine:latest sh -c 'awk "NR>1 && \$2==\"00000000\" {ok=1} END {exit !ok}" /proc/net/route' >/dev/null 2>&1 && echo "DOCKER_BRIDGE=yes" || echo "DOCKER_BRIDGE=no"
  docker network rm "$PROBE_NET" >/dev/null 2>&1
  docker run --rm --privileged alpine:latest sh -c 'true' >/dev/null 2>&1 && echo "DOCKER_PRIVILEGED=yes" || echo "DOCKER_PRIVILEGED=no"
else
  echo "DOCKER_DAEMON=no"
  echo "DOCKER_RUN=no"
  echo "DOCKER_NETWORK=no"
  echo "DOCKER_PRIVILEGED=no"
  echo "DOCKER_BRIDGE=no"
fi
CGROUP_CONTROLLERS=$(cat /sys/fs/cgroup/cgroup.controllers 2>/dev/null)
echo "CGROUP_V2=$([ -f /sys/fs/cgroup/cgroup.controllers ] && echo yes || echo no)"
echo "CGROUP_MOUNTS=$(grep -c ' - cgroup' /proc/self/mountinfo 2>/dev/null)"
for controller in cpu memory pids; do
  if printf '%s\n' "$CGROUP_CONTROLLERS" | grep -qw "$controller" || grep -Eq " - cgroup .*${controller}" /proc/self/mountinfo; then echo "CGROUP_${controller^^}=yes"; else echo "CGROUP_${controller^^}=no"; fi
done
echo "DISK_ROOT=$(df -hP / | awk 'NR==2 {print $4 " available"}')"
echo "TOYIN_VPS_MEMORY_MB=${TOYIN_VPS_MEMORY_MB:-unset}"
echo "TOYIN_VPS_DISK_GB=${TOYIN_VPS_DISK_GB:-unset}"
echo "TOYIN_VPS_GAME_PORTS=${TOYIN_VPS_GAME_PORTS:-unset}"
echo "MEMORY=$(awk '/MemTotal/ {printf "%.1f GiB",$2/1048576}' /proc/meminfo)"
# Prefer the Fly-provided guest limit; cgroup limits are useful independent
# evidence when available. A cgroup controller existing alone is not proof
# that the allocated RAM value was successfully read.
CGROUP_MEMORY_BYTES="$(cat /sys/fs/cgroup/memory.max 2>/dev/null || true)"
if [[ "$CGROUP_MEMORY_BYTES" =~ ^[0-9]+$ ]] && (( CGROUP_MEMORY_BYTES > 0 )); then
  echo "CGROUP_MEMORY_LIMIT_MB=$((CGROUP_MEMORY_BYTES / 1048576))"
else
  CGROUP_MEMORY_BYTES="$(cat /sys/fs/cgroup/memory/memory.limit_in_bytes 2>/dev/null || true)"
  if [[ "$CGROUP_MEMORY_BYTES" =~ ^[0-9]+$ ]] && (( CGROUP_MEMORY_BYTES > 0 && CGROUP_MEMORY_BYTES < 9223372036854771712 )); then
    echo "CGROUP_MEMORY_LIMIT_MB=$((CGROUP_MEMORY_BYTES / 1048576))"
  else
    echo "CGROUP_MEMORY_LIMIT_MB=unavailable"
  fi
fi
if [[ "${TOYIN_VPS_MEMORY_MB:-}" =~ ^[0-9]+$ ]] && (( TOYIN_VPS_MEMORY_MB >= 4096 )); then
  echo "ALLOCATED_MEMORY_MB=$TOYIN_VPS_MEMORY_MB"
else
  echo "ALLOCATED_MEMORY_MB=unverified"
fi
