# GitHub + Docker / Railway deployment

Upload the contents of this ZIP to the root of your existing GitHub repository.
Build from the repository root using the included Dockerfile.

## Required production setup

1. Attach a durable volume at exactly `/data` before starting the service.
2. Copy the variables from `.env.example` into the hosting provider's secret/environment settings.
3. Set `DATA_DIR=/data`, `SQLITE_PATH=/data/data.sqlite` and `REQUIRE_PERSISTENT_DATA=true`.
4. Keep `SESSION_SECRET` and `FLY_TOKEN_ENCRYPTION_KEY` unchanged across all redeployments. For an existing release, retain the exact old encryption key; do not generate a new one.
5. Deploy with `npm start` (the Dockerfile entrypoint handles this) and configure `/api/health` as the health check.

Railway users: attach a Railway Volume to the service at `/data`. Do not rely on the container filesystem. The service deliberately refuses to start without the mounted volume in production.

## Local Docker Compose

```sh
cp .env.example .env
# Edit .env and generate SESSION_SECRET / FLY_TOKEN_ENCRYPTION_KEY as documented.
docker compose up -d --build
docker compose logs -f m-toyin-cloud
```

The named `mt_cloud_data` volume stores the database and backups. Do not run
`docker compose down -v` unless you intend to erase all persistent customer data.

## Backups

Automatic verified SQLite backups are stored in `/data/backups` after startup
and daily; the newest 14 are retained. Run `npm run backup` for a manual backup.
See README.md for the restore procedure.

## Important limits

Fly Machines are container-based microVMs, not conventional KVM VPSs.
Docker/Wings support is conditional on live checks inside an actual Fly Machine.
The app health check does not certify Fly token validity, provisioning, game
container startup, or Panel-to-Wings connectivity.


## Fly Machine Docker networking compatibility

The VPS image selects Ubuntu's `iptables-legacy` and `ip6tables-legacy` frontends before starting Docker. This addresses Fly Machine deployments where the `iptables-nft` frontend fails while Docker creates its bridge NAT chain. The GitHub Actions test now checks that Docker can create and use a bridge network, not only that `docker info` responds.

A successful GitHub Actions run is not proof that the deployed Fly Machine has the required kernel/network permissions. Run `/usr/local/bin/toyin-capability-check` on the actual Fly Machine and require `DOCKER_DAEMON=yes`, `DOCKER_NETWORK=yes`, and `DOCKER_BRIDGE=yes` before enabling Wings.
