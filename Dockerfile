# Ubuntu 24.04 guest-root SSH environment for Fly Machines.
# This is a container-based microVM workload, not a KVM guest OS.
FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    openssh-server sudo bash ca-certificates curl wget gnupg lsb-release \
    iproute2 iputils-ping net-tools nano vim git python3-full python3-pip \
    python3-venv pipx build-essential cron rsync unzip zip jq procps tini supervisor \
    && mkdir -p /run/sshd /data /workspace /root/.ssh \
    && sed -ri 's/^#?Port .*/Port 2222/' /etc/ssh/sshd_config \
    && sed -ri 's/^#?PermitRootLogin .*/PermitRootLogin yes/' /etc/ssh/sshd_config \
    && sed -ri 's/^#?PubkeyAuthentication .*/PubkeyAuthentication yes/' /etc/ssh/sshd_config \
    && sed -ri 's/^#?PasswordAuthentication .*/PasswordAuthentication yes/' /etc/ssh/sshd_config \
    && sed -ri 's/^#?KbdInteractiveAuthentication .*/KbdInteractiveAuthentication no/' /etc/ssh/sshd_config \
    && printf '\nAllowTcpForwarding yes\nX11Forwarding no\nMaxAuthTries 3\nMaxStartups 10:30:60\nLoginGraceTime 30\n' >> /etc/ssh/sshd_config \
    && rm -rf /var/lib/apt/lists/*

# Ubuntu 24.04 ships an older Node.js; install the current Node.js 22 LTS line.
RUN curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && node --version && npm --version \
    && rm -rf /var/lib/apt/lists/*
COPY supervisord.conf /etc/supervisor/supervisord.conf
COPY entrypoint.sh /usr/local/sbin/mtc-vps-entrypoint
RUN chmod 0755 /usr/local/sbin/mtc-vps-entrypoint
EXPOSE 2222
ENTRYPOINT ["/usr/bin/tini","--","/usr/local/sbin/mtc-vps-entrypoint"]
