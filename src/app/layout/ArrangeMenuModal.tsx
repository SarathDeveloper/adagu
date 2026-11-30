import { useState } from 'react'
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react'
import { Modal } from '../../components/Modal'
import { api } from '../../lib/api'
import { isDefaultOrder, NAV_ITEMS, type NavItem } from './navItems'

/**
 * Let a person put the sidebar in their own order: drag a row, or use the
 * arrows. The order is saved with their login, so it follows them to any
 * computer and survives the desktop app clearing its browser storage.
 */
export function ArrangeMenuModal({
  items,
  onClose,
  onSaved,
}: {
  /** The items this person can see, in their current order. */
  items: NavItem[]
  onClose: () => void
  onSaved: () => Promise<void> | void
}) {
  const [order, setOrder] = useState<NavItem[]>(items)
  const [dragging, setDragging] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function move(from: number, to: number) {
    if (to < 0 || to >= order.length || from === to) return
    setOrder((current) => {
      const next = [...current]
      const [item] = next.splice(from, 1)
      next.splice(to, 0, item)
      return next
    })
  }

  function resetToDefault() {
    setOrder(NAV_ITEMS.filter((item) => items.some((visible) => visible.key === item.key)))
  }

  async function save() {
    try {
      setBusy(true)
      setError(null)
      await api.saveNavOrder(isDefaultOrder(order) ? [] : order.map((item) => item.key))
      await onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the menu order')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title="Arrange menu"
      onClose={onClose}
      busy={busy}
      entry
      footer={
        <div className="modal-actions">
          <button type="button" className="btn ghost arrange-menu-reset" onClick={resetToDefault} disabled={busy}>
            Reset to default
          </button>
          <button type="button" className="btn secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn" data-entry-save="" disabled={busy} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save order'}
          </button>
        </div>
      }
    >
      {error ? (
        <p className="error-banner" role="alert">
          {error}
        </p>
      ) : null}
      <p className="muted">Drag items into the order you use most, or use the arrows. Only you see this order.</p>
      <ol className="arrange-menu-list">
        {order.map((item, index) => (
          <li
            key={item.key}
            className={`arrange-menu-item${dragging === item.key ? ' dragging' : ''}`}
            draggable
            onDragStart={(event) => {
              setDragging(item.key)
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('text/plain', item.key)
            }}
            onDragOver={(event) => {
              event.preventDefault()
              if (!dragging || dragging === item.key) return
              const from = order.findIndex((entry) => entry.key === dragging)
              move(from, index)
            }}
            onDrop={(event) => event.preventDefault()}
            onDragEnd={() => setDragging(null)}
          >
            <GripVertical className="arrange-menu-grip" size={18} strokeWidth={1.75} aria-hidden />
            <item.icon size={18} strokeWidth={1.75} aria-hidden />
            <span className="arrange-menu-label">{item.label}</span>
            <button
              type="button"
              className="btn ghost btn-sm"
              aria-label={`Move ${item.label} up`}
              disabled={index === 0 || busy}
              onClick={() => move(index, index - 1)}
            >
              <ArrowUp size={15} aria-hidden />
            </button>
            <button
              type="button"
              className="btn ghost btn-sm"
              aria-label={`Move ${item.label} down`}
              disabled={index === order.length - 1 || busy}
              onClick={() => move(index, index + 1)}
            >
              <ArrowDown size={15} aria-hidden />
            </button>
          </li>
        ))}
      </ol>
    </Modal>
  )
}
