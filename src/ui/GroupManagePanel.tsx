import React, { useState } from 'react';
import type { Group, Person } from '../types';

interface GroupManagePanelProps {
  group: Group;
  people: Person[];
  onRenameGroup: (newName: string) => void;
  onDeleteGroup: () => void;
  onAddMember: (name: string) => void;
  onRemoveMember: (personId: string) => void;
  onRenamePerson: (personId: string, newName: string) => void;
  onUpdateAliases: (personId: string, aliases: string[]) => void;
  onClose: () => void;
}

export const GroupManagePanel: React.FC<GroupManagePanelProps> = ({
  group,
  people,
  onRenameGroup,
  onDeleteGroup,
  onAddMember,
  onRemoveMember,
  onRenamePerson,
  onUpdateAliases,
  onClose,
}) => {
  const [groupNameInput, setGroupNameInput] = useState(group.name);
  const [newMemberName, setNewMemberName] = useState('');
  const [aliasDrafts, setAliasDrafts] = useState<Record<string, string>>({});
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});

  const members = group.memberIds
    .map((id) => people.find((p) => p.id === id))
    .filter((p): p is Person => Boolean(p));

  return (
    <section className="card group-manage-panel" aria-label="Manage group and members">
      <div className="event-header">
        <strong>Manage "{group.name}"</strong>
        <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
          Done
        </button>
      </div>

      <div className="inline-form">
        <input
          type="text"
          className="input"
          aria-label="Group name"
          value={groupNameInput}
          onChange={(e) => setGroupNameInput(e.target.value)}
        />
        <button
          type="button"
          className="btn btn-sm btn-secondary"
          onClick={() => onRenameGroup(groupNameInput)}
        >
          Rename
        </button>
        <button
          type="button"
          className="btn btn-sm btn-danger"
          onClick={onDeleteGroup}
        >
          Delete
        </button>
      </div>

      <div className="inline-form">
        <input
          type="text"
          className="input"
          placeholder="Add member name (e.g. Ravi)"
          value={newMemberName}
          onChange={(e) => setNewMemberName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && newMemberName.trim()) {
              onAddMember(newMemberName.trim());
              setNewMemberName('');
            }
          }}
        />
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => {
            if (newMemberName.trim()) {
              onAddMember(newMemberName.trim());
              setNewMemberName('');
            }
          }}
        >
          + Add
        </button>
      </div>

      <div className="member-manage-list">
        {members.map((m) => (
          <div key={m.id} className="member-manage-row">
            <div className="inline-form">
              <input
                type="text"
                className="input"
                aria-label={`Name for ${m.name}`}
                value={nameDrafts[m.id] ?? m.name}
                onChange={(e) => setNameDrafts({ ...nameDrafts, [m.id]: e.target.value })}
                onBlur={() => {
                  const draft = nameDrafts[m.id];
                  if (draft && draft.trim() && draft.trim() !== m.name) {
                    onRenamePerson(m.id, draft.trim());
                  }
                }}
              />
              <input
                type="text"
                className="input"
                placeholder="Aliases (comma-sep)"
                aria-label={`Aliases for ${m.name}`}
                value={aliasDrafts[m.id] ?? m.aliases.join(', ')}
                onChange={(e) => setAliasDrafts({ ...aliasDrafts, [m.id]: e.target.value })}
                onBlur={() => {
                  const draft = aliasDrafts[m.id];
                  if (draft !== undefined) {
                    onUpdateAliases(
                      m.id,
                      draft.split(',').map((s) => s.trim()).filter(Boolean),
                    );
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                aria-label={`Remove ${m.name}`}
                onClick={() => onRemoveMember(m.id)}
              >
                Remove
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};
