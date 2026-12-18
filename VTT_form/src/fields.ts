import type { FieldName } from './voiceParser'

export type PersonDetails = Record<FieldName, string>

export type FieldConfig = {
  name: FieldName
  label: string
  type: 'text' | 'email' | 'tel' | 'date' | 'textarea'
  required?: boolean
  autoComplete?: string
}

// Single source of truth for the form fields. Their order is the order
// dictation fills empty fields in.
export const FIELDS: FieldConfig[] = [
  { name: 'firstName', label: 'First name', type: 'text', required: true, autoComplete: 'given-name' },
  { name: 'lastName', label: 'Last name', type: 'text', required: true, autoComplete: 'family-name' },
  { name: 'email', label: 'Email', type: 'email', required: true, autoComplete: 'email' },
  { name: 'phone', label: 'Phone', type: 'tel', autoComplete: 'tel' },
  { name: 'dateOfBirth', label: 'Date of birth', type: 'date', autoComplete: 'bday' },
  { name: 'address', label: 'Address', type: 'textarea', autoComplete: 'street-address' },
]

export const EMPTY: PersonDetails = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  dateOfBirth: '',
  address: '',
}

export const labelOf = (name: FieldName) => FIELDS.find((f) => f.name === name)!.label
