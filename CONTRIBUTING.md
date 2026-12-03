# Contributing to Mailtrace

Contributions are welcome! Here are a few areas where PRs are especially helpful:

- **Mail Admin Drivers**: Implement `MailAdminDriver` (`src/mailadmin/types.ts`) for Mailcow, PostfixAdmin (MySQL/Postgres), Stalwart, or Mailu.
- **Webhook Parsers**: Add inbound parsers in `src/webhooks/inbound.ts` for AWS SES, Postmark, Mailgun, or Brevo.
- **Database Adapters**: Optional PostgreSQL storage for Mailtrace's own tracking tables alongside SQLite.

## Development Workflow

```bash
bun install
bun test
bun run typecheck
bun run build
```

Please make sure `bun test` and `bun run typecheck` pass before opening a pull request.
