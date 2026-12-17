// Features that are built but switched off for now (Connor). Turn one on by
// changing false to true here; nothing else needs to change, and the data
// each one uses is kept while it's off.

export const FEATURES = {
  /**
   * AI income review (Stage 4, put away 2026-11-13, back on 2026-11-13 for
   * Stage 4d): the Income tab in the file menu, with Income documents (upload,
   * pull from the file's documents, Analyze) and "Calculate income". Off =
   * hidden; ?tab=income still opens the tab, and saved worksheets and Push to
   * 1003 keep working.
   */
  incomeReview: true,
  /**
   * AI review of uploaded documents (Stage 3b/3c, put away 2026-11-13): the
   * status, "Needs review", flags and "What it read" under each upload, Today's
   * "Upload analysis needs you", and the suggested conditions from upload flags.
   * Off = hidden. To also stop the reading (and its AI cost), pause the timer in
   * Supabase: select cron.unschedule('mpshq-document-analysis'); re-running
   * 20270118000000_document_analyses.sql turns it back on.
   */
  uploadReview: false,
  /**
   * The Loan Officer Assistant chat (put away 2026-11-13, to finish later): the
   * sidebar's Assistant, the Assistant tab on the right edge of a file and the
   * phone sparkle button. Off = hidden; /assistant still opens if typed. The
   * other AI features (contract reader, call notes, drafts) aren't affected.
   */
  assistant: false,
  /**
   * Lender comp plans (Phase 5, taken out 2026-11-17): the Comp tab on a
   * lender, "Missing comp plan" on the lender list, "From [Lender] comp plan"
   * under the file's revenue, and the register's "differs from the plan" flag.
   * Off = hidden; saved plans stay in the database. Revenue is typed by hand.
   */
  compPlans: false,

  // ---------------------------------------------------------------------------
  // LOS cleanup (Connor, 2026-12-10): MPS-HQ is now the LOS/POS. A separate CRM
  // handles leads, texting, email campaigns and nurture, and MPS-HQ sends no
  // message to anyone. Each switch below hides one CRM part; the code and every
  // row of data stay. A route that is switched off goes to Today.
  // ---------------------------------------------------------------------------

  /**
   * GoHighLevel (off 2026-12-10, LOS cleanup): nothing sends through GHL. Every
   * borrower or partner message (upload links, sign requests, estimate shares,
   * partner requests, milestone updates, the MyHome code) shows the message and
   * link with a Copy button, and Connor sends it from his CRM. Also off: adding
   * people to GHL, contact matching, processor followers, the GHL calendar
   * booking, moving the GHL opportunity at closing, and the GHL Settings cards.
   */
  ghl: false,
  /**
   * The Inbox (off 2026-12-10, LOS cleanup): the Inbox page, its sidebar item
   * and unread badge, the file's Messages tab, Today's unread and partner-reply
   * counts, and the reply drafts in the Action Queue.
   */
  inbox: false,
  /**
   * Client-relationship drafts (off 2026-12-10, LOS cleanup): closed-client key
   * dates (birthdays, home anniversaries, holidays, insurance renewal, first
   * payment, homestead), lead follow-ups, the follow-up agent and their
   * Settings card. Condition reminders on open files stay (loan work).
   */
  clientDrafts: false,
  /**
   * Nurture automations (off 2026-12-10, LOS cleanup): the AI nurture drafts,
   * goal emails, the Nurture dashboard (/nurture) and its Settings card. The
   * plain Nurture board and the files on it stay; nothing is moved.
   */
  nurtureAutomation: false,
  /**
   * Website leads (off 2026-12-10, LOS cleanup): the web-form leads on Today
   * and the "New Leads" count. Website leads go to Connor's CRM. The
   * lead-intake function stays in place so it can be pointed elsewhere later.
   */
  webLeads: false,
  /**
   * Pages (off 2026-12-10, LOS cleanup): the page builder, landing and open
   * house pages, submissions, the public p/:slug pages and their thank-you
   * drafts. A Media section for open houses comes later.
   */
  pages: false,
  /**
   * Refi watch (off 2026-12-10, LOS cleanup): the benchmarks page and its
   * rate-typing task. MyHome's home value keeps working.
   */
  refiWatch: false,
  /** Review requests after closing (off 2026-12-10, LOS cleanup): the drafts and the Settings card. */
  reviewRequests: false,
  /** The "thank you for applying" draft (off 2026-12-10, LOS cleanup). */
  applicationThanks: false,

  // ---------------------------------------------------------------------------
  // Loan file management (Connor, 2026-12-13): Arive stays the LOS. MPS-HQ
  // keeps the files: pipeline, dates, conditions, letters, audits and reports.
  // Nothing in it faces the borrower. The code and every row of data stay; a
  // staff page that is switched off goes to the Pipeline, and a borrower link
  // says "This page is no longer available."
  // ---------------------------------------------------------------------------

  /**
   * MyHome (off 2026-12-13, back on 2026-12-14 as MyHome v2): /myhome, the
   * file's MyHome tab, Share in MyHome and Settings → MyHome. Which parts a
   * borrower sees are the switches there, checked by the database, not here.
   */
  myHome: true,
  /** The borrower application (off 2026-12-13): /apply, the Application link buttons, the file's Application card and "Send application link". */
  borrowerApplication: false,
  /** Upload links (off 2026-12-13): /u/ links, Request documents, Send upload link, Request info and Publish to borrower. Documents already in stay under their conditions. */
  uploadLinks: false,
  /** Shared estimates (off 2026-12-13): /e/ links, Share and the shared list. Saving the PDF stays. */
  estimateShares: false,
  /** Signing (off 2026-12-13): /sign/ links, Send for signature, Get signed and the Signatures list. Signed PDFs stay in Files. */
  signing: false,
  /** The Today dashboard (off 2026-12-13): the Pipeline is home, with your tasks in its Tasks panel. */
  today: false,
  /**
   * The Partner Center (off 2026-12-13; back on 2026-12-16, Connor: "Yes, as planned"): the page, realtor
   * invites and logins, "Share progress with agent" on a file, the realtors' portal (/partner) and their
   * co-branded prequal links (/prequal/<name>). Off hides all of it; logins and records stay.
   */
  partnerCenter: true,
  /** Quick Links (off 2026-12-13): the page and the "Show on Quick Links" box on a lender. */
  quickLinks: false,
  /** Contacts, Everyone (off 2026-12-13). Closed loans, with the CSV import, is its own page. */
  contactsList: false,
  /** The intake interview (off 2026-12-13): its page, the file's card and menu item, and "Save & start intake interview". */
  intakeInterview: false,
  /**
   * Message drafts and copy-text boxes (off 2026-12-13): intro and update
   * texts, document requests, title and insurance requests, and every drafted
   * message in the Action Queue. Suggested tasks and stage requests still show.
   */
  messageDrafts: false,
  /** "Send to Zuop CRM" on a file (off 2026-12-13). The automatic send when a file closes is a database trigger and isn't affected. */
  zuopSend: false,
  /**
   * Agent Studio and Media (built 2026-12-15; "coming soon" 2026-12-15, Connor:
   * "make the ai agents and media as coming soon, we dont have it yet"). Off =
   * both stay in the sidebar marked Soon and their pages say "Coming soon".
   * On = each loan officer's own Grok agents in the 3D office at
   * /agent-studio, and /media for their words, pictures and videos. Needs the
   * grok_connections script, the agents function and GROK_AGENTS_URL first.
   */
  agentStudio: false,
} as const
