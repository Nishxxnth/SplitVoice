/**
 * i18n.ts — Multilingual spoken & UI message catalog (en, ta, hi)
 * with locale-aware number formatting.
 */

import type { Language } from '../types';

export type LocaleCode = 'en' | 'ta' | 'hi';

export function resolveLocale(lang: Language): LocaleCode {
  if (lang === 'ta-IN') return 'ta';
  if (lang === 'hi-IN') return 'hi';
  return 'en';
}

export function formatAmountForSpeech(paise: number, locale: LocaleCode): string {
  const rupees = Math.abs(paise) / 100;
  const formatted = Number.isInteger(rupees)
    ? String(rupees)
    : rupees.toFixed(2);
  if (locale === 'ta') return `${formatted} ரூபாய்`;
  if (locale === 'hi') return `${formatted} रुपये`;
  return `${formatted} rupees`;
}

export const I18N_CATALOG = {
  en: {
    saved_expense: (desc: string, amt: string) => `Saved ${desc} for ${amt}.`,
    saved_personal: (count: number) => `Saved ${count} personal ${count === 1 ? 'expense' : 'expenses'}.`,
    discarded: () => 'Discarded. What would you like to change?',
    undone: (desc: string) => `Undone ${desc}. Balances restored.`,
    nothing_to_undo: () => 'Nothing to undo.',
    did_not_catch: () => "I didn't catch that, please say it again.",
    silence_prompt: () => "I didn't hear anything. Tap the mic or edit below.",
    unknown_name: (name: string) => `I don't know ${name}. Add to this group?`,
    only_you_in_group: () => 'You are the only member in this group. Who else is splitting this?',
    payer_mismatch: (sum: string, total: string) =>
      `Payments add to ${sum} but the total is ${total}. Which is right?`,
    all_settled: () => 'All settled up! Nobody owes anything.',
    settled_payment: (amt: string, from: string, to: string) =>
      `Marked ${amt} from ${from} to ${to} as paid.`,
    group_created: (name: string, members: string) =>
      `Created group ${name} with ${members}.`,
    member_added: (name: string, group: string) =>
      `Added ${name} to ${group}.`,
    member_removed: (name: string, group: string) =>
      `Removed ${name} from ${group}.`,
    who_is_in_group: (group: string, members: string) =>
      `${group} has ${members}.`,
    switched_group: (group: string) => `Switched to ${group}.`,
    confirm_prompt: () => 'Tap Confirm or say yes to save.',
    readback_expense: (desc: string, amt: string, payerText: string, splitText: string) =>
      `${desc} for ${amt}, ${payerText}, ${splitText}. Say yes to save or no to cancel.`,
    readback_personal: (itemsText: string, totalText: string) =>
      `Personal expenses: ${itemsText}. Total ${totalText}. Say yes to save or no to cancel.`,
  },
  ta: {
    saved_expense: (desc: string, amt: string) => `${desc}, ${amt} சேமிக்கப்பட்டது.`,
    saved_personal: (count: number) => `${count} தனிப்பட்ட செலவு சேமிக்கப்பட்டது.`,
    discarded: () => 'ரத்து செய்யப்பட்டது. என்ன மாற்ற வேண்டும்?',
    undone: (desc: string) => `${desc} திரும்பப் பெறப்பட்டது.`,
    nothing_to_undo: () => 'திரும்பப் பெற எதுவும் இல்லை.',
    did_not_catch: () => 'புரியவில்லை, மீண்டும் சொல்லுங்கள்.',
    silence_prompt: () => 'எதுவும் கேட்கவில்லை. மைக்கை தட்டவும் அல்லது கீழே தட்டச்சு செய்யவும்.',
    unknown_name: (name: string) => `${name} தெரியவில்லை. இந்தக் குழுவில் சேர்க்கவா?`,
    only_you_in_group: () => 'இந்தக் குழுவில் நீங்கள் மட்டுமே உள்ளீர்கள். வேறு யார் உள்ளனர்?',
    payer_mismatch: (sum: string, total: string) =>
      `செலுத்திய தொகை ${sum}, ஆனால் மொத்தம் ${total}. எது சரி?`,
    all_settled: () => 'எல்லா கணக்கும் தீர்ந்துவிட்டது!',
    settled_payment: (amt: string, from: string, to: string) =>
      `${from} இடமிருந்து ${to} க்கு ${amt} செலுத்தப்பட்டது.`,
    group_created: (name: string, members: string) =>
      `${name} குழு ${members} உடன் உருவாக்கப்பட்டது.`,
    member_added: (name: string, group: string) =>
      `${name} ${group} குழுவில் சேர்க்கப்பட்டார்.`,
    member_removed: (name: string, group: string) =>
      `${name} ${group} குழுவில் இருந்து நீக்கப்பட்டார்.`,
    who_is_in_group: (group: string, members: string) =>
      `${group} குழுவில் உள்ளவர்கள்: ${members}.`,
    switched_group: (group: string) => `${group} குழுவிற்கு மாற்றப்பட்டது.`,
    confirm_prompt: () => 'சேமிக்க ஆம் என்று சொல்லுங்கள்.',
    readback_expense: (desc: string, amt: string, payerText: string, splitText: string) =>
      `${desc} ${amt}, ${payerText}, ${splitText}. சேமிக்க ஆம் அல்லது வேண்டாம் என்று சொல்லுங்கள்.`,
    readback_personal: (itemsText: string, totalText: string) =>
      `தனிப்பட்ட செலவு: ${itemsText}. மொத்தம் ${totalText}. சேமிக்க ஆம் என்று சொல்லுங்கள்.`,
  },
  hi: {
    saved_expense: (desc: string, amt: string) => `${desc}, ${amt} सेव हो गया।`,
    saved_personal: (count: number) => `${count} पर्सनल खर्च सेव हो गया।`,
    discarded: () => 'रद्द किया गया। आप क्या बदलना चाहते हैं?',
    undone: (desc: string) => `${desc} वापस ले लिया गया।`,
    nothing_to_undo: () => 'वापस लेने के लिए कुछ नहीं है।',
    did_not_catch: () => 'समझ नहीं आया, कृपया दोबारा बोलें।',
    silence_prompt: () => 'कुछ सुनाई नहीं दिया। माइक दबाएं या नीचे टाइप करें।',
    unknown_name: (name: string) => `मैं ${name} को नहीं जानता। क्या इस ग्रुप में जोड़ें?`,
    only_you_in_group: () => 'इस ग्रुप में सिर्फ आप हैं। और कौन-कौन शामिल है?',
    payer_mismatch: (sum: string, total: string) =>
      `भुगतान का जोड़ ${sum} है लेकिन कुल ${total} है। कौन सा सही है?`,
    all_settled: () => 'सब हिसाब बराबर है!',
    settled_payment: (amt: string, from: string, to: string) =>
      `${from} ने ${to} को ${amt} दे दिए।`,
    group_created: (name: string, members: string) =>
      `${name} ग्रुप ${members} के साथ बन गया।`,
    member_added: (name: string, group: string) =>
      `${name} को ${group} में जोड़ा गया।`,
    member_removed: (name: string, group: string) =>
      `${name} को ${group} से हटाया गया।`,
    who_is_in_group: (group: string, members: string) =>
      `${group} में शामिल हैं: ${members}।`,
    switched_group: (group: string) => `${group} पर स्विच किया गया।`,
    confirm_prompt: () => 'सेव करने के लिए हाँ बोलें।',
    readback_expense: (desc: string, amt: string, payerText: string, splitText: string) =>
      `${desc} ${amt}, ${payerText}, ${splitText}। सेव करने के लिए हाँ या नहीं बोलें।`,
    readback_personal: (itemsText: string, totalText: string) =>
      `पर्सनल खर्च: ${itemsText}। कुल ${totalText}। सेव करने के लिए हाँ बोलें।`,
  },
} as const;

export function t<K extends keyof typeof I18N_CATALOG.en>(
  lang: Language,
  key: K,
): (typeof I18N_CATALOG.en)[K] {
  const locale = resolveLocale(lang);
  return I18N_CATALOG[locale][key] as (typeof I18N_CATALOG.en)[K];
}
