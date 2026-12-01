# Signing in MyHome (plan, 2026-11-30; built and live 2026-11-30)

Today a signer opens `/sign/{token}` and confirms their email. This adds a
"Documents to sign" section to MyHome for a signed-in borrower.

- Shows a document only when the signer is that borrower (`sign_signers.contact_id`)
  AND the email typed for them is their MyHome email. Someone else on the file
  never sees it. Open files only (active), like My documents.
- Switched on per document in Send for signature ("Also show in MyHome"), off by
  default, the same as conditions. Links keep working either way.
- Same consent, signature, decline and download, through the same database steps.
  The private link stays valid until they sign.
- The certificate says how each person got in: "through their private link after
  confirming their email" or "signed in to MyHome with their email and code".
- "See what they see" shows the section but can't agree, sign or decline.
- Nothing is sent.

Database: `sign_requests.show_in_myhome`, `sign_signers.signed_via` (link / myhome),
locked once signed. Functions: `myhome` and `sign` redeploy. No new table or library.

How sure we are who signed: anyone who can open the contact in GoHighLevel can
see the borrower's MyHome code (MPS HQ's own logins can't read it), and the
code doesn't change, so a MyHome sign-in by itself proves less than it looks.
Connor chose: they type their email again before signing there (recorded), no one-time code.

Also, as built: the typed name must match the borrower too (two people can share an email), and the switch can be changed under Signatures while the document is out.
