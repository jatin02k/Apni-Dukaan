# Apni Dukaan

Mobile-first, online shop management for wholesale and kirana stores. Owners review stock, credit and attributed activity. Staff record ordinary sales and repayments on individual accounts. Every business operation has a manual path.

- [Product and role permissions](docs/PRODUCT.md)
- [Architecture and database guarantees](docs/ARCHITECTURE.md)
- [Implementation status, setup and verification](docs/IMPLEMENTATION.md)
- [Engineering guidelines](AGENTS.md)

Use `npm ci` and configure local credentials from `.env.example`. Follow the [Supabase setup](docs/IMPLEMENTATION.md#setup) and [restricted posting configuration](docs/IMPLEMENTATION.md#deployment-requirements) before running `npm run dev`. Use `/preview` for synthetic screens during development. Never use test seeds or reset commands on a hosted shop.

Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`. Use `npm run test:workflows` after the build for isolated PostgreSQL and Chromium checks. Hosted changes require explicit approval.
