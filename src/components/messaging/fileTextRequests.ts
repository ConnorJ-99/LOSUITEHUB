import { db, unwrap } from '@/lib/api/client'
import { FEATURES } from '@/lib/features'
import { linkGhlPartner, syncProcessorFollowers } from '@/lib/api/ghl'
import { toast } from 'sonner'
import { applicationIntro, applicationLink, borrowerIntro, milestoneUpdate, MILESTONE_LABEL, partnerIntro, processorIntro, type Milestone, type UpdateFacts } from '@/lib/messaging/updates'
import { openFileTexts } from './FileTextsHost'

// With messageDrafts off (2026-12-13) none of the text boxes below open.

/** What the texts say about the file: its LO (name, personal cell, NMLS #), borrower, address and closing date. */
async function fileFacts(loanId: string): Promise<UpdateFacts & { personalCell: string | null; nmls: string | null }> {
  const r = unwrap<{
    closing_date: string | null
    lo: { full_name: string | null; email: string; personal_cell: string | null; nmls: string | null } | null
    borrowers: { role: string; contact: { first_name: string } | null }[]
    home: { address_line: string } | null
  }>(
    await db()
      .from('loans')
      .select('closing_date, lo:profiles!loans_assigned_lo_id_fkey ( full_name, email, personal_cell, nmls ), borrowers:loan_borrowers ( role, contact:contacts!loan_borrowers_contact_id_fkey ( first_name ) ), home:properties!loans_subject_property_id_fkey ( address_line )')
      .eq('id', loanId)
      .single(),
  )
  const primary = (r.borrowers.find((b) => b.role === 'primary') ?? r.borrowers[0])?.contact
  return { loName: r.lo?.full_name || r.lo?.email || null, personalCell: r.lo?.personal_cell ?? null, nmls: r.lo?.nmls ?? null, borrowerFirst: primary?.first_name ?? null, address: r.home?.address_line ?? null, closingDate: r.closing_date }
}

/** After a borrower is added to GoHighLevel: the intro text, from the LO's work number. */
export async function offerBorrowerIntro(loanId: string, contactId: string) {
  if (!FEATURES.messageDrafts) return
  const f = await fileFacts(loanId).catch(() => null)
  // A file you can no longer see (handed to another LO): no box.
  if (!f) return
  openFileTexts({
    loanId,
    title: 'Intro text',
    description: "They're in GoHighLevel now. Send them your work number, with your personal cell for anything else. Edit it first if you like.",
    build: (r) => (r.kind === 'borrower' && r.id === contactId ? borrowerIntro({ borrowerFirst: r.name, loName: f.loName, personalCell: f.personalCell }) : null),
  })
}

/**
 * The intro text with the loan application link (Connor, 2026-11-16): the
 * file's loan officer's NMLS # is built into the link. Opens the usual text
 * box (edit, tick "They said OK to texts", Send through every check, or save
 * as a draft). No NMLS # in Settings → My profile: says so, no box.
 */
export async function offerApplicationLink(loanId: string, contactId: string) {
  if (!FEATURES.messageDrafts || !FEATURES.borrowerApplication) return
  const f = await fileFacts(loanId).catch(() => null)
  if (!f) return
  const link = applicationLink(f.nmls)
  if (!link) {
    toast.error(`No application link: ${f.loName ?? "The file's loan officer"} has no NMLS # in Settings → My profile.`)
    return
  }
  openFileTexts({
    loanId,
    title: 'Send application link',
    description: 'Your intro with the loan application link (your NMLS # is built in). Edit it first if you like.',
    build: (r) => (r.kind === 'borrower' && r.id === contactId ? applicationIntro({ borrowerFirst: r.name, loName: f.loName, personalCell: f.personalCell, link }) : null),
  })
}

/** After a realtor or other partner joins a file's team: their intro text. */
export async function offerPartnerIntro(loanId: string, partnerId: string) {
  if (!FEATURES.messageDrafts) return
  const f = await fileFacts(loanId).catch(() => null)
  // A file you can no longer see (handed to another LO): no box.
  if (!f) return
  openFileTexts({
    loanId,
    title: 'Intro text',
    description: 'Introduce yourself to them. They get loan updates from your work number. Edit it first if you like.',
    build: (r) => (r.kind === 'partner' && r.id === partnerId ? partnerIntro({ partnerName: r.name, loName: f.loName, borrowerFirst: f.borrowerFirst, address: f.address, personalCell: f.personalCell }) : null),
  })
}

/** After a milestone (a stage, a workflow step, a closing date): an update for the borrowers and the realtors on the file. */
export async function offerMilestoneUpdate(loanId: string, milestone: Milestone) {
  if (!FEATURES.messageDrafts) return
  const f = await fileFacts(loanId).catch(() => null)
  // A file you can no longer see (handed to another LO): no box.
  if (!f) return
  openFileTexts({
    loanId,
    title: milestone === 'other' ? 'Send an update' : `Update: ${MILESTONE_LABEL[milestone]}`,
    description: 'Let the borrower and the realtors know. Realtors only ever get the milestone and dates, never loan figures.',
    build: (r) => milestoneUpdate(milestone, { kind: r.kind, name: r.name }, f),
    // Realtors start ticked; title and other partners only when you tick them.
    preselect: (r) => r.kind === 'borrower' || /agent/i.test(r.role),
  })
}

/**
 * A partner just joined a file's team: add them to GoHighLevel if they aren't
 * there yet (matched to their existing contact, never a duplicate), then offer
 * the intro text. A GHL problem doesn't stop the intro; the send links them too.
 */
export async function afterPartnerJoined(organizationId: string, loanId: string, partnerId: string) {
  try {
    if (FEATURES.ghl) await linkGhlPartner(organizationId, partnerId)
  } catch {
    // GHL not set up or not reachable: the intro box still opens.
  }
  await offerPartnerIntro(loanId, partnerId)
}

/**
 * The Processor slot changed (Connor, 2026-11-16): the new processor follows
 * the borrowers' GHL contacts (the one they replaced stops following), then
 * the intro text opens for the borrowers, with the processor's GHL number.
 * A GHL problem never stops the intro; nothing is sent without a click.
 */
export async function afterProcessorChanged(organizationId: string, loanId: string, processorId: string | null, previousId: string | null) {
  if (FEATURES.ghl && processorId !== previousId) {
    try {
      const r = await syncProcessorFollowers(organizationId, loanId, processorId, previousId)
      if (r.notes.length) toast.info(r.notes.join(' '))
      else if (r.followed) toast.success(`The processor now follows ${r.followed === 1 ? 'the borrower' : `${r.followed} borrowers`} in GHL`)
    } catch (e) {
      toast.error(`GHL followers weren't changed: ${(e as Error).message}`)
    }
  }
  if (!FEATURES.messageDrafts || !processorId || processorId === previousId) return
  const [f, who] = await Promise.all([
    fileFacts(loanId).catch(() => null),
    Promise.all([
      db().from('profiles').select('full_name, email').eq('id', processorId).maybeSingle(),
      FEATURES.ghl ? db().from('ghl_user_links').select('ghl_number').eq('profile_id', processorId).maybeSingle() : Promise.resolve({ data: null }),
    ]).catch(() => null),
  ])
  if (!f || !who) return
  const p = who[0].data as { full_name: string | null; email: string } | null
  const processorName = p?.full_name || p?.email || ''
  const processorPhone = (who[1].data as { ghl_number: string | null } | null)?.ghl_number ?? null
  openFileTexts({
    loanId,
    title: 'Introduce the processor',
    description: `${processorName || 'The processor'} is on the file now. Let the borrowers know who they are${processorPhone ? ' and their number' : ''}. Edit it first if you like.`,
    build: (r) => (r.kind === 'borrower' ? processorIntro({ borrowerFirst: r.name, loName: f.loName, processorName, processorPhone }) : null),
    preselect: (r) => r.kind === 'borrower',
  })
}
