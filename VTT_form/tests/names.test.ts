import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { EMPTY } from '../src/fields'
import { correctPhrase, type CorrectionSettings } from '../src/correction'
import type { LlmAnswer } from '../src/correction/llm'
import { checkName, loadNameData, nameKey, type NameData } from '../src/correction/names'

const RULES: CorrectionSettings = { correction: 'rules', llmUrl: '', llmModel: '' }
const LLM: CorrectionSettings = { correction: 'rules+llm', llmUrl: 'http://llm.test', llmModel: 'm' }

let data: NameData
before(async () => {
  data = await loadNameData()
})

describe('nameKey', () => {
  it('matches spellings that sound the same', () => {
    assert.equal(nameKey('Sreeja'), nameKey('Shreeja'))
    assert.equal(nameKey('Venu'), nameKey('Venoo'))
    assert.equal(nameKey('Venu'), nameKey('Venue'))
    assert.equal(nameKey('Fathima'), nameKey('Fathimah'))
    assert.equal(nameKey('Ashok'), nameKey('Ashock'))
  })
})

describe('checkName', () => {
  const check = (v: string, f: 'firstName' | 'lastName' = 'firstName') => checkName(v, f, data)

  it('keeps listed names and spellings', () => {
    for (const n of ['Venu', 'Sreeja', 'Shreeja', 'Mohammed', 'Muhammad', 'Venu Gopal', 'Sunny']) {
      const c = check(n)
      assert.equal(c.value, n)
      assert.deepEqual(c.suggestions, [], n)
      assert.equal(c.known, true, n)
    }
  })
  it('fixes an English word that sounds like a name', () => {
    assert.deepEqual([check('Venue').value, check('Venue').fixed], ['Venu', 'Venue'])
    assert.equal(check('Many').value, 'Mani')
    assert.equal(check('Venue Gopal').value, 'Venu Gopal')
  })
  it('joins two words that make a name', () => {
    assert.equal(check('Our June').value, 'Arjun')
  })
  it('keeps a variant spelling, suggesting the listed one', () => {
    const c = check('Shreja')
    assert.equal(c.value, 'Shreja')
    assert.deepEqual(c.suggestions, ['Sreeja'])
    assert.deepEqual(check('Gopaal', 'lastName').suggestions, ['Gopal'])
  })
  it('suggests close names for a near miss, starting with the same sound', () => {
    assert.ok(check('Anoob').suggestions.includes('Anoop'))
    assert.deepEqual(check('Pilla', 'lastName').suggestions, ['Pillai'])
    assert.deepEqual(check('Menen', 'lastName').suggestions, ['Menon'])
  })
  it('only suggests for an English word one sound off', () => {
    const c = check('Sunday')
    assert.equal(c.value, 'Sunday')
    assert.deepEqual(c.suggestions, ['Sundar'])
  })
  it('leaves unknown and short names alone', () => {
    for (const n of ['Xylophone', 'Jon', 'Ann', 'Zyrandel']) {
      const c = check(n)
      assert.equal(c.value, n)
      assert.deepEqual(c.suggestions, [], n)
      assert.equal(c.fixed, null)
    }
  })
})

describe('names in correctPhrase', () => {
  it('fixes a misheard name and says what was heard', async () => {
    const r = await correctPhrase('my first name is Venue', EMPTY, null, RULES)
    assert.equal(r.values.firstName, 'Venu')
    assert.match(r.message ?? '', /heard "Venue"/)
  })
  it('passes suggestions on', async () => {
    const r = await correctPhrase('my last name is Menen', EMPTY, null, RULES)
    assert.equal(r.values.lastName, 'Menen')
    assert.deepEqual(r.suggestions, { lastName: ['Menon'] })
  })
  it('trusts a name spelled letter by letter', async () => {
    const r = await correctPhrase('my first name is Venue, V-E-N-U-E', EMPTY, null, RULES)
    assert.equal(r.values.firstName, 'Venue')
    assert.deepEqual(r.suggestions, {})
  })
  it("doesn't ask the LLM about a Malayalam name that's on the list", async () => {
    let asked = 0
    const ask = async (): Promise<LlmAnswer> => {
      asked++
      return { fields: {}, ignore: true }
    }
    const r = await correctPhrase('എന്റെ പേര് വേണു', EMPTY, null, LLM, ask)
    assert.equal(r.values.firstName, 'Venu')
    assert.equal(asked, 0)
  })
  it('matches the email to the corrected name', async () => {
    const r = await correctPhrase(
      'my name is Venue Gopal and my email is venugopaal at gmail dot com',
      EMPTY,
      null,
      RULES,
    )
    assert.equal(r.values.firstName, 'Venu')
    assert.equal(r.values.email, 'venugopal@gmail.com')
  })
  it('keeps "Now on" when a name is followed by "next"', async () => {
    const r = await correctPhrase('Venue Gopal, next.', EMPTY, 'firstName', RULES)
    assert.equal(r.values.firstName, 'Venu Gopal')
    assert.equal(r.field, 'lastName')
    assert.match(r.message ?? '', /Now on Last name/)
  })
})
