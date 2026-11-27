import React, { useState } from 'react';
import { formatPaise, toRupees } from '../engine/money';
import type { GroupMember, Transfer } from '../types';
import { QrCode } from './QrCode';

interface SettleTabProps {
  transfers: Transfer[];
  members: GroupMember[];
  groupName: string;
  onMarkPaid: (transfer: Transfer) => void;
}

export function buildUpiUri(
  vpa: string,
  name: string,
  amountPaise: number,
  note: string,
): string {
  const am = toRupees(amountPaise);
  return `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent(name)}&am=${encodeURIComponent(am)}&cu=INR&tn=${encodeURIComponent(note)}`;
}

export const SettleTab: React.FC<SettleTabProps> = ({
  transfers,
  members,
  groupName,
  onMarkPaid,
}) => {
  const [expandedQr, setExpandedQr] = useState<number | null>(0);

  const getUpiId = (memberName: string): string => {
    const found = members.find((m) => m.name === memberName);
    return found?.upi_id || `${memberName.toLowerCase()}@demo.upi`;
  };

  if (transfers.length === 0) {
    return (
      <div className="empty-state">
        <p>All settled up! No transfers needed.</p>
      </div>
    );
  }

  return (
    <div className="settle-container">
      <div className="demo-notice">
        Demo only: no payments are processed. Uses demo UPI IDs.
      </div>

      {transfers.map((t, idx) => {
        const upiId = getUpiId(t.to);
        const upiUri = buildUpiUri(upiId, t.to, t.amount_paise, `SplitVoice ${groupName}`);
        const isQrOpen = expandedQr === idx;

        return (
          <div key={`${t.from}-${t.to}-${idx}`} className="card transfer-card">
            <div className="transfer-header">
              <div>
                <strong>{t.from}</strong> → <strong>{t.to}</strong>
                <div className="upi-sub">{upiId}</div>
              </div>
              <div className="transfer-amount">{formatPaise(t.amount_paise)}</div>
            </div>

            <div className="transfer-actions">
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={() => setExpandedQr(isQrOpen ? null : idx)}
              >
                {isQrOpen ? 'Hide UPI QR' : 'Show UPI QR'}
              </button>
              <a href={upiUri} className="btn btn-sm btn-ghost">
                UPI Link
              </a>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => onMarkPaid(t)}
              >
                Mark Paid
              </button>
            </div>

            {isQrOpen && (
              <div className="qr-panel">
                <QrCode value={upiUri} label={`Pay ${t.to} ${formatPaise(t.amount_paise)}`} />
                <code className="upi-uri-text">{upiUri}</code>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
