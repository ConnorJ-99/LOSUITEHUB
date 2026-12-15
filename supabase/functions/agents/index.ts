// Agent Studio ↔ Grok Build cloud agents: a Supabase Edge Function (Deno),
// Verify JWT ON (Connor, 2026-12-15). Each loan officer connects their own
// Grok key (kept in grok_connections, which only this function can read), and
// this lists the agents they made in Grok, sends one a task, checks on it,
// and lists and opens the pictures and videos it made. MPS-HQ never creates
// agents, and never sends or posts anything for the borrower.
//
// Secrets: GROK_AGENTS_URL (required, e.g. the API host shown in Grok's
// cloud agents docs; until it's set nothing is sent anywhere). Every task sent
// is logged in ai_runs (task_type grok_agent_run).

import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import { checkKey, checkTask, grokError, readAgents, readFiles, readRun, safeAgentId, safePath, safeRunId } from './grok.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const URL_ = Deno.env.get('SUPABASE_URL')!
const admin = () => createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (request.method !== 'POST') return reply(405, { error: 'Use POST.' })

  const auth = request.headers.get('Authorization')
  if (!auth) return reply(401, { error: 'Sign in first.' })
  const db = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  const { data: userData, error: userError } = await db.auth.getUser(auth.replace(/^Bearer\s+/i, ''))
  if (userError || !userData.user) return reply(401, { error: 'Your session expired. Sign in again.' })
  const userId = userData.user.id

  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const action = String(body.action ?? '')
  const organizationId = typeof body.organizationId === 'string' ? body.organizationId.slice(0, 64) : ''
  const member = await db.from('organization_members').select('role').eq('organization_id', organizationId).eq('user_id', userId).maybeSingle()
  if (member.error || !member.data) return reply(403, { error: "You aren't on this company's team." })

  const base = (Deno.env.get('GROK_AGENTS_URL') ?? '').replace(/\/+$/, '')
  const service = admin()
  const saved = await service.from('grok_connections').select('api_key, key_last4').eq('user_id', userId).eq('organization_id', organizationId).maybeSingle()
  const conn = saved.data as { api_key: string; key_last4: string } | null

  if (action === 'status') return reply(200, { configured: !!base, connected: !!conn, last4: conn?.key_last4 ?? null })
  if (action === 'disconnect') {
    await service.from('grok_connections').delete().eq('user_id', userId)
    return reply(200, { connected: false })
  }
  if (!base) return reply(503, { code: 'not_configured', error: 'Grok agents are not set up in MPS-HQ yet: the owner needs to add GROK_AGENTS_URL under Edge Functions → Secrets.' })

  const grok = async (key: string, path: string, init: RequestInit = {}) => {
    const res = await fetch(base + path, { ...init, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } })
    const json = await res.json().catch(() => null)
    return { ok: res.ok, status: res.status, json }
  }
  const fail = (status: number, json: unknown) => {
    const e = grokError(status, json)
    return reply(e.status, { code: e.code, error: e.error })
  }

  try {
    if (action === 'connect') {
      const checked = checkKey(body.key)
      if ('error' in checked) return reply(400, { error: checked.error })
      // Try the key before saving it.
      const test = await grok(checked.key, '/v1/agents?limit=1')
      if (!test.ok) return fail(test.status, test.json)
      const now = new Date().toISOString()
      const up = await service
        .from('grok_connections')
        .upsert({ user_id: userId, organization_id: organizationId, api_key: checked.key, key_last4: checked.last4, updated_at: now }, { onConflict: 'user_id' })
      if (up.error) return reply(500, { error: 'The key could not be saved. Try again.' })
      return reply(200, { connected: true, last4: checked.last4 })
    }

    if (!conn) return reply(400, { code: 'not_connected', error: 'Connect your Grok API key first.' })
    const key = conn.api_key

    if (action === 'list') {
      const r = await grok(key, '/v1/agents?limit=100&includeArchived=false')
      if (!r.ok) return fail(r.status, r.json)
      return reply(200, { agents: readAgents(r.json) })
    }

    const agentId = body.agentId
    if (!safeAgentId(agentId)) return reply(400, { error: 'Pick one of your agents.' })

    if (action === 'send') {
      const task = checkTask(body.task)
      if ('error' in task) return reply(400, { error: task.error })
      const run = await db.from('ai_runs').insert({ organization_id: organizationId, task_type: 'grok_agent_run', input_ref: { agentId, taskChars: task.text.length }, model: 'grok-cloud-agent', created_by: userId }).select('id').single()
      const runLogId = (run.data as { id: string } | null)?.id ?? null
      const r = await grok(key, `/v1/agents/${agentId}/runs`, { method: 'POST', body: JSON.stringify({ prompt: { text: task.text } }) })
      if (!r.ok) {
        if (runLogId) await db.from('ai_runs').update({ status: 'failed', error: `${r.status}` }).eq('id', runLogId)
        return fail(r.status, r.json)
      }
      const runId = (r.json as { run?: { id?: string } })?.run?.id ?? null
      if (runLogId) await db.from('ai_runs').update({ status: 'succeeded', output: { agentId, runId } }).eq('id', runLogId)
      return reply(200, { runId })
    }

    if (action === 'run') {
      if (!safeRunId(body.runId)) return reply(400, { error: 'Unknown task.' })
      const r = await grok(key, `/v1/agents/${agentId}/runs/${body.runId}`)
      if (!r.ok) return fail(r.status, r.json)
      return reply(200, readRun(r.json))
    }

    if (action === 'files') {
      const r = await grok(key, `/v1/agents/${agentId}/artifacts`)
      if (!r.ok) return fail(r.status, r.json)
      return reply(200, { files: readFiles(r.json) })
    }

    if (action === 'file_url') {
      if (!safePath(body.path)) return reply(400, { error: 'Unknown file.' })
      const r = await grok(key, `/v1/agents/${agentId}/artifacts/download?path=${encodeURIComponent(body.path)}`)
      if (!r.ok) return fail(r.status, r.json)
      const j = r.json as { url?: unknown; expiresAt?: unknown }
      if (typeof j?.url !== 'string' || !/^https:\/\//.test(j.url)) return reply(502, { error: 'Grok did not return a link for that file.' })
      return reply(200, { url: j.url, expiresAt: typeof j.expiresAt === 'string' ? j.expiresAt : null })
    }

    return reply(400, { error: 'Unknown action.' })
  } catch {
    return reply(502, { code: 'failed', error: 'Grok could not be reached just now. Try again in a moment.' })
  }
})
