import { describe, expect, it } from 'vitest'
import { bestScore, highlightParts, matchScore } from './search'

describe('palette search', () => {
  it('needs every word, in any order', () => {
    expect(matchScore('login flow', 'Design login flow')).toBeGreaterThan(0)
    expect(matchScore('flow login', 'Design login flow')).toBeGreaterThan(0)
    expect(matchScore('login cart', 'Design login flow')).toBe(0)
  })

  it('ranks prefixes and word starts above mid-word matches', () => {
    const prefix = matchScore('dash', 'Dashboard charts')
    const wordStart = matchScore('dash', 'Fix dashboard')
    const midWord = matchScore('ash', 'Fix dashboard')
    expect(prefix).toBeGreaterThan(wordStart)
    expect(wordStart).toBeGreaterThan(midWord)
  })

  it('ignores case and accents', () => {
    expect(matchScore('cafe', 'Café rewrite')).toBeGreaterThan(0)
    expect(matchScore('ROADMAP', 'roadmap')).toBeGreaterThan(0)
  })

  it('weights secondary fields lower', () => {
    expect(bestScore('api', ['API limits', undefined])).toBeGreaterThan(
      bestScore('api', ['Rate limits', 'API limits'])
    )
  })

  it('marks matched ranges for highlighting', () => {
    expect(highlightParts('Fix login', 'log')).toEqual([
      { text: 'Fix ', match: false },
      { text: 'log', match: true },
      { text: 'in', match: false }
    ])
  })
})
