import { describe, expect, it } from 'vitest'
import { applyOrder, newestFirst, placeCard, prune } from './order'

const f = (id: string, createdAt = '2026-12-01') => ({ id, createdAt })
const ids = (xs: { id: string }[]) => xs.map((x) => x.id)

describe('newestFirst', () => {
  it('puts the file most recently added on top', () => {
    expect(ids(newestFirst([f('a', '2026-11-01'), f('b', '2026-12-10'), f('c', '2026-12-01')]))).toEqual(['b', 'c', 'a'])
  })
})

describe('applyOrder', () => {
  it('keeps the normal order when nothing is placed', () => {
    expect(ids(applyOrder([f('a'), f('b')], undefined))).toEqual(['a', 'b'])
  })
  it('puts placed cards on top and the rest below in the normal order', () => {
    expect(ids(applyOrder([f('a'), f('b'), f('c'), f('d')], ['c', 'x', 'a']))).toEqual(['c', 'a', 'b', 'd'])
  })
})

describe('placeCard', () => {
  const shown = ['a', 'b', 'c', 'd', 'e']
  it('pins a card dragged to the top, and nothing else', () => {
    expect(placeCard(shown, [], 'd', 0)).toEqual(['d'])
  })
  it('places the cards above a card dropped lower down, so it stays put', () => {
    expect(placeCard(shown, [], 'e', 2)).toEqual(['a', 'b', 'e'])
  })
  it('keeps earlier placements when another card moves to the top', () => {
    expect(placeCard(['d', 'a', 'b', 'c', 'e'], ['d', 'a'], 'c', 0)).toEqual(['c', 'd', 'a'])
  })
  it('moves a placed card down within the placed ones', () => {
    expect(placeCard(['d', 'a', 'b', 'c'], ['d', 'a'], 'd', 1)).toEqual(['a', 'd'])
  })
  it('ignores a card that is not in the column', () => {
    expect(placeCard(shown, ['a'], 'z', 0)).toEqual(['a'])
  })
})

describe('prune', () => {
  it('forgets cards that left the board and empty columns', () => {
    expect(prune({ lead: ['a', 'b'], prequal: ['c'] }, new Set(['a']))).toEqual({ lead: ['a'] })
  })
})
