# Docker on M•Toyin Cloud Fly Machines

Fly Machines run this image as a guest microVM, but the guest does not have the `CAP_NET_ADMIN` permission needed for Docker to program bridge/NAT firewall rules. The previous `iptables-legacy` selection did not grant that kernel capability and therefore could not fix `iptables: Permission denied`.

This image now starts Docker with `--iptables=false --ip6tables=false --ip-masq=false --bridge=none`. Docker's built-in `host` network remains available. Wings is wrapped so its persistent `/etc/pterodactyl/config.yml` is set to:

```yaml
docker:
  network:
    name: host
    network_mode: host
    driver: host
```

The Fly app publishes only the explicitly configured TCP and UDP game ports (the current default is 19132, 25565, and 27015). A game server must bind to one of those allocated ports. Host networking removes Docker network isolation: containers share the Machine network namespace and can reach services listening on loopback. This profile is intended for a dedicated Machine controlled by one customer, not a shared multi-tenant node.

The GitHub Actions startup test now checks Docker host networking rather than bridge creation. It still uses `--privileged` for the outer CI test container; that CI-only flag does not grant capabilities to a deployed Fly Machine.

A successful GitHub build is not proof of Fly runtime compatibility. After publishing, create a fresh Machine and run `toyin-capability-check`; require `DOCKER_DAEMON=yes`, `DOCKER_RUN=yes`, `DOCKER_HOST_NETWORK=yes`, and `DOCKER_NETWORK=yes`. Then verify Wings starts and a test game process can bind to an allocated TCP/UDP port.
