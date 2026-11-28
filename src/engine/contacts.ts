/**
 * contacts.ts — Global Contacts directory, fuzzy/phonetic resolution, and voice group creation.
 */

import type { Contact, Group, GroupMember, Person } from '../types';
import { generateId } from './eventlog';
import { resolveAlias } from '../parser/aliases';
import { findOrCreatePerson } from './groups';

const CONTACTS_KEY = 'splitvoice_contacts';

function hasStorage(): boolean {
  return typeof localStorage !== 'undefined';
}

export function loadContacts(): Contact[] {
  if (!hasStorage()) return [];
  try {
    const raw = localStorage.getItem(CONTACTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveContacts(contacts: Contact[]): void {
  if (!hasStorage()) return;
  localStorage.setItem(CONTACTS_KEY, JSON.stringify(contacts));
}

export function upsertContact(
  input: { id?: string; name: string; aliases?: string[]; upiId?: string; role?: 'person' | 'vendor' },
  contacts: Contact[],
): { contact: Contact; contacts: Contact[] } {
  const cleanName = input.name.trim();
  const existingIdx = contacts.findIndex(
    (c) => (input.id && c.id === input.id) || c.name.toLowerCase() === cleanName.toLowerCase(),
  );

  if (existingIdx !== -1) {
    const existing = contacts[existingIdx];
    const updated: Contact = {
      ...existing,
      name: cleanName,
      aliases: input.aliases ?? existing.aliases,
      upiId: input.upiId !== undefined ? input.upiId : existing.upiId,
      role: input.role ?? existing.role,
    };
    const next = contacts.map((c, i) => (i === existingIdx ? updated : c));
    return { contact: updated, contacts: next };
  }

  const created: Contact = {
    id: input.id || generateId(),
    name: cleanName,
    aliases: input.aliases || [],
    upiId: input.upiId,
    role: input.role || 'person',
  };
  return { contact: created, contacts: [...contacts, created] };
}

export function removeContact(contactId: string, contacts: Contact[]): Contact[] {
  return contacts.filter((c) => c.id !== contactId);
}

export function resolveContact(nameOrAlias: string, contacts: Contact[]): Contact | null {
  const asMembers: GroupMember[] = contacts.map((c) => ({
    name: c.name,
    aliases: c.aliases,
    upi_id: c.upiId || `${c.name.toLowerCase().replace(/\s+/g, '')}@demo.upi`,
  }));
  const resolvedName = resolveAlias(nameOrAlias, asMembers);
  if (!resolvedName) return null;
  return contacts.find((c) => c.name.toLowerCase() === resolvedName.toLowerCase()) || null;
}

/**
 * Create a new group by resolving each requested member name against saved Contacts
 * (auto-adding any unknown names to Contacts as "person").
 */
export function createGroupFromContacts(
  groupName: string,
  requestedNames: string[],
  currentUser: string,
  contacts: Contact[],
  people: Person[],
  groups: Group[],
): {
  group: Group;
  contacts: Contact[];
  people: Person[];
  groups: Group[];
  addedToContacts: string[];
} {
  let nextContacts = [...contacts];
  let nextPeople = [...people];
  const memberIds: string[] = [];
  const addedToContacts: string[] = [];

  const userRes = findOrCreatePerson(currentUser || 'You', nextPeople);
  nextPeople = userRes.people;
  memberIds.push(userRes.person.id);

  for (const rawName of requestedNames) {
    const clean = rawName.trim();
    if (!clean || clean.toLowerCase() === (currentUser || 'You').toLowerCase()) continue;

    let contact = resolveContact(clean, nextContacts);
    if (!contact) {
      const upserted = upsertContact({ name: clean, role: 'person' }, nextContacts);
      contact = upserted.contact;
      nextContacts = upserted.contacts;
      addedToContacts.push(contact.name);
    }

    const pRes = findOrCreatePerson(contact.name, nextPeople, contact.aliases);
    nextPeople = pRes.people;
    if (!memberIds.includes(pRes.person.id)) {
      memberIds.push(pRes.person.id);
    }
  }

  const group: Group = {
    id: generateId(),
    name: groupName.trim(),
    memberIds,
    createdAt: Date.now(),
  };

  return {
    group,
    contacts: nextContacts,
    people: nextPeople,
    groups: [...groups, group],
    addedToContacts,
  };
}
