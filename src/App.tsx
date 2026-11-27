import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  EXPENSE_CATEGORIES,
  type AppEvent,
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
} from './types';
import {
  addMemberToGroup,
  buildDemoData,
  computeBalances,
  computeShares,
  createGroup,
  deleteGroup,
  explainMember,
  formatInterpretation,
  formatPaise,
  generateId,
  getGroupMembers,
  learnAlias,
  loadEvents,
  loadGroups,
  loadPeople,
  loadPersonalExpenses,
  loadUserName,
  removeMemberFromGroup,
  renameGroup,
  renamePerson,
  resetAllData,
  saveEvents,
  saveGroups,
  savePeople,
  savePersonalExpenses,
  saveUserName,
  simplifyDebts,
  toPaise,
  updatePersonAliases,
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
import { SettleTab } from './ui/SettleTab';
import { ReceiptTab } from './ui/ReceiptTab';
import { GroupManagePanel } from './ui/GroupManagePanel';

type Tab = 'ledger' | 'balances' | 'settle' | 'receipt';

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
  'auto 120, tea 20, rent 8000',
  'petrol 500',
];

export const App: React.FC = () => {
  const [userName, setUserName] = useState<string>(() => loadUserName());
  const [userNameDraft, setUserNameDraft] = useState<string>('You');
  const [people, setPeople] = useState<Person[]>(() => loadPeople());
  const [groups, setGroups] = useState<Group[]>(() => loadGroups());
  const [activeGroupId, setActiveGroupId] = useState<string>(() => {
    const loaded = loadGroups();
    return loaded[0]?.id || 'personal';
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

  const isPersonal = activeGroupId === 'personal';
  const activeGroup = useMemo(
    () => groups.find((g) => g.id === activeGroupId),
    [groups, activeGroupId],
  );
  const activeMembers = useMemo(
    () => getGroupMembers(activeGroup, people),
    [activeGroup, people],
  );
  const currentUser = userName || 'You';

  const balances = useMemo(() => {
    const base: Record<string, number> = {};
    for (const m of activeMembers) base[m.name] = 0;
    const computed = computeBalances(events);
    for (const [k, v] of Object.entries(computed)) base[k] = v;
    return base;
  }, [events, activeMembers]);

  const transfers = useMemo(() => simplifyDebts(balances), [balances]);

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

      const created: PersonalExpense[] = items.map((item) => ({
        id: generateId(),
        timestamp: Date.now(),
        description: item.description,
        amount_paise: item.amount_paise,
        category: item.category || 'Other',
      }));
      const next = [...personalExpenses, ...created];
      setPersonalExpenses(next);
      savePersonalExpenses(next);
      setPendingParse(null);
      setDialogueState('saved');
      showToast(`Saved ${created.length} personal ${created.length === 1 ? 'entry' : 'entries'}`);
      say(t(language, 'saved_personal')(created.length));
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
      setActiveGroupId('personal');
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

    // Group management voice commands
    if (result.intent === 'create_group' && result.group_name) {
      const created = createGroup(
        result.group_name,
        result.member_names || [],
        currentUser,
        people,
        groups,
      );
      persistPeopleAndGroups(created.people, created.groups);
      setActiveGroupId(created.group.id);
      setDialogueState('idle');
      showToast(`Created group "${created.group.name}"`);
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
    setActiveGroupId(demo.groups[0].id);
    saveEvents(demo.groups[0].id, []);
    setEvents([]);
    setPendingParse(null);
    setShowCreateGroup(false);
    showToast('Goa Trip demo loaded');
  };

  const handleResetData = () => {
    resetAllData();
    setPeople([]);
    setGroups([]);
    setEvents([]);
    setPersonalExpenses([]);
    setActiveGroupId('personal');
    setPendingParse(null);
    setDialogueState('idle');
    showToast('All data reset');
  };

  const handleCreateGroupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    const memberList = newGroupMembers
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const created = createGroup(newGroupName, memberList, currentUser, people, groups);
    persistPeopleAndGroups(created.people, created.groups);
    setActiveGroupId(created.group.id);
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
    setActiveTab('ledger');
    showToast('Receipt saved as expense');
    say(t(language, 'saved_expense')(description, formatPaise(totalPaise)));
  };

  const samplePhrases = isPersonal ? SAMPLE_PHRASES_PERSONAL : SAMPLE_PHRASES_GROUP;

  return (
    <div className="app-shell">
      {/* First-run name prompt */}
      {!userName && (
        <form
          className="card name-prompt-card"
          onSubmit={(e) => {
            e.preventDefault();
            const chosen = userNameDraft.trim() || 'You';
            setUserName(chosen);
            saveUserName(chosen);
          }}
        >
          <strong>Welcome to SplitVoice! What's your name?</strong>
          <div className="inline-form">
            <input
              type="text"
              className="input"
              value={userNameDraft}
              onChange={(e) => setUserNameDraft(e.target.value)}
              placeholder="Your name (e.g. You or Nishaanth)"
            />
            <button type="submit" className="btn btn-primary">
              Save
            </button>
          </div>
        </form>
      )}

      {/* Header */}
      <header className="app-header">
        <div className="header-top">
          <div className="brand">
            <h1>SplitVoice</h1>
            <span className="llm-pill">
              {llmConfigured ? 'LLM: active' : 'LLM: key not set'}
            </span>
          </div>
          <div className="header-btn-group">
            <button type="button" className="btn btn-sm btn-ghost" onClick={handleLoadDemo}>
              Load demo
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={handleResetData}>
              Reset data
            </button>
          </div>
        </div>

        <div className="header-controls">
          <div className="inline-form">
            <select
              aria-label="Select group"
              className="select"
              value={activeGroupId}
              onChange={(e) => setActiveGroupId(e.target.value)}
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({(g.memberIds || []).length})
                </option>
              ))}
              <option value="personal">Personal Ledger</option>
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

          <select
            aria-label="Select language"
            className="select"
            value={language}
            onChange={(e) => setLanguage(e.target.value as Language)}
          >
            <option value="auto">Auto (Tanglish/Hinglish)</option>
            <option value="ta-IN">Tamil (ta-IN)</option>
            <option value="hi-IN">Hindi (hi-IN)</option>
            <option value="en-IN">English (en-IN)</option>
          </select>
        </div>
      </header>

      {/* Create Group Form */}
      {showCreateGroup && (
        <form className="card" onSubmit={handleCreateGroupSubmit}>
          <strong>Create a new group</strong>
          <input
            type="text"
            className="input"
            placeholder="Group name (e.g. Ooty Trip)"
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
          />
          <input
            type="text"
            className="input"
            placeholder="Members comma-separated (e.g. Ravi, Meena, Priya)"
            value={newGroupMembers}
            onChange={(e) => setNewGroupMembers(e.target.value)}
          />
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

      {groups.length === 0 && !isPersonal && (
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

      {/* Voice Console (Tap-to-start, Tap-to-stop + Editable Transcript) */}
      <section className="voice-panel" aria-label="Voice assistant">
        <div className="mic-row">
          <button
            type="button"
            className={`mic-btn mic-${dialogueState}`}
            onClick={() =>
              dialogueState === 'listening' ? handleStopListening() : handleStartListening(false)
            }
            aria-label={dialogueState === 'listening' ? 'Stop listening' : 'Start listening'}
          >
            <span>{dialogueState === 'listening' ? 'STOP' : 'MIC'}</span>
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
          <div className="spoken-reply" aria-live="polite">
            <span>{spokenText}</span>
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
              <span className="hint">Tap to toggle Shares / Excluded / Pays:</span>
              <div className="chip-row">
                {activeMembers.map((m) => {
                  const isExcluded = pendingParse.exclusions.includes(m.name);
                  const isPayer = pendingParse.payers.some((p) => p.member === m.name);
                  const isSharing =
                    !isExcluded &&
                    (pendingParse.participants === 'all' || pendingParse.participants.includes(m.name));
                  return (
                    <div key={m.name} className="member-chip-group">
                      <button
                        type="button"
                        className={`chip ${isSharing ? 'chip-active' : ''}`}
                        onClick={() => applyMemberToggle(m.name, isSharing ? 'exclude' : 'share')}
                      >
                        {m.name}: {isExcluded ? 'Excluded' : 'Shares'}
                      </button>
                      <button
                        type="button"
                        className={`chip ${isPayer ? 'chip-active' : ''}`}
                        onClick={() => applyMemberToggle(m.name, 'pay')}
                      >
                        {isPayer ? 'Paid ✓' : 'Set Payer'}
                      </button>
                    </div>
                  );
                })}
              </div>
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

      {/* Personal Mode View OR Group Tabs */}
      {isPersonal ? (
        <section className="ledger-list" aria-label="Personal expenses">
          <h2>Personal Ledger</h2>
          {personalExpenses.length === 0 ? (
            <div className="empty-state">
              <p>No personal expenses yet.</p>
              <p className="hint">Try "auto 120, tea 20, rent 8000".</p>
            </div>
          ) : (
            [...personalExpenses].reverse().map((pe) => (
              <div key={pe.id} className="card event-card">
                <div className="event-header">
                  <div>
                    <strong className="event-title">{pe.description}</strong>
                    <span className="badge badge-muted">{pe.category}</span>
                  </div>
                  <span className="event-amount">{formatPaise(pe.amount_paise)}</span>
                </div>
              </div>
            ))
          )}
        </section>
      ) : activeGroup ? (
        <>
          <nav className="tabs-bar" aria-label="Views">
            {(['ledger', 'balances', 'settle', 'receipt'] as Tab[]).map((tab) => (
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
            {activeTab === 'receipt' && (
              <ReceiptTab
                members={activeMembers}
                llmConfigured={llmConfigured}
                onSaveAsExpense={handleSaveReceipt}
              />
            )}
          </main>
        </>
      ) : null}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
};
