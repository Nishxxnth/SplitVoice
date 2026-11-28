import React, { useState } from 'react';
import type { Contact } from '../types';

interface ContactsTabProps {
  contacts: Contact[];
  onUpsertContact: (input: {
    id?: string;
    name: string;
    aliases: string[];
    upiId?: string;
    role: 'person' | 'vendor';
  }) => void;
  onDeleteContact: (id: string) => void;
}

export const ContactsTab: React.FC<ContactsTabProps> = ({
  contacts,
  onUpsertContact,
  onDeleteContact,
}) => {
  const [name, setName] = useState('');
  const [aliases, setAliases] = useState('');
  const [upiId, setUpiId] = useState('');
  const [role, setRole] = useState<'person' | 'vendor'>('person');
  const [editingId, setEditingId] = useState<string | undefined>(undefined);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onUpsertContact({
      id: editingId,
      name: name.trim(),
      aliases: aliases
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      upiId: upiId.trim() || undefined,
      role,
    });
    setName('');
    setAliases('');
    setUpiId('');
    setRole('person');
    setEditingId(undefined);
  };

  const startEdit = (c: Contact) => {
    setEditingId(c.id);
    setName(c.name);
    setAliases(c.aliases.join(', '));
    setUpiId(c.upiId || '');
    setRole(c.role);
  };

  return (
    <div className="ledger-list" aria-label="Contacts directory">
      <form className="card" onSubmit={handleSubmit}>
        <strong>{editingId ? 'Edit Contact' : 'Add Contact / Vendor'}</strong>
        <div className="review-edit-grid">
          <input
            type="text"
            className="input"
            placeholder="Name (e.g. Varun or Milkman)"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <select
            aria-label="Contact role"
            className="select"
            value={role}
            onChange={(e) => setRole(e.target.value as 'person' | 'vendor')}
          >
            <option value="person">Person</option>
            <option value="vendor">Vendor</option>
          </select>
          <input
            type="text"
            className="input"
            placeholder="Aliases (e.g. Machi, Paal kaaran)"
            value={aliases}
            onChange={(e) => setAliases(e.target.value)}
          />
          <input
            type="text"
            className="input"
            placeholder="UPI ID (optional)"
            value={upiId}
            onChange={(e) => setUpiId(e.target.value)}
          />
        </div>
        <div className="review-actions">
          <button type="submit" className="btn btn-primary">
            {editingId ? 'Save Contact' : 'Add Contact'}
          </button>
          {editingId && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setEditingId(undefined);
                setName('');
                setAliases('');
                setUpiId('');
                setRole('person');
              }}
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      {contacts.length === 0 ? (
        <div className="empty-state">
          <p>No contacts yet.</p>
          <p className="hint">Add people or vendors above, or say "Add Varun to contacts".</p>
        </div>
      ) : (
        contacts.map((c) => (
          <div key={c.id} className="card">
            <div className="event-header">
              <div>
                <strong>{c.name}</strong>
                <span className={`badge ${c.role === 'vendor' ? 'badge-warn' : 'badge-muted'}`} style={{ marginLeft: 6 }}>
                  {c.role}
                </span>
              </div>
              <div className="header-btn-group">
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => startEdit(c)}>
                  Edit
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => onDeleteContact(c.id)}
                >
                  Delete
                </button>
              </div>
            </div>
            {(c.aliases.length > 0 || c.upiId) && (
              <div className="hint">
                {c.aliases.length > 0 && `Aliases: ${c.aliases.join(', ')}`}
                {c.aliases.length > 0 && c.upiId ? ' | ' : ''}
                {c.upiId && `UPI: ${c.upiId}`}
              </div>
            )}
          </div>
        ))
      )}
    </div>
  );
};
