import { useState, type ChangeEvent, type SubmitEvent } from 'react'
import './App.css'

type FieldName =
  | 'firstName'
  | 'lastName'
  | 'email'
  | 'phone'
  | 'dateOfBirth'
  | 'address'

type PersonDetails = Record<FieldName, string>

type FieldConfig = {
  name: FieldName
  label: string
  type: 'text' | 'email' | 'tel' | 'date' | 'textarea'
  required?: boolean
  autoComplete?: string
}

// Single source of truth for the form fields — handy later when mapping
// spoken input ("my email is ...") onto a specific field.
const FIELDS: FieldConfig[] = [
  { name: 'firstName', label: 'First name', type: 'text', required: true, autoComplete: 'given-name' },
  { name: 'lastName', label: 'Last name', type: 'text', required: true, autoComplete: 'family-name' },
  { name: 'email', label: 'Email', type: 'email', required: true, autoComplete: 'email' },
  { name: 'phone', label: 'Phone', type: 'tel', autoComplete: 'tel' },
  { name: 'dateOfBirth', label: 'Date of birth', type: 'date', autoComplete: 'bday' },
  { name: 'address', label: 'Address', type: 'textarea', autoComplete: 'street-address' },
]

const EMPTY: PersonDetails = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  dateOfBirth: '',
  address: '',
}

function validate(values: PersonDetails): Partial<Record<FieldName, string>> {
  const errors: Partial<Record<FieldName, string>> = {}
  for (const field of FIELDS) {
    if (field.required && !values[field.name].trim()) {
      errors[field.name] = `${field.label} is required`
    }
  }
  if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
    errors.email = 'Enter a valid email address'
  }
  if (values.phone && !/^[+\d\s()-]{7,}$/.test(values.phone)) {
    errors.phone = 'Enter a valid phone number'
  }
  return errors
}

function App() {
  const [values, setValues] = useState<PersonDetails>(EMPTY)
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({})
  const [submitted, setSubmitted] = useState<PersonDetails | null>(null)
  // Toggled by the mic button; speech recognition will hook in here.
  const [listening, setListening] = useState(false)

  // Exposed as a plain setter so a voice handler can call it too.
  const setField = (name: FieldName, value: string) => {
    setValues((prev) => ({ ...prev, [name]: value }))
    setErrors((prev) => ({ ...prev, [name]: undefined }))
  }

  const handleChange = (
    e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => setField(e.target.name as FieldName, e.target.value)

  const handleSubmit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    const found = validate(values)
    setErrors(found)
    if (Object.keys(found).length === 0) {
      setSubmitted(values)
      console.log('Submitted details:', values)
    }
  }

  const handleReset = () => {
    setValues(EMPTY)
    setErrors({})
    setSubmitted(null)
  }

  return (
    <main className="page">
      <form className="details-form" onSubmit={handleSubmit} noValidate>
        <div className="form-header">
          <h1>Your details</h1>
          <button
            type="button"
            className={`mic-button ${listening ? 'listening' : ''}`}
            onClick={() => setListening((on) => !on)}
            aria-pressed={listening}
            aria-label={listening ? 'Stop voice input' : 'Start voice input'}
            title={listening ? 'Stop voice input' : 'Start voice input'}
          >
            <svg
              viewBox="0 0 24 24"
              width="20"
              height="20"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="9" y="2" width="6" height="12" rx="3" />
              <path d="M5 10v1a7 7 0 0 0 14 0v-1" />
              <line x1="12" y1="18" x2="12" y2="22" />
              <line x1="8" y1="22" x2="16" y2="22" />
            </svg>
          </button>
        </div>

        <div className="grid">
          {FIELDS.map((field) => {
            const id = `field-${field.name}`
            const error = errors[field.name]
            const common = {
              id,
              name: field.name,
              value: values[field.name],
              onChange: handleChange,
              autoComplete: field.autoComplete,
              'aria-invalid': !!error,
              'aria-describedby': error ? `${id}-error` : undefined,
            }
            return (
              <div
                key={field.name}
                className={`field ${field.type === 'textarea' ? 'full' : ''}`}
              >
                <label htmlFor={id}>
                  {field.label}
                  {field.required && <span className="req"> *</span>}
                </label>
                {field.type === 'textarea' ? (
                  <textarea rows={3} {...common} />
                ) : (
                  <input type={field.type} {...common} />
                )}
                {error && (
                  <span id={`${id}-error`} className="error">
                    {error}
                  </span>
                )}
              </div>
            )
          })}
        </div>

        <div className="actions">
          <button type="button" className="secondary" onClick={handleReset}>
            Clear
          </button>
          <button type="submit">Submit</button>
        </div>
      </form>

      {submitted && (
        <section className="result">
          <h2>Submitted</h2>
          <pre>{JSON.stringify(submitted, null, 2)}</pre>
        </section>
      )}
    </main>
  )
}

export default App
