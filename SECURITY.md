# Security policy

This is a self-hosted, single-user app. Please report vulnerabilities privately through
GitHub's **Report a vulnerability** button (Security tab → Advisories), not in a public issue.
Include steps to reproduce and the version (`server/__init__.py`). Only the latest release is supported.

Deployment guidance:

- Never expose port 8080 to the internet; it serves plain HTTP. For remote access use a VPN, or
  Cloudflare Access with a Cloudflare Tunnel and the server-side token check
  ([docs/deploy-vps.md](docs/deploy-vps.md)). Behind any other HTTPS reverse proxy set `LIA_COOKIE_SECURE=1`.
- The first account is created with a one-time setup code (64 bits) printed in the container log.
  Wrong passwords are limited to 5 per address every 5 minutes. Wrong setup codes are limited the
  same way behind Cloudflare Access, where the visitor's real address is known.
- Your data, app account and Claude login live in the `lia-data` Docker volume; back it up and protect it
  like any other financial record.
