import { describe, expect, it } from 'vitest'
import { INFO_READY, INFO_TOPICS, cleanAnswer, cleanAnswers, infoFor, isInfoItem, looksPrivate, newInfoKey, questionProblem, questionsProblem, showAnswer, type InfoQuestion, type QuestionType } from './info'

const ask = (type: QuestionType, over: Partial<InfoQuestion> = {}): InfoQuestion => ({ id: 'q1', label: 'Tell me', type, required: true, ...over })
const ok = (type: QuestionType, v: string, over: Partial<InfoQuestion> = {}) => cleanAnswer(ask(type, over), v)

describe('what can be asked', () => {
  it('every ready-made set passes its own rules', () => {
    for (const t of INFO_TOPICS) expect(questionsProblem(INFO_READY[t].questions.map((x, i) => ({ ...x, id: `q${i}` })))).toBeNull()
  })
  it('never an SSN, card, routing number or password', () => {
    for (const label of ['What is your Social Security number?', 'SSN', 'Your ITIN', 'Routing number', 'Online banking password', 'Card number', 'Tax ID']) expect(questionProblem(ask('text', { label }))).toMatch(/doesn't ask/)
    expect(questionProblem(ask('money', { label: 'Monthly Social Security income' }))).toBeNull()
  })
  it('an account number only as the last 4', () => {
    expect(questionProblem(ask('text', { label: 'Account number' }))).toMatch(/Last 4/)
    expect(questionProblem(ask('last4', { label: 'Account number (last 4)' }))).toBeNull()
  })
  it('needs words, choices and something required', () => {
    expect(questionProblem(ask('text', { label: ' ' }))).toBeTruthy()
    expect(questionProblem(ask('choice', { options: ['One'] }))).toMatch(/two choices/)
    expect(questionsProblem([])).toBeTruthy()
    expect(questionsProblem([ask('text', { required: false })])).toMatch(/required/)
    expect(questionsProblem(Array.from({ length: 21 }, () => ask('text')))).toMatch(/at most 20/)
  })
})

describe('answers', () => {
  it('tidies each type', () => {
    expect(ok('money', '$1,250.50')).toEqual({ value: '1250.5' })
    expect(ok('money', '0')).toEqual({ value: '0' })
    expect(ok('phone', '+1 (817) 555-0100')).toEqual({ value: '8175550100' })
    expect(ok('state', 'tx')).toEqual({ value: 'TX' })
    expect(ok('zip', '75010-1234')).toEqual({ value: '75010-1234' })
    expect(ok('date', '2024-02-29')).toEqual({ value: '2024-02-29' })
    expect(ok('choice', 'B', { options: ['A', 'B'] })).toEqual({ value: 'B' })
  })
  it('refuses what does not fit', () => {
    for (const [t, v] of [['money', '-5'], ['money', 'about 500'], ['money', '123456789'], ['date', '2023-02-29'], ['date', '0024-01-01'], ['phone', '555-0100'], ['phone', '8175550100 x2a'], ['state', 'Texas'], ['zip', '7501'], ['last4', '12345'], ['yes_no', 'maybe'], ['choice', 'C']] as [QuestionType, string][])
      expect(ok(t, v, { options: ['A', 'B'] }), `${t} ${v}`).toHaveProperty('problem')
  })
  it('a blank is only fine when optional', () => {
    expect(ok('text', '  ')).toHaveProperty('problem')
    expect(ok('text', '', { required: false })).toEqual({ value: '' })
  })
  it('spots SSNs and full account numbers in typed words, not phones, dates or amounts', () => {
    for (const t of ['123-45-6789', 'my ssn is 123 45 6789', '123456789', 'acct 00123456', '4111 1111 1111 1111']) expect(looksPrivate(t), t).toBe(true)
    for (const t of ['call 817-555-0100', '(817) 555-0100', 'moved 03/15/2024', '2024-03-15', '$125,000 in 2022-2024', '1234 Main St, Azle TX 76020', 'ends in 4321']) expect(looksPrivate(t), t).toBe(false)
    expect(ok('text', '123-45-6789')).toHaveProperty('problem')
  })
  it('keeps only what was asked and points at each problem', () => {
    const list = [ask('money', { id: 'a' }), ask('text', { id: 'b', required: false })]
    expect(cleanAnswers(list, { a: '100', b: '', hack: 'x' })).toEqual({ ok: true, values: { a: '100' } })
    expect(cleanAnswers(list, { b: 'hi' })).toMatchObject({ ok: false, problems: { a: expect.any(String) } })
    expect(cleanAnswers(list, 'nope').ok).toBe(false)
    expect(cleanAnswers(list, { a: { $x: 1 } }).ok).toBe(false)
  })
  it('reads back plainly', () => {
    expect(showAnswer(ask('money'), '1250')).toBe('$1,250')
    expect(showAnswer(ask('money'), '1250.5')).toBe('$1,250.50')
    expect(showAnswer(ask('date'), '2024-03-01')).toBe('Mar 1, 2024')
    expect(showAnswer(ask('phone'), '8175550100')).toBe('(817) 555-0100')
    expect(showAnswer(ask('text'), undefined)).toBe('—')
  })
})

describe('what the borrower page gets', () => {
  const item = { ask: 'info', questions: [ask('text')], answers: { values: { q1: 'x' }, by: 'pat', name: 'Pat' } }
  it('answers only go back to whoever typed them', () => {
    expect(infoFor(item, 'pat').answers).toEqual({ q1: 'x' })
    expect(infoFor(item, 'sam')).toEqual({ questions: item.questions })
    expect(infoFor({ ...item, ask: 'upload' }, 'pat')).toEqual({})
  })
  it('keys are letters that never read like a form number', () => {
    for (let i = 0; i < 50; i++) expect(newInfoKey()).toMatch(/^info_[bcdfghjkmnpqrsvx]{18}$/)
    expect(isInfoItem('condition_x')).toBe(false)
  })
})
