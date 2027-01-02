# AGENTS.md

This file provides guidance to all coding agents (Claude Code, Codex, OpenCode) working with code in this
repository. `CLAUDE.md` only imports it: edit this file, not that one.

## Build / Test / Run

The repository now contains the Slice 1 Next.js App Router implementation. The historical design documents remain the source of truth for product behavior, while the application code follows the locked stack in the meta project plan.

- Install: `npm install`
- Dev server: `npm run dev` (http://localhost:3000)
- Tests: `npm test` (Vitest against the Neon test branch; needs `.env.test`)
- Lint: `npm run lint`
- DB migration (dev): `npx prisma migrate dev`
- Seed (admin/allowlist): `npx prisma db seed`
- Build: `npm run build`
- Production server after a build: `npm run start`

Environment variables: see `.env.example` (`DATABASE_URL`, `AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`).
The project assistant (Slice 23) needs `OPENROUTER_APP_API_KEY` and is hidden (nav entry gone, route 404) without it; the model is `AGENT_MODEL` in `src/lib/agent/config.ts`, not an env var. `npx tsx scripts/agent-spike.ts` re-checks a model against the real API (costs a little).
Voice input in the assistant (Slice 26) transcribes on the server through the same OpenRouter key; the model is `TRANSCRIBE_MODEL` in `src/lib/agent/config.ts`, so it needs no extra env var.
Tests additionally need `.env.test` with the `DATABASE_URL` of the Neon `test` branch — see `.env.test.example`.

**Never copy `.env`'s `DATABASE_URL` into `.env.test` to unblock a failing `npm test`.** Every DB test truncates all core tables in `beforeEach` (`src/test/reset-db.ts`); running that against the dev branch silently destroys real data. If `.env.test` is missing in a fresh environment, get the actual Neon `test`-branch URL from the project owner or the Neon console — never reuse `.env`'s. `src/test/global-setup.ts` refuses to run migrations if the two match, so this mistake now fails loudly instead of silently.

## Language convention

- **Implementation docs (plans, design notes, READMEs), code identifiers, code comments, and this guidance file: English.** This is the new default as of 2026-06-04 and supersedes the earlier German-docs rule. Existing German specs/PRDs stay as-is; new implementation docs are written in English.
- **In-app user-facing strings stay German** — the product itself is German (UI labels, messages, content).
- **Existing canonical specs/PRDs** ([docs/superpowers/specs/](docs/superpowers/specs/)) remain in German as historical source-of-truth; do not translate them.
- **Conversation language mirrors the user.** The user may write in English or German; respond in the language they used in that message.
- **Commit messages:** either language is fine; keep them consistent within a change.

## Canonical documents

Read these before doing design or implementation work — they are the source of truth and supersede the older drafts:

- [docs/superpowers/specs/2026-06-02-smart-lists-vision-prd.md](docs/superpowers/specs/2026-06-02-smart-lists-vision-prd.md) — the full product vision (the target picture, independent of MVP cut).
- [docs/superpowers/specs/2026-06-02-smart-lists-mvp-design.md](docs/superpowers/specs/2026-06-02-smart-lists-mvp-design.md) — the "Approach A" lean MVP: domain model, key flows, permission matrix, test seams. This is the basis for the implementation plan.
- [docs/design/2026-08-01-ui-handoff/README.md](docs/design/2026-08-01-ui-handoff/README.md) — the binding **UI design** (tokens, all 11 screens, motion, empty states). The `.dc.html` files next to it are reference prototypes: their inline styles are the authority for measurements and colors. Rebuild them in React — never paste the markup.
- [docs/design/2026-08-01-ui-design-brief.md](docs/design/2026-08-01-ui-design-brief.md) — the brief that design answers; useful for the *why* behind a screen.
- [docs/drafts/](docs/drafts/) — original brainstorming notes (superseded; historical context only).

## What the product is

**Smart Lists** is a collaborative PWA for everyday lists (to-do / shopping / packing), iPhone-optimized. Lists live inside **Projects**. Its distinguishing feature is **intelligent pre-filling** of new lists from a project's favorites plus a statistical rule over past completed lists.

## Architecture principles that cut across the whole design

These are the load-bearing decisions in the MVP design — honor them in any implementation, because they are expensive to retrofit:

- **Closed access.** No open signup. Login is Google identity gated by an **email allowlist**; users are just-in-time provisioned on first successful login. Every API operation re-checks project **membership and role** (Owner vs. Member; `is_admin` only for allowlist upkeep).

- **Stable, client-generated UUIDs for all entities**, so entries can be created offline and merged losslessly later — even though true offline is explicitly Phase 2, not the MVP.

- **Entry-level operations as the mutation model.** All changes are expressed as idempotent, ID-bearing operations (`add_item`, `update_item`, `check_item`, `remove_item`). Online sync is **polling with a cursor** (~1–3 s) returning deltas. Merge is per-entry; the only conflict is two writes to the same field of the same entry, resolved **last-writer-wins** (`updated_at`). This same operation shape is what lets Phase 2 add an offline queue without changing the API contracts — keep mutations entry/field-granular.

- **Per-project article catalog is the project's "memory."** A `CatalogItem` has a `normalized_name` unique per project (lowercase + trim + collapse spaces). Typing an entry autocompletes from the catalog; a new name creates a new catalog item. Editing an entry's category/unit **flows back** to update the catalog default, so future lists suggest the current category.

- **Suggestion logic is a pure read function** over the catalog and completed lists: the union of project favorites and articles appearing in **≥ N of the last M** completed lists (defaults N=2, M=4, configurable per project). No learning/weighting in the MVP.

## Build order (from the MVP design)

Auth + allowlist → Projects + membership → Lists + entries (operations) → Catalog + autocomplete → Favorites + suggestions → Completion/archive → Polling/sync → PWA polish. Prefer vertical, test-first slices; the MVP design's §7 lists the testable seams.

## Tech stack

Slice 1 established the current MVP foundation: **Next.js App Router** with **TypeScript** and **npm**, **Auth.js (NextAuth v5)** with Google OAuth and JWT sessions, **Prisma ORM** against **Neon Postgres**, and **Vitest** for tests. Later slices may add client libraries, PWA tooling, or testing helpers, but they should build on this locked stack unless the meta project plan is intentionally updated.

## UI layer

- **Design tokens** live as CSS custom properties in [src/app/globals.css](src/app/globals.css); [src/test/design-tokens.test.ts](src/test/design-tokens.test.ts) pins the palette against the handoff.
- **Primitives** live in [src/components/ui/](src/components/ui/) — Button, TextField/FieldError, Card, RowLink, Avatar, Badge, SectionLabel, Chip, ChipTabs, EmptyState, Sheet, ConfirmSheet, InlineEdit, Banner, Icon. Build screens out of these; do not restyle from scratch.
- **Styling:** CSS Modules only. **Icons:** `lucide-react`, always through `Icon` (stroke 1.75). **Font:** Figtree via `next/font/google`.
- **Component tests** put `// @vitest-environment jsdom` at the top of the file and use Testing Library; assert roles and text, never CSS-Module class names.
- `/dev/ui` renders every primitive in development (404 in production).

## Code documentation standard

All code written in this project must be **meticulously documented with inline comments**. This is a learning project and the developer reads every line to understand what is happening. Follow these rules:

- Every function gets a comment explaining what it does and **why** it exists (what problem it solves).
- Every non-obvious line or block gets an inline comment explaining the reasoning — not just what the code does, but why it does it that way.
- When a pattern (e.g. singleton, upsert, dependency injection) is used, name it and briefly explain why it was chosen.
- When a decision has a constraint behind it (a framework quirk, a design rule from the specs, a future-proofing choice), note it in a comment.
- Comments are in **English** (code identifier language); in-app user-facing strings stay German.
- Do not remove or thin out existing comments when editing a file.

## Deploying a change that carries a migration

A push to `main` deploys to production automatically, but **migrations are not part of the build**
(deliberately — see the runbook). So whenever a branch's diff touches `prisma/migrations/`, the
production schema must be migrated **before** the merge, never after:

```bash
read -rs PROD_URL                                     # Neon console, branch `production`
DATABASE_URL="$PROD_URL" npx prisma migrate status    # is production behind this branch?
DATABASE_URL="$PROD_URL" npx prisma migrate deploy    # apply, then merge/push
unset PROD_URL
```

Our migrations are additive, so a schema that is *ahead* of the deployed code is harmless — the old
code ignores the new columns. Code ahead of the schema is an outage: every read of a not-yet-existing
column throws `P2022` and the page 500s. This is exactly how Slices 17–19 took the project screen
down on 2026-09-18; [the runbook's *migration gate*](docs/deployment/2026-09-06-production-deploy-runbook.md)
has the full post-mortem and the `$PROD_URL` handling rules (never put it in `.env`).

## Agents in the devspace runner

Agents also work on this repo in a devspace runner (mydevspace, `projects/smart-lists.yaml`). That
is a container with the checkout at `~/work/smart_lists`. `.env` (Neon `dev`) and `.env.test` (Neon
`test`) are written from 1Password at every runner start, and the Vercel CLI is set up with a
token. There is **no production database URL** in the runner. Rules:

- **Deploying is always a PR.** Never push to `main` (a ruleset rejects it anyway) and never run
  `gh pr merge`: the owner reviews and merges in the GitHub UI. The token *could* merge, so this
  rule is what keeps production behind a review.
- **Vercel is read-only by default.** Fine: `vercel ls`, `vercel inspect <url> --logs`,
  `vercel logs <url>`. Only when the owner asks in the session: `vercel --prod`, `vercel deploy`,
  `vercel env`, `vercel rollback`, `vercel promote`, or any project settings change.
- **Worktrees need their env files.** `.env` and `.env.test` are gitignored, so a new worktree
  has neither. After `git worktree add .worktrees/<name> …`, run
  `devspace-env-files --into "$PWD/.worktrees/<name>"` before `npm test` or `npm run dev` there.
  Never write `.env`/`.env.test` by hand in the runner; the next start rewrites them anyway.
- **Migrations in a PR.** A PR whose diff touches `prisma/migrations/` lists each migration in
  its description and quotes every `UPDATE`, `DELETE`, `DROP` and `ALTER … TYPE` statement.
- The migration gate above still applies until it is automated: the owner migrates production
  before merging.

### Signed-in UAT

Google login cannot be automated. UAT therefore signs in with a minted session cookie for one of
two test users in the **dev** database: `uat-owner@example.test` owns the project "UAT-Projekt",
and `uat-member@example.test` is a member of it.

1. Start the dev server: `npm run dev` (in a worktree only after `devspace-env-files --into`).
2. Run `npx tsx scripts/dev-session.ts owner` (or `member`). It prints one JSON line:
   `{"name":"authjs.session-token","value":"…","domain":"localhost","path":"/","projectId":"…","user":"…"}`.
3. With the `devspace-playwright` MCP server: open `http://localhost:3000/login`, set the cookie
   in the page with `document.cookie = "authjs.session-token=<value>; path=/"`, then open
   `http://localhost:3000/projects/<projectId>`. Check who you are: `/api/auth/session` shows the
   user's email.
4. Walk the slice's checklist as that user.
5. To switch users, sign out first ("Abmelden"), or close the browser (`browser_close`; the server
   runs `--isolated`, so the next page starts without cookies). Then set the other user's cookie as
   in step 3 and check `/api/auth/session` again. Why: once the app has answered a request, Auth.js
   re-issues the session cookie as **HttpOnly**, and a browser does not let `document.cookie`
   overwrite an HttpOnly cookie. The new value is silently ignored and you stay the previous user.
6. Report honestly what you performed in the browser and what you did not.

The script refuses to run against anything but the dev branch (`scripts/dev-session-guard.ts`).
UAT users and their data stay in the dev branch, like the owner's manual testing.

**Post-merge check** (when the owner asks): `vercel ls --prod` shows the new deployment as Ready.
Then over HTTP:

```bash
base=https://smart-lists-jade.vercel.app
curl -s -o /dev/null -w '/ %{http_code} %{redirect_url}\n' "$base/"        # 307 to /login
for p in /login /api/auth/providers /dev/ui; do
  curl -s -o /dev/null -w "$p %{http_code}\n" "$base$p"                     # 200, 200, 404
done
```

On a failure, run `vercel logs <deployment url>` and report. A Vercel rollback does **not** undo a
migration.

## Implementation review (per slice)

After completing each implementation slice, create a review document in `docs/implementation-reviews/` named `slice-<N>-<slug>.md`. This document is for the developer to build a mental model of what was built. It must cover:

1. **What was achieved** — a plain-language summary of the slice goal and whether it was fully met.
2. **Steps taken** — brief description of each task completed and what changed.
3. **Core components built** — list each new file/function with a sentence on its role.
4. **Most important lines of code** — quote the 5–10 lines (or small blocks) that carry the most conceptual weight, with an explanation of why each is significant.
5. **Architecture contribution** — which part of the overall system architecture was assembled by this slice, and how it connects to what comes next.

The review is written in English. It is part of the Definition of Done for every slice —
as is the migration gate above, whenever the slice added anything under `prisma/migrations/`.

<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->
