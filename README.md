# CivicBridge AI

An AI-powered citizen service and complaint management platform for Ghana's
Metropolitan, Municipal and District Assemblies (MMDAs), built by CoreMatrix
for the ATF AI Challenge in partnership with the Office of the Head of the
Local Government Service.

The project is being built incrementally. The repository layout is established,
and the application, database and deployment pieces will be added and verified
phase by phase.

## Project layout

```text
api/
  complaints/
  management/
  staff/
public/
  css/
  js/
supabase/
tests/
```

## Supabase setup

1. Create a Supabase project and open **Project Settings > API**.
2. Copy `.env.example` to `.env.local` and fill in the project URL, anon key and
   service-role key from the dashboard. Keep the service-role key server-side
   only; never commit a populated environment file.
3. In the Supabase SQL Editor, run the current `supabase/schema.sql`, followed
   by `supabase/seed.sql`. If the earlier Phase 2 schema was already applied,
   run the updated schema again to add the submission procedures, rate-limit
   table and private attachment bucket.
4. Verify the tables, row-level security policies, private bucket and nine
   approved department records in the Supabase dashboard.

The seed contains only the approved department names. No unverified service
answers or government contact information are included. Staff profiles must
be linked to Supabase Auth users and assigned a role by a trusted administrator;
staff and management sign-in use the endpoints in `api/staff/` and
`api/management/`. Profile creation and role assignment remain administrator
operations in Supabase.

Row-level security is enabled on all application tables. Public access is
limited to active departments and verified, published knowledge-base entries.
Authenticated citizens can read their own complaints and history; staff can
read their department's records, update complaint status and manage internal
notes. Management can read organisation-wide complaint and status data but has
no complaint write permission. Anonymous complaint submission is handled by a
server-side function; private database and storage access is not exposed to the
browser.

## Vercel deployment

1. Import the repository into Vercel and select the repository root.
2. Add `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` and
   `GEMINI_API_KEY` in Vercel Project Settings > Environment Variables. Optionally
   set `GEMINI_MODEL` (default: `gemini-2.0-flash`).
3. Apply `supabase/schema.sql` and `supabase/seed.sql` to the target Supabase
   project before deploying live features.
4. Create staff and management Supabase Auth users, then add matching active
   `staff_users` rows with role and department assignments.
5. Add only approved, verified knowledge-base entries before enabling the FAQ
   assistant.
6. Deploy through Vercel and verify the public, staff and management routes.

Never place `SUPABASE_SERVICE_ROLE_KEY` or `GEMINI_API_KEY` in public JavaScript.
The Gemini key is optional for local tests; when absent, classification uses
approved local rules and the FAQ uses the verified database entries only.

## Public preview

The static homepage and service directory are in `public/`. Run them locally
with Python's built-in HTTP server:

```sh
python3 -m http.server 8000 --directory public
```

Then open `http://localhost:8000` for the static pages. The complaint form calls
the Vercel function at `/api/complaints/submit`, so it requires Vercel Functions
and the server-side Supabase environment variables to be configured; the static
Python server does not run API functions.

Run the local checks with:

```sh
npm install
npm test
npm run check
```

## Development status

- Phase 1: Project structure and Git initialization — complete.
- Phase 2: Supabase schema, seed data and secret template — prepared and
  reviewed locally; applying it to a live Supabase project requires developer
  credentials.
- Phase 3: Public homepage and citizen-facing service directory — complete as a
  static preview. No live services, AI answers, complaint submissions or
  tracking are enabled.
- Phase 4: Complaint submission, secure references, server-side validation,
  rate limiting and private optional attachments — implemented and unit tested;
  connecting it to a live Supabase project requires developer configuration.
- Phase 5: Public complaint tracking by secure reference — implemented with a
  server-side tracking endpoint, public status history and unit tests.
- Phase 6: Staff and management workspaces — implemented with server-side
  authentication, department complaint updates, internal notes and management
  summaries. Live operations require configured Supabase credentials and staff
  profiles.
- Phase 7: Supervised complaint classification and human routing — implemented
  with approved category/keyword recommendations, low-confidence manual review
  and management-confirmed department assignment. It makes no external AI calls
  and does not route complaints automatically.
- Phase 8: Management analytics — implemented with date-range filtering,
  status totals, resolution rate, unassigned counts and department/category/location
  summaries using database records only.
- Phase 9: Verified AI FAQ — implemented as a server-side search of published,
  verified knowledge-base entries with source links and safe human-review fallback.
- Phase 10: Security and deployment preparation — Vercel headers and environment
  template are prepared; live credentials and database deployment remain manual.

Git is initialized for this repository. No credentials have been added, and
the schema has not been applied to a live Supabase project. Configure
`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in Vercel project settings before
enabling the submission endpoint. Never expose the service-role key to browser
code.
