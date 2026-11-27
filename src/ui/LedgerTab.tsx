import React from 'react';
import { formatPaise } from '../engine/money';
import type { AppEvent, GroupMember } from '../types';

interface LedgerTabProps {
  events: AppEvent[];
  members: GroupMember[];
  onUndoEvent: (eventId: string) => void;
}

export const LedgerTab: React.FC<LedgerTabProps> = ({
  events,
  onUndoEvent,
}) => {
  const undoneIds = new Set(
    events
      .filter((e): e is Extract<AppEvent, { type: 'undo' }> => e.type === 'undo')
      .map((e) => e.undone_event_id),
  );

  if (events.length === 0) {
    return (
      <div className="empty-state">
        <p>No expenses yet in this group.</p>
        <p className="hint">Tap the mic or click a sample phrase above to add one.</p>
      </div>
    );
  }

  return (
    <div className="ledger-list">
      {[...events].reverse().map((ev) => {
        if (ev.type === 'undo') {
          return (
            <div key={ev.id} className="card event-card event-undo">
              <div className="event-header">
                <span className="badge badge-warn">UNDONE</span>
                <span className="event-time">
                  {new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
              <p className="event-desc">
                Reverted: {ev.compensating.description} ({formatPaise(ev.compensating.total_paise)})
              </p>
            </div>
          );
        }

        if (ev.type === 'settlement') {
          return (
            <div key={ev.id} className="card event-card event-settlement">
              <div className="event-header">
                <span className="badge badge-success">SETTLED</span>
                <span className="event-amount">{formatPaise(ev.amount_paise)}</span>
              </div>
              <p className="event-desc">
                <strong>{ev.from}</strong> paid <strong>{ev.to}</strong>
              </p>
            </div>
          );
        }

        const isUndone = undoneIds.has(ev.id);
        return (
          <div key={ev.id} className={`card event-card ${isUndone ? 'is-undone' : ''}`}>
            <div className="event-header">
              <div>
                <strong className="event-title">{ev.description}</strong>
                {isUndone && <span className="badge badge-muted">Undone</span>}
              </div>
              <span className="event-amount">{formatPaise(ev.total_paise)}</span>
            </div>
            <div className="event-meta">
              <span>
                Paid by:{' '}
                {ev.payers.map((p) => `${p.member} (${formatPaise(p.amount_paise)})`).join(', ')}
              </span>
            </div>
            <div className="event-shares">
              {Object.entries(ev.shares).map(([m, amt]) => (
                <span key={m} className="share-pill">
                  {m}: {formatPaise(amt)}
                </span>
              ))}
            </div>
            {!isUndone && (
              <div className="event-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => onUndoEvent(ev.id)}
                >
                  Undo
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
