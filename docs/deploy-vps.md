# Running Moneylyzer on a VPS behind Cloudflare Access

Moneylyzer is built for your own computer or home network. To reach it from anywhere, run it on a
VPS with **two locks in front of it**:

1. **Cloudflare Access** decides who can reach the server at all (for example, only your email
   address, confirmed with a one-time code).
2. **The app's own sign-in**, with a long password.

The server checks the Access token on every request. A request that reaches it any other way, such
as the VPS's IP address, a forgotten open port or a misrouted tunnel, is refused before the sign-in
page is shown.

## What you need

- A VPS with Docker and Docker Compose.
- A domain on Cloudflare.
- A Cloudflare Zero Trust account. The free plan is enough for one person.

## 1. Keep the port private

The server must not be reachable from the internet directly. Docker's published ports bypass `ufw`
and similar firewalls, so restricting the firewall alone does not help. Bind the port to the VPS
itself instead.

1. Next to `docker-compose.yml`, create a file named `.env` containing this line:
   ```
   LIA_BIND=127.0.0.1
   ```
2. Keep the firewall closed except for SSH:
   ```
   ufw default deny incoming
   ufw allow OpenSSH
   ufw enable
   ```
Keep your settings in `.env` and leave `docker-compose.yml` as it is. Then `git pull` updates
keep working.

## 2. Connect the VPS with a Cloudflare Tunnel

A tunnel connects outwards from the VPS to Cloudflare, so no inbound port is opened.

1. In Cloudflare Zero Trust, go to **Networks → Tunnels** and create a tunnel.
2. Run the install command the dashboard shows. It installs `cloudflared` as a service on the VPS.
3. Add a **public hostname**, for example `money.example.com`, with service `http://localhost:8080`.

The official steps are at
<https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/>.

## 3. Put Access in front of the hostname

1. Go to **Access → Applications → Add an application → Self-hosted**.
2. Use the hostname from step 2.
3. Add one policy: **Allow** → **Emails** → your address. Leave every other identity out.
4. Choose a session duration. 24 hours is a reasonable choice.
5. Open the application again and copy its **Application Audience (AUD) Tag**. It is under
   **Additional settings**.
6. Note your team domain, `<team>.cloudflareaccess.com`. It is shown in the Zero Trust settings.

## 4. Tell Moneylyzer to require Access

Add both values to `.env`, next to `LIA_BIND`:

```
LIA_BIND=127.0.0.1
LIA_CF_ACCESS_TEAM_DOMAIN=<team>.cloudflareaccess.com
LIA_CF_ACCESS_AUD=<the AUD tag>
```

Then start it:

```
docker compose up -d --build
```

What these two settings do:

- **Every request needs a valid Access token**, signed by your team for this application and not
  expired. Without one, the server answers 403. Only `/api/health` stays open, for Docker's own
  health check, and it reveals nothing.
- **The sign-in cookie is `Secure`, and browsers are told to use HTTPS only (HSTS).** You don't need
  `LIA_COOKIE_SECURE` here.
- **Failed sign-ins are limited per visitor.** The limit uses the address Cloudflare reports, not the
  tunnel's, so a stranger's failed attempts can't lock you out.
- **If only one of the two values is set, the app refuses to start.** A typo can't leave the server
  open.
- **The server downloads Cloudflare's public signing keys** from your team domain and fetches them
  again every hour. If it can't reach them at the first start, it refuses requests (503) rather than
  letting them in. Once it has the keys, it keeps using them until a later fetch succeeds.

## 5. Create your account

1. Run `docker logs moneylyzer` and copy the one-time setup code. It is 16 characters long.
2. Open `https://money.example.com`. You sign in to Access first, then see the setup page.
3. Choose a password of at least 16 characters, or a passphrase from your password manager. The app
   requires at least 10.

Wrong setup codes are limited to 5 per visitor every 5 minutes. The code stops working once the
account exists.

## 6. Check that both locks hold

Run these from a computer that is **not** the VPS:

```
curl -s -o /dev/null -w "%{http_code}\n" http://<VPS IP>:8080/            # times out or refused
curl -s -o /dev/null -w "%{http_code}\n" https://money.example.com/api/meta  # a redirect to the Access login (302) or 403, never 200
```

On the VPS itself, without a token, this should print `403`:

```
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/api/meta
```

## Known risk you accept: the AI analyst's web access

With web research on (the default for Claude login), the analyst can open web pages. Text it reads,
such as a news summary about a stock you hold or a file attached earlier in the conversation, could
tell it to open an address that carries your portfolio out. Only the analyst's instructions stand
against that, not the code. The owner accepted this risk on 2026-12-04.

To remove it, turn web research off for that model in **Settings → AI models**. With full detail
shared, the risk covers your amounts too, so turning web research off matters more then.

## Data and backups

The `lia-data` volume holds everything that matters: the database, your app account,
`secrets.json` with your AI API keys, and the Claude login. Treat a copy of it like a bank
statement.

- **Backup & restore** exports your data and settings as one file. Only an encrypted export includes
  the AI API keys; the Claude login and your app account are never in it. Importing the file on
  another server moves everything over, and the page can undo the last import.
- Keep the VPS updated with automatic security updates, and allow SSH with keys only.
