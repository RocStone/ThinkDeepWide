# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in ThinkDeepWide, please do **not** open a public GitHub issue.

Instead, report it privately through one of these channels:

1. **GitHub Security Advisories:** Submit a private report via the Security tab on [RocStone/ThinkDeepWide](https://github.com/RocStone/ThinkDeepWide/security/advisories).
2. **Email:** Send details to `support@thinkdeepwide.com`.

Please include:

- A clear description of the issue and its potential impact.
- Steps to reproduce or a minimal proof of concept.
- The affected version, commit SHA, OS, and host setup (local vs. SSH).

We will acknowledge receipt and coordinate remediation and disclosure responsibly.

## Scope & Defaults

- Telemetry is disabled by default (`DEFAULT_BB_TELEMETRY = false`, `DEFAULT_BB_POSTHOG_API_KEY = ""`).
- Never include provider credentials, `auth.json`, API keys, SSH private keys, or session databases in issues, PRs, or security reports.
- Companion engines (`thinkdeepwide-engine-codex` and `thinkdeepwide-engine-grok`) accept vulnerabilities through the same contact channels.
