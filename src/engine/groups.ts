/**
 * groups.ts — Dynamic People & Group CRUD, alias learning, and demo/reset helpers.
 */

import type { Group, GroupMember, Person } from '../types';
import { generateId } from './eventlog';

export function getGroupMembers(group: Group | undefined, people: Person[]): GroupMember[] {
  if (!group) return [];
  const byId = new Map(people.map((p) => [p.id, p]));
  const result: GroupMember[] = [];
  for (const id of group.memberIds || []) {
    const person = byId.get(id);
    if (person) {
      result.push({
        name: person.name,
        aliases: person.aliases,
        upi_id: person.upi_id || `${person.name.toLowerCase().replace(/\s+/g, '')}@demo.upi`,
      });
    }
  }
  return result;
}

export function findOrCreatePerson(
  name: string,
  people: Person[],
  aliases: string[] = [],
): { person: Person; people: Person[] } {
  const clean = name.trim();
  const existing = people.find((p) => p.name.toLowerCase() === clean.toLowerCase());
  if (existing) {
    return { person: existing, people };
  }
  const person: Person = {
    id: generateId(),
    name: clean,
    aliases,
    upi_id: `${clean.toLowerCase().replace(/\s+/g, '')}@demo.upi`,
  };
  return { person, people: [...people, person] };
}

export function createGroup(
  name: string,
  memberNames: string[],
  currentUser: string,
  people: Person[],
  groups: Group[],
): { group: Group; people: Person[]; groups: Group[] } {
  let nextPeople = [...people];
  const memberIds: string[] = [];

  const allNames = [currentUser || 'You', ...memberNames];
  for (const rawName of allNames) {
    const clean = rawName.trim();
    if (!clean) continue;
    const res = findOrCreatePerson(clean, nextPeople);
    nextPeople = res.people;
    if (!memberIds.includes(res.person.id)) {
      memberIds.push(res.person.id);
    }
  }

  const group: Group = {
    id: generateId(),
    name: name.trim(),
    memberIds,
    createdAt: Date.now(),
  };

  return {
    group,
    people: nextPeople,
    groups: [...groups, group],
  };
}

export function renameGroup(groupId: string, newName: string, groups: Group[]): Group[] {
  const clean = newName.trim();
  if (!clean) return groups;
  return groups.map((g) => (g.id === groupId ? { ...g, name: clean } : g));
}

export function deleteGroup(groupId: string, groups: Group[]): Group[] {
  return groups.filter((g) => g.id !== groupId);
}

export function addMemberToGroup(
  groupId: string,
  memberName: string,
  people: Person[],
  groups: Group[],
): { people: Person[]; groups: Group[]; added: Person } {
  const res = findOrCreatePerson(memberName, people);
  const nextGroups = groups.map((g) => {
    if (g.id !== groupId) return g;
    if (g.memberIds.includes(res.person.id)) return g;
    return { ...g, memberIds: [...g.memberIds, res.person.id] };
  });
  return { people: res.people, groups: nextGroups, added: res.person };
}

export function removeMemberFromGroup(
  groupId: string,
  personId: string,
  groups: Group[],
): Group[] {
  return groups.map((g) =>
    g.id === groupId
      ? { ...g, memberIds: g.memberIds.filter((id) => id !== personId) }
      : g,
  );
}

export function renamePerson(personId: string, newName: string, people: Person[]): Person[] {
  const clean = newName.trim();
  if (!clean) return people;
  return people.map((p) => (p.id === personId ? { ...p, name: clean } : p));
}

export function updatePersonAliases(
  personId: string,
  aliases: string[],
  people: Person[],
): Person[] {
  const cleaned = aliases.map((a) => a.trim()).filter(Boolean);
  return people.map((p) => (p.id === personId ? { ...p, aliases: cleaned } : p));
}

export function learnAlias(
  personId: string,
  alias: string,
  people: Person[],
): Person[] {
  const clean = alias.trim();
  if (!clean) return people;
  return people.map((p) => {
    if (p.id !== personId) return p;
    if (p.name.toLowerCase() === clean.toLowerCase()) return p;
    if (p.aliases.some((a) => a.toLowerCase() === clean.toLowerCase())) return p;
    return { ...p, aliases: [...p.aliases, clean] };
  });
}

export function buildDemoData(currentUser = 'You'): {
  people: Person[];
  groups: Group[];
} {
  const pYou: Person = { id: 'p-you', name: currentUser || 'You', aliases: ['You', 'me'], upi_id: 'you@demo.upi' };
  const pKarthik: Person = { id: 'p-karthik', name: 'Karthik', aliases: ['Machi', 'Kartik'], upi_id: 'karthik@demo.upi' };
  const pArun: Person = { id: 'p-arun', name: 'Arun', aliases: [], upi_id: 'arun@demo.upi' };
  const pPriya: Person = { id: 'p-priya', name: 'Priya', aliases: [], upi_id: 'priya@demo.upi' };

  const goaTrip: Group = {
    id: 'goa-trip',
    name: 'Goa Trip',
    memberIds: [pYou.id, pKarthik.id, pArun.id, pPriya.id],
    createdAt: Date.now(),
  };

  return {
    people: [pYou, pKarthik, pArun, pPriya],
    groups: [goaTrip],
  };
}
