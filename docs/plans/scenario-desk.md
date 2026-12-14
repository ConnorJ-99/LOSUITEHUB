# AI Mortgage Scenario Desk: plan for approval

Written 2026-12-13 for Connor. **Nothing is built.** No app code, database change, library or service has been added. Each waits for your yes.

**Not seen: the video.** `MPS-HQ_Scenario_Desk.mp4` isn't in the project, your Downloads, Desktop, Documents or Videos. The look, flow and animations below come only from your written spec. I need the video or a few screenshots before step 5 (the chat screen). Steps 1–4 don't depend on it.

**Also not checked:** the live database (the site needed a sign-in), so I don't know which of your lender PDFs are uploaded or which matrices are approved.

## The short version

- About half of this exists: the rule-based search, the sentence reader, quote checking, the PDF viewer with highlighting, and the matrix review and versions.
- The new parts are saved page positions, search by meaning, the four statuses, grid-versus-guideline checks, and the chat screen.
- You can start with **no new library and no new paid service**. Claude is the only AI cost: roughly 10–25 cents per new scenario, by my estimate.
- **Biggest cost saver:** check each program's grid against its guideline **once, when its matrix or guide changes**, and save the result. Checking again in every chat would cost many times more.

---

## 1. What is reused, extended and new

### Reused as it is

| What | Where |
|---|---|
| Search engine: loan-type gate, matrix lookup, Texas 80% cap, room left, "how to fit", ranking, golden tests | `src/lib/products/engine.ts` |
| Near-miss sorting and short reason lines | `src/lib/products/match.ts` |
| LTV, CLTV, DTI, DSCR, payment, mortgage insurance, cash to close | `src/lib/calc/` (quote math is `calc/quotes.ts`) |
| Matrix import, your review screen, approved versions only | `matrix_imports`, `matrix_versions`, `program_matrix_cells`, `program_rules`, `overlays` |
| Pasted lender emails saved as bulletins | `product_updates` |
| Pulling a file's facts into a search | `scenarioFromFile` |
| Private lender PDF storage, sign-in, roles and access rules | `guideline-files` bucket, existing row-level security |
| AI run log, "AI is off" messages, confirm box, side drawer, colors and fonts, framer-motion for animation | already in the app |

### Extended

| What exists | What changes |
|---|---|
| "Ask the assistant" on Product Search | Becomes the Scenario Desk, in the same place. Search by parameters and Browse stay, with no AI. |
| Sentence reader (`scenarioRead.ts`) | Also reads income, debts, rent, taxes, insurance, HOA, assets, rate and co-borrowers, and reads *changes* ("what if credit is 660"). |
| Guideline answers (`guidelineAnswer.ts`) | Same word-for-word quote check. Citations add program, section, effective date, version and position. |
| Guideline search | Today it takes the first 80 keyword matches in no particular order, then ranks them, so with a big library the best passage can be missed. The database will rank first, then add search by meaning. |
| PDF viewer (`DocumentViewer`, `findQuote`) | Today it opens only loan-file documents. It will also open lender guides, jump to the page, draw the highlight and show a "Superseded" banner. |
| Guideline upload | Also saves each page's text with positions. Scanned pages are read once by AI. |
| Document versions | Today there's only a current / not current flag. Add what replaced what, and when. |
| Product card and program drawer | Add the status color, reasons, missing information, conflict line and citation chips. |
| Voice (`useSpeech`) | Add the live waveform and mortgage-word cleanup ("dee ess see are" → DSCR). |
| Readiness rules (score, waiting periods, DTI, self-employed under 2 years) | Their limits feed the obstacle flags, so there is one set of rules. |

### Truly new

1. The four-status rules, as tested code.
2. The grid-versus-guideline check and its saved results.
3. Search by meaning.
4. "Other ways to finance this".
5. The chat that remembers the scenario, shows what changed and asks one question at a time.
6. "Use this scenario", which copies facts to a file only on your click.

The switched-off Loan Officer Assistant chat stays off. It edits files and drafts messages, which is a different job.

### How the four statuses would work

The code decides the status. The AI only finds and quotes text.

| Status | When |
|---|---|
| **Verified guideline match** | Fits the approved grid, nothing is missing, and the stored requirements that matter are backed by a quote from a current document. |
| **Conditional match** | Fits on what we know, but a fact is missing or there's a stated condition (reserves, for example). It names the missing item. |
| **Requires lender confirmation** | Grid and guideline disagree, the guideline doesn't cover a requirement, the matrix is stale, or you aren't signed up with the lender. |
| **Ineligible** | Breaks a hard rule or isn't offered. Shows the rule and the "how to fit" fix when there is one. |

If a program meets more than one of these, the more cautious status wins. Order on screen: by status, then least uncertainty, then today's ranking.

A conflict shows both sides: "Grid says 680, guideline says 700. Confirm with [AE name]", with a Copy button for a question to the AE. It never changes the grid. Fixing the grid stays on your usual review screen.

---

## 2. Database changes

All in the existing Supabase project, with the same access rules as today's lender tables. Scripts are safe to re-run, tested in PGlite first, and nothing is dropped. They'd be split by build step, so you approve each when it's needed.

**For step 1 (documents)**

1. **New table `guideline_pages`**: one row per PDF page, holding its text, where each line sits, and whether the text came from the PDF or from an AI reading of a scan.
2. **`guideline_documents`, new columns**: what replaced it, when, and whether its pages are fully read.
3. **`guideline_documents`, delete rule**: once a document has been replaced or cited, it can't be deleted, so old citations always open.

**For step 2 (search)**

4. **Turn on `pgvector`**: a free Supabase add-on that lets the database compare meanings.
5. **`guideline_passages`, new column**: each passage's "meaning fingerprint", plus an index to search it quickly.
6. **New search function**: combines exact words with meaning, returns only the top few passages, and leaves out superseded documents unless history is asked for.

**For step 4 (grid versus guideline)**

7. **New table `requirement_checks`**: for each requirement of an approved matrix version, the matching guideline quote, its page, and the result (agrees, disagrees or not covered).
   - It is marked out of date when the matrix or the guide changes.

**For step 5 (chat)**

8. **New table `scenario_sessions`**: one row per conversation with its current facts and a link to a loan file if it has one. Without a file, only the person who started it sees it.
9. **`assistant_messages`, changes**: allow chats with no loan file, link each message to its session, and add message types for "Scenario updated", a question and a comparison. Old saved chats still open.

**For step 7 (costs)**

10. **`ai_runs`, two new columns**: the discounted repeat tokens Claude reports, so cost per scenario is right.

**Space:** I estimate 100–200 MB for your whole library, plus the PDFs themselves (197 MB). Please check your Supabase plan. The Free plan's 500 MB database limit could get tight.

---

## 3. Libraries and outside services

Your library, measured in `Desktop/LENDER GUIDELINES`: 283 PDFs, about 6,800 pages, with 34 pages that have little or no text (scans or blanks). No Excel or Word files.

| Need | Recommendation | New? | Cost |
|---|---|---|---|
| PDF text with positions | `pdfjs-dist`, already installed. It runs in your browser at upload, as today. | No | $0 |
| Scanned pages | Claude, one time per page | No | Under $2 for those 34 pages |
| Search by meaning | Supabase's built-in model (`gte-small`). Your guides stay inside Supabase. | Uses a Supabase feature | No separate charge that I found |
| Better search, only if step 2's tests miss | Voyage AI `voyage-4` | Yes, a new account | First 200 million tokens free, then $0.06 per million. Your library is about 5 million. |
| Reading, checking and answering | Claude Sonnet 5.5 and Opus 5.5, as already used | No | Sonnet $2 in / $10 out, Opus $4 / $20, per million tokens |
| Voice | The browser's speech-to-text, already built | No | $0 |
| Better voice, only if the browser's isn't good enough | Deepgram Nova-3 | Yes, a new account | $0.0048 a minute now (promo; was $0.0077), plus $0.0013 for mortgage words. $200 free credit. |
| Excel and Word | Nothing yet (see conflict 5) | – | – |

Prices checked 2026-12-13 on the providers' own pages: [Claude](https://platform.claude.com/docs/en/about-claude/pricing), [Voyage](https://docs.voyageai.com/docs/pricing), [Deepgram](https://deepgram.com/pricing), [Supabase's built-in model](https://supabase.com/docs/guides/functions/ai-models).

**What it should cost to use (my estimates; step 7 measures the real numbers)**

| | Estimate |
|---|---|
| Reading one scenario or change (Sonnet) | 1–2 cents |
| Checking the top 5 programs for this borrower (Opus, one call) | 8–15 cents |
| One guideline question (Opus) | 4–7 cents |
| **A new scenario, start to results** | **10–25 cents** |
| One-time grid-versus-guideline check | About 5–10 cents a program, so $10–20 for 200 programs |

A change that only moves the numbers re-runs the search for free; you pay only for reading the sentence. Tapping a chip to fix a fact costs nothing.

**Voice privacy:** in some browsers, including Chrome, built-in speech-to-text sends the audio to the browser's maker. Avoid saying names or account numbers.

---

## 4. Where your spec and the app disagree

1. **Programs outside the loan type asked for.** An approved rule says search never mixes loan types. I'd keep it: the main results stay pure, and a separate **"Other ways to finance this"** section runs the same engine for other types, clearly labeled.
2. **DTI and DSCR need a payment, and a payment needs a rate.** The app has no live pricing. See decision 2.
3. **"Highlight the exact passage" on scanned pages.** A scan has no text positions, and the AI's are approximate. Those citations would say "Read from a scan" with a highlighted area, not exact words.
4. **The word-for-word check on a scan** can only compare against what the AI read, not the image. A scan-only quote would therefore never be enough for Verified. It shows as Requires lender confirmation.
5. **Excel and Word.** Uploads accept PDFs only, and all 283 of your files are PDFs. MarkItDown needs Python, which this app doesn't run, and it doesn't keep page positions. I'd save these as PDF for now and add direct support only if lenders start sending them.
6. **Real guides can't be test files in the project.** Your GitHub project is **public**. The committed tests would use a made-up guide, and tests on real guides would stay on this computer.
7. **"Use this scenario" can't copy everything.** DTI, DSCR and reserves are worked out from the file, so only the facts behind them are copied. You see old → new for each and tick what to copy.
8. **Table names.** `program_documents` and `program_text_blocks` were from an older design and were never built. The real ones are `guideline_documents` and `guideline_passages`.
9. **Already-uploaded guides have no saved positions.** They need one re-read from the stored PDFs. It's a button, with no AI except on scanned pages.
10. **Future effective dates.** Today a newly uploaded guide counts as current right away. I'd keep the old one in use until the new one's date, and show "Takes effect [date]".

**Safety rules built in:** anything that looks like an SSN is removed before text is sent or saved, and longer account numbers are cut to the last 4. Voice follows the same rule once it becomes text. Nothing is sent to anyone; text is copy-only. Every result screen shows: "Decision support only. Not a credit decision; subject to lender underwriting." With AI off, Search by parameters still works.

---

## 5. Build order

Each step is tested, shown to you and committed before the next. Publishing to the live site is a separate yes each time.

| Step | What you'd check |
|---|---|
| **1. Documents and viewer.** Page text with positions, scans read once, versions, viewer with highlight. | Upload 2–3 real guides, tap a passage, and see the right page with the right words lit up. |
| **2. Search.** Exact words plus meaning. | You give me about 20 questions whose page you know. I report how many it finds, and that decides whether Voyage is needed. |
| **3. Reading and math.** Typed scenario → facts, the four ratios, obstacle flags. All tested functions. | Type 10 real scenarios and check the chips and numbers. |
| **4. Statuses and conflicts.** The four statuses and the grid-versus-guideline check. | Review the conflicts it finds for 2–3 lenders. The existing golden tests must still pass. |
| **5. Chat screen.** Chips, counters, progress bars, cards, citations, follow-ups, "Scenario updated", compare, Use this scenario. | Run a full conversation on your phone and computer, using a TEST file. **Needs the video.** |
| **6. Voice.** Mic button and waveform. | Speak 5 scenarios. If it misses too much, we look at Deepgram. |
| **7. Cost check.** Average cost per scenario before and after, and the biggest costs. | A one-page report. |

The three progress bars will follow the real work (products, guidelines, requirement checks), not a timer.

**Assistant deploys:** steps 1–5 need the `assistant` Edge Function updated in Supabase. `CLAUDE.md` still says its Claude key isn't set. Please confirm whether you've added it: I can't test AI reading without it.

---

## 6. Decisions for you

1. **Approve the plan and the step 1 database changes (items 1–3)?**
   *I recommend yes.* Later database changes come back to you at their step.
2. **Which interest rate should DTI and DSCR use?**
   *I recommend* that the desk asks for it once, when it matters, and shows it as a chip you can change. Taxes and insurance start from Quick Quote's estimates (2.2% and $3,600 a year), marked "estimate". It never makes up a rate.
3. **Search by meaning: start with Supabase's built-in model?**
   *I recommend yes.* It needs no new account and your guides stay put. We'd move to Voyage only if the step 2 test shows it's needed.
4. **Should the Scenario Desk replace the "Ask the assistant" tab?**
   *I recommend yes,* once step 5 is approved. The current tab keeps working until then.

**What I need from you**

- The video, or screenshots of it (before step 5).
- 2–3 lender guides to test with. I suggest one long guideline, one matrix, and one scanned sheet such as a Cake matrix.
- Whether the Claude key is set in Supabase, and which Supabase plan you're on.
