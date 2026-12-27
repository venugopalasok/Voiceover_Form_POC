import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { EMPTY, type PersonDetails } from '../src/fields'
import { correctPhrase, type CorrectionSettings } from '../src/correction'
import type { FieldName } from '../src/voiceParser'

const RULES: CorrectionSettings = { correction: 'rules', llmUrl: '', llmModel: '' }
const FORM: PersonDetails = {
  ...EMPTY,
  firstName: 'Venu Gopal',
  lastName: 'Ashok',
  email: 'venugopalashok@gmail.com',
}

const edit = async (text: string, on: FieldName | null = 'email', form = FORM) => {
  const r = await correctPhrase(text, form, on, RULES)
  return { r, changed: Object.fromEntries(r.changed.map((f) => [f, r.values[f]])) }
}

describe('spoken edits', () => {
  it('removes a letter from a word instead of dictating the request', async () => {
    for (const t of [
      'Remove the h from Ashok.',
      'Can you remove the H from Ashok?',
      'remove the letter H from ashok',
      'Remove the edge from Ashok.',
      'Delete the H.',
      'remove the h from ashok in my email',
    ]) {
      const { r, changed } = await edit(t)
      assert.equal(r.command, 'edit', t)
      assert.deepEqual(changed, { email: 'venugopalasok@gmail.com' }, t)
    }
  })
  it('replaces a word', async () => {
    for (const t of ['Change Ashok to Asok.', 'Replace ashok with A-S-O-K.', "It's Asok, not Ashok.", 'Not Ashok, Asok.']) {
      assert.deepEqual((await edit(t)).changed, { email: 'venugopalasok@gmail.com' }, t)
    }
  })
  it('keeps the case of a name it edits', async () => {
    assert.deepEqual((await edit('change ashok to asok', 'lastName')).changed, { lastName: 'Asok' })
  })
  it('edits the field named', async () => {
    const { changed } = await edit('remove the h from ashok in the last name')
    assert.deepEqual(changed, { lastName: 'Asok' })
  })
  it('finds the word in the one other field that has it', async () => {
    const { r, changed } = await edit('change gmail to yahoo', 'phone')
    assert.equal(r.field, 'email')
    assert.deepEqual(changed, { email: 'venugopalashok@yahoo.com' })
  })
  it('asks which field when the word is in several', async () => {
    const { r, changed } = await edit('remove the h from ashok', 'phone')
    assert.deepEqual(changed, {})
    assert.match(r.message ?? '', /Last name and Email/)
  })
  it('adds and removes letters and words', async () => {
    assert.deepEqual((await edit('add an h after as')).changed, { email: 'venugopalashhok@gmail.com' })
    assert.deepEqual((await edit('remove gopal')).changed, { email: 'venuashok@gmail.com' })
    assert.deepEqual((await edit('remove the last letter')).changed, { email: 'venugopalasho@gmail.com' })
    assert.deepEqual((await edit('delete the last letter', 'lastName')).changed, { lastName: 'Asho' })
  })
  it("says why when it can't", async () => {
    assert.match((await edit('remove the a from venugopalashok')).r.message ?? '', /more than one A/)
    assert.match((await edit('remove the z from ashok')).r.message ?? '', /no Z/)
    assert.match((await edit('change rahul to raj')).r.message ?? '', /Couldn't find "rahul"/)
    assert.deepEqual((await edit('change rahul to raj')).changed, {})
  })
  it("doesn't let the name and email fixes undo an edit", async () => {
    // "asok" is one letter off the last name, which would otherwise pull it back.
    assert.equal((await edit('remove the h from ashok')).r.values.email, 'venugopalasok@gmail.com')
  })
  it('still treats field requests as before', async () => {
    assert.deepEqual((await edit('change my first name to Alex')).changed, { firstName: 'Alex' })
    assert.deepEqual((await edit('my last name is Pillai')).changed, { lastName: 'Pillai' })
    const { r } = await edit('clear that')
    assert.equal(r.command, 'clear')
  })
})

describe('clearing a named field', () => {
  const full: PersonDetails = { ...FORM, phone: '9847012345', address: '12 MG Road' }
  it('empties the field and moves voice input there', async () => {
    for (const [t, f] of [
      ['Clear the email.', 'email'],
      ['Can you delete my phone number?', 'phone'],
      ['please empty the address field', 'address'],
      ['erase the last name', 'lastName'],
      ['Reset first name.', 'firstName'],
      ['start the email over', 'email'],
      ['ഇമെയിൽ മായ്ക്കുക', 'email'],
    ] as const) {
      const r = await correctPhrase(t, full, 'firstName', RULES)
      assert.equal(r.command, 'clear', t)
      assert.equal(r.field, f, t)
      assert.equal(r.values[f], '', t)
      assert.deepEqual(r.changed, f === 'firstName' ? ['firstName'] : [f], t)
      assert.equal(r.values.firstName, f === 'firstName' ? '' : 'Venu Gopal', t)
    }
  })
  it('"clear my name" clears both name fields', async () => {
    const r = await correctPhrase('clear my name', full, 'email', RULES)
    assert.deepEqual(r.changed, ['firstName', 'lastName'])
    assert.equal(r.field, 'firstName')
  })
  it('moves there even when the field is already empty', async () => {
    const r = await correctPhrase('clear the phone number', FORM, 'email', RULES)
    assert.equal(r.field, 'phone')
    assert.deepEqual(r.changed, [])
    assert.match(r.message ?? '', /already empty/)
  })
  it('leaves edits to a word alone', async () => {
    assert.deepEqual((await edit('remove gopal')).changed, { email: 'venuashok@gmail.com' })
  })
})
