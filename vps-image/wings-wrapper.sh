#!/usr/bin/env bash
set -euo pipefail
CONFIG=/etc/pterodactyl/config.yml
# Wings normally creates a bridge network, which requires CAP_NET_ADMIN and
# iptables NAT. Fly Machines do not expose that capability to this guest.
# This is a dedicated per-customer Machine, so use host networking instead.
if [[ -f "$CONFIG" ]]; then
  python3 - "$CONFIG" <<'PYCODE'
import os, pathlib, stat, sys, tempfile, yaml
path = pathlib.Path(sys.argv[1])
with path.open("r", encoding="utf-8") as f:
    cfg = yaml.safe_load(f) or {}
docker = cfg.setdefault("docker", {})
network = docker.setdefault("network", {})
network["name"] = "host"
network["network_mode"] = "host"
network["driver"] = "host"
mode = stat.S_IMODE(path.stat().st_mode)
fd, tmp = tempfile.mkstemp(prefix=".wings-config-", dir=str(path.parent))
try:
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        yaml.safe_dump(cfg, f, sort_keys=False)
    os.chmod(tmp, mode)
    os.replace(tmp, path)
except Exception:
    try: os.unlink(tmp)
    except OSError: pass
    raise
print("Wings network configured: host mode (Docker bridge/NAT not available on this Fly guest).")
PYCODE
else
  echo "Wings config not present yet; starting Wings without network override." >&2
fi
exec /usr/local/bin/wings-real "$@"
