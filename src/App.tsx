import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  EXPENSE_CATEGORIES,
  type AppEvent,
  type Contact,
  type DialogueState,
  type ExpenseCategory,
  type ExpenseEvent,
  type Group,
  type Language,
  type ParseResult,
  type Person,
  type PersonalExpense,
  type ReceiptItemBreakdown,
  type SettlementEvent,
  type SplitType,
  type Transfer,
  type UndoEvent,
  type UserProfile,
  type VendorTab,
} from './types';
import {
  addMemberToGroup,
  buildDemoData,
  calculate,
  computeBalances,
  computeShares,
  createGroup,
  createGroupFromContacts,
  deleteGroup,
  explainMember,
  formatInterpretation,
  formatPaise,
  generateId,
  getDefaultContacts,
  getGroupMembers,
  learnAlias,
  mentionsFromParseResult,
  loadContacts,
  loadEvents,
  loadGroups,
  loadPeople,
  loadPersonalExpenses,
  loadUserProfile,
  loadVendorTabs,
  matchVendorInText,
  recordVendorCharge,
  recordVendorPayment,
  removeContact,
  removeMemberFromGroup,
  renameGroup,
  renamePerson,
  resetAllData,
  resolveContacts,
  saveContacts,
  saveEvents,
  saveGroups,
  savePeople,
  savePersonalExpenses,
  saveUserProfile,
  saveVendorTabs,
  simplifyDebts,
  toPaise,
  updatePersonAliases,
  upsertContact,
  validate,
} from './engine/index';
import {
  AudioRecorder,
  buildReadBack,
  getLastSpoken,
  isMediaRecorderSupported,
  isRecognitionSupported,
  parseUtterance,
  replayLast,
  speak,
  t,
  validatePayersTotal,
  VoiceRecognizer,
} from './voice/index';
import type { ClarificationQuestion } from './engine/splitProgram';
import { LedgerTab } from './ui/LedgerTab';
import { BalancesTab } from './ui/BalancesTab';
import { SettleTab, buildUpiUri } from './ui/SettleTab';
import { QrCode } from './ui/QrCode';
import { ReceiptTab } from './ui/ReceiptTab';
import { GroupManagePanel } from './ui/GroupManagePanel';
import { ComparePage } from './ui/ComparePage';
import { ContactsTab } from './ui/ContactsTab';
import {
  AssistantIcon,
  ContactsIcon,
  GroupsIcon,
  MicIcon,
  ReceiptIcon,
  StopIcon,
  StoreIcon,
  WalletIcon,
} from './ui/Icons';

type MainView = 'personal' | 'groups' | 'receipt' | 'contacts';
type Tab = 'ledger' | 'balances' | 'settle';

const SAMPLE_PHRASES_GROUP = [
  'Dinner Rs 2,400 aachu, naan 1,500 kuduthen, Machi 900, Arun-a vittutu split pannu',
  'Cab 840, Priya and me, equal',
  'Hotel 6000, split in ratio 2 1 1 between me Karthik Priya',
  "Make Karthik's share 600",
  'Why do I owe 450',
  'Who should I pay',
  'Priya paid me',
  'Undo that',
];

const SAMPLE_PHRASES_PERSONAL = [
  'Milkman 60 rupees',
  'auto 120, tea 20, rent 8000',
  'Paid milkman 60',
  'Create a ledger for Goa and add Varun, Manish, Saswath, Rohit',
];

export const App: React.FC = () => {
  const [showSplash, setShowSplash] = useState<boolean>(true);
  const [showVoicePanel, setShowVoicePanel] = useState<boolean>(false);
  const [fieldListening, setFieldListening] = useState<'groupName' | 'members' | null>(null);
  const [expandedVendorQr, setExpandedVendorQr] = useState<string | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(() => loadUserProfile());
  const [userNameDraft, setUserNameDraft] = useState<string>('');
  const [userUpiDraft, setUserUpiDraft] = useState<string>('');
  const [mainView, setMainView] = useState<MainView>('personal');
  const [contacts, setContacts] = useState<Contact[]>(() => loadContacts());
  const [vendorTabs, setVendorTabs] = useState<VendorTab[]>(() => loadVendorTabs());
  const [people, setPeople] = useState<Person[]>(() => loadPeople());
  const [groups, setGroups] = useState<Group[]>(() => loadGroups());
  const [activeGroupId, setActiveGroupId] = useState<string>(() => {
    const loaded = loadGroups();
    return loaded[0]?.id || '';
  });

  const [language, setLanguage] = useState<Language>('auto');
  const [speakReplies, setSpeakReplies] = useState<boolean>(true);
  const [activeTab, setActiveTab] = useState<Tab>('ledger');
  const [showManageGroup, setShowManageGroup] = useState<boolean>(false);
  const [showCreateGroup, setShowCreateGroup] = useState<boolean>(false);
  const [newGroupName, setNewGroupName] = useState<string>('');
  const [newGroupMembers, setNewGroupMembers] = useState<string>('');

  const [events, setEvents] = useState<AppEvent[]>(() =>
    activeGroupId !== 'personal' ? loadEvents(activeGroupId) : [],
  );
  const [personalExpenses, setPersonalExpenses] = useState<PersonalExpense[]>(() =>
    loadPersonalExpenses(),
  );

  const [dialogueState, setDialogueState] = useState<DialogueState>('idle');
  const [transcriptDraft, setTranscriptDraft] = useState<string>('');
  const [interimText, setInterimText] = useState<string>('');
  const [speechActivity, setSpeechActivity] = useState<string>('');
  const [safetyWarning, setSafetyWarning] = useState<string>('');

  const [pendingParse, setPendingParse] = useState<ParseResult | null>(null);
  const [rawParseJson, setRawParseJson] = useState<ParseResult | null>(null);
  const [clarifications, setClarifications] = useState<ClarificationQuestion[]>([]);
  const [unknownPrompt, setUnknownPrompt] = useState<{
    name: string;
    pending: ParseResult;
  } | null>(null);

  const [spokenText, setSpokenText] = useState<string>('');
  const [voiceNotice, setVoiceNotice] = useState<string>('');
  const [micBanner, setMicBanner] = useState<string>(() =>
    isRecognitionSupported()
      ? ''
      : 'Speech recognition is not supported in this browser. Type below or use sample phrases.',
  );
  const [llmConfigured, setLlmConfigured] = useState<boolean>(false);
  const [sttProvider, setSttProvider] = useState<string>('browser');
  const [showComparePage, setShowComparePage] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.location.pathname === '/compare',
  );
  const [uncertainWords, setUncertainWords] = useState<string[]>([]);
  const [micMode, setMicMode] = useState<'record' | 'browser'>('browser');
  const [recordSeconds, setRecordSeconds] = useState<number>(0);
  const [audioLevel, setAudioLevel] = useState<number>(0);
  const [transcribing, setTranscribing] = useState<boolean>(false);
  const [previousTranscript, setPreviousTranscript] = useState<string>('');
  const [parseSource, setParseSource] = useState<'llm' | 'rules' | ''>('');
  const [explanationText, setExplanationText] = useState<string>('');
  const [toast, setToast] = useState<string>('');

  const recognizerRef = useRef<VoiceRecognizer | null>(null);
  const recorderRef = useRef<AudioRecorder | null>(null);

  const isPersonal = mainView === 'personal';
  const activeGroup = useMemo(
    () => groups.find((g) => g.id === activeGroupId),
    [groups, activeGroupId],
  );
  const activeMembers = useMemo(
    () => getGroupMembers(activeGroup, people),
    [activeGroup, people],
  );
  const currentUser = userProfile?.name || 'You';

  const balances = useMemo(() => {
    const base: Record<string, number> = {};
    for (const m of activeMembers) base[m.name] = 0;
    const computed = computeBalances(events);
    for (const [k, v] of Object.entries(computed)) base[k] = v;
    return base;
  }, [events, activeMembers]);

  const transfers = useMemo(() => simplifyDebts(balances), [balances]);

  const reviewRecord = useMemo(() => {
    if (!pendingParse || isPersonal || pendingParse.intent !== 'add_expense') return null;
    const allNames = activeMembers.map((m) => m.name);
    const mentions = mentionsFromParseResult(pendingParse);
    const resolutions = resolveContacts(mentions, activeMembers, currentUser);
    const calculated = calculate(
      {
        description: pendingParse.description || 'Expense',
        category: pendingParse.category || 'Other',
        total_rupees: pendingParse.total_paise / 100,
        mentions,
        resolutions,
        source: parseSource === 'llm' ? 'llm' : 'rules',
        language,
      },
      allNames,
      currentUser,
    );
    return validate(calculated, allNames);
  }, [pendingParse, isPersonal, activeMembers, currentUser, parseSource, language]);

  useEffect(() => {
    const timer = setTimeout(() => setShowSplash(false), 900);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => {
        setLlmConfigured(Boolean(d.llm_configured));
        const serverStt = d.stt_provider || 'browser';
        setSttProvider(serverStt);
        if (serverStt !== 'browser' && isMediaRecorderSupported()) {
          setMicMode('record');
        }
      })
      .catch(() => setLlmConfigured(false));
  }, []);

  useEffect(() => {
    if (!isPersonal && activeGroupId) {
      setEvents(loadEvents(activeGroupId));
    } else {
      setEvents([]);
    }
    setExplanationText('');
    setPendingParse(null);
    setUnknownPrompt(null);
    setDialogueState('idle');
  }, [activeGroupId, isPersonal]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2800);
  };

  const say = (text: string, onDone?: () => void) => {
    setSpokenText(text);
    if (!speakReplies) {
      onDone?.();
      return;
    }
    const res = speak(text, language, onDone);
    setVoiceNotice(res.notice || '');
  };

  const persistPeopleAndGroups = (nextPeople: Person[], nextGroups: Group[]) => {
    setPeople(nextPeople);
    setGroups(nextGroups);
    savePeople(nextPeople);
    saveGroups(nextGroups);
  };

  const savePendingExpense = (parsed: ParseResult) => {
    if (parsed.intent === 'personal_expense') {
      const items =
        parsed.entries && parsed.entries.length > 0
          ? parsed.entries
          : [
              {
                description: parsed.description || 'Item',
                amount_paise: parsed.total_paise,
                category: parsed.category || ('Other' as ExpenseCategory),
              },
            ];

      let nextPersonal = [...personalExpenses];
      let nextTabs = [...vendorTabs];
      let vendorAddedCount = 0;

      for (const item of items) {
        const vendorMatch = matchVendorInText(item.description, contacts);
        if (vendorMatch) {
          const updated = recordVendorCharge(
            vendorMatch.vendorName,
            vendorMatch.vendorId,
            item.description,
            item.amount_paise,
            vendorMatch.category || item.category || 'Groceries',
            nextTabs,
            nextPersonal,
          );
          nextTabs = updated.tabs;
          nextPersonal = updated.personalExpenses;
          vendorAddedCount += 1;
        } else {
          nextPersonal = [
            ...nextPersonal,
            {
              id: generateId(),
              timestamp: Date.now(),
              description: item.description,
              amount_paise: item.amount_paise,
              category: item.category || 'Other',
            },
          ];
        }
      }

      setPersonalExpenses(nextPersonal);
      savePersonalExpenses(nextPersonal);
      setVendorTabs(nextTabs);
      saveVendorTabs(nextTabs);
      setPendingParse(null);
      setDialogueState('saved');
      showToast(
        vendorAddedCount > 0
          ? `Saved ${items.length} entry (updated vendor tab)`
          : `Saved ${items.length} personal ${items.length === 1 ? 'entry' : 'entries'}`,
      );
      say(t(language, 'saved_personal')(items.length));
      return;
    }

    if (!activeGroup) return;

    const allNames = activeMembers.map((m) => m.name);
    const participants = parsed.participants === 'all' ? allNames : parsed.participants;
    const shares = computeShares(
      parsed.total_paise,
      participants,
      parsed.split,
      parsed.exclusions,
    );

    const newEvent: ExpenseEvent = {
      id: generateId(),
      type: 'add_expense',
      timestamp: Date.now(),
      description: parsed.description || 'Expense',
      category: parsed.category || 'Other',
      total_paise: parsed.total_paise,
      payers: parsed.payers,
      participants: Object.keys(shares),
      split: parsed.split,
      shares,
      group_id: activeGroup.id,
      groupId: activeGroup.id,
      source: 'voice',
    };

    const next = [...events, newEvent];
    setEvents(next);
    saveEvents(activeGroup.id, next);
    setPendingParse(null);
    setDialogueState('saved');
    showToast(`Saved: ${newEvent.description}`);
    say(t(language, 'saved_expense')(newEvent.description, formatPaise(newEvent.total_paise)));
  };

  const handleUndoLatest = (targetId?: string) => {
    if (!activeGroup) return;
    const undoneIds = new Set(
      events.filter((e): e is UndoEvent => e.type === 'undo').map((e) => e.undone_event_id),
    );
    const target = targetId
      ? events.find((e): e is ExpenseEvent => e.type === 'add_expense' && e.id === targetId && !undoneIds.has(e.id))
      : [...events].reverse().find((e): e is ExpenseEvent => e.type === 'add_expense' && !undoneIds.has(e.id));

    if (!target) {
      say(t(language, 'nothing_to_undo')());
      return;
    }

    const undoEv: UndoEvent = {
      id: generateId(),
      type: 'undo',
      timestamp: Date.now(),
      undone_event_id: target.id,
      compensating: target,
      group_id: activeGroup.id,
      groupId: activeGroup.id,
    };
    const next = [...events, undoEv];
    setEvents(next);
    saveEvents(activeGroup.id, next);
    showToast(`Undone: ${target.description}`);
    say(t(language, 'undone')(target.description));
  };

  const handleMarkPaid = (transfer: Transfer) => {
    if (!activeGroup) return;
    const ev: SettlementEvent = {
      id: generateId(),
      type: 'settlement',
      timestamp: Date.now(),
      from: transfer.from,
      to: transfer.to,
      amount_paise: transfer.amount_paise,
      group_id: activeGroup.id,
      groupId: activeGroup.id,
    };
    const next = [...events, ev];
    setEvents(next);
    saveEvents(activeGroup.id, next);
    showToast(`Settled: ${transfer.from} paid ${transfer.to}`);
    say(t(language, 'settled_payment')(formatPaise(transfer.amount_paise), transfer.from, transfer.to));
  };

  const recomputeReview = (next: ParseResult): ParseResult => {
    if (isPersonal || next.intent !== 'add_expense') return next;
    const allNames = activeMembers.map((m) => m.name);
    const participants = next.participants === 'all' ? allNames : next.participants;
    const shares = computeShares(next.total_paise, participants, next.split, next.exclusions);
    const interpretation = formatInterpretation(next.total_paise, shares, next.exclusions, language);
    return { ...next, interpretation };
  };

  const applyMemberToggle = (memberName: string, mode: 'share' | 'exclude' | 'pay') => {
    if (!pendingParse) return;
    const allNames = activeMembers.map((m) => m.name);
    const currentParticipants =
      pendingParse.participants === 'all' ? [...allNames] : [...pendingParse.participants];

    if (mode === 'exclude') {
      const nextExcl = pendingParse.exclusions.includes(memberName)
        ? pendingParse.exclusions
        : [...pendingParse.exclusions, memberName];
      const nextPart = currentParticipants.filter((p) => p !== memberName);
      setPendingParse(recomputeReview({ ...pendingParse, exclusions: nextExcl, participants: nextPart }));
    } else if (mode === 'share') {
      const nextExcl = pendingParse.exclusions.filter((e) => e !== memberName);
      const nextPart = currentParticipants.includes(memberName)
        ? currentParticipants
        : [...currentParticipants, memberName];
      setPendingParse(recomputeReview({ ...pendingParse, exclusions: nextExcl, participants: nextPart }));
    } else if (mode === 'pay') {
      const updated = recomputeReview({
        ...pendingParse,
        payers: [{ member: memberName, amount_paise: pendingParse.total_paise }],
      });
      setPendingParse(updated);
    }
  };

  const handleReportWrongResult = async () => {
    if (!pendingParse) return;
    try {
      await fetch('/api/report-wrong', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: transcriptDraft,
          cleaned_transcript: pendingParse.cleaned_transcript || '',
          parse_json: rawParseJson,
          corrected_result: pendingParse,
          members: activeMembers.map((m) => m.name),
          language,
        }),
      });
      showToast('Reported for eval dataset');
    } catch {
      showToast('Could not save report');
    }
  };

  const presentForReview = (result: ParseResult, rawText: string, nextClarifications: ClarificationQuestion[] = []) => {
    if (result.unknown_names && result.unknown_names.length > 0 && !isPersonal) {
      const unknown = result.unknown_names[0];
      setUnknownPrompt({ name: unknown, pending: result });
      say(t(language, 'unknown_name')(unknown));
      return;
    }

    if (!isPersonal && activeGroup && activeMembers.length <= 1 && result.intent === 'add_expense') {
      say(t(language, 'only_you_in_group')());
    }

    const assumedSpeakerPaid =
      result.intent === 'add_expense' &&
      result.payers.length === 1 &&
      result.payers[0].member === currentUser &&
      !/\b(i|me|naan|maine)\b.*\b(paid|kuduthen|diye)\b/i.test(rawText);

    const computed = recomputeReview(result);
    setPendingParse(computed);
    setRawParseJson(result);
    setClarifications(nextClarifications);
    setDialogueState('confirming');

    if (nextClarifications.length > 0) {
      say(`${computed.interpretation || ''}. ${nextClarifications[0].question}`);
    } else {
      const readBack = buildReadBack(computed, activeMembers, assumedSpeakerPaid, language);
      say(readBack);
    }
  };

  const processTranscript = async (transcript: string) => {
    const clean = transcript.trim();
    if (!clean) return;

    setDialogueState('parsing');

    if (/\bswitch to personal\b/i.test(clean)) {
      setMainView('personal');
      setDialogueState('idle');
      say(t(language, 'switched_group')('Personal'));
      return;
    }

    // Handle voice corrections & clarification answers while confirming
    if (dialogueState === 'confirming' && pendingParse) {
      // Voice correction: "include Arun"
      const includeMatch = clean.match(/\binclude\s+([a-zA-Z]+)/i);
      if (includeMatch) {
        const target = activeMembers.find((m) => m.name.toLowerCase() === includeMatch[1].toLowerCase())?.name;
        if (target) {
          applyMemberToggle(target, 'share');
          setDialogueState('confirming');
          say(`Included ${target}. Is this right?`);
          return;
        }
      }
      // Voice correction: "Karthik is not in this" / "exclude Karthik"
      const exclMatch = clean.match(/\b([a-zA-Z]+)\s+is\s+not\s+in\s+this\b|\bexclude\s+([a-zA-Z]+)/i);
      if (exclMatch) {
        const rawName = (exclMatch[1] || exclMatch[2] || '').toLowerCase();
        const target = activeMembers.find((m) => m.name.toLowerCase() === rawName)?.name;
        if (target) {
          applyMemberToggle(target, 'exclude');
          setDialogueState('confirming');
          say(`Excluded ${target}. Is this right?`);
          return;
        }
      }
      // Answering an active clarification question (e.g., "Is Arun also sharing?")
      if (clarifications.length > 0 && clarifications[0].type === 'include_payer' && clarifications[0].member) {
        const target = clarifications[0].member;
        if (/^(yes|ok|aama|seri|haan|theek)/i.test(clean)) {
          applyMemberToggle(target, 'share');
          const rest = clarifications.slice(1);
          setClarifications(rest);
          setDialogueState('confirming');
          say(rest.length > 0 ? rest[0].question : `Included ${target}. Is this right?`);
          return;
        }
        if (/^(no|venam|vendam|nahi)/i.test(clean)) {
          applyMemberToggle(target, 'exclude');
          const rest = clarifications.slice(1);
          setClarifications(rest);
          setDialogueState('confirming');
          say(rest.length > 0 ? rest[0].question : `Excluded ${target}. Is this right?`);
          return;
        }
      }
    }

    const { result, source, clarifications: nextClarifications, llmNotice } = await parseUtterance(
      clean,
      activeMembers,
      language,
      isPersonal,
      llmConfigured,
      currentUser,
    );
    setParseSource(source);
    if (llmNotice) {
      setMicBanner(llmNotice);
    }

    if (dialogueState === 'confirming' && pendingParse) {
      if (result.intent === 'confirm') {
        savePendingExpense(pendingParse);
        return;
      }
      if (result.intent === 'reject') {
        setPendingParse(null);
        setClarifications([]);
        setDialogueState('idle');
        say(t(language, 'discarded')());
        return;
      }
    }

    // Contact & Vendor voice commands
    if (result.intent === 'add_contact' && result.contact_name) {
      const res = upsertContact(
        { name: result.contact_name, role: result.contact_role || 'person' },
        contacts,
      );
      setContacts(res.contacts);
      saveContacts(res.contacts);
      setDialogueState('idle');
      showToast(`Saved contact: ${res.contact.name} (${res.contact.role})`);
      say(`Added ${res.contact.name} as ${res.contact.role} to your contacts.`);
      return;
    }

    if (result.intent === 'pay_vendor' && result.vendor_name) {
      const payRes = recordVendorPayment(
        result.vendor_name,
        result.paid_amount_paise,
        vendorTabs,
      );
      setDialogueState('idle');
      if (payRes) {
        setVendorTabs(payRes.tabs);
        saveVendorTabs(payRes.tabs);
        showToast(`Paid ${payRes.vendorName} ${formatPaise(payRes.paidPaise)}`);
        say(`Recorded ${formatPaise(payRes.paidPaise)} payment to ${payRes.vendorName}.`);
      } else {
        say(`No running tab found for ${result.vendor_name}.`);
      }
      return;
    }

    // Group management voice commands (resolving from saved Contacts)
    if (result.intent === 'create_group' && result.group_name) {
      const created = createGroupFromContacts(
        result.group_name,
        result.member_names || [],
        currentUser,
        contacts,
        people,
        groups,
      );
      setContacts(created.contacts);
      saveContacts(created.contacts);
      persistPeopleAndGroups(created.people, created.groups);
      setActiveGroupId(created.group.id);
      setMainView('groups');
      setDialogueState('idle');
      const extraMsg =
        created.addedToContacts.length > 0
          ? ` (added ${created.addedToContacts.join(', ')} to Contacts)`
          : '';
      showToast(`Created "${created.group.name}"${extraMsg}`);
      say(
        t(language, 'group_created')(
          created.group.name,
          [currentUser, ...(result.member_names || [])].join(', '),
        ),
      );
      return;
    }

    if (result.intent === 'add_member' && result.member_names?.length && activeGroup) {
      const nameToAdd = result.member_names[0];
      const added = addMemberToGroup(activeGroup.id, nameToAdd, people, groups);
      persistPeopleAndGroups(added.people, added.groups);
      setDialogueState('idle');
      showToast(`Added ${added.added.name}`);
      say(t(language, 'member_added')(added.added.name, activeGroup.name));
      return;
    }

    if (result.intent === 'remove_member' && result.member_names?.length && activeGroup) {
      const targetName = result.member_names[0].toLowerCase();
      const targetPerson = people.find(
        (p) => p.name.toLowerCase() === targetName && activeGroup.memberIds.includes(p.id),
      );
      if (targetPerson) {
        const nextGroups = removeMemberFromGroup(activeGroup.id, targetPerson.id, groups);
        persistPeopleAndGroups(people, nextGroups);
        showToast(`Removed ${targetPerson.name}`);
        say(t(language, 'member_removed')(targetPerson.name, activeGroup.name));
      } else {
        say(`${result.member_names[0]} is not in ${activeGroup.name}.`);
      }
      setDialogueState('idle');
      return;
    }

    if (result.intent === 'switch_group' && result.group_name) {
      const match = groups.find((g) =>
        g.name.toLowerCase().includes(result.group_name!.toLowerCase()),
      );
      if (match) {
        setActiveGroupId(match.id);
        say(t(language, 'switched_group')(match.name));
      } else {
        say(`Could not find group ${result.group_name}.`);
      }
      setDialogueState('idle');
      return;
    }

    if (result.intent === 'list_members' && activeGroup) {
      const names = activeMembers.map((m) => m.name).join(', ');
      say(t(language, 'who_is_in_group')(activeGroup.name, names));
      setDialogueState('idle');
      return;
    }

    if (result.intent === 'unknown' || result.confidence < 0.6) {
      setDialogueState('idle');
      say(t(language, 'did_not_catch')());
      return;
    }

    if (result.intent === 'confirm' && pendingParse) {
      savePendingExpense(pendingParse);
      return;
    }

    if (result.intent === 'reject' && pendingParse) {
      setPendingParse(null);
      setDialogueState('idle');
      say(t(language, 'discarded')());
      return;
    }

    if (result.intent === 'undo') {
      setDialogueState('idle');
      handleUndoLatest();
      return;
    }

    if (result.intent === 'show_balances') {
      setActiveTab('balances');
      setDialogueState('idle');
      const summary = Object.entries(balances)
        .map(([m, b]) => `${m} ${b >= 0 ? 'is owed' : 'owes'} ${formatPaise(Math.abs(b))}`)
        .join(', ');
      say(`Balances: ${summary}`);
      return;
    }

    if (result.intent === 'who_to_pay') {
      setActiveTab('settle');
      setDialogueState('idle');
      const myDebts = transfers.filter((tItem) => tItem.from === currentUser);
      if (myDebts.length > 0) {
        say(myDebts.map((tItem) => `Pay ${tItem.to} ${formatPaise(tItem.amount_paise)}`).join(', '));
      } else if (transfers.length > 0) {
        say(
          transfers
            .map((tItem) => `${tItem.from} pays ${tItem.to} ${formatPaise(tItem.amount_paise)}`)
            .join(', '),
        );
      } else {
        say(t(language, 'all_settled')());
      }
      return;
    }

    if (result.intent === 'explain') {
      const target = result.explain_member || currentUser;
      const trueBal = balances[target] ?? 0;
      const details = explainMember(target, events);
      setExplanationText(details);
      setActiveTab('balances');
      setDialogueState('idle');
      if (result.total_paise > 0 && Math.abs(trueBal) !== result.total_paise) {
        const dir = trueBal < 0 ? `owe ${formatPaise(Math.abs(trueBal))}` : `are owed ${formatPaise(trueBal)}`;
        say(`Actually you ${dir}, not ${formatPaise(result.total_paise)}. ${details.split('\n')[0] || ''}`);
      } else {
        say(details);
      }
      return;
    }

    if (result.intent === 'mark_paid') {
      setDialogueState('idle');
      const payer = result.paid_by;
      if (!payer) {
        say('Who paid you? Please say their name.');
        return;
      }
      const matching = transfers.filter((tItem) => tItem.from === payer && tItem.to === currentUser);
      if (matching.length === 1) {
        handleMarkPaid(matching[0]);
      } else if (matching.length === 0) {
        const anyFromPayer = transfers.filter((tItem) => tItem.from === payer);
        if (anyFromPayer.length === 1) {
          handleMarkPaid(anyFromPayer[0]);
        } else {
          say(`No pending transfer from ${payer} to ${currentUser}.`);
        }
      } else {
        say(`Multiple transfers found from ${payer}. Please confirm the exact amount.`);
      }
      return;
    }

    if (result.intent === 'edit_share' && result.edit_member && result.edit_amount_paise !== undefined) {
      const targetMember = result.edit_member;
      const newAmount = result.edit_amount_paise;
      const baseExpense =
        pendingParse?.intent === 'add_expense'
          ? pendingParse
          : (() => {
              const undoneIds = new Set(
                events.filter((e): e is UndoEvent => e.type === 'undo').map((e) => e.undone_event_id),
              );
              const last = [...events]
                .reverse()
                .find((e): e is ExpenseEvent => e.type === 'add_expense' && !undoneIds.has(e.id));
              if (!last) return null;
              return {
                intent: 'add_expense' as const,
                total_paise: last.total_paise,
                description: last.description,
                category: last.category || ('Other' as ExpenseCategory),
                payers: last.payers,
                participants: last.participants,
                exclusions: [],
                split: last.split,
                confidence: 0.9,
              };
            })();

      if (!baseExpense) {
        setDialogueState('idle');
        say('No recent expense to edit.');
        return;
      }

      const allNames = activeMembers.map((m) => m.name);
      const participants =
        baseExpense.participants === 'all'
          ? allNames.filter((n) => !baseExpense.exclusions.includes(n))
          : baseExpense.participants;

      const others = participants.filter((p) => p !== targetMember);
      const remainder = Math.max(0, baseExpense.total_paise - newAmount);
      const otherShares = others.length > 0 ? computeShares(remainder, others, { type: 'equal' }) : {};
      const exactValues: Record<string, number> = { [targetMember]: newAmount, ...otherShares };

      const edited: ParseResult = {
        ...baseExpense,
        participants,
        split: { type: 'exact', values: exactValues },
      };
      setPendingParse(edited);
      setDialogueState('confirming');
      say(`Updated ${edited.description}: ${targetMember}'s share is ${formatPaise(newAmount)}. Say yes to save.`);
      return;
    }

    // Standard expense / personal expense -> review card
    const payerCheck = validatePayersTotal(result);
    if (!payerCheck.valid && payerCheck.message) {
      setPendingParse(result);
      setDialogueState('confirming');
      say(payerCheck.message);
      return;
    }

    presentForReview(result, clean, nextClarifications);
  };

  const mapSttLang = (lang: Language): 'auto' | 'ta' | 'hi' | 'en' => {
    if (lang === 'ta-IN') return 'ta';
    if (lang === 'hi-IN') return 'hi';
    if (lang === 'en-IN') return 'en';
    return 'auto';
  };

  const uploadAudioForTranscription = async (
    audio: { base64: string; mimeType: string; durationSeconds: number },
    appendTranscript = false,
  ) => {
    setTranscribing(true);
    setSpeechActivity('Transcribing audio…');
    try {
      const resp = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: audio.base64,
          mimeType: audio.mimeType,
          language: mapSttLang(language),
          durationSeconds: audio.durationSeconds,
          members: activeMembers.map((m) => m.name),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 501 || data.fallback === 'browser') {
        setMicBanner(`Server STT unavailable (${data.error || 'key not set'}). Switched to browser mic.`);
        setMicMode('browser');
        return;
      }
      if (!resp.ok) {
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      const text = (data.transcript || '').trim();
      if (appendTranscript && text) {
        setTranscriptDraft((prev) => (prev ? `${prev} ${text}` : text));
      } else {
        if (transcriptDraft.trim() && transcriptDraft.trim() !== text) {
          setPreviousTranscript(transcriptDraft.trim());
        }
        setTranscriptDraft(text);
      }
      setUncertainWords(Array.isArray(data.uncertain_words) ? data.uncertain_words : []);
      showToast(`Transcribed (${data.provider})`);
    } catch (err) {
      setMicBanner(`Transcription failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setTranscribing(false);
      setSpeechActivity('');
    }
  };

  const handleStartListening = async (appendExisting = false) => {
    if (micMode === 'record') {
      if (!isMediaRecorderSupported()) {
        setMicBanner('MediaRecorder is not supported in this browser.');
        return;
      }
      if (!recorderRef.current) {
        recorderRef.current = new AudioRecorder();
      }
      setMicBanner('');
      setSafetyWarning('');
      setRecordSeconds(0);
      setAudioLevel(0);
      setDialogueState('listening');
      setSpeechActivity(`Recording (${sttProvider}) — tap Stop when done`);
      await recorderRef.current.start({
        chunkMaxSeconds: sttProvider === 'sarvam' ? 25 : 0,
        onLevel: (lvl) => setAudioLevel(lvl),
        onLowLevelWarning: (msg) => setSafetyWarning(msg),
        onTick: (sec) => {
          setRecordSeconds(sec);
          if (sec >= 150) {
            setSafetyWarning('Recording for 2.5+ min — auto-stops at 3 min.');
          }
        },
        onChunk: (audioChunk) => {
          uploadAudioForTranscription(audioChunk, true);
        },
        onSafetyCap: (audio) => {
          setDialogueState('idle');
          setAudioLevel(0);
          uploadAudioForTranscription(audio, false);
        },
        onError: (msg) => {
          setMicBanner(msg);
          setDialogueState('idle');
          setSpeechActivity('');
        },
      });
      return;
    }

    if (!isRecognitionSupported()) {
      setMicBanner('Speech recognition is not supported in this browser. Type below or use sample phrases.');
      return;
    }
    if (!recognizerRef.current) {
      recognizerRef.current = new VoiceRecognizer();
    }
    setSafetyWarning('');
    setMicBanner('');
    setSpeechActivity('Starting mic…');
    setDialogueState('listening');
    const seed = appendExisting ? transcriptDraft : '';
    if (!appendExisting) {
      setTranscriptDraft('');
      setInterimText('');
    }
    recognizerRef.current.start(
      language,
      {
        onTranscriptUpdate: (finalT, interimT) => {
          setTranscriptDraft(finalT);
          setInterimText(interimT);
        },
        onSpeechActivity: (status) => setSpeechActivity(status),
        onSafetyWarning: (msg) => setSafetyWarning(msg),
        onSafetyCapReached: () => {
          setSpeechActivity('');
          setDialogueState('idle');
          showToast('3-minute mic safety limit reached');
        },
        onError: (_code, msg) => {
          setMicBanner(msg);
          setSpeechActivity('');
          setDialogueState('idle');
        },
        onStateChange: (listening) => {
          if (!listening) {
            setSpeechActivity('');
            setDialogueState((prev) => (prev === 'listening' ? 'idle' : prev));
          }
        },
      },
      seed,
    );
  };

  const handleStopListening = async () => {
    if (micMode === 'record') {
      setDialogueState('idle');
      setAudioLevel(0);
      const audio = await recorderRef.current?.stop();
      if (audio) {
        await uploadAudioForTranscription(audio);
      }
      return;
    }

    const final = recognizerRef.current?.stop() ?? transcriptDraft;
    if (transcriptDraft.trim() && final.trim() && transcriptDraft.trim() !== final.trim()) {
      setPreviousTranscript(transcriptDraft.trim());
    }
    setTranscriptDraft(final);
    setInterimText('');
    setSafetyWarning('');
    setDialogueState('idle');
  };

  const handleLoadDemo = () => {
    const demo = buildDemoData(currentUser);
    persistPeopleAndGroups(demo.people, demo.groups);
    const demoContacts: Contact[] = demo.people
      .filter((p) => p.name !== currentUser)
      .map((p) => ({ id: p.id, name: p.name, aliases: p.aliases, upiId: p.upi_id, role: 'person' }));
    setContacts(demoContacts);
    saveContacts(demoContacts);
    setActiveGroupId(demo.groups[0].id);
    setMainView('groups');
    saveEvents(demo.groups[0].id, []);
    setEvents([]);
    setPendingParse(null);
    setShowCreateGroup(false);
    showToast('Goa Trip demo loaded');
  };

  const handleResetData = () => {
    resetAllData();
    setUserProfile(null);
    setContacts([]);
    setVendorTabs([]);
    setPeople([]);
    setGroups([]);
    setEvents([]);
    setPersonalExpenses([]);
    setActiveGroupId('');
    setMainView('personal');
    setPendingParse(null);
    setDialogueState('idle');
    showToast('All data reset');
  };

  const speakIntoField = (field: 'groupName' | 'members') => {
    if (!isRecognitionSupported()) {
      showToast('Speech recognition unsupported in this browser — type instead.');
      return;
    }
    const rec = new VoiceRecognizer();
    setFieldListening(field);
    rec.start(language, {
      onTranscriptUpdate: (finalT, interimT) => {
        const text = (finalT || interimT).trim();
        if (!text) return;
        if (field === 'groupName') {
          setNewGroupName(text);
        } else {
          setNewGroupMembers(text.replace(/\s+and\s+/gi, ', '));
        }
      },
      onError: (msg) => {
        showToast(msg);
        setFieldListening(null);
      },
      onStateChange: (listening) => {
        if (!listening) setFieldListening(null);
      },
    });
    setTimeout(() => {
      rec.stop();
      setFieldListening(null);
    }, 5000);
  };

  const handleCreateGroupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    const memberList = newGroupMembers
      .split(/,|\band\b/i)
      .map((s) => s.trim())
      .filter(Boolean);
    const created = createGroupFromContacts(
      newGroupName,
      memberList,
      currentUser,
      contacts,
      people,
      groups,
    );
    setContacts(created.contacts);
    saveContacts(created.contacts);
    persistPeopleAndGroups(created.people, created.groups);
    setActiveGroupId(created.group.id);
    setMainView('groups');
    setNewGroupName('');
    setNewGroupMembers('');
    setShowCreateGroup(false);
    showToast(`Created "${created.group.name}"`);
  };

  const handleSaveReceipt = (
    shares: Record<string, number>,
    totalPaise: number,
    payer: string,
    description: string,
    receiptItems: ReceiptItemBreakdown[],
  ) => {
    if (!activeGroup) return;
    const ev: ExpenseEvent = {
      id: generateId(),
      type: 'add_expense',
      timestamp: Date.now(),
      description,
      category: 'Food',
      total_paise: totalPaise,
      payers: [{ member: payer, amount_paise: totalPaise }],
      participants: Object.keys(shares),
      split: { type: 'exact', values: shares },
      shares,
      group_id: activeGroup.id,
      groupId: activeGroup.id,
      source: 'receipt',
      receipt_items: receiptItems,
    };
    const next = [...events, ev];
    setEvents(next);
    saveEvents(activeGroup.id, next);
    setMainView('groups');
    setActiveTab('ledger');
    showToast('Receipt saved as expense');
    say(t(language, 'saved_expense')(description, formatPaise(totalPaise)));
  };

  const samplePhrases = isPersonal ? SAMPLE_PHRASES_PERSONAL : SAMPLE_PHRASES_GROUP;

  if (showSplash) {
    return (
      <div className="onboarding-shell" aria-label="Loading SplitVoice">
        <div className="onboarding-card" style={{ alignItems: 'center', textAlign: 'center', padding: '36px 24px' }}>
          <div className="hero-icon-badge">
            <WalletIcon size={40} />
          </div>
          <h1 className="hero-title">SplitVoice</h1>
          <p className="hint">Voice-first expense &amp; contact tab assistant</p>
          <div className="splash-loader-track">
            <div className="splash-loader-fill" />
          </div>
        </div>
      </div>
    );
  }

  if (showComparePage) {
    return (
      <ComparePage
        members={activeMembers.map((m) => m.name)}
        onBack={() => {
          setShowComparePage(false);
          if (typeof window !== 'undefined' && window.location.pathname === '/compare') {
            window.history.pushState({}, '', '/');
          }
        }}
      />
    );
  }

  if (!userProfile) {
    return (
      <div className="onboarding-shell">
        <form
          className="onboarding-card"
          onSubmit={(e) => {
            e.preventDefault();
            const chosen = userNameDraft.trim() || 'You';
            const profile: UserProfile = {
              name: chosen,
              upiId: userUpiDraft.trim() || undefined,
            };
            setUserProfile(profile);
            saveUserProfile(profile);
            if (contacts.length === 0) {
              const seeded = getDefaultContacts();
              setContacts(seeded);
              saveContacts(seeded);
            }
            setMainView('personal');
          }}
        >
          <div className="onboarding-hero">
            <div className="hero-icon-badge">
              <WalletIcon size={32} />
            </div>
            <h1 className="hero-title">Welcome to SplitVoice</h1>
            <p className="hint">
              Voice-first expense tracking, daily vendor tabs, and instant group splits.
            </p>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14, fontWeight: 500 }}>
            Display Name
            <input
              type="text"
              className="input"
              value={userNameDraft}
              onChange={(e) => setUserNameDraft(e.target.value)}
              placeholder="e.g. Nishaanth"
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14, fontWeight: 500 }}>
            UPI ID / VPA (optional)
            <input
              type="text"
              className="input"
              value={userUpiDraft}
              onChange={(e) => setUserUpiDraft(e.target.value)}
              placeholder="e.g. nishaanth@upi"
            />
          </label>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 4 }}>
            <button type="submit" className="btn btn-primary btn-full">
              Get Started
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-full"
              onClick={() => {
                const profile: UserProfile = { name: userNameDraft.trim() || 'You' };
                setUserProfile(profile);
                saveUserProfile(profile);
                handleLoadDemo();
              }}
            >
              Load Demo
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="app-shell">
      {/* Top AppBar */}
      <header className="app-header">
        <div className="header-top">
          <div className="brand">
            <span className="brand-mark">
              <WalletIcon size={18} />
            </span>
            <h1>SplitVoice</h1>
            <span className="llm-pill">
              {llmConfigured ? 'LLM: active' : 'LLM: key not set'}
            </span>
          </div>
          <div className="header-btn-group">
            <select
              aria-label="Select language"
              className="select-compact"
              value={language}
              onChange={(e) => setLanguage(e.target.value as Language)}
            >
              <option value="auto">Auto</option>
              <option value="ta-IN">ta-IN</option>
              <option value="hi-IN">hi-IN</option>
              <option value="en-IN">en-IN</option>
            </select>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setShowVoicePanel((v) => !v)}
            >
              Voice
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                setShowComparePage(true);
                if (typeof window !== 'undefined') {
                  window.history.pushState({}, '', '/compare');
                }
              }}
            >
              Compare
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={handleLoadDemo}>
              Demo
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={handleResetData}>
              Reset
            </button>
          </div>
        </div>

        {(mainView === 'groups' || mainView === 'receipt') && (
          <div className="header-controls">
            <div className="inline-form" style={{ width: '100%' }}>
              <select
                aria-label="Select group"
                className="select"
                value={activeGroupId}
                onChange={(e) => setActiveGroupId(e.target.value)}
              >
                {groups.length === 0 && <option value="">No groups yet</option>}
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({(g.memberIds || []).length})
                  </option>
                ))}
              </select>
              {activeGroup && (
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() => setShowManageGroup((v) => !v)}
                >
                  Edit
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => setShowCreateGroup((v) => !v)}
              >
                + Group
              </button>
            </div>
          </div>
        )}
      </header>

      {/* Create Group Form (with Voice Input + Contact Picker) */}
      {showCreateGroup && (
        <form className="card" onSubmit={handleCreateGroupSubmit}>
          <strong>Create a new group</strong>
          <div className="inline-form">
            <input
              type="text"
              className="input"
              placeholder="Group name (e.g. Varkala Trip)"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
            />
            <button
              type="button"
              className={`btn btn-sm ${fieldListening === 'groupName' ? 'btn-danger' : 'btn-secondary'}`}
              aria-label="Speak group name"
              onClick={() => speakIntoField('groupName')}
            >
              <MicIcon size={16} />
              <span>{fieldListening === 'groupName' ? 'Listening' : 'Speak'}</span>
            </button>
          </div>
          <div className="inline-form">
            <input
              type="text"
              className="input"
              placeholder="Members (e.g. Varun, Manish, Priya)"
              value={newGroupMembers}
              onChange={(e) => setNewGroupMembers(e.target.value)}
            />
            <button
              type="button"
              className={`btn btn-sm ${fieldListening === 'members' ? 'btn-danger' : 'btn-secondary'}`}
              aria-label="Speak member names"
              onClick={() => speakIntoField('members')}
            >
              <MicIcon size={16} />
              <span>{fieldListening === 'members' ? 'Listening' : 'Speak'}</span>
            </button>
          </div>
          {contacts.filter((c) => c.role === 'person').length > 0 && (
            <div className="chip-row">
              <span className="hint" style={{ width: '100%' }}>Tap saved contacts to add:</span>
              {contacts
                .filter((c) => c.role === 'person')
                .slice(0, 10)
                .map((c) => {
                  const selected = newGroupMembers.toLowerCase().includes(c.name.toLowerCase());
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`chip ${selected ? 'chip-active' : ''}`}
                      onClick={() => {
                        if (selected) return;
                        setNewGroupMembers((prev) => (prev.trim() ? `${prev.trim()}, ${c.name}` : c.name));
                      }}
                    >
                      {selected ? `✓ ${c.name}` : `+ ${c.name}`}
                    </button>
                  );
                })}
            </div>
          )}
          <div className="review-actions">
            <button type="submit" className="btn btn-primary">
              Create Group
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setShowCreateGroup(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Manage Group Panel */}
      {showManageGroup && activeGroup && (
        <GroupManagePanel
          group={activeGroup}
          people={people}
          onRenameGroup={(name) => persistPeopleAndGroups(people, renameGroup(activeGroup.id, name, groups))}
          onDeleteGroup={() => {
            const nextGroups = deleteGroup(activeGroup.id, groups);
            persistPeopleAndGroups(people, nextGroups);
            setActiveGroupId(nextGroups[0]?.id || 'personal');
            setShowManageGroup(false);
          }}
          onAddMember={(name) => {
            const res = addMemberToGroup(activeGroup.id, name, people, groups);
            persistPeopleAndGroups(res.people, res.groups);
          }}
          onRemoveMember={(personId) =>
            persistPeopleAndGroups(people, removeMemberFromGroup(activeGroup.id, personId, groups))
          }
          onRenamePerson={(personId, newName) =>
            persistPeopleAndGroups(renamePerson(personId, newName, people), groups)
          }
          onUpdateAliases={(personId, aliases) =>
            persistPeopleAndGroups(updatePersonAliases(personId, aliases, people), groups)
          }
          onClose={() => setShowManageGroup(false)}
        />
      )}

      {groups.length === 0 && mainView === 'groups' && (
        <div className="empty-state">
          <p>No groups yet. Create your first group or load demo data.</p>
          <div className="chip-row">
            <button type="button" className="btn btn-primary" onClick={() => setShowCreateGroup(true)}>
              Create your first group
            </button>
            <button type="button" className="btn btn-secondary" onClick={handleLoadDemo}>
              Load demo
            </button>
          </div>
        </div>
      )}

      {micBanner && (
        <div className="alert alert-warn" role="alert">
          {micBanner}
        </div>
      )}

      {safetyWarning && (
        <div className="alert alert-warn" role="alert">
          {safetyWarning}
        </div>
      )}

      {voiceNotice && (
        <div className="alert alert-info" role="status">
          {voiceNotice}
        </div>
      )}

      {/* Voice Console (Opens when user taps Speak Expense FAB or during confirming/parsing) */}
      {(showVoicePanel || dialogueState !== 'idle' || Boolean(pendingParse) || Boolean(spokenText)) && (
      <section className="voice-panel" aria-label="Voice assistant">
        <div className="event-header">
          <span className="dialogue-state-label">Voice Assistant</span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            style={{ minHeight: 32, height: 32, padding: '0 10px' }}
            onClick={() => setShowVoicePanel(false)}
          >
            Minimize
          </button>
        </div>
        <div className="mic-row">
          <button
            type="button"
            className={`mic-btn mic-${dialogueState}`}
            onClick={() =>
              dialogueState === 'listening' ? handleStopListening() : handleStartListening(false)
            }
            aria-label={dialogueState === 'listening' ? 'Stop listening' : 'Start listening'}
          >
            {dialogueState === 'listening' ? (
              <>
                <span className="listening-dot" />
                <StopIcon size={18} />
                <span>Stop</span>
              </>
            ) : (
              <>
                <MicIcon size={20} />
                <span>Speak</span>
              </>
            )}
          </button>

          <div className="voice-status-col" aria-live="polite">
            <div className="event-header">
              <span className="dialogue-state-label">
                {dialogueState === 'parsing'
                  ? 'Thinking…'
                  : `State: ${dialogueState}${speechActivity ? ` (${speechActivity})` : ''}`}
              </span>
              <div className="header-btn-group">
                <select
                  aria-label="Mic mode"
                  className="select-compact"
                  value={micMode}
                  onChange={(e) => setMicMode(e.target.value as 'record' | 'browser')}
                >
                  <option value="browser">Browser Mic</option>
                  <option value="record">Record ({sttProvider})</option>
                </select>
                <label className="speak-toggle">
                  <input
                    type="checkbox"
                    checked={speakReplies}
                    onChange={(e) => setSpeakReplies(e.target.checked)}
                  />
                  <span>Speak</span>
                </label>
              </div>
            </div>
            {micMode === 'record' && dialogueState === 'listening' && (
              <div className="meter-row">
                <span className="timer-badge">
                  {String(Math.floor(recordSeconds / 60)).padStart(2, '0')}:
                  {String(recordSeconds % 60).padStart(2, '0')} / 03:00
                </span>
                <div className="level-meter-track">
                  <div className="level-meter-fill" style={{ width: `${Math.round(audioLevel * 100)}%` }} />
                </div>
              </div>
            )}
            {transcribing && <p className="interim-text">Uploading & transcribing…</p>}
            {interimText && (
              <p className="interim-text">Interim: {interimText}</p>
            )}
          </div>
        </div>

        <textarea
          className="textarea"
          rows={2}
          aria-label="Transcript"
          placeholder="Tap MIC to speak continuously, or type here, then tap Process..."
          value={transcriptDraft}
          onChange={(e) => setTranscriptDraft(e.target.value)}
        />
        {previousTranscript && (
          <div className="hint">Previous transcript: "{previousTranscript}"</div>
        )}
        {uncertainWords.length > 0 && (
          <div className="alert alert-warn">
            Uncertain words (consensus): {uncertainWords.join(', ')}
          </div>
        )}

        <div className="chip-row">
          {dialogueState === 'listening' && (
            <button type="button" className="btn btn-sm btn-danger" onClick={handleStopListening}>
              Stop
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={!transcriptDraft.trim() || dialogueState === 'listening'}
            onClick={() => processTranscript(transcriptDraft)}
          >
            Process
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              recognizerRef.current?.clear();
              setTranscriptDraft('');
              setInterimText('');
            }}
          >
            Clear
          </button>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => handleStartListening(false)}
          >
            Re-record
          </button>
        </div>

        {spokenText && (
          <div className="assistant-bubble" aria-live="polite">
            <span className="assistant-avatar">
              <AssistantIcon size={18} />
            </span>
            <div className="assistant-bubble-text">{spokenText}</div>
            {getLastSpoken().text && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => replayLast()}>
                Replay
              </button>
            )}
          </div>
        )}

        <div className="chip-row" aria-label="Sample phrases">
          {samplePhrases.map((phrase) => (
            <button
              key={phrase}
              type="button"
              className="chip"
              onClick={() => {
                setTranscriptDraft(phrase);
                processTranscript(phrase);
              }}
            >
              {phrase}
            </button>
          ))}
        </div>
      </section>
      )}

      {/* Unknown Name Prompt (Milestone 2) */}
      {unknownPrompt && activeGroup && (
        <section className="review-card" aria-label="Unknown person">
          <strong>I don't know "{unknownPrompt.name}". Add to {activeGroup.name}?</strong>
          <div className="review-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                const res = addMemberToGroup(activeGroup.id, unknownPrompt.name, people, groups);
                persistPeopleAndGroups(res.people, res.groups);
                const pending = unknownPrompt.pending;
                setUnknownPrompt(null);
                presentForReview({ ...pending, unknown_names: undefined }, pending.raw_transcript || '');
              }}
            >
              Yes, Add {unknownPrompt.name}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                const pending = unknownPrompt.pending;
                setUnknownPrompt(null);
                presentForReview({ ...pending, unknown_names: undefined }, pending.raw_transcript || '');
              }}
            >
              No, ignore
            </button>
          </div>
          {activeMembers.length > 0 && (
            <div className="chip-row">
              <span className="hint">Or map "{unknownPrompt.name}" as alias for:</span>
              {activeMembers.map((m) => (
                <button
                  key={m.name}
                  type="button"
                  className="chip"
                  onClick={() => {
                    const person = people.find((p) => p.name === m.name);
                    if (person) {
                      const nextPeople = learnAlias(person.id, unknownPrompt.name, people);
                      persistPeopleAndGroups(nextPeople, groups);
                      showToast(`Learned alias: ${unknownPrompt.name} -> ${m.name}`);
                    }
                    const pending = unknownPrompt.pending;
                    setUnknownPrompt(null);
                    presentForReview({ ...pending, unknown_names: undefined }, pending.raw_transcript || '');
                  }}
                >
                  {m.name}
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Editable Review Card (Milestone 1 & 3) */}
      {pendingParse && (
        <section className="review-card" aria-label="Review and confirm expense">
          <div className="event-header">
            <strong>Review & Edit Before Saving</strong>
            <div className="header-btn-group">
              {parseSource && (
                <span className={`badge ${parseSource === 'rules' ? 'badge-warn' : 'badge-muted'}`}>
                  {parseSource === 'rules' ? 'basic parser' : 'AI parser'}
                </span>
              )}
              <span className="badge badge-success">
                {Math.round(pendingParse.confidence * 100)}% confidence
              </span>
            </div>
          </div>

          {pendingParse.interpretation && (
            <div className="alert alert-info">{pendingParse.interpretation}</div>
          )}

          {clarifications.length > 0 && (
            <div className="alert alert-warn">
              <strong>Clarify: {clarifications[0].question}</strong>
              {clarifications[0].type === 'include_payer' && clarifications[0].member && (
                <div className="chip-row" style={{ marginTop: 6 }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      applyMemberToggle(clarifications[0].member!, 'share');
                      setClarifications((prev) => prev.slice(1));
                    }}
                  >
                    Yes, include {clarifications[0].member}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={() => {
                      applyMemberToggle(clarifications[0].member!, 'exclude');
                      setClarifications((prev) => prev.slice(1));
                    }}
                  >
                    No, exclude {clarifications[0].member}
                  </button>
                </div>
              )}
            </div>
          )}

          {!isPersonal && (
            <div className="member-chips-edit">
              <span className="hint">Tap to toggle Shares / Excluded / Paid (recomputes instantly):</span>
              <div className="chip-row">
                {activeMembers.map((m) => {
                  const isExcluded = pendingParse.exclusions.includes(m.name);
                  const isPayer = pendingParse.payers.some((p) => p.member === m.name);
                  const isSharing =
                    !isExcluded &&
                    (pendingParse.participants === 'all' || pendingParse.participants.includes(m.name));
                  const paidAmt = reviewRecord?.paid.find((p) => p.contact === m.name)?.paise ?? 0;
                  const shareAmt = reviewRecord?.shares.find((s) => s.contact === m.name)?.paise ?? 0;

                  return (
                    <div key={m.name} className="member-chip-group">
                      <button
                        type="button"
                        className={`chip ${isSharing ? 'chip-active' : ''}`}
                        onClick={() => applyMemberToggle(m.name, isSharing ? 'exclude' : 'share')}
                      >
                        {m.name}: {isExcluded ? 'Excluded' : `Owes ${formatPaise(shareAmt)}`}
                      </button>
                      <button
                        type="button"
                        className={`chip ${isPayer ? 'chip-active' : ''}`}
                        onClick={() => applyMemberToggle(m.name, 'pay')}
                      >
                        {isPayer ? `Paid ${formatPaise(paidAmt)}` : 'Set Payer'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {reviewRecord && reviewRecord.needs_clarification.length > 0 && (
            <div className="alert alert-warn">
              <strong>Validation ({reviewRecord.status}):</strong>
              {reviewRecord.needs_clarification.map((q, idx) => (
                <div key={idx}>• {q}</div>
              ))}
            </div>
          )}

          <div className="review-edit-grid">
            <label>
              Description
              <input
                type="text"
                className="input"
                value={pendingParse.description}
                onChange={(e) => setPendingParse({ ...pendingParse, description: e.target.value })}
              />
            </label>

            <label>
              Category
              <select
                className="select"
                value={pendingParse.category || 'Other'}
                onChange={(e) => {
                  const cat = e.target.value as ExpenseCategory;
                  const nextEntries = pendingParse.entries?.map((en, i) =>
                    i === 0 ? { ...en, category: cat } : en,
                  );
                  setPendingParse({ ...pendingParse, category: cat, entries: nextEntries });
                }}
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Total (₹)
              <input
                type="number"
                step="0.01"
                className="input"
                value={(pendingParse.total_paise / 100).toString()}
                onChange={(e) => {
                  const paise = toPaise(parseFloat(e.target.value) || 0);
                  const nextPayers =
                    pendingParse.payers.length === 1
                      ? [{ ...pendingParse.payers[0], amount_paise: paise }]
                      : pendingParse.payers;
                  setPendingParse({ ...pendingParse, total_paise: paise, payers: nextPayers });
                }}
              />
            </label>

            {!isPersonal && (
              <label>
                Split Type
                <select
                  className="select"
                  value={pendingParse.split.type}
                  onChange={(e) =>
                    setPendingParse({
                      ...pendingParse,
                      split: { ...pendingParse.split, type: e.target.value as SplitType },
                    })
                  }
                >
                  <option value="equal">Equal</option>
                  <option value="shares">Shares / Ratio</option>
                  <option value="percent">Percent</option>
                  <option value="exact">Exact</option>
                </select>
              </label>
            )}
          </div>

          {pendingParse.entries && pendingParse.entries.length > 1 && (
            <div className="multi-entries-preview">
              <strong>Items ({pendingParse.entries.length}):</strong>
              {pendingParse.entries.map((en, idx) => (
                <div key={idx} className="summary-row">
                  <span>{en.description} ({en.category})</span>
                  <strong>{formatPaise(en.amount_paise)}</strong>
                </div>
              ))}
            </div>
          )}

          {!isPersonal && (
            <div className="hint">
              Payers: {pendingParse.payers.map((p) => `${p.member} (${formatPaise(p.amount_paise)})`).join(', ')}
              {pendingParse.exclusions.length > 0 && ` | Excluded: ${pendingParse.exclusions.join(', ')}`}
            </div>
          )}

          <div className="review-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => savePendingExpense(pendingParse)}
            >
              Confirm & Save
            </button>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                setPendingParse(null);
                setClarifications([]);
                setDialogueState('idle');
                say(t(language, 'discarded')());
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={handleReportWrongResult}
            >
              Report wrong result
            </button>
          </div>
        </section>
      )}

      {/* Main Views: Personal | Groups | Receipt | Contacts */}
      {mainView === 'contacts' ? (
        <ContactsTab
          contacts={contacts}
          onUpsertContact={(input) => {
            const res = upsertContact(input, contacts);
            setContacts(res.contacts);
            saveContacts(res.contacts);
            showToast(`Saved ${res.contact.name}`);
          }}
          onImportContacts={(imported) => {
            let next = [...contacts];
            for (const item of imported) {
              next = upsertContact({ name: item.name, upiId: item.upiId, role: 'person' }, next).contacts;
            }
            setContacts(next);
            saveContacts(next);
            showToast(`Imported ${imported.length} contact(s)`);
          }}
          onDeleteContact={(id) => {
            const next = removeContact(id, contacts);
            setContacts(next);
            saveContacts(next);
          }}
        />
      ) : mainView === 'receipt' ? (
        activeGroup ? (
          <ReceiptTab
            members={activeMembers}
            llmConfigured={llmConfigured}
            onSaveAsExpense={handleSaveReceipt}
          />
        ) : (
          <div className="empty-state">
            <p>Create or load a group first to split a receipt.</p>
            <div className="chip-row">
              <button type="button" className="btn btn-primary" onClick={() => { setMainView('groups'); setShowCreateGroup(true); }}>
                Create Group
              </button>
              <button type="button" className="btn btn-secondary" onClick={handleLoadDemo}>
                Load Demo
              </button>
            </div>
          </div>
        )
      ) : mainView === 'personal' ? (
        <section className="ledger-list" aria-label="Personal expenses and vendor tabs">
          {/* 2-Column Metric Summary Grid */}
          <div className="metric-grid">
            <div className="metric-card">
              <div className="metric-header">
                <span className="card-icon-badge">
                  <WalletIcon size={18} />
                </span>
                <span>Personal Spend</span>
              </div>
              <div className="metric-value">
                {formatPaise(personalExpenses.reduce((s, e) => s + e.amount_paise, 0))}
              </div>
            </div>
            <div className="metric-card">
              <div className="metric-header">
                <span className="card-icon-badge">
                  <StoreIcon size={18} />
                </span>
                <span>Vendor Tabs Due</span>
              </div>
              <div className="metric-value">
                {formatPaise(vendorTabs.reduce((s, v) => s + v.balance_paise, 0))}
              </div>
            </div>
          </div>

          {/* Running Contact Tabs ("Who I Owe") */}
          {vendorTabs.length > 0 && (
            <div className="ledger-list">
              <h3>Who I Owe (Contact Tabs)</h3>
              {vendorTabs.map((vt) => {
                const matchedContact = contacts.find(
                  (c) => c.id === vt.vendorId || c.name.toLowerCase() === vt.vendorName.toLowerCase(),
                );
                const upiId = matchedContact?.upiId || `${vt.vendorName.toLowerCase().replace(/\s+/g, '')}@demo.upi`;
                const upiUri = buildUpiUri(upiId, vt.vendorName, vt.balance_paise, 'SplitVoice Tab');
                const isQrOpen = expandedVendorQr === vt.vendorId;

                return (
                  <div key={vt.vendorId} className="card">
                    <div className="event-header">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className="card-icon-badge">
                          <StoreIcon size={18} />
                        </span>
                        <div>
                          <strong>{vt.vendorName}</strong>
                          <div className="hint">{upiId} · {vt.history.length} entries</div>
                        </div>
                      </div>
                      <span className={`badge ${vt.balance_paise > 0 ? 'badge-warn' : 'badge-success'}`}>
                        {vt.balance_paise > 0 ? `Owe ${formatPaise(vt.balance_paise)}` : 'Settled'}
                      </span>
                    </div>
                    <div className="event-shares">
                      {vt.history.slice(-4).map((h) => (
                        <span key={h.id} className="share-pill">
                          {h.type === 'charge' ? '+' : '-'}{formatPaise(h.amount_paise)} ({h.description})
                        </span>
                      ))}
                    </div>
                    {vt.balance_paise > 0 && (
                      <div className="transfer-actions">
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => setExpandedVendorQr(isQrOpen ? null : vt.vendorId)}
                        >
                          {isQrOpen ? 'Hide UPI QR' : 'Pay / UPI QR'}
                        </button>
                        <a href={upiUri} className="btn btn-primary">
                          Send via UPI
                        </a>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => {
                            const res = recordVendorPayment(vt.vendorId, undefined, vendorTabs);
                            if (res) {
                              setVendorTabs(res.tabs);
                              saveVendorTabs(res.tabs);
                              setExpandedVendorQr(null);
                              showToast(`Settled ${vt.vendorName}`);
                            }
                          }}
                        >
                          Settle ({formatPaise(vt.balance_paise)})
                        </button>
                      </div>
                    )}
                    {isQrOpen && vt.balance_paise > 0 && (
                      <div className="qr-panel">
                        <QrCode value={upiUri} label={`Pay ${vt.vendorName} ${formatPaise(vt.balance_paise)}`} />
                        <code className="upi-uri-text">{upiUri}</code>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <h2>Personal Expenses</h2>
          {personalExpenses.length === 0 ? (
            <div className="empty-state">
              <p>No personal expenses yet.</p>
              <p className="hint">Try "Milkman 60 rupees" or "auto 120, tea 20, rent 8000".</p>
            </div>
          ) : (
            [...personalExpenses].reverse().map((pe) => (
              <div key={pe.id} className="card event-card">
                <div className="event-header">
                  <div>
                    <strong className="event-title">{pe.description}</strong>
                    <div style={{ marginTop: 4 }}>
                      <span className="badge badge-success">{pe.category}</span>
                    </div>
                  </div>
                  <span className="event-amount">{formatPaise(pe.amount_paise)}</span>
                </div>
              </div>
            ))
          )}
        </section>
      ) : activeGroup ? (
        <>
          <div className="card" style={{ marginBottom: 0 }}>
            <div className="event-header">
              <span>Overall in <strong>{activeGroup.name}</strong></span>
              {(() => {
                const myBal = balances[currentUser] ?? 0;
                if (myBal > 0) return <strong className="positive">you are owed {formatPaise(myBal)}</strong>;
                if (myBal < 0) return <strong className="negative">you owe {formatPaise(-myBal)}</strong>;
                return <span className="settled">settled up</span>;
              })()}
            </div>
          </div>

          <nav className="tabs-bar" aria-label="Group views">
            {(['ledger', 'balances', 'settle'] as Tab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                className={`tab-btn ${activeTab === tab ? 'active' : ''}`}
                onClick={() => setActiveTab(tab)}
              >
                {tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </nav>

          <main>
            {activeTab === 'ledger' && (
              <LedgerTab
                events={events}
                members={activeMembers}
                onUndoEvent={(id) => handleUndoLatest(id)}
              />
            )}
            {activeTab === 'balances' && (
              <BalancesTab
                balances={balances}
                members={activeMembers}
                explanationText={explanationText}
                onExplain={(member) => {
                  const text = explainMember(member, events);
                  setExplanationText(text);
                  say(text);
                }}
              />
            )}
            {activeTab === 'settle' && (
              <SettleTab
                transfers={transfers}
                members={activeMembers}
                groupName={activeGroup.name}
                onMarkPaid={handleMarkPaid}
              />
            )}
          </main>
        </>
      ) : null}

      {/* Floating Voice-First Action Button */}
      <button
        type="button"
        className={`voice-fab ${dialogueState === 'listening' ? 'voice-fab-listening' : ''}`}
        onClick={() => {
          setShowVoicePanel(true);
          if (dialogueState === 'listening') {
            handleStopListening();
          } else {
            handleStartListening(false);
          }
        }}
        aria-label={dialogueState === 'listening' ? 'Stop voice input' : 'Speak expense'}
      >
        {dialogueState === 'listening' ? (
          <>
            <span className="listening-dot" />
            <StopIcon size={18} />
            <span>Stop</span>
          </>
        ) : (
          <>
            <MicIcon size={20} />
            <span>Speak Expense</span>
          </>
        )}
      </button>

      {/* Bottom Navigation Bar */}
      <nav className="bottom-nav" aria-label="Primary navigation">
        <button
          type="button"
          className={`bottom-nav-btn ${mainView === 'personal' ? 'active' : ''}`}
          onClick={() => setMainView('personal')}
        >
          <span className="nav-icon-pill">
            <WalletIcon size={20} filled={mainView === 'personal'} />
          </span>
          <span>Personal</span>
        </button>
        <button
          type="button"
          className={`bottom-nav-btn ${mainView === 'groups' ? 'active' : ''}`}
          onClick={() => setMainView('groups')}
        >
          <span className="nav-icon-pill">
            <GroupsIcon size={20} filled={mainView === 'groups'} />
          </span>
          <span>Groups</span>
        </button>
        <button
          type="button"
          className={`bottom-nav-btn ${mainView === 'receipt' ? 'active' : ''}`}
          onClick={() => setMainView('receipt')}
        >
          <span className="nav-icon-pill">
            <ReceiptIcon size={20} filled={mainView === 'receipt'} />
          </span>
          <span>Receipt</span>
        </button>
        <button
          type="button"
          className={`bottom-nav-btn ${mainView === 'contacts' ? 'active' : ''}`}
          onClick={() => setMainView('contacts')}
        >
          <span className="nav-icon-pill">
            <ContactsIcon size={20} filled={mainView === 'contacts'} />
          </span>
          <span>Contacts</span>
        </button>
      </nav>

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
};
