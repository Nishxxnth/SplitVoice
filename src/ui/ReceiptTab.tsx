import React, { useState } from 'react';
import { allocateReceipt, getSampleReceipt, validateReceipt } from '../engine/receipt';
import { formatPaise, toPaise } from '../engine/money';
import type { GroupMember, Receipt, ReceiptItem, ReceiptItemBreakdown } from '../types';

interface ReceiptTabProps {
  members: GroupMember[];
  llmConfigured: boolean;
  onSaveAsExpense: (
    shares: Record<string, number>,
    totalPaise: number,
    payer: string,
    description: string,
    receiptItems: ReceiptItemBreakdown[],
  ) => void;
}

/** Downscale image client-side to max 1600px on longest side, JPEG quality 0.8. */
async function downscaleImageToJpeg(file: File): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 1600;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas not supported'));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
      const base64 = dataUrl.split(',')[1] || '';
      resolve({ base64, mimeType: 'image/jpeg' });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to load image'));
    };
    img.src = url;
  });
}

export const ReceiptTab: React.FC<ReceiptTabProps> = ({
  members,
  llmConfigured,
  onSaveAsExpense,
}) => {
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [payer, setPayer] = useState<string>(members[0]?.name || 'You');
  const [assignInput, setAssignInput] = useState<string>('');
  const [uploading, setUploading] = useState<boolean>(false);
  const [receiptStatus, setReceiptStatus] = useState<string>('');
  const [newItemName, setNewItemName] = useState<string>('');
  const [newItemAmount, setNewItemAmount] = useState<string>('');

  const memberNames = members.map((m) => m.name);

  const handleLoadSample = () => {
    setReceipt(getSampleReceipt());
    setReceiptStatus('');
  };

  const handleStartBlank = () => {
    setReceipt({
      merchant: 'Manual Bill',
      items: [{ name: 'Item 1', amount_paise: 10000, quantity: 1 }],
      taxes: [],
      service_charge_paise: 0,
      tip_paise: 0,
      discount_paise: 0,
      total_paise: 10000,
    });
    setReceiptStatus('');
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!llmConfigured) {
      setReceiptStatus('AI vision key not set. Use "Load sample receipt" or manual entry.');
      return;
    }
    setUploading(true);
    setReceiptStatus('Downscaling & parsing receipt with AI...');
    try {
      const { base64, mimeType } = await downscaleImageToJpeg(file);
      const resp = await fetch('/api/parse-receipt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64: base64, mimeType }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${resp.status}`);
      }
      const data = await resp.json();
      const parsedReceipt: Receipt = {
        merchant: data.merchant || 'Uploaded Receipt',
        date: data.date || '',
        items: (data.items || []).map((it: { name: string; qty?: number; line_total_rupees: number }) => ({
          name: it.name,
          quantity: it.qty || 1,
          amount_paise: toPaise(it.line_total_rupees),
        })),
        taxes: (data.taxes || []).map((tx: { name: string; amount: number }) => ({
          name: tx.name,
          rate_percent: 0,
          amount_paise: toPaise(tx.amount),
        })),
        service_charge_paise: toPaise(data.service_charge || 0),
        tip_paise: toPaise(data.tip || 0),
        discount_paise: toPaise(data.discount || 0),
        total_paise: toPaise(data.total || 0),
        warnings: data.warnings || [],
      };
      setReceipt(parsedReceipt);
      setReceiptStatus(parsedReceipt.warnings?.length ? parsedReceipt.warnings.join('; ') : 'Receipt extracted! Review & assign items below.');
    } catch (err) {
      setReceiptStatus(`Receipt upload failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setUploading(false);
    }
  };

  const toggleMemberOnItem = (itemIdx: number, memberName: string) => {
    if (!receipt) return;
    const nextItems = receipt.items.map((item, idx) => {
      if (idx !== itemIdx) return item;
      const current = item.assigned_to && item.assigned_to.length > 0 ? item.assigned_to : [...memberNames];
      const has = current.includes(memberName);
      const updated = has ? current.filter((m) => m !== memberName) : [...current, memberName];
      return { ...item, assigned_to: updated.length > 0 ? updated : [...memberNames] };
    });
    setReceipt({ ...receipt, items: nextItems });
  };

  const updateItemField = (idx: number, patch: Partial<ReceiptItem>) => {
    if (!receipt) return;
    const nextItems = receipt.items.map((it, i) => (i === idx ? { ...it, ...patch } : it));
    setReceipt({ ...receipt, items: nextItems });
  };

  const deleteItem = (idx: number) => {
    if (!receipt) return;
    setReceipt({ ...receipt, items: receipt.items.filter((_, i) => i !== idx) });
  };

  const addItem = () => {
    if (!receipt || !newItemName.trim()) return;
    const amt = parseFloat(newItemAmount) || 0;
    const newItem: ReceiptItem = {
      name: newItemName.trim(),
      amount_paise: toPaise(amt),
      quantity: 1,
    };
    setReceipt({ ...receipt, items: [...receipt.items, newItem] });
    setNewItemName('');
    setNewItemAmount('');
  };

  const applyAssignmentPhrase = async (phrase: string) => {
    if (!receipt || !phrase.trim()) return;

    if (llmConfigured) {
      try {
        const resp = await fetch('/api/assign-items', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            utterance: phrase,
            items: receipt.items.map((it, index) => ({ index, name: it.name })),
            members: memberNames,
          }),
        });
        if (resp.ok) {
          const data = await resp.json();
          const nextItems = [...receipt.items];
          for (const a of data.assignments || []) {
            if (nextItems[a.item_index]) {
              nextItems[a.item_index] = {
                ...nextItems[a.item_index],
                assigned_to: a.members === 'all' ? [...memberNames] : a.members,
              };
            }
          }
          setReceipt({ ...receipt, items: nextItems });
          if (data.unresolved?.length) {
            setReceiptStatus(`Unresolved: ${data.unresolved.join(', ')}`);
          } else {
            setReceiptStatus('');
          }
          setAssignInput('');
          return;
        }
      } catch {
        // Fallback to local phrase matching
      }
    }

    // Local rule-based assignment (supports comma-separated clauses)
    const clauses = phrase.split(',').map((c) => c.trim()).filter(Boolean);
    const nextItems = [...receipt.items];

    for (const clause of clauses) {
      const lower = clause.toLowerCase();
      const matchedItemIdx = nextItems.findIndex(
        (it) =>
          lower.includes(it.name.toLowerCase()) ||
          it.name.toLowerCase().split(' ').some((w) => w.length > 3 && lower.includes(w.toLowerCase())),
      );
      if (matchedItemIdx === -1) continue;

      const mentionedMembers = memberNames.filter((m) => {
        if (m === memberNames[0] || m === 'You') {
          return /\b(i|me|my|naan|maine)\b/i.test(lower) || lower.includes(m.toLowerCase());
        }
        return lower.includes(m.toLowerCase());
      });

      if (/\b(didn'?t have|not have|without|except)\b/i.test(lower) && mentionedMembers.length > 0) {
        nextItems[matchedItemIdx] = {
          ...nextItems[matchedItemIdx],
          assigned_to: memberNames.filter((m) => !mentionedMembers.includes(m)),
        };
      } else if (/\beveryone\b/i.test(lower)) {
        nextItems[matchedItemIdx] = { ...nextItems[matchedItemIdx], assigned_to: [...memberNames] };
      } else if (mentionedMembers.length > 0) {
        nextItems[matchedItemIdx] = { ...nextItems[matchedItemIdx], assigned_to: mentionedMembers };
      }
    }

    setReceipt({ ...receipt, items: nextItems });
    setAssignInput('');
  };

  if (!receipt) {
    return (
      <div className="empty-state">
        <p>Upload a receipt photo, enter items manually, or load the sample receipt.</p>
        <div className="chip-row">
          <label className={`btn btn-secondary ${!llmConfigured ? 'btn-disabled-look' : ''}`}>
            {llmConfigured ? 'Upload / Take photo' : 'Upload bill (key not set)'}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              style={{ display: 'none' }}
              disabled={!llmConfigured || uploading}
              onChange={handleFileUpload}
            />
          </label>
          <button type="button" className="btn btn-primary" onClick={handleLoadSample}>
            Load sample receipt
          </button>
          <button type="button" className="btn btn-ghost" onClick={handleStartBlank}>
            Manual entry
          </button>
        </div>
        <p className="hint">
          {llmConfigured
            ? 'Notice: Uploaded receipt images are downscaled to 1600px JPEG and sent to the AI provider, never stored.'
            : 'No AI key configured — sample receipt & manual item entry work offline.'}
        </p>
        {receiptStatus && <div className="alert alert-info">{receiptStatus}</div>}
      </div>
    );
  }

  const validation = validateReceipt(receipt);
  const allocation = allocateReceipt(receipt, memberNames);

  return (
    <div className="receipt-container">
      <div className="receipt-actions-top">
        <button type="button" className="btn btn-sm btn-secondary" onClick={handleLoadSample}>
          Sample receipt
        </button>
        <label className="btn btn-sm btn-ghost">
          {llmConfigured ? 'Upload photo' : 'Upload (key not set)'}
          <input
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: 'none' }}
            disabled={!llmConfigured || uploading}
            onChange={handleFileUpload}
          />
        </label>
        <span className={`badge ${validation.valid ? 'badge-success' : 'badge-danger'}`}>
          {validation.valid ? 'Checksum OK' : 'Mismatch'}
        </span>
      </div>

      {receiptStatus && <div className="alert alert-info">{receiptStatus}</div>}

      {!validation.valid && (
        <div className="alert alert-danger" role="alert">
          {validation.message} — Edit item amounts or the receipt total below to fix.
        </div>
      )}

      <div className="card assign-bar">
        <label className="assign-label">Assign by voice/text (or tap member chips):</label>
        <div className="chip-row">
          <button
            type="button"
            className="chip"
            onClick={() => applyAssignmentPhrase("I didn't have the paneer, Arun and I shared the biryani, everyone had the naan")}
          >
            "I didn't have paneer, Arun & I biryani"
          </button>
        </div>
        <div className="inline-form">
          <input
            type="text"
            className="input"
            placeholder='e.g. "only Priya had lime soda"'
            value={assignInput}
            onChange={(e) => setAssignInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyAssignmentPhrase(assignInput);
            }}
          />
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => applyAssignmentPhrase(assignInput)}
          >
            Apply
          </button>
        </div>
      </div>

      <div className="receipt-items">
        {receipt.items.map((item, idx) => {
          const assignees = item.assigned_to && item.assigned_to.length > 0 ? item.assigned_to : memberNames;
          return (
            <div key={`${idx}-${item.name}`} className={`card receipt-item-card ${!validation.valid ? 'mismatch-border' : ''}`}>
              <div className="inline-form">
                <input
                  type="text"
                  className="input"
                  aria-label="Item name"
                  value={item.name}
                  onChange={(e) => updateItemField(idx, { name: e.target.value })}
                />
                <input
                  type="number"
                  step="0.01"
                  className="input input-amount"
                  aria-label="Item amount in rupees"
                  value={(item.amount_paise / 100).toString()}
                  onChange={(e) => updateItemField(idx, { amount_paise: toPaise(parseFloat(e.target.value) || 0) })}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  aria-label="Delete item"
                  onClick={() => deleteItem(idx)}
                >
                  ✕
                </button>
              </div>
              <div className="chip-row">
                {memberNames.map((m) => {
                  const active = assignees.includes(m);
                  return (
                    <button
                      key={m}
                      type="button"
                      className={`chip ${active ? 'chip-active' : ''}`}
                      onClick={() => toggleMemberOnItem(idx, m)}
                    >
                      {m}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        <div className="card">
          <div className="inline-form">
            <input
              type="text"
              className="input"
              placeholder="New item name"
              value={newItemName}
              onChange={(e) => setNewItemName(e.target.value)}
            />
            <input
              type="number"
              step="0.01"
              className="input input-amount"
              placeholder="₹"
              value={newItemAmount}
              onChange={(e) => setNewItemAmount(e.target.value)}
            />
            <button type="button" className="btn btn-sm btn-secondary" onClick={addItem}>
              + Add
            </button>
          </div>
        </div>
      </div>

      <div className="card receipt-summary">
        <div className="summary-row">
          <span>Taxes & extras (GST + Service + Tip - Discount)</span>
          <span>
            {formatPaise(
              receipt.taxes.reduce((s, t) => s + t.amount_paise, 0) +
                (receipt.service_charge_paise ?? 0) +
                (receipt.tip_paise ?? 0) -
                (receipt.discount_paise ?? 0),
            )}
          </span>
        </div>
        <div className="summary-row total-row">
          <label htmlFor="receipt-total-input"><strong>Total (₹)</strong></label>
          <input
            id="receipt-total-input"
            type="number"
            step="0.01"
            className="input input-amount"
            value={(receipt.total_paise / 100).toString()}
            onChange={(e) => setReceipt({ ...receipt, total_paise: toPaise(parseFloat(e.target.value) || 0) })}
          />
        </div>

        <hr className="divider" />
        <h4>Per-person share (with proportional extras)</h4>
        <div className="share-grid">
          {Object.entries(allocation).map(([m, amt]) => (
            <div key={m} className="share-box">
              <span>{m}</span>
              <strong>{formatPaise(amt)}</strong>
            </div>
          ))}
        </div>

        <div className="save-receipt-row">
          <label htmlFor="receipt-payer">Who paid?</label>
          <select
            id="receipt-payer"
            className="select"
            value={payer}
            onChange={(e) => setPayer(e.target.value)}
          >
            {memberNames.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!validation.valid}
            onClick={() => {
              const itemBreakdowns: ReceiptItemBreakdown[] = receipt.items.map((it) => ({
                name: it.name,
                amount_paise: it.amount_paise,
                assigned_to: it.assigned_to && it.assigned_to.length > 0 ? it.assigned_to : [...memberNames],
              }));
              onSaveAsExpense(
                allocation,
                receipt.total_paise,
                payer,
                receipt.merchant || 'Restaurant Receipt',
                itemBreakdowns,
              );
            }}
          >
            Save as expense
          </button>
        </div>
      </div>
    </div>
  );
};
