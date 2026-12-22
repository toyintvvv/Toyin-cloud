# M•Toyin Cloud

A self-hosted cloud control panel for Fly.io Machines. Customers connect their own Fly.io organization token; the platform does not pool the owner’s provider account.

> **Provider terms:** Each customer must connect their own Fly.io organization token. The panel never provisions customer servers from the owner’s shared Fly account; Fly.io bills the connected organization directly. Fly.io’s current Terms include internal-use and third-party-benefit restrictions. Before offering this control panel to unrelated customers, confirm that this BYO-organization model is permitted. Removing a local software switch does not override Fly.io’s contract or guarantee against suspension.

## Features in this codebase

- Username/password login; customer accounts are created and managed by the Telegram owner bot. The owner account is bootstrapped from environment variables.
- Per-customer Fly.io organization token storage (encrypted at rest), Machine creation and lifecycle actions.
- Per-user Machine caps and API rate limits.
- Docker image and Compose deployment with persistent SQLite storage.

## Quick start with Docker

1. Extract the ZIP and upload the **contents** of this folder to the root of a GitHub repository. `Dockerfile`, `package.json`, `src/` and `public/` must be at the repository root.
2. On your Docker host:

   ```sh
   cp .env.example .env
   ```

3. Edit `.env`. Generate the secrets on your own machine:

   ```sh
   openssl rand -hex 32   # SESSION_SECRET (or legacy JWT_SECRET)
   openssl rand -hex 32   # FLY_TOKEN_ENCRYPTION_KEY (64 hex chars; AES-256-GCM)
   ```

   Set a unique `OWNER_EMAIL`, `OWNER_USERNAME`, and `OWNER_PASSWORD` (12+ characters). Keep both secrets private and stable. Existing deployments using a 32-character legacy encryption key must keep that exact value; new deployments should use 64 hex characters. Changing `FLY_TOKEN_ENCRYPTION_KEY` makes already-encrypted Fly.io tokens and saved SSH credentials unreadable. Never commit `.env`.

4. Build and start:

   ```sh
   docker compose up -d --build
   docker compose logs -f m-toyin-cloud
   ```

5. Open `http://YOUR_SERVER_IP:3000`. Health endpoint: `/api/health`.

To update after pushing changes:

```sh
git pull
docker compose up -d --build
```

To stop without deleting data:

```sh
docker compose down
```

The named volume `mt_cloud_data` stores `/data/data.sqlite`. **Do not run `docker compose down -v`** unless you intend to erase the database.

## GitHub repository setup

- Upload the extracted folder contents, not the ZIP itself.
- Keep `.env.example`; `.gitignore` explicitly allows it while ignoring `.env` and other secret env files.
- Configure production secrets in the hosting provider's secret/environment settings, never in source code.
- Build using the repository root as the Docker build context and `Dockerfile` as the Dockerfile path.

## Render

A `render.yaml` blueprint is included. On browser reload or a Render cold start/restart, the dashboard reuses its long-lived login cookie, restores the last dashboard tab, and retries temporary startup/network failures instead of incorrectly sending the user to the login screen. The Fly token and VPS records are restored from the persistent SQLite database; they are not stored in browser local storage. SQLite data is durable only when a Render persistent disk is attached to the web service. In Render, open the service → Disks and verify a disk is attached with mount path exactly `/data`; the blueprint requests a 1 GB disk, but confirm it was actually created on the live service. Set `SQLITE_PATH=/data/data.sqlite`, `DATA_DIR=/data`, and `REQUIRE_PERSISTENT_DATA=true`. This release refuses to start if `/data` is not a mounted volume, instead of silently creating a new empty database on ephemeral storage. The Docker entrypoint fixes the mounted disk ownership before dropping privileges to the unprivileged `node` user. This build is SQLite-based, not PostgreSQL. Fly.io credentials, users, machine records, encrypted SSH passwords and keys are stored in SQLite. Keep the disk attached and never replace `JWT_SECRET` or `FLY_TOKEN_ENCRYPTION_KEY`; changing either can invalidate sessions or make encrypted provider credentials unreadable. If the old deployment had no persistent disk, data already lost during earlier restarts cannot be reconstructed from this new build; reconnect Fly.io and recreate missing records after persistence is verified. Back up `/data/data.sqlite` before replacing an existing service or disk. The owner account configured by `OWNER_EMAIL` has an unlimited VPS quota; every other account is limited to five VPSs.

## Security and operations

- Each customer connects their own Fly.io organization token; tokens are encrypted at rest using AES-256-GCM for new 64-hex-character keys (legacy 32-character keys remain AES-128-GCM compatible) and are never returned by the API after saving.
- Back up the persistent `/data` volume securely and test restore procedures.
- Restrict public access during initial testing. Add HTTPS at the reverse proxy/hosting layer.
- Review provider bills, quotas, API permissions, abuse reports and resource limits.
- Fly.io Machines are billable microVMs, not conventional KVM VPSs or bare metal. The guest image now includes Docker Engine and starts it under Supervisor; actual Docker/Wings support is conditional on live kernel, cgroup, networking and privileged-container checks. KVM-dependent workloads remain unsupported.

## Current limitations

- SQLite is used; there is no PostgreSQL migration in this package.
- No payment processing, invoicing, subscription billing, or automated renewal/payment collection. Per-server lifespan expiry deletes the Machine, attached volume and app on the next expiry sweep; account-level expiry retains its separate access-expiry behaviour.
- Fly.io API behavior, account permissions, regional capacity and pricing can change; validate them against your own organization.
- A successful HTTP health check only confirms that the web process is responding; it does not validate provider credentials or provisioning.


## Ubuntu 24.04 SSH machine provisioning

This release adds a customer-facing create-server flow. Each successful order creates a Fly Machine using the custom `vps-image/` Ubuntu 24.04 container image, a Fly Volume mounted at `/data`, IPv4 + IPv6 networking with a dedicated public IPv4 address, required for the UDP game-port profile. Each server receives a 1–3650 day lifespan and is automatically deleted with its attached volume and app after expiry. The backend generates an Ed25519 SSH key pair for each new server, injects only the public key, and stores the private key encrypted at rest so the authenticated customer can download it again or replace it later. The dashboard shows the allocated IP, `root` username, port, resource sizes and copyable SSH command. If SMTP is configured, the same connection summary is emailed to the registered account.

### Publish the Ubuntu SSH image

1. Push this repository to GitHub with the included `.github/workflows/publish-vps-image.yml` workflow.
2. In GitHub Packages, make `m-toyin-ubuntu-vps` public so Fly Machines can pull it without registry credentials.
3. Set Render environment variable `VPS_IMAGE=ghcr.io/toyintvvv/m-toyin-ubuntu-vps:latest`.
4. Set the SMTP variables (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`) if you want automatic email delivery. If SMTP is not configured, details still appear immediately in the dashboard and under My Machines.
5. No extra approval environment switch is required by this code. Every customer must connect their own Fly.io organization token, and the customer confirms that Fly.io will bill that organization directly before creating a server. Fly.io’s Terms contain internal-use and third-party-benefit restrictions; confirm that the intended control-panel use is permitted before offering it to unrelated customers.

### What this machine is—and is not

This is an **Ubuntu 24.04 guest running in a Fly Machine microVM**, with guest-root SSH on public TCP port 22. It is not a conventional KVM VPS or bare-metal host. Fly Machines use an ephemeral root filesystem; customer data must be stored on the attached `/data` volume (also available as `/root/workspace`). Fly Volumes are local to one Machine and are not replicated automatically.

The image includes Python 3, pip/pipx, Node.js 22, npm, PHP 8.3 with the Pterodactyl Panel extensions, Composer 2, MariaDB, Redis, NGINX, PHP-FPM, cron and Docker Engine. Services are supervised by Supervisor because the guest does not boot systemd. Docker, MariaDB and Redis data are stored on the attached `/data` volume. Public ports include SSH 22, HTTP 80, guest-NGINX HTTPS 443, internal Wings API 8080 proxied through HTTPS 443, SFTP 2022 and explicit TCP/UDP game ports 19132, 25565 and 27015. The image starts Docker Engine, but Wings is enabled only after live daemon, container, network and privileged-container tests. The Installer Bot creates a Panel node, configures Wings under Supervisor and imports verified entries from the official Pterodactyl game-eggs and generic-eggs repositories. Fly is limited to three explicitly mapped game ports (19132, 25565 and 27015) on TCP and UDP; port-range forwarding is not one-to-one and cannot carry arbitrary Wings allocations. UDP requires the dedicated IPv4 option. Full game catalog networking requires a conventional VPS with direct public port access. Create new Fly Machines after publishing this update so they receive the new resource metadata environment variables and the persistent Docker/Wings setup. Fly also announced that Machines registering UDP services do not receive the newer TCP checksum/segmentation offload improvement, which can affect throughput. KVM and nested virtualization are not provided; a real game-server launch and external Panel-to-Wings control test are still required before production claims.

The Pterodactyl-ready profile requires dual-stack networking: it requests a dedicated public IPv4 for UDP game traffic and attempts to allocate IPv6 as well. Fly may bill the connected organization for the Machine, volume and dedicated public IPv4. The selected per-server lifespan is enforced by a periodic sweep that deletes the Machine, its attached volume and its Fly app. This permanently destroys data on that volume. Review current Fly pricing and billing limits before provisioning.

### SSH access

The dashboard generates an Ed25519 key pair during provisioning. The private key is encrypted at rest using `FLY_TOKEN_ENCRYPTION_KEY`; authenticated customers can download it again from My VPS or replace it if compromised. On macOS/Linux, restrict its permissions with `chmod 600 server.pem`. Store persistent files in `/data` or `/root/workspace`; the root filesystem is temporary. Servers created before encrypted key storage was added do not have a recoverable saved key; use the dashboard’s Replace/Create SSH key action to rotate the key on those machines.

### Billing model

The connected Fly.io organization is the infrastructure payer. M•Toyin Cloud does not proxy Fly billing or guarantee a fixed Fly price. Any separate customer-facing subscription or markup must be implemented and disclosed independently.


## Owner-managed customer accounts (Telegram)

Set these Render environment variables:

- `BOT_TOKEN`: token from BotFather.
- `OWNER_ID`: your numeric Telegram user ID. Only this sender ID is authorized.
- `CHAT_ID`: optional private-chat ID restriction. If set, owner commands are accepted only in that private chat. Use `/id` in the bot to display your Telegram user ID and chat ID before setting these values.

Setup: first set `BOT_TOKEN` in Render and deploy. Message the bot privately with `/id`, then copy the returned user ID into `OWNER_ID` and the private chat ID into `CHAT_ID` (optional), then redeploy. The bot keeps `/id` available while `OWNER_ID` is blank; all management commands stay disabled until the owner ID is set. It uses long polling and stores its update offset in SQLite. It accepts management commands only in private chats, from the configured owner ID, and (if set) the configured chat ID. Run one Render web instance only while polling is enabled. Commands:

- `/create username password days [email]` — creates a customer login with an expiry date (1–3650 days); email is optional.
- `/setdays username days` — resets the customer's expiry from the current date.
- `/resetpass username newpassword` — changes a customer's panel password.
- `/delete username` — removes the account and attempts to delete its recorded Fly Machine, volume and app first.
- `/users` — lists customer accounts and expiry dates.

There is no public registration page or registration API. Customer accounts are created by the Telegram owner bot only. Account expiry blocks login and automatically stops recorded running Machines; volumes are retained and can continue to incur storage charges. Customer logins use username and password. Do not share the bot token or place it in source control.

## SSH key generation and recovery

When a server is launched, the backend generates a new Ed25519 key pair. Only the public key is injected into the Ubuntu image. The private key is encrypted at rest in the persistent SQLite database and can be downloaded again by the authenticated customer from My VPS. The dashboard also supports replacing a key; Fly.io updates the Machine configuration and restarts the Machine, after which the new private key is downloadable. Changing `FLY_TOKEN_ENCRYPTION_KEY` makes stored Fly tokens and saved private keys unreadable, so keep that secret stable and backed up.

The server form does not ask customers to paste an SSH public key. Fly.io allocates a dedicated public IPv4 address, maps public TCP port 22 to SSHD on internal port 2222, and the dashboard waits for the Machine to report `started` before showing the connection details. Servers created before encrypted key storage was added have no saved private key; use Replace/Create SSH key on the server card to install a new key. Expired customer accounts are blocked from logging in. Independently, each VPS lifespan is enforced on the next expiry sweep by deleting its Machine, attached volume and app.

## Provider account and billing model

Every customer connects their own Fly.io organization token. The platform does not use a shared owner token to create customer resources. Machines, dedicated IPv4 addresses and volumes are billed by Fly.io directly to the customer’s connected organization; this project does not calculate or collect those infrastructure charges. Customers must be authorized to use the connected organization and comply with Fly.io’s current Terms of Service. Fly Machines are container-based microVMs, not conventional KVM VPS instances.


## SSH login (root password and port 22)

Each new VPS receives a unique randomly generated root password (24 cryptographically random bytes, URL-safe encoded). The Ubuntu image enables root SSH password authentication and public-key authentication. Fly.io exposes TCP port 22 publicly and forwards it to the container SSH daemon. The dashboard displays the password after creation and provides an authenticated, no-cache endpoint to retrieve it later; the application database stores the password encrypted with the existing AES-GCM key. The private SSH key remains available as an optional second login method.

Connect with: `ssh root@PUBLIC_IPV4` (port 22). Enter the generated root password when prompted. Keep the password private; root password authentication on a public IP is more exposed to password-guessing attempts than key-only SSH. The image limits SSH authentication attempts and requires a long random password.

## My VPS dashboard and renewals

The **My VPS** screen uses the compact FlyHost server-card layout: a circular live remaining-time clock, host and copy control, SSH port/user, masked root password with Show/Hide and Copy, Fly app link, preset renewal buttons (+1/+3/+7/+14/+30 days), custom day renewal, and Delete server.

Renewal is handled by `POST /api/machines/:id/renew` with `{ "days": 7 }`. The server verifies ownership and validates 1–3650 days, then atomically extends the saved `expires_at` from the later of the current expiry or current time. The displayed clock reads the persisted expiry value; it is not a client-only timer. Expired machines are picked up by the background expiry sweep and the machine, volume, and app are deleted through the connected Fly.io organization. If Fly.io is unavailable, the sweep logs the failure and retries on its next run.

Deleting a server from the dashboard calls the existing authenticated machine-delete action, which removes the Fly Machine, attached volume, Fly app, and local record. Root passwords remain encrypted in SQLite and are only returned to the authenticated owner of that server when Show or Copy is used.


## Maximum Fly.io resources

The create-server form supports up to 128 GB RAM and a 500 GB persistent Fly Volume per Machine. The 128 GB option automatically selects Performance CPU with 16 vCPU; the backend rejects incompatible CPU/RAM combinations before provisioning. Fly.io availability is still subject to the connected organization, selected region, account limits, and billing authorization. A 500 GB volume is the documented per-volume maximum; volumes cannot be shared between Machines.


## Deployment build note (patched)

The repository Dockerfile builds from the checked-in `package.json`, `src/` and
`public/` directories directly. It does not expect a nested `Toyin-cloud.zip`
inside the repository. This avoids the previous Docker build-context failure.

## Fly.io capacity errors

Large Fly Machines can fail even when the app and volume were created
successfully: Fly must find a host with enough free capacity for the selected
CPU/RAM and the volume placement. The server creation route now retries this
specific capacity failure up to three times with a delay. It never silently
downgrades the requested resources. If capacity remains unavailable, the
request returns a clearer message recommending another region, a smaller
resource tier, or a later retry. Failed provisioning continues through the
existing cleanup path for the incomplete Machine, volume and app.


## Fixing Fly.io `unauthorized` errors

If the dashboard shows `unauthorized` while launching, the saved Fly.io token was rejected by Fly's API. In Fly.io, create a fresh **organization token** for the organization you intend to use (not a read-only token and not your Fly.io password). Copy the entire token and reconnect it in the dashboard. Tokens created by `fly tokens create org` normally begin with `FlyV1`; paste that prefix as part of the token. If you copied an `Authorization: Bearer ...` header, paste only the token value, not the header text. A revoked or expired token must be replaced. This release also normalizes pasted `Bearer` prefixes and returns a clearer provider error instead of the bare `unauthorized` message.


## SSH defaults (enforced for every newly created Machine)

Every Machine is provisioned with guest SSH username `root`. The guest sshd listens on TCP `2222`; the Fly.io public TCP service maps public port `22` to guest port `2222`. The dashboard, generated SSH command, root-password endpoint, database record and ready email expose `root:22`. The Telegram installer should therefore connect to the Machine's public IP on port 22 using username root and the generated root password. Do not change the guest sshd port to 22: the public port mapping is intentional and keeps the guest listener isolated behind Fly's forwarding layer.

Machine creation now waits for a valid SSH protocol banner on the public root:22 endpoint before returning a ready response. If sshd or the Fly TCP mapping is not live, the API reports a startup error instead of showing a false ready state.


## Pterodactyl / Wings provisioning update

The machine image installs Docker Engine and starts it under Supervisor with `/data/docker` as its persistent data root. `/usr/local/bin/toyin-capability-check` reports Docker daemon, container, bridge network, privileged-container and cgroup information. The Cloud machine passes its selected RAM, disk and game-port settings into guest environment metadata. The Installer Bot reads the allocated RAM instead of trusting host-wide `/proc/meminfo`, verifies the persistent `/data` volume, runs live Docker/cgroup checks, creates a location and node through the Panel Application API, adds the explicitly mapped TCP/UDP allocations, generates Wings configuration, starts Wings under Supervisor, and imports egg JSON from the official Pterodactyl game-eggs and generic-eggs repositories. If Docker checks fail, Panel installation remains available but Wings is not enabled. Rebuild and publish the VPS image after updating this repository so newly created Machines receive the Docker Engine and port mappings.


## Railway deployment (recommended)

1. Push the **contents** of this ZIP to the root of your existing GitHub repository. Keep `Dockerfile`, `package.json`, `src/`, `public/`, `scripts/` and `vps-image/` at the repository root.
2. In Railway, create or open the existing project and deploy the GitHub repository using the included root `Dockerfile`.
3. Open the service **Volumes** settings and attach a persistent volume mounted at exactly `/data`. Do this before the first production boot. Do not remove or replace this volume during redeployments.
4. Add the variables below in the Railway service **Variables** tab. Use the same encryption key already used by the current installation; do not generate a replacement during an update.
5. Generate a public domain in Railway and use `/api/health` as the health-check path. Railway supplies `PORT`; this application listens on it.
6. Redeploy. Check deployment logs for the persistence guard and the `M•Toyin Cloud running` startup message. A missing volume causes startup to fail deliberately rather than creating an empty customer database.

### Required Railway variables

- `NODE_ENV=production`
- `PORT` — Railway supplies this automatically; do not hard-code it unless you have a reason.
- `DATA_DIR=/data`
- `SQLITE_PATH=/data/data.sqlite`
- `REQUIRE_PERSISTENT_DATA=true`
- `SESSION_SECRET` — at least 32 random characters; preserve it between deployments. `JWT_SECRET` is accepted as a backward-compatible alias.
- `FLY_TOKEN_ENCRYPTION_KEY` — new installs: `openssl rand -hex 32` (64 hex characters). For an existing deployment, keep its exact current key, even if it is the older 32-character format.
- `OWNER_EMAIL`, `OWNER_USERNAME`, `OWNER_PASSWORD` — used only to create the owner account when the database has no owner. `OWNER_EMAIL` must be a real email-shaped value such as `admin@example.com`; trim surrounding spaces. Existing owner accounts are loaded from the persistent database and do not require these bootstrap values again. Existing owner passwords are never reset at startup.

Optional variables are documented in `.env.example`: `APP_NAME`, `LOG_LEVEL`, `FLY_API_URL`, `FLY_GRAPHQL_URL`, `FLY_ORG_SLUG`, machine resource maxima, `VPS_IMAGE`, `GAME_PORTS`, SMTP and Telegram bot settings. Each customer still connects their own Fly.io token in the dashboard; do not set a shared customer token in Railway variables.

### Persistence and safe updates

The SQLite database, encrypted Fly.io credentials, customer accounts, machine records, SSH private keys/passwords and Telegram polling offset live in `/data/data.sqlite`. Docker image layers and the application filesystem are not used for customer data. Schema changes are additive; startup does not drop tables or reset customer records. The process checks that `/data` is a mounted volume and refuses to start if it is missing. If the volume has its initialization marker but the database file disappears, startup also fails instead of silently presenting an empty customer list.

Do not delete the Railway volume, and do not use a fresh volume for an update. Redeploying/rebuilding the image while retaining the same volume and environment secrets is the intended update process. Railway volume snapshots/backups are separate from application backups; use both where available.

### Database backups and restore

Automatic SQLite backups are written to `/data/backups/` after the app has been running for ten minutes and then daily. The newest 14 verified backups are retained. Backups contain customer data and encrypted secrets; protect them like the database itself.

A manual backup can be run inside the app container with `npm run backup`. To restore, stop the Railway service, copy a verified backup to `/data/data.sqlite`, ensure the file is owned by the runtime `node` user (the entrypoint fixes `/data` ownership on startup), and start the service. Keep a separate copy of the damaged database before replacing it. Never restore while the app is writing to the database. If `.m-toyin-cloud-initialized` exists but `data.sqlite` is absent, the service intentionally refuses startup until a backup is restored.

### Important encryption-key migration note

The previous release used AES-128-GCM with a 32-hex-character key. This update continues to read/write that format when that same key is configured. New installations can use AES-256-GCM with a 64-hex-character key. Do not change a live installation from one key to another: the application cannot decrypt tokens, private keys or root passwords encrypted under the old key. A deliberate key rotation requires decrypting and re-encrypting every stored secret before replacing the environment variable; no automatic rotation is attempted.

## Validation and platform limits

- `/api/health` confirms that the web process and SQLite connection are responding; it does not prove Fly.io authentication, machine creation or Wings functionality.
- `vps-image/capability-check.sh` performs live guest checks for Docker daemon, container startup, bridge networking, privileged containers and cgroup controllers. The installer must not report Wings as operational unless these tests and Panel-to-Wings checks pass.
- Fly Machines are container-based microVMs, not conventional KVM VPSs. KVM/nested virtualization and arbitrary kernel module support are not provided. Docker-in-Fly and Wings are conditional and require tests on an actual created machine. Only the explicit game ports configured in `GAME_PORTS` are exposed; this build does not offer a general arbitrary port range.
- This repository update can be syntax-checked locally, but no Railway deployment, live Fly Machine provisioning, public SSH test, Docker-in-Fly test, actual game-container launch or external Panel-to-Wings test can be claimed unless performed on your accounts and machines.

\n### Telegram owner notification for every VPS order

Set `BOT_TOKEN` to the Telegram bot token and `OWNER_ID` to the owner's numeric Telegram user ID. The bot sends a private `YOUR VPS IS READY!` message to that owner after every successful machine creation, whether the creator is a customer or the owner. The notification includes a persistent order reference (`ORD-XXXXXXXX`), public IP, root SSH credentials, SSH port/command, Ubuntu version, region, allocated CPU/RAM/storage and expiry date. The order reference is stored in the machine record and returned with the create response. If Telegram delivery fails, machine creation is not rolled back; the error is logged and `ownerTelegramSent` is false in the API response. Keep the bot token secret. Start a private chat with the bot and send `/id` to obtain your numeric Telegram ID.
