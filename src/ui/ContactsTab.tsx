import React, { useState } from 'react';
import type { Contact } from '../types';
import { ContactsIcon } from './Icons';

interface ContactsTabProps {
  contacts: Contact[];
  onUpsertContact: (input: {
    id?: string;
    name: string;
    aliases: string[];
    upiId?: string;
    role: 'person' | 'vendor';
  }) => void;
  onImportContacts: (imported: Array<{ name: string; upiId?: string }>) => void;
  onDeleteContact: (id: string) => void;
}

const AVATAR_COLORS = [
  { bg: 'rgba(13, 148, 136, 0.14)', fg: '#0D9488' },
  { bg: 'rgba(16, 185, 129, 0.14)', fg: '#059669' },
  { bg: 'rgba(245, 158, 11, 0.16)', fg: '#B45309' },
  { bg: 'rgba(59, 130, 246, 0.14)', fg: '#2563EB' },
  { bg: 'rgba(139, 92, 246, 0.14)', fg: '#7C3AED' },
];

function getAvatarColor(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function parseVcfNames(vcfText: string): Array<{ name: string }> {
  const results: Array<{ name: string }> = [];
  const lines = vcfText.split(/\r?\n/);
  for (const line of lines) {
    if (/^FN[:;]/i.test(line)) {
      const val = line.replace(/^FN[^:]*:/i, '').trim();
      if (val) results.push({ name: val });
    }
  }
  return results;
}

export const ContactsTab: React.FC<ContactsTabProps> = ({
  contacts,
  onUpsertContact,
  onImportContacts,
  onDeleteContact,
}) => {
  const [name, setName] = useState('');
  const [aliases, setAliases] = useState('');
  const [upiId, setUpiId] = useState('');
  const [role, setRole] = useState<'person' | 'vendor'>('person');
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'vendor' | 'person'>('all');
  const [showAddForm, setShowAddForm] = useState(false);
  const [importNotice, setImportNotice] = useState('');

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
    setShowAddForm(false);
  };

  const startEdit = (c: Contact) => {
    setEditingId(c.id);
    setName(c.name);
    setAliases(c.aliases.join(', '));
    setUpiId(c.upiId || '');
    setRole(c.role);
    setShowAddForm(true);
  };

  const handlePhoneContactsPick = async () => {
    setImportNotice('');
    const nav = navigator as unknown as {
      contacts?: {
        select: (props: string[], opts: { multiple: boolean }) => Promise<Array<{ name?: string[]; tel?: string[] }>>;
      };
    };

    if (!nav.contacts?.select) {
      setImportNotice(
        'Phone Contact Picker is only supported in Chrome on Android. On desktop, use "Import .vcf" next to it or add manually.',
      );
      return;
    }

    try {
      const picked = await nav.contacts.select(['name', 'tel'], { multiple: true });
      const items = picked
        .map((p) => ({ name: (p.name?.[0] || '').trim() }))
        .filter((p) => Boolean(p.name));
      if (items.length > 0) {
        onImportContacts(items);
        setImportNotice(`Imported ${items.length} contact(s) from phone.`);
      }
    } catch {
      setImportNotice('Phone contact import cancelled or unavailable.');
    }
  };

  const handleVcfUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseVcfNames(text);
    if (parsed.length > 0) {
      onImportContacts(parsed);
      setImportNotice(`Imported ${parsed.length} contact(s) from ${file.name}.`);
    } else {
      setImportNotice('No contacts found in .vcf file.');
    }
  };

  const filtered = contacts
    .filter((c) => (roleFilter === 'all' ? true : c.role === roleFilter))
    .filter((c) => {
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        c.name.toLowerCase().includes(q) ||
        c.aliases.some((a) => a.toLowerCase().includes(q)) ||
        (c.upiId || '').toLowerCase().includes(q)
      );
    });

  return (
    <div className="ledger-list" aria-label="Contacts directory">
      {/* Quick Actions Row */}
      <div className="card">
        <div className="event-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="card-icon-badge">
              <ContactsIcon size={18} />
            </span>
            <strong>Contacts ({contacts.length})</strong>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => setShowAddForm((v) => !v)}
          >
            {showAddForm ? 'Close' : '+ New'}
          </button>
        </div>

        <div className="chip-row">
          <button type="button" className="btn btn-sm btn-secondary" onClick={handlePhoneContactsPick}>
            Import Phone Contacts
          </button>
          <label className="btn btn-sm btn-ghost">
            Import .vcf
            <input
              type="file"
              accept=".vcf,text/vcard"
              style={{ display: 'none' }}
              onChange={handleVcfUpload}
            />
          </label>
        </div>
        {importNotice && <div className="alert alert-info">{importNotice}</div>}
      </div>

      {showAddForm && (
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
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setShowAddForm(false);
                setEditingId(undefined);
                setName('');
                setAliases('');
                setUpiId('');
                setRole('person');
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {contacts.length > 0 && (
        <div className="card">
          <input
            type="text"
            className="input"
            aria-label="Search contacts"
            placeholder="Search contacts (e.g. Milkman, Cab, Rohit)..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="chip-row">
            {(['all', 'vendor', 'person'] as const).map((r) => (
              <button
                key={r}
                type="button"
                className={`chip ${roleFilter === r ? 'chip-active' : ''}`}
                onClick={() => setRoleFilter(r)}
              >
                {r === 'all' ? `All (${contacts.length})` : r === 'vendor' ? 'Vendors & Shops' : 'People'}
              </button>
            ))}
          </div>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="empty-state">
          <p>No matching contacts.</p>
          <p className="hint">Tap "+ New", "Import Phone Contacts", or say "Add Varun to contacts".</p>
        </div>
      ) : (
        filtered.map((c) => {
          const av = getAvatarColor(c.name);
          return (
            <div key={c.id} className="card" style={{ marginBottom: 0 }}>
              <div className="event-header">
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span
                    className="contact-avatar"
                    style={{ background: av.bg, color: av.fg }}
                  >
                    {getInitials(c.name)}
                  </span>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <strong>{c.name}</strong>
                      <span className={`badge ${c.role === 'vendor' ? 'badge-warn' : 'badge-muted'}`}>
                        {c.role}
                      </span>
                    </div>
                    <div className="hint">
                      {c.upiId || 'No UPI ID'}
                      {c.aliases.length > 0 ? ` · ${c.aliases.join(', ')}` : ''}
                    </div>
                  </div>
                </div>
                <div className="header-btn-group">
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => startEdit(c)}>
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => onDeleteContact(c.id)}
                  >
                    ✕
                  </button>
                </div>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
};
