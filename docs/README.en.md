# Yummy Ops

Yummy Ops is a small, security-focused operations console for Ubuntu hosts. It turns an earlier Minecraft-only script panel into a testable product with administrator sessions, host inventory, system metrics, allowlisted application actions, backups, and an audit trail.

## Outcome

- Layered Express application with SQLite-backed administrators, sessions, hosts, audit events, and seven days of metric samples.
- SSH key authentication only; no stored SSH passwords and no arbitrary web terminal.
- Server-owned commands with Zod validation for every user-controlled parameter.
- Image-free, low-saturation Vue 3 dashboard with current status and 24-hour CPU, memory, disk, and load trends.
- Live Ubuntu 24.04 deployment uses a non-root systemd service behind Nginx; Docker/Caddy remains supported as an alternative.

## Demo

The public repository uses `https://panel.example.com` only as a deployment example. Real domains, IP addresses, accounts, and server settings stay in the operator's private environment. A release is considered live only after DNS, TLS, health, authentication, and metric collection smoke tests pass.

## Architecture

```mermaid
flowchart LR
  UI["Vue 3 browser UI"] -->|HTTPS| Proxy["Nginx"]
  Proxy -->|127.0.0.1:5000| API["Express / systemd"]
  API --> Data["SQLite sessions, audit, metrics"]
  API --> Validation["Validation + action allowlist"]
  Validation --> Connector["ssh2 key connector"]
  Connector --> Host["Ubuntu / Minecraft host"]
```

## Security boundaries

- Password fields are rejected from host records; key material is mounted read-only at runtime.
- The browser submits actions, never shell text. The server owns every command template.
- Path traversal is blocked by format validation and resolved-directory containment checks.
- Authentication uses bcrypt cost 12, rotating sessions, strict cookies, and failed-login rate limits.
- CSP, anti-framing, content-type, referrer, and HSTS headers are applied.
- Port 5000 is loopback-only. The app runs as the dedicated `panel` user with systemd sandboxing.

## Run and verify

```bash
npm ci
npm run verify
npm start
```

For production instructions, see [Ubuntu 24.04 deployment](deployment-ubuntu-24.04.md). For the design rationale, see [Architecture](architecture.md). The Chinese project overview is in the repository [README](../README.md).

## AI-assisted development

Human decisions defined the product direction and safety boundaries. AI-assisted work was used for code navigation, implementation, test generation, browser verification, and documentation. Claims are backed by tests and Git history; see [AI development log](ai-development-log.md).

## License

MIT
