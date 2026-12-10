#!/usr/bin/env bash
set -euo pipefail
mkdir -p /run/sshd /run/mysqld /run/redis /root/.ssh /data /data/workspace /data/mysql /data/redis
chown -R mysql:mysql /run/mysqld /data/mysql
chown -R redis:redis /run/redis /data/redis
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
