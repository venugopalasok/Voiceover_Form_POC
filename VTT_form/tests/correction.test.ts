import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { EMPTY, type PersonDetails } from '../src/fields'
import { correctPhrase, type CorrectionSettings } from '../src/correction'
import { isGrounded, substringDistance } from '../src/correction/grounding'
import type { LlmAnswer, LlmRequest } from '../src/correction/llm'
import { fromMalayalam, transliterate } from '../src/correction/malayalam'
import { normalizeTranscript, spokenNumbersToDigits } from '../src/correction/normalize'
import { checkValue, fixEmailDomain } from '../src/correction/validate'
import type { FieldName } from '../src/voiceParser'

const RULES: CorrectionSettings = { correction: 'rules', llmUrl: '', llmModel: '' }
const OFF: CorrectionSettings = { ...RULES, correction: 'off' }
const LLM: CorrectionSettings = { correction: 'rules+llm', llmUrl: 'http://llm.test', llmModel: 'm' }

/** Run one phrase and return the fields it changed. */
async function fill(
  text: string,
  settings = RULES,
  activeField: FieldName | null = null,
  current: PersonDetails = EMPTY,
  ask?: (r: LlmRequest) => Promise<LlmAnswer>,
) {
  const r = await correctPhrase(text, current, activeField, settings, ask)
  return Object.fromEntries(r.changed.map((f) => [f, r.values[f]]))
}

describe('normalize', () => {
  it('reads "at the rate" as @', async () => {
    assert.deepEqual(await fill('my email is venu at the rate gmail dot com'), {
      email: 'venu@gmail.com',
    })
  })
  it('joins split email domains', () => {
    assert.equal(normalizeTranscript('venu at g mail dot com'), 'venu at gmail dot com')
    assert.equal(normalizeTranscript('anna at hot mail dot com'), 'anna at hotmail dot com')
  })
  it('turns letter names into letters inside a spelling', () => {
    assert.equal(normalizeTranscript('V, E, N, you'), 'V, E, N, U')
    assert.equal(normalizeTranscript('double you, A, L, T'), 'W, A, L, T')
    // Ordinary words stay.
    assert.equal(normalizeTranscript('see you tomorrow'), 'see you tomorrow')
  })
  it('turns runs of spoken numbers into digits', () => {
    assert.equal(spokenNumbersToDigits('nine eight four seven one two three four five six'), '9847123456')
    assert.equal(spokenNumbersToDigits('ninety eight forty seven double one, 23456'), '984711, 23456')
    assert.equal(spokenNumbersToDigits('born nineteen eighty five'), 'born 1985')
    assert.equal(spokenNumbersToDigits('the twenty first of May'), 'the twenty first of May')
    assert.equal(spokenNumbersToDigits('flat two'), 'flat two')
    assert.equal(spokenNumbersToDigits('Oh, nine'), 'Oh, nine')
  })
  it('fills a phone said in pairs', async () => {
    assert.deepEqual(await fill('my phone number is ninety eight forty seven twelve thirty four fifty six'), {
      phone: '9847123456',
    })
  })
  it('fills a date with the year in words', async () => {
    assert.deepEqual(await fill('my date of birth is 3rd May nineteen eighty five'), {
      dateOfBirth: '1985-05-03',
    })
  })
})

describe('malayalam', () => {
  it('transliterates names the usual Kerala way', () => {
    assert.equal(transliterate('വേണു'), 'venu')
    assert.equal(transliterate('ഗോപാൽ'), 'gopal')
    assert.equal(transliterate('അശോക്'), 'ashok')
    assert.equal(transliterate('ഗീത'), 'geetha')
    assert.equal(transliterate('ലക്ഷ്മി'), 'lakshmi')
    assert.equal(transliterate('ശ്രീജ'), 'sreeja')
  })
  it('maps field words, numbers and months', () => {
    assert.equal(fromMalayalam('എന്റെ പേര് വേണു ആണ്'), 'my name Venu is')
    assert.equal(fromMalayalam('ഫോൺ നമ്പർ ഒമ്പത് എട്ട്'), 'phone number nine eight')
    assert.equal(fromMalayalam('മാർച്ച് 12'), 'March 12')
    assert.equal(fromMalayalam('hello there'), 'hello there')
  })
  it('fills fields from Malayalam speech', async () => {
    assert.deepEqual(await fill('എന്റെ പേര് വേണു ഗോപാൽ ആണ്'), { firstName: 'Venu', lastName: 'Gopal' })
    assert.deepEqual(
      await fill('എന്റെ ഫോൺ നമ്പർ ഒമ്പത് എട്ട് നാല് ഏഴ് ഒന്ന് രണ്ട് മൂന്ന് നാല് അഞ്ച് ആറ്'),
      { phone: '9847123456' },
    )
    assert.deepEqual(await fill('ഇമെയിൽ venu അറ്റ് gmail ഡോട്ട് com'), { email: 'venu@gmail.com' })
  })
  it('reads Malayalam-script letters and address words', () => {
    assert.equal(fromMalayalam('എം ജി റോഡ്'), 'M G Road')
  })
  it('reads Manglish', async () => {
    assert.deepEqual(await fill('ente peru Venu aanu'), { firstName: 'Venu' })
  })
})

describe('validate', () => {
  it('fixes near-miss email domains only', () => {
    assert.equal(fixEmailDomain('venu@gmial.com'), 'venu@gmail.com')
    assert.equal(fixEmailDomain('venu@gmail.con'), 'venu@gmail.com')
    assert.equal(fixEmailDomain('venu@company.com'), 'venu@company.com')
  })
  it('checks phone length', () => {
    assert.equal(checkValue('phone', '9847123456').problem, null)
    assert.equal(checkValue('phone', '+919847123456').problem, null)
    assert.equal(checkValue('phone', '98471').problem, '5 digits')
  })
  it('checks dates and names', () => {
    const today = new Date('2026-12-22')
    assert.equal(checkValue('dateOfBirth', '1985-05-03', today).problem, null)
    assert.notEqual(checkValue('dateOfBirth', '2030-01-01', today).problem, null)
    assert.equal(checkValue('firstName', 'Mary-Ann').problem, null)
    assert.notEqual(checkValue('firstName', 'R2D2').problem, null)
  })
  it('marks an invalid value uncertain but keeps it', async () => {
    const r = await correctPhrase('my phone is 98471', EMPTY, null, RULES)
    assert.equal(r.values.phone, '98471')
    assert.equal(r.uncertain.phone, '5 digits')
  })
})

describe('grounding', () => {
  it('measures approximate substring distance', () => {
    assert.equal(substringDistance('venu', 'mynameisvenuok'), 0)
    assert.equal(substringDistance('venu', 'mynameisvenoo'), 1)
    assert.equal(substringDistance('venu', 'mynameisrahul'), 3)
  })
  it('accepts values that were said and rejects invented ones', () => {
    const heard = ['my email is venu gopal at the rate gmail dot com']
    assert.ok(isGrounded('email', 'venugopal@gmail.com', heard))
    assert.ok(!isGrounded('email', 'venu.gopal@yahoo.com', heard))
    assert.ok(isGrounded('firstName', 'Venu', ['എന്റെ പേര്', 'my name Venu is']))
    assert.ok(!isGrounded('firstName', 'Rahul', ['my name Venu is']))
    assert.ok(isGrounded('dateOfBirth', '1985-05-03', ['3rd May 1985']))
    assert.ok(!isGrounded('dateOfBirth', '1985-05-04', ['3rd May 1985']))
    // No day was said; the "1" in 1990 isn't one.
    assert.ok(!isGrounded('dateOfBirth', '1990-03-01', ['born in March 1990']))
    assert.ok(isGrounded('dateOfBirth', '1990-03-12', ['12/03/1990']))
  })
})

describe('LLM step', () => {
  const answer = (fields: LlmAnswer['fields'], ignore = false) => async () => ({ fields, ignore })

  it('is not asked when the rules handled the phrase', async () => {
    let asked = false
    await fill('my first name is Venu', LLM, null, EMPTY, async () => {
      asked = true
      return { fields: {}, ignore: true }
    })
    assert.equal(asked, false)
  })
  it('places a phrase the rules could not', async () => {
    const r = await correctPhrase(
      'well the thing is my mother named me Venu after her brother',
      EMPTY,
      'firstName',
      LLM,
      answer({ firstName: 'Venu' }),
    )
    assert.equal(r.source, 'llm')
    assert.equal(r.values.firstName, 'Venu')
  })
  it('drops an invented value', async () => {
    const r = await correctPhrase(
      'well the thing is my mother named me after her brother',
      EMPTY,
      'firstName',
      LLM,
      answer({ firstName: 'Rahul' }),
    )
    assert.equal(r.source, 'rules')
    assert.equal(r.values.firstName, '')
  })
  it("doesn't override a clean rule-based value", async () => {
    const r = await correctPhrase(
      'my first name is Venu and my phone is 98471',
      EMPTY,
      null,
      LLM,
      answer({ firstName: 'Venus', phone: '9847112345' }),
    )
    assert.equal(r.values.firstName, 'Venu')
    // 9847112345 wasn't said, so the uncertain value stays.
    assert.equal(r.values.phone, '98471')
  })
  it('drops a doubtful rule value when the LLM puts the phrase elsewhere', async () => {
    const r = await correctPhrase(
      'ninety eight forty seven, zero one two three four five',
      EMPTY,
      null,
      LLM,
      answer({ phone: '9847012345' }),
    )
    assert.deepEqual(Object.fromEntries(r.changed.map((f) => [f, r.values[f]])), { phone: '9847012345' })
  })
  it("ignores names that are only the email's own words", async () => {
    const r = await correctPhrase(
      'it is venu gopal at the rate gmail dot com',
      EMPTY,
      null,
      LLM,
      answer({ firstName: 'Venu', lastName: 'Gopal', email: 'venugopal@gmail.com' }),
    )
    assert.deepEqual(r.changed, ['email'])
  })
  it('keeps a name said apart from the email', async () => {
    const r = await correctPhrase(
      'well it is Venu and it is venu at gmail dot com',
      EMPTY,
      null,
      LLM,
      answer({ firstName: 'Venu', email: 'venu@gmail.com' }),
    )
    assert.deepEqual(r.changed.sort(), ['email', 'firstName'])
  })
  it('drops a transliterated "name" when the LLM says there is no value', async () => {
    const r = await correctPhrase('ഞാൻ ഇപ്പോൾ ആലോചിക്കുകയാണ്', EMPTY, 'firstName', LLM, answer({}, true))
    assert.deepEqual(r.changed, [])
    assert.equal(r.message, null)
  })
  it('falls back to the rules when the LLM fails', async () => {
    const r = await correctPhrase('my phone is 98471', EMPTY, null, LLM, async () => {
      throw new Error('connection refused')
    })
    assert.equal(r.values.phone, '98471')
    assert.equal(r.llm?.error, 'connection refused')
  })
})

describe('regression: English phrases fill the same fields as before', () => {
  const phrases: [string, FieldName | null][] = [
    ['Hi, my name is Venu Gopal and my email is venu at gmail dot com', null],
    ['can you change my first name to Alex', null],
    ['please set Alex as my first name', null],
    ['Hello, I\'m Venu', null],
    ['my last name is Ashok, A-S-H-O-K', null],
    ['my phone number is 98470 12345', null],
    ['my date of birth is 12 March 1990', null],
    ['I live at 12 MG Road, Kochi', 'address'],
    ['So.', 'firstName'],
    ['Um, okay', 'firstName'],
    ['Venu', 'firstName'],
    ['my email is anna dot k at gmail dot com thanks', null],
    ['it\'s oh seven seven double one 234 567', 'phone'],
    ['my surname is Pillai, P-I-double-L-A-I', null],
    ['change my phone to 9847012345 please', null],
    ['my birthday is the 21st of June 1988', null],
    ['Hi, how are you doing today?', 'firstName'],
  ]
  for (const [text, active] of phrases) {
    it(text, async () => {
      const before = await correctPhrase(text, EMPTY, active, OFF)
      const after = await correctPhrase(text, EMPTY, active, RULES)
      assert.deepEqual(after.values, before.values)
    })
  }
})

describe('voice stays on a field until told to move', () => {
  /** Speak phrases in order, the way the app does, starting on no field. */
  async function speak(phrases: string[], settings = RULES, ask?: (r: LlmRequest) => Promise<LlmAnswer>) {
    let values: PersonDetails = EMPTY
    let field: FieldName | null = null
    const results = []
    for (const p of phrases) {
      const r = await correctPhrase(p, values, field, settings, ask)
      values = r.values
      field = r.field
      results.push(r)
    }
    return { values, field, results }
  }

  it('starts on the first field and adds pieces to it', async () => {
    const { values, field } = await speak(['Venu', 'Gopal'])
    assert.equal(values.firstName, 'Venu Gopal')
    assert.equal(values.lastName, '')
    assert.equal(field, 'firstName')
  })
  it('moves on with "next" and back with "back"', async () => {
    const { values, field } = await speak(['Venu', 'Next.', 'Ashok', 'OK, go back', 'Gopal'])
    assert.equal(values.firstName, 'Venu Gopal')
    assert.equal(values.lastName, 'Ashok')
    assert.equal(field, 'firstName')
  })
  it('understands other ways of moving on', async () => {
    for (const p of ['move on', 'next field', 'go to the next one', "I'm done", 'skip it', 'അടുത്തത്']) {
      const { field, results } = await speak(['Venu', p])
      assert.equal(field, 'lastName', p)
      assert.equal(results[1].command, 'next', p)
    }
  })
  it('takes "next" said after or before a value', async () => {
    let s = await speak(['Venu Gopal, next.'])
    assert.equal(s.values.firstName, 'Venu Gopal')
    assert.equal(s.field, 'lastName')
    s = await speak(['Venu', 'next, Ashok'])
    assert.deepEqual([s.values.firstName, s.values.lastName], ['Venu', 'Ashok'])
    assert.equal(s.field, 'lastName')
  })
  it('jumps to a named field and stays there', async () => {
    const { values, field } = await speak(['my email is venu', 'at gmail dot com'])
    assert.equal(values.email, 'venu@gmail.com')
    assert.equal(field, 'email')
  })
  it('naming a field replaces its value', async () => {
    const { values } = await speak(['Venu', 'Gopal', 'my first name is Anil'])
    assert.equal(values.firstName, 'Anil')
  })
  it('moves to a field named without a value', async () => {
    const { values, field } = await speak(['phone number', '98470', '12345'])
    assert.equal(field, 'phone')
    assert.equal(values.phone, '9847012345')
  })
  it('replaces the date of birth rather than adding to it', async () => {
    const { values } = await speak(['date of birth 12 March 1990', '13 March 1990'])
    assert.equal(values.dateOfBirth, '1990-03-13')
  })
  it('adds address lines', async () => {
    const { values } = await speak(['address', '12 MG Road', 'Kochi'])
    assert.equal(values.address, '12 MG Road Kochi')
  })
  it('"clear that" empties the field, "undo" is left to the app', async () => {
    const s = await speak(['Venu Gopal', 'clear that'])
    assert.equal(s.values.firstName, '')
    assert.equal(s.results[1].command, 'clear')
    assert.deepEqual(s.results[1].changed, ['firstName'])
    const u = await speak(['Venu', 'Gopal', 'undo that'])
    assert.equal(u.results[2].command, 'undo')
    assert.deepEqual(u.results[2].changed, [])
  })
  it('stays on the last field at the end', async () => {
    const { field } = await speak(['address', 'Kochi', 'next'])
    assert.equal(field, 'address')
  })
  it("doesn't ask the LLM about half an email or a command", async () => {
    let asked = 0
    const ask = async () => {
      asked++
      return { fields: {}, ignore: true }
    }
    const { values } = await speak(['email', 'venu', 'at gmail dot com', 'next'], LLM, ask)
    assert.equal(values.email, 'venu@gmail.com')
    assert.equal(asked, 0)
  })
  it('still ignores small talk', async () => {
    const { values } = await speak(['Venu', 'Hi, how are you doing today?'])
    assert.equal(values.firstName, 'Venu')
  })
})

describe('email spelled like the names given', () => {
  const named = { ...EMPTY, firstName: 'Venu', lastName: 'Gopal' }
  const email = async (text: string, current = named) =>
    (await correctPhrase(text, current, 'email', RULES)).values.email

  it('fixes a near miss of the names', async () => {
    assert.equal(await email('venugopaal at gmail dot com'), 'venugopal@gmail.com')
    assert.equal(await email('venu dot gopol at gmail dot com'), 'venu.gopal@gmail.com')
    assert.equal(await email('gopaal venu at gmail dot com'), 'gopalvenu@gmail.com')
    assert.equal(await email('v gopaal 1990 at gmail dot com'), 'vgopal1990@gmail.com')
  })
  it('keeps the names said before "at" as part of the email', async () => {
    assert.equal(await email('my email is venu gopal at gmail dot com'), 'venugopal@gmail.com')
    assert.equal(await email('venu gopaal at gmail dot com'), 'venugopal@gmail.com')
    assert.equal(await email('contact venu at gmail dot com'), 'venu@gmail.com')
    assert.equal(await email('venu dot gopal at gmail dot com'), 'venu.gopal@gmail.com')
  })
  it('uses names given in the same phrase', async () => {
    const r = await correctPhrase(
      'my name is Venu Gopal and my email is venugopol at gmail dot com',
      EMPTY,
      null,
      RULES,
    )
    assert.equal(r.values.email, 'venugopal@gmail.com')
  })
  it('leaves other emails alone', async () => {
    assert.equal(await email('venus at gmail dot com'), 'venus@gmail.com')
    assert.equal(await email('anna dot k at gmail dot com'), 'anna.k@gmail.com')
    assert.equal(await email('gopi at gmail dot com'), 'gopi@gmail.com')
    assert.equal(await email('venugopaal at gmail dot com', EMPTY), 'venugopaal@gmail.com')
  })
  it('trusts an email spelled out letter by letter', async () => {
    assert.equal(await email('G-O-P-A-A-L at gmail dot com'), 'gopaal@gmail.com')
  })
  it('waits for the whole email when dictated in pieces', async () => {
    let r = await correctPhrase('venugopaal', named, 'email', RULES)
    r = await correctPhrase('at gmail dot com', r.values, 'email', RULES)
    assert.equal(r.values.email, 'venugopal@gmail.com')
  })
})

describe('Manglish particles after a value', () => {
  const first = async (text: string, on: FieldName | null = 'firstName') =>
    (await correctPhrase(text, EMPTY, on, RULES)).values
  it('drops "enn aan", "ennanu" and the like', async () => {
    for (const t of ['Ashok enn aan', 'Ashok enn aan.', 'Ashok ennanu', 'Ashok Ennaanu.', 'Ashok aanu', 'Ashok ennu vilikkum']) {
      assert.equal((await first(t)).firstName, 'Ashok', t)
    }
  })
  it('drops them in Malayalam script too', async () => {
    assert.equal((await first('Ashok എന്ന് ആണ്')).firstName, 'Ashok')
    assert.equal((await first('എന്റെ പേര് അശോക് എന്നാണ്', null)).firstName, 'Ashok')
  })
  it('drops them between fields', async () => {
    const v = await first('my name is Ashok ennanu, my email is ashok at gmail dot com', null)
    assert.equal(v.firstName, 'Ashok')
    assert.equal(v.email, 'ashok@gmail.com')
    assert.equal((await first('my last name is Pillai enn aan', null)).lastName, 'Pillai')
  })
  it('keeps the name Anu, and fills nothing for particles alone', async () => {
    assert.equal((await first('Anu')).firstName, 'Anu')
    assert.equal((await first('Venu Anu')).firstName, 'Venu Anu')
    assert.equal((await first('enn aan')).firstName, '')
  })
  it('keeps English words and names that look like particles', async () => {
    assert.equal((await first('my last name is Ena', null)).lastName, 'Ena')
    assert.equal((await first('Ena')).firstName, 'Ena')
    assert.equal((await first('12 Ena Street', 'address')).address, '12 Ena Street')
    assert.equal((await first('Ashok en aan')).firstName, 'Ashok')
  })
})
