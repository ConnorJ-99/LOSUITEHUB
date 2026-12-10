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
} as const
