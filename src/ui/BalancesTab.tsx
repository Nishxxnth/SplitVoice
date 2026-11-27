import React from 'react';
import { formatPaise } from '../engine/money';
import { assertBalancesZero } from '../engine/balances';
import type { GroupMember } from '../types';

interface BalancesTabProps {
  balances: Record<string, number>;
  members: GroupMember[];
  explanationText: string;
  onExplain: (member: string) => void;
}

export const BalancesTab: React.FC<BalancesTabProps> = ({
  balances,
  members,
  explanationText,
  onExplain,
}) => {
  const zeroSumOk = assertBalancesZero(balances);

  return (
    <div className="balances-container">
      <div className="invariant-bar">
        <span>Zero-sum check:</span>
        <span className={`badge ${zeroSumOk ? 'badge-success' : 'badge-danger'}`}>
          {zeroSumOk ? 'Balanced (₹0.00 net)' : 'Mismatch'}
        </span>
      </div>

      <div className="balances-list">
        {members.map((m) => {
          const bal = balances[m.name] ?? 0;
          const statusClass = bal > 0 ? 'positive' : bal < 0 ? 'negative' : 'settled';
          const statusLabel =
            bal > 0
              ? `is owed ${formatPaise(bal)}`
              : bal < 0
                ? `owes ${formatPaise(Math.abs(bal))}`
                : 'settled up';

          return (
            <div key={m.name} className="card balance-card">
              <div className="balance-row">
                <div>
                  <strong className="member-name">{m.name}</strong>
                  {m.aliases.length > 0 && (
                    <span className="alias-tag">aka {m.aliases.join(', ')}</span>
                  )}
                </div>
                <div className={`balance-amount ${statusClass}`}>{statusLabel}</div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => onExplain(m.name)}
              >
                Why? Explain {m.name}
              </button>
            </div>
          );
        })}
      </div>

      {explanationText && (
        <div className="card explanation-box" aria-live="polite">
          <h4>Balance Breakdown</h4>
          <pre className="explanation-pre">{explanationText}</pre>
        </div>
      )}
    </div>
  );
};
