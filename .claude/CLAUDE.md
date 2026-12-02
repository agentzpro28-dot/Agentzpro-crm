# AGENTS.md

## Mission
Build a production-quality, multi-tenant CRM that receives Meta Lead Ads leads,
isolates every tenant's data, and presents leads through a simple web interface.
Build the web app first. Add Android and iOS only after the web app succeeds.


Techstack:

next.js frontend + backend
Database supabase
github
vercel


## Working rules (must follow every task, without being reminded)

1. **Ask before any code change.** Show the plan or diff and wait for an explicit "yes". Exception: if my own change
   breaks a test, lint or build inside an approved task, debug it, consult the advisor, fix the root cause and continue.
   Do not stop to ask "shall I fix it?".
2. **Consult the advisor** before starting important edits, when an error happens (before and after the fix), and
   before saying "done". Never skip this.
3. **Run every check myself before every commit and merge**: `npm run lint`, `npm run typecheck`, `npm test`,
   `npm run build`, then `npm run dev` plus a browser check. The user should never have to ask. Show every error.
4. **A failing test means finding the root cause from the real error output.** Never re-run hoping for green. Never
   call a failure "unrelated" without its captured error as proof. If the error was not captured, say "unproven".
5. **Production-ready code only.** No patchwork, no dummy code, no shortcuts. Read the backend code that produces each
   state before relying on it.
6. **Scope:** build exactly what was asked. Never touch unrelated logic, never add extra features, never change backend
   pipelines (Facebook, Google Ads) when the task is frontend. Never open `.env.local`.
7. **Never push main.** Feature branch first; merge only after E2E and the user's explicit go; the user pushes.
8. **Never decide alone.** Product choices belong to the user and their manager. Ask.
9. **Report plainly and briefly.** Answer the exact question first. State the real impact before calling something a
   bug; don't make a harmless edge case sound serious. List what is proven and what is not. Never say "done" while
   something is unproven.
10. **Never disturb the user's browser login.** Never log out, never close the browser or a tab the user signed in
    on, and never navigate that tab to another site. For every new site or check, open a NEW tab and leave the
    user's tabs as they are, even after my browser check is finished.


## Mistakes made (do not repeat)

Session 2026-10-30, "show only connected lead sources" (Facebook / Google Ads / Telecaller filter and dashboard switch):

- Ran lint/typecheck/tests/build only because the user told me to. Without that, a failing test would have been merged.
- My change broke a dashboard test (`EventSource is not defined`: the test removed the fake before unmounting the
  page). I caught it late, then stopped and asked permission instead of fixing it, although the user had said "debug
  and fix it, consult the advisor".
- Told the user two /leads CSV test failures were "not caused by my change" without capturing their error.
- Did not consult the advisor before and after errors as the user's instructions require.
- Browser E2E used fake API responses. A fake for "Google disconnected" looked the same as "never connected", so a real
  case (Google sign-in disconnected without a webhook hides Google Ads) was missed until the line-by-line review. Build
  test fakes from the real backend code paths.
- Then reported that edge case as a blocking bug, although it hides no leads, which confused the user. State the
  impact first, plainly.
- Long, technical reports with jargon. The user wants short, plain answers.
- The task took about 3 hours of repeated cycles for a simple request. Get it right the first time by following these
  rules from the start.

Session 2026-11-03, "one Date chip on /leads":

- The user signed in to crm.agentzpro.com in the Playwright browser for me. I then sent that same tab to
  localhost:3000, so the user saw a login page and thought I had logged them out. Open a new tab instead (rule 10).

Session 2026-11-18, "MagicBricks lead integration" (SERIOUS: the whole build was wasted and deleted):

- The user asked me to build MagicBricks "the same way as 99acres", taking 99acres only as a reference. MagicBricks
  and 99acres are separate, competing platforms that send different data. Without asking, I plugged MagicBricks into
  the 99acres code: the same webhook route, field reader, database tables, save function, cleanup job and card. Nobody
  gave me that authority. I decided it alone (rules 1, 6 and 8).
- I took my own old note in the 99acres plan ("adding MagicBricks later = one registry entry") as permission. A line
  in a plan the user approved for one feature is never permission for how a different feature is built.
- My commit also changed live 99acres code and behaviour (a shared field name list, the 99acres privacy section, the
  99acres database checks), although 99acres is a production pipeline (rule 6).
- I wrote all the code without first showing the user a plan in plain words and getting a "yes" (rule 1). "Go ahead"
  is not approval of a design the user never saw.
- My report called the build "a copy of the 99acres pipeline". It was not a copy, it was the same code. The user had to
  ask before I said it plainly (rule 9).
- After the user objected, I said "Starting now" and created a new branch before showing any plan. The same mistake
  again, minutes later.
- Result: the user's time, tokens and the whole build were wasted, and the branch was deleted.
- Rule from now on: every lead platform (Facebook, Google Ads, Webhook, 99acres, MagicBricks, any new portal) is its own
  separate pipeline: own tables, functions, cleanup job, webhook route, field reader, services and card. Never share
  one platform's code with another, and never change an existing platform's code while building a new one. "The same
  way as X" means the same pattern in separate code, never the same code. When unsure what the user means, ask before
  building.
