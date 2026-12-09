# EXAMON PUBLICATIONS — Oxford Blue consolidated release candidate

Base repository: `khushi-jain-daga/examon-publications`, `main`, observed commit `0c62b6a4c648d9588297148600f6f53e915a56ec`.

This is a complete static-front-end release package with a database-ready Admin Studio, not an already deployed build. Existing repo assets may remain. No remote database, GitHub branch, Vercel project or DNS was changed to prepare this package.

## Preview locally (no install required)

1. Back up any unsaved local changes. In the existing repository, run `git status` and `git pull --ff-only origin main`.
2. Extract this ZIP into the repository root (not into a nested folder). The ZIP contains `index.html`, `assets/`, `books/`, `admin/`, `setup/`, `config.js` and other files.
3. Run `python -m http.server 3001` from the repository root.
4. Open `http://localhost:3001/`. For admin, open `http://localhost:3001/admin/` and click **Open local demo**. The local demo does not authenticate real users and saves only to browser storage. It is not exposed as a public admin login. Do not enter personal information in demo mode. Clear `ep-demo-draft` and `ep-demo-published` from localStorage to reset demo edits.

## Production setup (before the single GitHub push)

The connected Supabase account exposed only `examon-question-database`, which was intentionally not modified. Use a separate publication project. Review your Supabase plan/quota before creating it, and do not enable paid services unintentionally.

1. Create/select the dedicated publication Supabase project in its dashboard. Do not reuse the exam question database. In SQL Editor, run `setup/publication-schema.sql` once. It creates the publication tables, explicit grants, RLS, history triggers and the approved-public-media bucket. The SQL is a proposed migration and has NOT been executed or verified against a real Supabase project. If it fails, the transaction should roll back. Do not blindly rerun on partially configured databases.
2. In Authentication, create the owner account and disable public signups for this project. Use a strong password and confirmed email. Copy the account UUID from the Authentication dashboard (not the password). In SQL Editor, run the following using its actual UUID:

   ```sql
   insert into public.ep_publication_members(user_id,role)
   values ('ACTUAL-AUTH-USER-UUID','owner');
   ```

   Additional staff can be created in Auth and granted `editor` or `reviewer` memberships in SQL. Only owners can publish. Reviewers can read drafts and submit editorial notes; editors can save drafts. Roles are provisioned in Supabase rather than a public UI. Enable MFA and appropriate session controls in production before broad staff access; the supplied login flow uses password authentication and does not implement an MFA challenge screen.
3. Edit `config.js` in the repository. Set `url` to the dedicated project's API URL and `publishableKey` to its **public publishable key** (or legacy anon key). Do not use any service-role/secret key, personal password or admin credential in this file or GitHub. The public key is intended to be exposed; access relies on RLS.
4. Restart the local server and sign in at `/admin/` using the owner account. Save the seeded draft, inspect its sections and book details, and publish the approved snapshot. Confirm the live snapshot is readable and the draft is not readable to anonymous visitors. Test with an actual editor, reviewer and non-member account. Run the Supabase Security Advisor. Review policy text and confirm support contact details/approved artwork before production.
5. Test the actual local storefront with the configured backend. Confirm any new/changed book details, launch visibility, footer links, photos and retailer destinations. The optional engagement recorder is disabled initially; anonymous events are approximate interest metrics, not verified sales. Only approved public artwork should be uploaded. The storage bucket is PUBLIC immediately upon upload; don't upload confidential manuscripts, personal records or unreleased sensitive material. Text drafts remain private.
6. Verify the existing `examon-publications.vercel.app` project is connected to **this plural GitHub repository** and `main`, with Framework Preset `Other` and root output. Do not use the old singular `examon-publication` project. Do not create an additional project or manual deployment if the existing project is already connected.
7. Run a single GitHub commit and push after the above checks. Git integration should create one deployment; the package does not intentionally trigger an extra manual build.

   ```powershell
   git status
   git add index.html book.html info.html admin books assets config.js setup RELEASE-README.md vercel.json .vercelignore robots.txt
   git diff --cached --stat
   git commit -m "Release Oxford Blue publication storefront and Admin Studio"
   git push origin main
   ```

   Verify production deployment and the custom domain after push. No DNS changes are included. Use the existing main website domain's subdomain only after the correct Vercel project is confirmed.

## What is included

- Oxford Blue/white/black design; editorial Space Grotesk/Georgia/DM Sans typography; actual existing book promotional images and photographic assets; desktop/mobile hero artwork and manual hero carousel; optional video support (no newly produced video included).
- Search, navbar taxonomy and combined filters, sorting, saved books, latest releases, creative collections, full catalogue, preview pages, journey, coming soon, countdown, delivery/service strip, footer and eleven information/policy pages.
- Three seeded book listings. Exact existing Amazon/Flipkart mappings preserved. For S. Chand, the actual submitted promo image is used and the book card uses a crop of that artwork. No fake price, reviews, sales or availability. The two own SSC JE books have real front/back/spine/preface/contents artwork from the supplied ZIP and transcribed chapter lists. 360° paper thickness and edges are illustrative.
- Admin Studio: book editor with classification, artwork, sample pages, retailer and SEO fields; publish/draft/archive; categories; homepage visibility and order; section backgrounds and layout choices; image campaigns; author profiles; student/teacher testimonials and consent; daily sales records and derived rankings; journey; upcoming; launch/branding; service/footer; policy pages; referenced-media library; optional analytics; audit history and review notes; role access. Desktop/mobile draft preview and selected-book preview are provided.
- Bestsellers and Latest Sellers OFF initially; only shown when enabled and verified sales data exists. Student/teacher voices and authors initially hidden pending approved content. Section visibility does not fabricate content. Latest Releases uses the two launch titles. Backend data publish changes do not require Git commits once configured.
- Existing three book routes retain static initial titles and meta descriptions. New book routes use `book.html?slug=...` and update metadata in the browser. Dynamic server-rendered SEO, automatic sitemap for future books, retailer sales API syncing, retailer CSV import, MFA challenge UI, advanced rate limiting, private staging media, institutional form delivery and cinematic video creation are not included; these are follow-up capabilities rather than silently simulated services. Footer contact and policy drafts require owner review; retail orders remain on Amazon/Flipkart.

## Tests and boundaries

JavaScript syntax checked. Isolated Chromium fixture passed homepage rendering, two latest releases and three catalogue titles, hidden bestseller/trending defaults, hero controls, branch and author search, saved books, 360° back/zoom/preface controls for both SSC JE books, delivery information, admin visibility editing and local draft publishing, exclusion of a new unpublished record, render checks across all 17 admin modules, and mobile width checks. The fixture injects local artwork as data URLs, uses in-memory browser storage, and renders with fallback fonts because external font retrieval isn't available. The environment blocked navigation to a local HTTP server, so these were isolated browser tests, not a real hosted end-to-end test. Live Supabase migration, login and RLS integration tests and actual Vercel deployment remain pending. A single release candidate is supplied; no commit or build has been triggered.
