/**
 * eventlog.ts — Append-only event log, people, and group persistence in localStorage.
 */

import type { AppEvent, Group, Person, PersonalExpense, UserProfile } from '../types';

const EVENTS_PREFIX = 'splitvoice_events_';
const GROUPS_KEY = 'splitvoice_groups';
const PEOPLE_KEY = 'splitvoice_people';
const PERSONAL_KEY = 'splitvoice_personal';
const USER_NAME_KEY = 'splitvoice_user_name';
const USER_PROFILE_KEY = 'splitvoice_profile';

function hasStorage(): boolean {
  return typeof localStorage !== 'undefined';
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function loadUserProfile(): UserProfile | null {
  if (!hasStorage()) return null;
  try {
    const raw = localStorage.getItem(USER_PROFILE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as UserProfile;
      if (parsed && parsed.name) return parsed;
    }
    const legacyName = localStorage.getItem(USER_NAME_KEY);
    if (legacyName) return { name: legacyName };
    return null;
  } catch {
    return null;
  }
}

export function saveUserProfile(profile: UserProfile): void {
  if (!hasStorage()) return;
  localStorage.setItem(USER_PROFILE_KEY, JSON.stringify(profile));
  localStorage.setItem(USER_NAME_KEY, profile.name.trim());
}

export function loadUserName(): string {
  if (!hasStorage()) return '';
  return localStorage.getItem(USER_NAME_KEY) || '';
}

export function saveUserName(name: string): void {
  if (!hasStorage()) return;
  localStorage.setItem(USER_NAME_KEY, name.trim());
}

export function loadEvents(groupId: string): AppEvent[] {
  if (!hasStorage() || !groupId) return [];
  try {
    const raw = localStorage.getItem(`${EVENTS_PREFIX}${groupId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveEvents(groupId: string, events: AppEvent[]): void {
  if (!hasStorage() || !groupId) return;
  localStorage.setItem(`${EVENTS_PREFIX}${groupId}`, JSON.stringify(events));
}

export function appendEvent(groupId: string, event: AppEvent): AppEvent[] {
  const events = loadEvents(groupId);
  const next = [...events, event];
  saveEvents(groupId, next);
  return next;
}

export function loadPeople(): Person[] {
  if (!hasStorage()) return [];
  try {
    const raw = localStorage.getItem(PEOPLE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePeople(people: Person[]): void {
  if (!hasStorage()) return;
  localStorage.setItem(PEOPLE_KEY, JSON.stringify(people));
}

export function loadGroups(): Group[] {
  if (!hasStorage()) return [];
  try {
    const raw = localStorage.getItem(GROUPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Filter/normalize so legacy groups without memberIds never crash the UI
    return parsed
      .filter((g): g is Group => Boolean(g && typeof g.id === 'string' && typeof g.name === 'string'))
      .map((g) => ({
        ...g,
        memberIds: Array.isArray(g.memberIds) ? g.memberIds : [],
        createdAt: typeof g.createdAt === 'number' ? g.createdAt : Date.now(),
      }));
  } catch {
    return [];
  }
}

export function saveGroups(groups: Group[]): void {
  if (!hasStorage()) return;
  localStorage.setItem(GROUPS_KEY, JSON.stringify(groups));
}

export function loadPersonalExpenses(): PersonalExpense[] {
  if (!hasStorage()) return [];
  try {
    const raw = localStorage.getItem(PERSONAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePersonalExpenses(expenses: PersonalExpense[]): void {
  if (!hasStorage()) return;
  localStorage.setItem(PERSONAL_KEY, JSON.stringify(expenses));
}

export function resetAllData(): void {
  if (!hasStorage()) return;
  const keysToRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith('splitvoice_')) {
      keysToRemove.push(k);
    }
  }
  for (const k of keysToRemove) {
    localStorage.removeItem(k);
  }
}
