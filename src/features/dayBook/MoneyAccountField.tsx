import type { AccountChoice } from './moneyAccountChoice'

export function MoneyAccountField({
  choice,
  label,
  className,
  fieldLabel,
}: {
  choice: AccountChoice
  /** e.g. "Paid into" or "Paid from". */
  label: string
  className?: string
  /** Wrap the label like forms that use `.field-label` spans. */
  fieldLabel?: boolean
}) {
  if (choice.candidates.length === 0) {
    return choice.problem ? (
      <p className={`money-account-problem ${className ?? ''}`.trim()} role="alert">
        {choice.problem}
      </p>
    ) : null
  }
  return (
    <label className={className}>
      {fieldLabel ? <span className="field-label">{label}</span> : label}
      <select
        className="input"
        value={choice.accountId ?? ''}
        aria-invalid={choice.missing || undefined}
        onChange={(event) =>
          choice.setAccountId(event.target.value ? Number(event.target.value) : undefined)
        }
      >
        {choice.accountId === undefined ? <option value="">Choose account…</option> : null}
        {choice.candidates.map((account) => (
          <option key={account.id} value={account.id}>
            {account.name}
          </option>
        ))}
      </select>
    </label>
  )
}
