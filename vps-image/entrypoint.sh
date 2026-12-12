#!/usr/bin/env bash
set -euo pipefail
mkdir -p /run/sshd /run/mysqld /run/redis /run/docker /root/.ssh /data /data/workspace /data/mysql /data/redis /data/docker /data/containerd /data/letsencrypt /data/bin /data/supervisor /data/nginx /data/cron /data/pterodactyl
# Fly Machines do not grant the guest CAP_NET_ADMIN needed for Docker bridge/NAT
# rules. Docker therefore runs without its bridge and Wings is forced to host
# networking. Fly's service table publishes the selected TCP/UDP game ports.
echo "Docker networking mode: host (bridge/NAT disabled; Fly port mappings provide ingress)"
echo "iptables backend (diagnostic only): $(iptables --version 2>&1 || true)"
chown -R mysql:mysql /run/mysqld /data/mysql
chown -R redis:redis /run/redis /data/redis
if [[ ! -L /var/lib/containerd ]]; then rm -rf /var/lib/containerd; ln -s /data/containerd /var/lib/containerd; fi
if [[ ! -L /etc/letsencrypt ]]; then if [[ -d /etc/letsencrypt ]]; then cp -a /etc/letsencrypt/. /data/letsencrypt/ 2>/dev/null || true; rm -rf /etc/letsencrypt; fi; ln -s /data/letsencrypt /etc/letsencrypt; fi
mkdir -p /etc/pterodactyl /etc/nginx/sites-enabled /etc/supervisor/conf.d /etc/cron.d
[[ -f /data/wings/config.yml ]] && ln -sfn /data/wings/config.yml /etc/pterodactyl/config.yml
if [[ -f /data/bin/wings ]]; then
  install -m 755 /data/bin/wings /usr/local/bin/wings-real
  install -m 755 /usr/local/sbin/toyin-wings-wrapper /usr/local/bin/wings
fi
[[ -f /data/nginx/pterodactyl.conf ]] && ln -sfn /data/nginx/pterodactyl.conf /etc/nginx/sites-enabled/pterodactyl.conf
[[ -f /data/supervisor/wings.conf ]] && ln -sfn /data/supervisor/wings.conf /etc/supervisor/conf.d/wings.conf
[[ -f /data/supervisor/pteroq.conf ]] && ln -sfn /data/supervisor/pteroq.conf /etc/supervisor/conf.d/pteroq.conf
[[ -f /data/cron/toyin-certbot-renew ]] && ln -sfn /data/cron/toyin-certbot-renew /etc/cron.d/toyin-certbot-renew
[[ -f /data/cron/toyin-pterodactyl-schedule ]] && ln -sfn /data/cron/toyin-pterodactyl-schedule /etc/cron.d/toyin-pterodactyl-schedule
rm -f /etc/nginx/sites-enabled/default
if [[ -f /data/hosts.d/toyin-node ]]; then
  while read -r host_ip host_name; do
    [[ -n "$host_ip" && -n "$host_name" ]] || continue
    awk -v h="$host_name" '{keep=1; for(i=2;i<=NF;i++) if($i==h) keep=0; if(keep) print}' /etc/hosts >/tmp/toyin-hosts && cat /tmp/toyin-hosts >/etc/hosts
    printf '%s %s\n' "$host_ip" "$host_name" >>/etc/hosts
  done </data/hosts.d/toyin-node
fi
if [[ ! -d /data/mysql/mysql ]]; then
  echo "Initializing persistent MariaDB data directory..."
  mariadb-install-db --user=mysql --datadir=/data/mysql --skip-test-db >/dev/null
fi
chmod 700 /root/.ssh
if [[ -z "${SSH_AUTHORIZED_KEY:-}" ]]; then
  echo "SSH_AUTHORIZED_KEY is required; refusing to start without a customer key." >&2
  exit 1
fi
# Only the public key is injected. The customer's private key never leaves their device.
printf '%s\n' "$SSH_AUTHORIZED_KEY" > /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
if ! ssh-keygen -l -f /root/.ssh/authorized_keys >/dev/null 2>&1; then
  echo 'SSH_AUTHORIZED_KEY is not a valid OpenSSH public key; refusing to start.' >&2
  exit 1
fi
if [[ -z "${SSH_ROOT_PASSWORD:-}" || ${#SSH_ROOT_PASSWORD} -lt 24 ]]; then
  echo 'SSH_ROOT_PASSWORD must be set and contain at least 24 characters; refusing to start.' >&2
  exit 1
fi
printf 'root:%s\n' "$SSH_ROOT_PASSWORD" | chpasswd
unset SSH_ROOT_PASSWORD
chown -R root:root /root/.ssh
ssh-keygen -A
# Customer files survive Machine restarts/replacements only when kept on /data.
ln -sfn /data/workspace /root/workspace
rm -rf /workspace
ln -s /data/workspace /workspace
exec /usr/bin/supervisord -n -c /etc/supervisor/supervisord.conf
