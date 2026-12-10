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
   openssl rand -hex 32   # JWT_SECRET
   openssl rand -hex 16   # FLY_TOKEN_ENCRYPTION_KEY
   ```

   Set a unique `OWNER_EMAIL`, `OWNER_USERNAME`, and `OWNER_PASSWORD` (12+ characters). Keep both secrets private and stable. Changing `FLY_TOKEN_ENCRYPTION_KEY` makes already-encrypted Fly.io tokens unreadable. Never commit `.env`.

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

A `render.yaml` blueprint is included. Review the plan and persistent-disk availability/pricing in your Render account before deploying. Set the required owner and encryption environment variables in the Render dashboard when prompted. SQLite requires a persistent disk mounted at `/data`; without it, user accounts and encrypted credentials can be lost during redeploys. This build is SQLite-based, not PostgreSQL. Fly.io credentials are encrypted and stored separately on each user record: logging out, closing the browser, or restarting/redeploying the app does not unlink them. Only that signed-in user pressing **Unlink account** clears their saved token. Keep the Render disk mounted at `/data`, keep `SQLITE_PATH=/data/data.sqlite`, and never replace `FLY_TOKEN_ENCRYPTION_KEY` after tokens have been saved. The owner account configured by `OWNER_EMAIL` has an unlimited VPS quota; every other account is limited to five VPSs.

## Security and operations

- Each customer connects their own Fly.io organization token; tokens are encrypted at rest using AES-128-GCM and are never returned by the API after saving.
- Back up the persistent `/data` volume securely and test restore procedures.
- Restrict public access during initial testing. Add HTTPS at the reverse proxy/hosting layer.
- Review provider bills, quotas, API permissions, abuse reports and resource limits.
- Fly.io Machines are real, billable compute instances backed by Fly.io microVM infrastructure, but they are container-based and are not conventional full-root Ubuntu VPS products with provider-level host SSH. Do not advertise them as unrestricted traditional VPS instances. For host-level root SSH, Docker daemon control or Pterodactyl Panel/Wings, a conventional VPS provider is required.

## Current limitations

- SQLite is used; there is no PostgreSQL migration in this package.
- No payment processing, invoicing, subscription billing, or automated renewal/payment collection. Per-server lifespan expiry deletes the Machine, attached volume and app on the next expiry sweep; account-level expiry retains its separate access-expiry behaviour.
- Fly.io API behavior, account permissions, regional capacity and pricing can change; validate them against your own organization.
- A successful HTTP health check only confirms that the web process is responding; it does not validate provider credentials or provisioning.


## Ubuntu 24.04 SSH machine provisioning

This release adds a customer-facing create-server flow. Each successful order creates a Fly Machine using the custom `vps-image/` Ubuntu 24.04 container image, a Fly Volume mounted at `/data`, either a dedicated public IPv4 plus optional IPv6 (dual mode), or IPv6-only networking, according to the selected IP mode. Each server receives a 1–3650 day lifespan and is automatically deleted with its attached volume and app after expiry. The backend generates an Ed25519 SSH key pair for each new server, injects only the public key, and stores the private key encrypted at rest so the authenticated customer can download it again or replace it later. The dashboard shows the allocated IP, `root` username, port, resource sizes and copyable SSH command. If SMTP is configured, the same connection summary is emailed to the registered account.

### Publish the Ubuntu SSH image

1. Push this repository to GitHub with the included `.github/workflows/publish-vps-image.yml` workflow.
2. In GitHub Packages, make `m-toyin-ubuntu-vps` public so Fly Machines can pull it without registry credentials.
3. Set Render environment variable `VPS_IMAGE=ghcr.io/toyintvvv/m-toyin-ubuntu-vps:latest`.
4. Set the SMTP variables (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`) if you want automatic email delivery. If SMTP is not configured, details still appear immediately in the dashboard and under My Machines.
5. No extra approval environment switch is required by this code. Every customer must connect their own Fly.io organization token, and the customer confirms that Fly.io will bill that organization directly before creating a server. Fly.io’s Terms contain internal-use and third-party-benefit restrictions; confirm that the intended control-panel use is permitted before offering it to unrelated customers.

### What this machine is—and is not

This is a **container-based Ubuntu 24.04 environment running inside a Fly Machine**, with root inside that environment and OpenSSH on public TCP port 22. It is not a conventional KVM VPS, bare-metal server, or physical-host root environment. Fly Machines use an ephemeral root filesystem; customer data must be stored on the attached `/data` volume (also available as `/root/workspace`). Fly Volumes are local to one Machine and are not replicated automatically.

The image includes Python 3, pip/pipx, Node.js, npm, PHP 8.3 with the Pterodactyl Panel extensions, Composer 2, MariaDB, Redis, NGINX, PHP-FPM and cron. These services are supervised by Supervisor because the guest container does not boot systemd. MariaDB and Redis data are stored on the attached `/data` volume. Public TCP ports 80 and 443 are exposed for a Panel web site, in addition to SSH. This prepares the Machine for the Pterodactyl Panel runtime, but it does not provide a privileged Docker daemon, host kernel access or systemd. Installing Docker packages cannot grant those host capabilities. Wings and game-server containers therefore remain unsupported on this Fly Machine unless Fly provides the required nested-container privileges and a working Docker daemon for that Machine. Do not advertise this as a full KVM VPS.

Dual-stack mode requests a dedicated IPv4 and attempts to allocate IPv6; IPv6-only mode allocates IPv6 and does not request IPv4. SSH clients need IPv6 connectivity for IPv6-only servers. Fly may bill the connected organization for the Machine, volume and any allocated public IPv4. The selected per-server lifespan is enforced by a periodic sweep that deletes the Machine, its attached volume and its Fly app. This permanently destroys data on that volume. Review current Fly pricing and billing limits before provisioning.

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
