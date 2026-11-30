# Conditions in MyHome, info requests and e-signing (plan, Connor 2026-11-30)

Stages 1 and 2 are built and live (2026-11-30). Stage 3 is not; his OK first.

His answers (2026-11-30): conditions already on files stay hidden until switched
on; new ones show only when switched on; no person picked = both borrowers, one
upload completes it; signing links may go in texts (he presses Send); `pdf-lib`
and the four signing tables are OK.

## Before Stage 1

MyHome doesn't read `loan_conditions`. It shows `document_requests` rows for
that borrower (`itemsOf` in the `myhome` function), so a condition shows only
once something was requested under it ("Request docs" / Add conditions + Send
upload link). A condition that was only typed or suggested never shows, and
neither does an item saved for the whole file (no contact).

## Stage 1: conditions in MyHome (live)

- A borrower condition switched on in Docs & Conditions gets an item in MyHome with
  an Upload button (asking for a document under one switches it on). Title, realtor, processor/LO and appraisal conditions never show.
- Each has a "Show in MyHome" switch, who it's for, and the words the borrower
  sees (starts as the condition's text, which can be lender wording).
- Uploads, Accept / Reject and "Received" work as they do now.
- Database: `loan_conditions.show_in_myhome`, `borrower_label`, `contact_id`,
  and a trigger that keeps the item. `myhome` redeploy. Nothing is sent.

## Stage 2: info requests (live)

- "Request info": pick ready-made questions (address, employer, debt balance and
  payment, rent, account balance, dates) or type your own (text, money, date,
  yes/no, choice). Added as a condition, or from a 1003 section.
- MyHome and the upload link show boxes instead of Upload.
- Answers come back "Borrower-reported" on the condition. "Add to the 1003"
  writes one only on a click, showing what it replaces. Free-typed questions
  are read, not written.
- No SSNs; account numbers last 4 (checked in the page and the function).
- Database: `document_requests.ask` (upload / info), `questions`, `answers`,
  `answered_at`. `myhome` and `document-upload` redeploys.

## Stage 3: e-signing (inside MPS HQ)

- "Send for signature" on Docs & Conditions: an uploaded PDF, or a letter of
  explanation typed there (made into a PDF). Can be tied to a condition.
- Signers: name and email typed for each (required), one or several. Drag a
  signature, initials, date or name box onto the page for each.
- Each signer gets their own link (`/sign/{token}`, random, only its hash kept,
  expiry, can be turned off). Opening it asks for the email typed for them.
  They agree to sign electronically, then draw or type. Changing a signer's
  email ends the old link.
- Done: one signed PDF with a certificate page (names, emails, times, IP,
  fingerprints) saved to the file; the condition moves to Received. Signed
  files and the event log can't be changed.
- Links are copied or drafted; nothing sends on its own.
- Database: `sign_requests`, `sign_signers`, `sign_fields`, `sign_events`.
  Edge Function `sign`. New library `pdf-lib` (writes onto an existing PDF;
  the ones here only make new PDFs or read them).
- Limits: not for lender disclosures, notes or closing documents, nor forms
  needing a notary. Lenders decide whether they accept these signatures.

## SignuDoc (github.com/NYLLON-SOFTWARE/SignuDoc), from reading only

MIT license, so it may be used. It's a whole separate app (Next.js 16, its own
Postgres, logins, Vercel Blob, Resend email), so it can't be dropped into this
one; borrower documents would live in a second system with its own logins and
email. Its ideas (hashed link per signer, consent, audit trail, sealed PDF) are
in Stage 3. Only its README, license, package.json and one source file were
read; its security was not reviewed and none of its code was installed or run.
