# Ubuntu 24.04 guest-root SSH environment for Fly Machines.
# Includes the native Pterodactyl Panel runtime stack. This is still a
# container-based microVM workload; it is not a privileged KVM guest.
FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    openssh-server sudo bash ca-certificates curl wget gnupg lsb-release software-properties-common \
    iproute2 iputils-ping net-tools nano vim git python3-full python3-pip python3-yaml \
    iptables kmod uidmap cgroup-tools libcap2-bin fuse3 fuse-overlayfs slirp4netns \
    python3-venv pipx build-essential cron rsync unzip zip jq procps tini supervisor \
    nginx mariadb-server redis-server certbot \
    php8.3 php8.3-cli php8.3-common php8.3-gd php8.3-mysql php8.3-mbstring \
    php8.3-bcmath php8.3-xml php8.3-fpm php8.3-curl php8.3-zip php8.3-intl \
    php8.3-readline php8.3-opcache \
    && mkdir -p /run/sshd /run/mysqld /run/redis /data /data/mysql /data/redis /data/workspace /root/.ssh \
    && chown -R mysql:mysql /run/mysqld /data/mysql \
    && chown -R redis:redis /run/redis /data/redis \
    && sed -ri 's/^#?Port .*/Port 2222/' /etc/ssh/sshd_config \
    && sed -ri 's/^#?PermitRootLogin .*/PermitRootLogin yes/' /etc/ssh/sshd_config \
    && sed -ri 's/^#?PubkeyAuthentication .*/PubkeyAuthentication yes/' /etc/ssh/sshd_config \
    && sed -ri 's/^#?PasswordAuthentication .*/PasswordAuthentication yes/' /etc/ssh/sshd_config \
    && sed -ri 's/^#?KbdInteractiveAuthentication .*/KbdInteractiveAuthentication no/' /etc/ssh/sshd_config \
    && printf '\nAllowTcpForwarding yes\nX11Forwarding no\nMaxAuthTries 3\nMaxStartups 10:30:60\nLoginGraceTime 30\n' >> /etc/ssh/sshd_config \
    && printf '\n[mysqld]\ndatadir=/data/mysql\nbind-address=127.0.0.1\n\n[client]\nsocket=/run/mysqld/mysqld.sock\n' > /etc/mysql/mariadb.conf.d/99-toyin-cloud.cnf \
    && sed -i 's|^dir .*|dir /data/redis|' /etc/redis/redis.conf \
    && sed -i 's|^daemonize .*|daemonize no|' /etc/redis/redis.conf \
    && sed -i 's|^supervised .*|supervised no|' /etc/redis/redis.conf \
    && printf '\nappendonly yes\n' >> /etc/redis/redis.conf \
    && add-apt-repository -y ppa:ondrej/php \
    && apt-get update \
    && apt-get install -y --only-upgrade php8.3 php8.3-cli php8.3-common php8.3-gd php8.3-mysql php8.3-mbstring php8.3-bcmath php8.3-xml php8.3-fpm php8.3-curl php8.3-zip php8.3-intl php8.3-readline php8.3-opcache \
    && php -r 'exit(version_compare(PHP_VERSION, "8.3.36", ">=") ? 0 : 1);' \
    && printf '\nsession.upload_progress.enabled = Off\n' >/etc/php/8.3/fpm/conf.d/99-toyin-security.ini \
    && printf '\nsession.upload_progress.enabled = Off\n' >/etc/php/8.3/cli/conf.d/99-toyin-security.ini \
    && rm -rf /var/lib/apt/lists/*

# Install the real Docker Engine in the guest. Fly Machines do not expose the
# guest CAP_NET_ADMIN needed for Docker bridge/NAT firewall rules, so dockerd
# is configured without bridge networking and Wings uses host networking.
# Wings requires a working daemon,
# not merely the Docker CLI. It is launched under Supervisor because Fly Machines
# do not boot a conventional systemd PID 1.
RUN install -m 0755 -d /etc/apt/keyrings \
    && curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc \
    && chmod a+r /etc/apt/keyrings/docker.asc \
    && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable" > /etc/apt/sources.list.d/docker.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin \
    && test -x /usr/sbin/iptables-legacy \
    && test -x /usr/sbin/ip6tables-legacy \
    && update-alternatives --set iptables /usr/sbin/iptables-legacy \
    && update-alternatives --set ip6tables /usr/sbin/ip6tables-legacy \
    && iptables --version | grep -q legacy \
    && ip6tables --version | grep -q legacy \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /data/docker /run/docker

# Composer 2 for installing Pterodactyl Panel's PHP dependencies.
RUN curl -fsSL https://getcomposer.org/installer -o /tmp/composer-setup.php \
    && php /tmp/composer-setup.php --install-dir=/usr/local/bin --filename=composer \
    && rm -f /tmp/composer-setup.php \
    && composer --version

# Ubuntu 24.04 ships an older Node.js; install Node.js 22 LTS for app workloads.
RUN curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && node --version && npm --version \
    && rm -rf /var/lib/apt/lists/*
COPY supervisord.conf /etc/supervisor/supervisord.conf
COPY entrypoint.sh /usr/local/sbin/mtc-vps-entrypoint
COPY capability-check.sh /usr/local/bin/toyin-capability-check
COPY wings-wrapper.sh /usr/local/sbin/toyin-wings-wrapper
RUN chmod 0755 /usr/local/sbin/mtc-vps-entrypoint /usr/local/bin/toyin-capability-check /usr/local/sbin/toyin-wings-wrapper
EXPOSE 2222 80 443 2022 8080 19132/tcp 19132/udp 25565/tcp 25565/udp 27015/tcp 27015/udp
ENTRYPOINT ["/usr/bin/tini","--","/usr/local/sbin/mtc-vps-entrypoint"]
