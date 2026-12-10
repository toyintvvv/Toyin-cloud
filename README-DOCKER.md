# GitHub + Docker deployment

1. Extract this ZIP. Upload the contents of `M-Toyin-Cloud-GitHub-Ready/` to the root of your GitHub repository.
2. On the Docker host, run `cp .env.example .env` and edit the values.
3. Generate secrets:
   - `JWT_SECRET`: `openssl rand -hex 32` (at least 32 characters)
   - `FLY_TOKEN_ENCRYPTION_KEY`: `openssl rand -hex 16` (exactly 32 hex characters)
4. Set a strong owner password (12+ characters). Keep `.env` out of GitHub.
5. Start the app:

   ```sh
   docker compose up -d --build
   ```

6. Visit `http://YOUR_SERVER_IP:3000`; check `/api/health`.

Useful commands:

```sh
docker compose logs -f m-toyin-cloud
docker compose up -d --build
docker compose down
```

The SQLite database is stored in the named `mt_cloud_data` volume at `/data`. Do not use `docker compose down -v` unless you want to delete that data. For Render, mount a persistent disk at `/data` and configure all required secrets in the Render dashboard.

The Dockerfile installs production dependencies during image build and starts the service with `npm start`. The app is SQLite-based. Each customer connects their own Fly.io organization token and Fly.io bills that organization directly. Customers must comply with Fly.io's current Terms of Service. Provider integrations still require live testing with a real account.


The root Dockerfile copies `package.json`, `src/` and `public/` directly. Build
from the repository root; no nested source ZIP is required.
