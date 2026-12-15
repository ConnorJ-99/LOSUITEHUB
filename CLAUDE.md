# LOSuite v2 — Project Guide for Claude

## What this is

MPS-HQ (the LOSuite code) is where MPS Mortgage LLC (NMLS #2501110), a mortgage brokerage in Dallas-Fort Worth, Texas, **manages its loan files**: pipeline, dates, conditions, pre-approval letters, the 1003, estimates, closed loans, reports and audits, plus two AI readers (income and contract). Borrowers get a small read-only page, MyHome.

- **Arive is the LOS** (Connor, 2026-12-13): disclosures, submission and processing happen there. MPS-HQ does not take that over. This replaces the 2026-12-10 wording "MPS-HQ is the LOS/POS".
- **Zuop is the CRM**: leads, texting, campaigns and nurture. New leads come in from Zuop; a lead goes back to Zuop only by hand, and that button is off for now.
- **MPS-HQ sends nothing to anyone.** Where a borrower needs a link or a passcode, MPS-HQ shows the message with a Copy button and Connor sends it himself.
- **Don't build links to the same loan in Arive, Zuop or Google Drive** (Connor, 2026-12-13). Open in Arive, which was already there, stays.

The owner (Connor) is a licensed loan officer, not a software engineer. Explain decisions in plain English, keep changes small, and never assume he can debug code by hand.

## What's on and what's off (2026-12-14)

This section wins over anything older below. Off means hidden, never deleted: the code and every row of data stay, and each switch is in `src/lib/features.ts` with its date and what it covers. Update this section whenever a switch changes.

**Sidebar:** New Lead · Pipeline (home) · Estimates · Closed loans · Reports · Product Search · Agent Studio (Soon) · Settings (Lenders opens from Settings).

**File tabs:** Overview · Loan info & dates · 1003 · AI Assistant (Income, and Contract on purchases) · Conditions (with Files under it) · Letters (purchases) · Notes · MyHome. Closed files swap Conditions for Files, drop Letters and add Loans. Nurture files show Nurture, MyHome, 1003, Conditions, Notes and Properties.

**On:** `incomeReview` (the income reader), `myHome` (MyHome v2; which parts a borrower sees are the switches in Settings → MyHome, not here).

**Off:**

| Switch | What's hidden |
|---|---|
| `today`, `partnerCenter`, `quickLinks`, `contactsList`, `intakeInterview` | Those pages. Tasks moved to the Pipeline's Tasks panel |
| `borrowerApplication`, `uploadLinks`, `estimateShares`, `signing` | Borrower links: `/apply`, `/u/`, `/e/`, `/sign/`, and the buttons that make them. An old link says "This page is no longer available." |
| `messageDrafts` | Every drafted message and copy-text box |
| `zuopSend` | Send to Zuop CRM on a file |
| `ghl`, `inbox`, `clientDrafts`, `nurtureAutomation`, `webLeads`, `pages`, `refiWatch`, `reviewRequests`, `applicationThanks` | The CRM parts (see "LOS cleanup") |
| `agentStudio` | Agent Studio and Media (Connor, 2026-12-15: "we dont have it yet"): still in the sidebar marked Soon; their pages say "Coming soon" |
| `uploadReview`, `assistant`, `compPlans` | The AI review of uploads, the Loan Officer Assistant chat, lender comp plans |

`/apply` still opens for a borrower signed in to MyHome with "New applications" on.

**Behind the scenes:** the only scheduled job running is `mpshq-hpi-refresh` (weekly, MyHome's home value). The Edge Functions of the parts that are off are still deployed. Don't pause, remove or redeploy any of them without Connor's OK. `20270321000000_guideline_pages.sql` (Scenario Desk step 1) has not been run.

**Product Search / Lender Match** is worked on separately: don't change, hide or redo it unless Connor asks for that work.

## Stack

- React + TypeScript + Vite, Tailwind, shadcn/ui
- Supabase (Postgres, Auth, Storage, Edge Functions)
- PDF generation: @react-pdf/renderer (or equivalent; propose before choosing)
- Hosting: Vercel, on a subdomain of mps.mortgage (planned `app.mps.mortgage`); `vercel.json` sends every page address to `index.html` so refreshing a page works
- Approved additions: Vitest (unit tests), React Router (page navigation), TanStack Query (data loading/saving), @dnd-kit (pipeline drag and drop)

## Hard rules

1. **The `tlsq` Supabase project is the live system** (Connor, 2026-11-03): it holds real clients, and the local copy uses the same database. There is no separate dev project. Test only on TEST-named records and never change or delete anyone else's. Running a script, redeploying an Edge Function and pushing to `main` (which puts the site live) each need Connor's OK. `VITE_SUPABASE_ENV` must say `production` (the live site) or `development` (`.env.local`), or the app refuses to connect.
2. Every relationship has a real foreign key with an explicit `on delete` rule. No orphaned records. The old app had about 40% of borrower records pointing to deleted leads.
3. One person, one record. A lead becomes a client by changing stage, not by copying into a new table. Repeat and refi clients link to their prior loans.
4. One source of truth per value. Purchase price, loan amount, rate, closing date, insurance date and so on live in one place. Every screen reads and writes that place. No duplicated fields across tabs.
5. All mortgage math lives in pure, unit-tested functions (`src/lib/calc/`): LTV, CLTV, PITI, DTI, income calculations, cash to close. No math inside components.
6. Row Level Security on every table from day one, scoped by organization and user, so it is ready for future loan officers.
7. Work in small phases. At the end of each phase: run tests, run the app, summarize what to click through, then commit.
8. Before adding a new library, table or major pattern, explain why in one or two sentences and wait for approval.

## Decisions log

Choices Connor has approved. Follow them unless he changes them. The newest direction is first. Older decisions (features that are off, replaced or finished) are in `docs/decisions-history.md`: read the matching entry there before turning a switch back on or changing that feature. The rest below run roughly oldest to newest, and "What's on and what's off" above says what is still showing.

- **Grok tools: Connor's own Grok agents work in MPS-HQ (Connor, 2026-12-15; table approved "yes im okay"; `20270326000000_grok_tools.sql` run and `grok-tools` deployed 2026-12-15; Add new clients: Connor, 2026-12-15, "i want grok to be able to add clients too, not delete, just add", `20270327000000_grok_tools_clients.sql` run and `grok-tools` redeployed the same day).** The reverse of Agent Studio: he talks to his Grok Build cloud agents (Captain, Emily, Quincy, James) in Grok, and they make changes here. Grok Build cloud agents can call a remote MCP server by URL with an `Authorization: Bearer` header (docs.grok.com → Build → Cloud agents → Capabilities; MCP; API endpoints `mcpServers`), so `grok-tools` is one.
  - **Settings → Grok** (every role, their own login only): Connect Grok makes a personal key `mpsg_…`, shown once with Copy, next to the address `<Supabase URL>/functions/v1/grok-tools`. New key replaces it; Turn off stops it at once. Seven switches, all off by default: Read pipeline and files, Create and complete tasks, Add notes, Move a file's stage, Edit loan details, Organize documents (rename, move between conditions), Add new clients. Card: `src/components/settings/GrokToolsCard.tsx`; labels in `src/lib/agents/grokTools.ts` (tested against the function's list).
  - **`grok_tool_access`**: one row per person, only the key's SHA-256 (never the key), RLS on with no policy. Logins reach it only through `grok_tools_status`, `grok_tools_new_key`, `grok_tools_turn_off`, `grok_tools_set_permission` (their own row). Removing someone from the team deletes their row.
  - **`grok-tools` Edge Function** (Verify JWT OFF, also `verify_jwt = false` in `supabase/config.toml`: it checks the `Bearer mpsg_…` key itself; rules in `rules.ts`, tested): MCP over HTTP (initialize, tools/list, tools/call). A GET with a valid key returns every action, whether this key may use it and the exact JSON to POST; a GET asking for an event stream gets 405, as MCP clients expect. It finds the person by the key's hash, then runs each tool in one database transaction **as that person** (role `authenticated`, their id as `auth.uid()`, over `SUPABASE_DB_URL` with the `postgres` npm library), so RLS shows and changes only what their login can. tools/list shows only switched-on tools, and each call checks its switch again. Tools: list_files, get_file, create_task, complete_task, add_note ("From Grok: …"), move_stage (active stages only; Closed, Lost and Nurture stay with a person), update_loan_details (amount, price, rate, term, program, lender, loan numbers, next action), rename_document (keeps the file type), move_document (to a condition that already has a document slot), create_client (switch Add new clients, column `can_clients`).
  - **create_client** makes a new Lead the way New Lead does, through the same `create_lead()`, as the person and assigned to them: first and last name plus an email or phone (purpose defaults to purchase; optional referral source). One person, one record: before it becomes the person, it looks across the whole company for the same email or the same last 10 phone digits; if found, nothing is added and Grok gets their contactId and the files this login can see (or only "with another loan officer"). `existingContactId` starts a new file for a person already here (repeat or refi), linked to their latest loan, and is refused while they have a file that isn't Closed or Lost. Change log field `grok_client_added`. It sends nothing (no GoHighLevel, no intro text); lead follow-up drafts treat it like any lead added by hand.
  - **Never** deletes, sends anything to a borrower or publishes to MyHome; text with an SSN is refused. Every call is in `ai_runs` (`grok_tool`, ids only, not the words) and every change in `loan_change_log` with changed_by = the person and reason "Done by Grok for <name> (<tool>)" (`grok_*` fields for tasks, notes, stage, documents; loan fields through the loan's own trigger). This is the one place AI saves on its own: the person's switches are the approval.
- **Agent Studio and Media (Connor, 2026-12-15: "add a tab for the agents, call it agent studio … as a visual field … then add our media tab where the content goes"; "each loan officer should be able to add their own agents, so if dave doesnt have any, his office is empty"; "the 4 agents in there arent templates. so the loan officers will have to enter their grok api, we dont create agents in here"; "the media may be videos or images too"; switch `agentStudio`).**
  - **The agents are each loan officer's own Grok Build cloud agents** (Connor's are Captain, Emily, Quincy and James). MPS-HQ never creates, edits or ships agents or templates. Each person pastes their own Grok API key (Grok → Dashboard → API Keys) under **Connect Grok**; no key or no agents = an empty office.
  - **Keys:** `grok_connections` (`20270325000000_grok_connections.sql`, approved by Connor 2026-12-15 as "Supabase, locked"): one row per person, RLS on with no policy, read only by the `agents` Edge Function with the service role. The browser only sees "connected, key …1234". The key is tried with Grok before it's saved. Removing someone from the team deletes their key.
  - **`agents` Edge Function** (Verify JWT on; `supabase/functions/agents/`, rules in `grok.ts`, tested): status, connect, disconnect, list agents (`GET /v1/agents`, archived left out), send a task (`POST /v1/agents/{id}/runs`, logged in `ai_runs` as `grok_agent_run`), check a run, list the agent's pictures and videos (`/artifacts`), and a fresh link to one (Grok's links last 15 minutes). **Secret `GROK_AGENTS_URL` is required and not set yet:** Grok's cloud-agent docs show example addresses that aren't confirmed as Grok's, so no key is sent anywhere until Connor confirms the API address and sets it.
  - **Agent Studio** (`/agent-studio`): the 3D office (`public/agent-office.html`, Connor's compiled Agent Office file; only change: desk 4's robot is pink) in an iframe, fed through `window.AgentOffice.setAgents()`. The first 6 agents Grok lists take the desks in order (teal, amber, purple, pink, orange, blue). Beside it: the agents (open in Grok), open tasks, the team feed and a box to give one agent a task. Running tasks are checked every 8 seconds; when one finishes, its reply goes to the feed and its reply and any new pictures or videos go to Media.
  - **Media** (`/media`): words, pictures and videos wait for Approve, Edit (Save and approve) or Send back (task back to To do), next to the person's own captions, pictures (up to 1.5 MB, kept in the browser) and picture or video links. Filters by status, type and maker. Approving only marks it approved: **nothing is posted or sent**.
  - **Kept in the browser per login for now** (`mpshq.agents.v3.<user id>`): tasks, the feed and Media. Agents and keys are in Grok and Supabase. Moving Media into the database (and uploading videos to Storage) would be a new table and bucket: propose first (hard rule 8). Rules in `src/lib/agents/studio.ts` (tested).

- **Change of direction: loan file management, not an LOS (Connor, 2026-12-13; built 2026-12-13 and 14 in 8 steps; live 2026-12-14).** Nothing was deleted.
  - **Pipeline** (replaces every earlier pipeline board): one page, `/pipeline`, Board or List, with tabs Origination (New lead, Prequal, Application, Pre-approved), Loan fulfillment (Under contract, Processing, Underwriting) and Closing & post-closing (Clear to close, Closed in the last 30 days). Chips: All, Purchase, Refinance, HELOC, On hold. A card shows one status, one next action and days in stage, red past the deadline (New lead 14, Prequal 21, Pre-approved 60, Processing 30). "Needs attention today" sits on top. The List sorts by days in stage, Newest in pipeline and more. **Board order** (Connor, 2026-12-14): Sort is My order (drag a card up or down its column; the cards placed stay on top in that order, the rest follow by priority then oldest; Reset order clears the tab) or Newest in pipeline (`loans.created_at`, when the file was added to MPS-HQ, not when the lead reached the CRM). The placed order is kept in the browser for that login (`mpshq.pipe.order.<user id>`), not the database, so it does not follow to another computer. A Refresh button reloads the files, tasks and notes. Rules in `src/lib/pipeline/order.ts` (tested). Columns are worked out from the stage, never stored. Rules in `src/lib/pipeline/views.ts` (tested). Nurture, Lost and the closing calendar keep their own pages. **Hover preview** (Connor, 2026-12-14): each card shows its note and open-task counts (red when a task is overdue); resting the mouse on a card opens a panel with its open tasks (tick one off, with Undo), its latest 3 notes (notes tagged with that loan) and a box to add a quick note (Enter) or a task due today (+ Task). Mouse screens only. Chips "My tasks due" and "Overdue" filter the board. Rules in `src/lib/pipeline/hover.ts`, panel in `src/components/pipeline/FilePreview.tsx`.
  - **Estimates** (`/estimates`, off the borrower's file): Estimate, Quick quote and Comparison (up to 3), each started blank or from a borrower, with Save to borrower. It reuses the estimate tables, Smart Fees, buydown math and PDFs. The file's Overview lists saved estimates read only, with Open in Estimates; old pricing links open this tool. Rules in `src/lib/estimates/saved.ts` and `scratch.ts`.
  - **Closed loans** (`/closed-loans`): one list with closing and funding dates, amount, program, lender, note rate and loan officer, by year, month and loan officer, highest rate first to spot refis. The CSV import is here.
  - **Reports** (`/reports`): Pipeline (active by stage, opened, closed, lost with reasons, average days per stage), Production (owners and admins: by loan officer, month and year, pull-through, days from application to funding), Closed loan register, and Audit. Pipeline, Production and Audit export CSV and PDF. A loan entered already closed doesn't count as a lead or a file opened. A report shows what the login can see.
  - **Audit** (`20270322000000_audit_trail.sql`): every closed and lost file in a date range with what it's missing, and the records behind it: stage history with who moved it, letters as issued, conditions and their history (`loan_condition_events`, written only by the database) and the change log, which now also covers the loan's main facts. Deleting a whole file still deletes its history.
  - **Lost reasons:** marking a file Lost asks withdrawn, denied or lost, the reasons, and details in words; a denied file must name its adverse reason. Saved as one line in `loans.lost_reason` (`src/lib/pipeline/lostReason.ts`). Files lost earlier keep their old words and show up in the audit checks.
  - **AI readers** (`20270323000000_document_pages.sql`): the income and contract readers work from each document's saved text. `document_pages` keeps every page's lines once; only a scanned page is sent as a picture, once. The whole PDF is never sent to the AI. A line with a Social Security number is refused. Each document shows what it cost (`src/lib/ai/cost.ts`; update its prices when a model changes). Reading starts on a click (Analyze, Read contract), not on a timer.
  - **AI Assistant tab:** Income and Contract on one file tab; `?tab=income` and `?tab=contract` open it at that part. This is not the Loan Officer Assistant chat, which is off.
  - **Zuop leads in:** the `lead-intake` function's `/zuop` address takes new leads from Zuop's webhook (header `X-Intake-Secret`, or Zuop's own signature with `ZUOP_WEBHOOK_SECRET`), assigned to the loan officer by email. Other Zuop events are answered and not saved. Rules in `supabase/functions/lead-intake/zuop.ts` (tested). Not yet seen with a real Zuop lead.
  - **MyHome** went off on 2026-12-13 and came back on 2026-12-14 as MyHome v2 (its own entry below).
- **No Social Security numbers, ever.** LOSuite does not store SSNs, including the last 4. The 1003 has no SSN field, MISMO export omits it (Connor adds it in Arive), and MISMO import discards any SSN in the file without saving it.
- **Account numbers: last 4 digits only** for bank, investment and credit accounts.
- **Notes belong to the person**, tagged with the loan they were written on.
- **Values live in one place:** deal facts on `loans`, home facts on `properties`, existing mortgages on `property_liens`, person facts (identity, addresses, employment, other income) on the contact, application facts (assets, liabilities, declarations, demographics) on the loan.
- **MISMO 3.4 export follows Fannie Mae's ULAD layout** (`src/lib/mismo/`). Structure, element order, xlink relationships and most enumerations are confirmed against the MISMO reference model and the GSEs' ULAD xlink guide. Values that couldn't be confirmed publicly are marked "best effort" in `maps.ts` (asset types, military status, seller-relationship and both-sexes ULAD extensions). Lender credits and title vesting are not exported yet. A real Arive import is the final test; adjust `maps.ts` based on what Arive does.
- **MISMO import replaces, never merges** the imported borrowers' addresses, jobs and other income, and the loan's assets and liabilities, so re-importing a file gives the same result. Person fields are only written when the file has a value. The loan purpose is never changed by an import. Existing liens keep their rate, closing date and Texas cash-out flag (MISMO doesn't carry them). Properties are matched by address. SSNs in a file are counted and discarded.
- **Income worksheets keep their inputs; the 1003 keeps the figure.** Each worksheet (`income_worksheets`) saves the numbers typed from pay stubs, W-2s, returns or bank statements, so the math can be reopened. "Push to 1003" copies the result into one place: the job's income field (base, overtime, bonus, commission or self-employed) or, for rentals, the property (monthly rent for the 75%-of-lease method, or `schedule_e_monthly_income` with `rental_income_method = schedule_e`). The worksheet shows when the 1003 no longer matches. Self-employed income follows Fannie Mae Form 1084 add-backs and the two-year rule (average if steady or rising, most recent year if declining, flag a 20%+ drop). Declining overtime/bonus/commission uses the lower current rate.
- **Phone prequal = a short 1003 on the same records.** The Prequal tab edits a draft and Save writes only what changed into the loan, `loan_borrowers.estimated_credit_score`, jobs, other income, debts and assets. Tax rate, insurance and HOA estimates on the loan apply only where the subject property has no figure. Suggested defaults (conventional, 30 years, 2.2% tax, $3,600 insurance) count as unsaved until Save. Max DTI defaults: Conventional 45%, FHA 50%, VA 50%, USDA 41% (not saved).
- **Mortgage insurance counts in every payment** (Overview, 1003, Income, Prequal) through one shared scenario setup (`loanScenarioInput`). Defaults: conventional over 80% LTV 0.5%/yr; FHA 0.55%/yr (0.50% at 95% LTV or less) + 1.75% financed; VA funding fee 2.15% / 1.5% / 1.25% by down payment, 0 if exempt; USDA 0.35%/yr + 1%. `mi_rate_pct` and `upfront_fee_pct` override them. The MISMO export still sends the base loan amount; Arive figures UFMIP and funding fees itself.
- **Team in Settings (Connor, 2026-10-29).** Owners and admins add an existing login by email (`add_member_by_email()`; logins are made in Supabase under Authentication → Users), change roles and remove people. The `guard_team_change` trigger keeps at least one owner and lets only owners make, change or remove owners; the SQL Editor is not limited. Removing someone leaves their files assigned to them for an admin to reassign. info@mps.mortgage is the company's Admin (see-everything) login.
- **Files fit the screen (Connor, 2026-12-01; no database change).** He wants as little scrolling as possible and the whole screen used: don't add big headers, cards or side rails back. Every page is full width (Today stops at 1,600px). Opening a borrower's file closes both menus every time; opening one there is for that file only. The file header is two thin rows (no key figures on the estimate, its totals bar has them). **The open estimate fits one screen from 1280px wide**: totals bar, a pricing strip (More: name, property, appraised value, quote date, interest only, notes, DPA), fees side by side like the Loan Estimate (A–C | E–H, `ReviewFees`; the before-closing column shows only when used or asked for; Months on F and G), monthly payment, cash to close with the PDF button. If it can't fit, the parts scroll inside, never the page; other estimate views scroll inside too. Overview: steps beside the cards (long cards scroll inside); Notes, Docs & Conditions and Declarations in two columns; wide form grids take 8–10 columns (`.file-page`, `.dense` in `index.css`).
- **Settings by role (Connor, 2026-11-16).** Loan officers and processors see only My profile on the Settings page (not Notifications either, Connor's choice); every other card is for owners and admins. (A screen rule: the database rules are unchanged; notification settings keep their defaults for them.)
- **MyHome v2: three things, invites by hand, passcode login (Connor, 2026-12-14; `20270324000000_myhome_v2.sql`; `myhome`, `sign` and `apply` redeploy).** Replaces the 6-digit code, the self-made accounts on /apply and "Send MyHome code" in every earlier note.
  - **What borrowers see:** Properties (only homes for this loan), Pre-approval letters and Loan estimates (Connor's name for it; subject to his compliance review), read only, and only PDFs marked **Share in MyHome** (`loan_documents.published_at`, shared as they are). Every other part is off, not deleted.
  - **Switches:** 14 modules, listed in `myhome_module_list()` and `supabase/functions/myhome/access.ts` (a test keeps them equal). Company default in Settings → MyHome (`myhome_modules`, owners and admins); one borrower's own choice on the file's MyHome tab (`myhome_module_overrides`; no row = company default). `myhome_module_on()` decides on the server; a module that is off returns nothing, in the team's preview too. Team buttons tied to a part (Show in MyHome, Ask in MyHome, goals, assets, budget) follow its switch. New MyHome features must be a module.
  - **No RLS opens `loans`, `properties` or `loan_documents` to borrowers** (RLS hides rows, not columns). `myhome_my_view()`, tied to `auth.uid()` and a live session, returns only the approved fields. Keep it that way.
  - **Invite and login:** "Invite to MyHome" / "Reset passcode" / "Turn off access" per borrower. The `myhome` function makes the login and an 8-character temporary passcode (7 days, shown once in the copy window, only a bcrypt hash kept in `myhome_passcodes`). MPS-HQ sends nothing. The first login must set their own (6+). 5 wrong tries = 15 minutes locked. The passcode is never the Supabase password, and only sessions the function made (`myhome_sessions`) count.
  - **Signed out when:** access is turned off, the passcode is reset, the file changes loan officer (its borrowers), or a team member's role changes or they are removed (that team member; their open screen can take up to an hour to show the sign-in page, but the database refuses them at once).
  - **/apply** makes a lead and a one-device resume code, never a login. With the public page off it opens only for a MyHome borrower with "New applications" on.
- **Zuop leads by hand only (Connor, 2026-12-11: "dont automatically send new leads to the new crm, has to be manual"; `20270320000000_zuop_manual_only.sql`, no function redeploy).** The `zuop_new_lead` trigger from `20270319000000_zuop_crm.sql` is dropped (the function stays, unused). A lead goes to Zuop only from the loan file's "…" menu → **Send to Zuop CRM…** (primary borrower, after a confirm; `useSendLeadToZuop` in `src/lib/api/zuop.ts` → the `zuop` function's `push` task as the signed-in person). The Closed trigger (closed clients as past customers) is unchanged until Connor says otherwise.
- **Links people are sent use one address (Connor, 2026-12-13; no database change).** Every copied or drafted link (application, MyHome, portal, upload, signing, estimates, pages) uses `siteOrigin()` (`src/lib/siteUrl.ts`, tested), never `window.location.origin`: any vercel.app address becomes `PUBLIC_SITE` (losuitehub-qovh.vercel.app, the one that works without a Vercel login); localhost and a custom domain such as app.mps.mortgage keep their own address.
- **The CRM switches still hold; "MPS-HQ is the LOS" was replaced 2026-12-13, see the change of direction.** **LOS cleanup (Connor, 2026-12-10): MPS-HQ is the LOS/POS; a separate CRM does leads, texting, campaigns and nurture.** Everything below is hidden, never deleted. Each part has a dated switch in `src/lib/features.ts` (all false; true brings it back):
  - `ghl`: nothing sends or syncs through GoHighLevel: sends, schedules, contact matching and adding, processor followers, owner transfer, opportunity moves (at closing and on Copy to a new lead), calendar booking, and the GHL Settings cards. `invokeGhl`, `useGhlStatus` and every send path refuse while it's off.
  - `inbox`: the Inbox page and its sidebar item, the file's Messages tab, the unread and partner-reply counts, message pop-ups and Realtime, reply drafts, message templates.
  - `clientDrafts`: closed-client key-date drafts and the Automate reminders switch, lead follow-ups, the follow-up agent. Condition reminders stay.
  - `nurtureAutomation`: nurture check-in drafts, the Nurture dashboard (`/nurture`), reply updates and its Settings card. The plain Nurture board, Move to Nurture, readiness plans and Reassess stay, and no file was moved.
  - `webLeads`: website leads on Today and the New Leads count. The live lead-intake (an older deploy) still drafts "First text to … (new web lead)"; those are hidden by title.
  - `pages`: the page builder, open houses, submissions, Send a form and Proposed updates. Public `/p/{slug}` shows "This page is no longer available."
  - `refiWatch`: the benchmarks page and its Settings card. MyHome home value and the Home value index stay.
  - `reviewRequests`: the drafts, the closed file's review panel, the Settings card and Today's reviews line. The register's Review column still reads saved values.
  - `applicationThanks`: the apply thank-you draft.

  A switched-off route goes to Today. Drafts already saved stay in `action_items`; they just aren't listed (`hiddenDraft` in `src/lib/queue/hidden.ts`, tested, by `source_key`, `source` or title). The sidebar's dev pages (Component Library, Loan File Preview) are hidden too; their routes are kept.

  **Copy-only messages.** These show the words with a Copy button (`CopyButton` / `copyText`, `src/components/shared/CopyMessage.tsx`):
  - Estimate shares: "Make link and copy".
  - Quick Quote and document emails: "Download PDF and copy email".
  - Partner requests: "Copy email".
  - Milestone updates, intros and the application link: `FileTextsDialog` shows each message with Copy.
  - Upload links, sign requests and the other Action Queue drafts: "Approve and copy".
  - The MyHome code: "Copy MyHome code" copies the personal link and code through `myhome_code_for_copy()` (`20270317000000_myhome_code_copy.sql`). It runs invite_to_myhome's checks, marks `code_sent_at` and logs `code_sent` (via copy). Otherwise the code stays unreadable to logins.

  **Scripts.** `supabase/seed-dev/los-cleanup-pause-jobs.sql` pauses the scheduled jobs, run only on Connor's OK. It leaves `mpshq-hpi-refresh` alone, since that feeds MyHome's home value. `supabase/seed-dev/los-cleanup-published-pages.sql` (read only) lists the published Pages that stopped working.

  Retired decisions are marked "Retired 2026-12-10, see the LOS cleanup" and kept for when a switch comes back on.

  **Follow-ups (not built):** show each loan's note rate prominently in Contacts → Closed loans, to spot refi candidates; a Media section for open houses.
- **Every database script is safe to re-run and ends with a confirmation row** ("LOSuite … installed"). Connor pastes scripts into the Supabase SQL Editor, where highlighted text silently runs only part of a script and still says "Success". Test each script in PGlite (run twice, and a partial run followed by a full run) before handing it over.

## Core concepts

### Pipeline stages

Lead → Contacted → Pre-Qualified → Pre-Approved → Home Search (purchases) → Under Contract (a refinance's or HELOC's "Application") → Processing → Underwriting → Clear to Close → Closed. Side stages: Nurture (not ready yet) and Lost (withdrawn, denied or lost, with the reason). Every stage change is logged with who and when.

### Loan purposes, each with its own profile layout

The borrower profile adapts to the loan purpose. Shared core, with purpose-specific sections shown or hidden:

- **Purchase:** properties of interest, pre-approval letters, realtor/partner, contract dates.
- **Refinance (rate/term and cash-out):** current loan details (balance, rate, payment, lender, origination date), cash-out amount, net tangible benefit. Flag Texas §50(a)(6) homestead cash-out rules (80% CLTV cap, 12-day notice, 1-year seasoning).
- **HELOC / HELOAN (2nd liens):** 1st lien balance is required. CLTV is the qualifying ratio, not LTV. Texas homestead rules apply.
- **Investment / DSCR:** subject property rent, DSCR calculation, entity vesting (LLC), number of financed properties.

### The borrower's file

The tabs are listed under "What's on and what's off". The rules that don't change:

- **1003:** the full URLA, sectioned like the real form, with MISMO 3.4 import and export that loads cleanly into Arive, and co-borrowers.
- **Income:** W-2, hourly, self-employed (Schedule C, 1120S, 1065 with K-1s), bank statements (12 or 24 months), rentals and DSCR. A person checks a result before it's pushed to the 1003.
- **Letters:** every generated PDF is saved to the file with the borrower names, maximum price or address, loan type, expiration, LO name and NMLS, company NMLS and the required disclaimers.

### Product Search (pricer-style)

**Next stage: `docs/plans/product-search-v2.md` is the detailed plan for the matrix engine, lender import, search modes, catalog and borrower pricing comparison. Where it differs from this section, the plan wins.** Mockups: `docs/design-reference/product-search-v2/` (lenders and numbers in them are sample data). Product Search has its own sidebar item; lender admin stays on the Lenders page. Payment estimates (5b) and pricing work on a **TBD scenario with no property** as well as on saved homes (`pricing_scenarios` with no property).

- Scenario form fields: loan type, purpose, cash-out amount, appraised value, loan amount, 1st lien balance (if 2nd), LTV and CLTV (auto-calculated, read-only), FICO, occupancy, income doc type, DTI, property type, product/term, amortization, citizenship, ZIP/state/county, escrows, lock period, late mortgage payments, BK/FC/SS/DIL with seasoning, rural and declining-market flags, and toggle chips for self-employed, FTHB, ITIN and non-occupant co-borrower.
- Pre-fills from the borrower's 1003 and Loan Info. Edits can be saved back to the loan.
- Search is deterministic and rule-based, not AI-scored. Results show eligible programs first, then excluded programs with the exact failed rule (e.g. "Max CLTV 80% at 656 FICO, scenario is 81%").
- Data model: `lenders` → `programs` (program-level rules: states, citizenship, property types, credit events, doc types) → `program_matrix_rows` (occupancy, purpose, doc type, FICO min, loan amount min/max, max LTV, max CLTV, max DTI).
- Admin screen to add and edit lenders, programs and matrix rows without code.
- Pricing v1: no live pricing. The LO can manually record a quote (rate, price/points, lender credit, lock period, date) against a program and save it to the loan. Leave room in the schema for imported rate sheets or a pricing engine API later.
- Scenarios can be saved to history on the borrower and re-run.

## Design

- Visual reference screenshots are in `docs/design-reference/`. Match their layout, density and feel. Do not copy logos, product names or another company's brand. Use MPS Mortgage branding.
- App shell: collapsible left sidebar nav with the primary action ("New Lead") at the top and the user and role at the bottom.
- Forms: responsive grid of up to 6 columns, compact inputs, required fields marked `*`, calculated fields read-only and greyed out.
- Boolean flags are toggle chips, not checkboxes.
- Long forms get a sticky bottom summary bar with the key figures and one primary action.
- **Fintech look (Connor, 2026-12-15: "update the ui to this fintech modern", from a mockup; replaces the colours below where they differ):** pale grey-blue page #F1F4FA; the sidebar is a white rounded card floating on it, with a date and "Welcome back" card on top, a black pill New Lead and a bright blue pill (#4F6EF7, `primary`) for the page you're on; rounder cards (`--radius` 0.875rem) with a soft two-layer `shadow-card`; big bold numbers on figure cards (the first has a pale blue gradient); tabs are a white pill bar with the chosen tab near-black (`seg`, `seg-item`, `seg-on` in `index.css`; `navy` is now near-black #141A2A for these); the loan file header and its blue side-tab pill match. Media is off the sidebar (Connor: "we can remove the media aspect"; `/media` still opens if typed).
- **Workspace theme (Connor, 2026-10-28; replaces the editorial theme):** navy sidebar and home-page header band (`navy` #0C1D36), one accent blue #1670BE (`primary`) for actions, links and the current state, a cool light-grey page #F4F7FB, white cards with thin borders and a soft shadow. Inter throughout: bold, slightly tight titles (no uppercase); numbers use tabular figures. Small uppercase labels with a short line before them (`eyebrow` utility, e.g. "— PIPELINE"); section titles may put one word in the accent blue (`SectionTitle`). Home pages use `HeroBand` (greeting) and `QuickAction` shortcut cards. Priority colors: `urgent` #D4483B, `week` #1670BE, `nurture` #2E8B6A, `money` #B9862C; list cards keep a left border in their priority color (`src/lib/pipeline/priority.ts`). MPS branding only, never another company's.
- Build shared components first (Input, Select, CurrencyInput, PercentInput, ToggleChip, Card, SummaryBar, DataTable, Tabs, EmptyState) and use them everywhere.
- Mobile: pipeline, borrower overview and notes must work well on a phone.

## Working with AI features

- The Anthropic key is set in Supabase Edge Function secrets only, never in the app. Claude is called only from Edge Functions, with checked outputs, and every run is logged in `ai_runs`.
- AI never sends or saves on its own. Every extracted value shows its source, and a person accepts it.
- Nothing may depend on AI to get work done: each feature checks `useAiStatus` and points to the by-hand way when AI isn't available.

## History and what's next

- The first build phases, the v3 guide (`docs/project-guide-v3-draft.md`), the old-app comparison and the follow-up agent plan are finished or set aside. Plans stay in `docs/plans/` for reference; this guide wins where they differ.
- **Open:** have a real Grok agent try each tool on a TEST file, Add a new client included (its database steps were checked live as Connor, undone, 2026-12-15); compliance review of the name "Loan estimates" in MyHome; Connor pointing Zuop's webhook at MPS-HQ and a first TEST lead; whether to switch off the Edge Functions of the parts that are off; Scenario Desk step 1's script.
- Nothing else is scheduled. Connor picks what comes next.
