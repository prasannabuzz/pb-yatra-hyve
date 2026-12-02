# YatraHyve — Development Progress

Plan and roadmap: [step-0-assessment.md](step-0-assessment.md). One entry per completed milestone (spec §16.6).

| Milestone | Status |
|---|---|
| Step 0 — Assessment & plan | ✅ Done (2026-12-03) |
| 1.0 — Repo hygiene & rename | ✅ Done (2026-12-03) |
| 1.1 — Identity & RBAC | ⏭ Next |
| 1.2 — Booking core generalisation | Pending |
| 1.3 — Supplier framework | Pending |
| 1.4 — Pricing engine | Pending |
| 1.5 — Ledger & wallet | Pending |
| 1.6 — Notifications & jobs | Pending |
| 1.7 — Payments | Pending |
| Steps 2–7 | Pending |

---

## 1.0 — Repo hygiene & rename (2026-12-03)

**Completed**
- Imported eYatra from `~/Desktop/BuddhaAir` (newest of the four copies; the original is left untouched as a fallback).
- `git init` on `main`; baseline committed unmodified so every later change is a reviewable diff.
  Verified that no `.env`, `.data/` (dev DB, media) or other secrets are tracked.
- Renamed eYatra → **YatraHyve** everywhere in source, config, Docker, nginx and docs:
  package scope `@eyatra/*` → `@yatrahyve/*`, UI copy, CSRF header value (`X-Requested-With: yatrahyve`),
  Postgres DB/user name in `docker-compose.yml`, localStorage keys, logger service name, preview token audience.
- New booking references are `YH` + 6 chars; legacy `EY…` references are still accepted by the API and the
  manage-booking page.

**Applications updated:** all (rename only, no behaviour change besides the reference prefix).
**Database changes:** none (reference column is `varchar(12)`, no constraint on the prefix).
**API changes:** `REF` validation accepts `^(EY|YH)[A-Z0-9]{6}$`.

**Tests:** `npm test` 93/93 pass · `npm run typecheck` clean (4 apps) · `npm run build` succeeds (api + 3 SPAs).

**Outstanding / notes**
- Contact email `support@yatrahyve.com.np` and the `yatrahyve.com.np` domain are **placeholders** carried over
  from the eYatra placeholders. Set the real ones in CMS → Footer and `SMTP_FROM`.
- Local-only files that are not in git were copied as-is and still carry the old name: `apps/api/.env`
  (bootstrap emails `admin@eyatra.local`, `cms@eyatra.local`) and the dev database in `apps/api/.data/`
  (its CMS content was seeded with eYatra copy). To start clean: move `apps/api/.data` aside, update the
  bootstrap emails in `.env`, then `npm run db:seed -w @yatrahyve/api`.
- Existing Docker volumes created with the old `eyatra` Postgres user won't match the renamed compose file;
  there is no deployed environment yet, so this only matters for a local `docker compose` run.
- `npm audit` reports advisories in dev dependencies; to be reviewed during 1.1.

**External dependencies:** unchanged; see the risks section in the assessment.
**Next:** 1.1 Identity & RBAC.
