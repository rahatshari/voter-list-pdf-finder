/**
 * Bangladesh Election Commission (EC) Voter List PDF Bangla Text Decoder
 *
 * EC Voter List PDFs use a visual-order hybrid Unicode/Latin-Extended encoding
 * (typically embedded as the "Bangla" / Nikosh-style subset font) where:
 *  - Pre-base vowel signs (ি U+09BF, ে U+09C7, Ï U+00CF, Ð U+00D0) precede their base consonant.
 *  - Reph (Î U+00CE) follows the consonant cluster it belongs before.
 *  - Conjuncts and u-kar ligatures are mapped to Latin-Extended codepoints.
 *
 * This module converts raw PDF.js extracted text into clean, standard Unicode Bangla
 * and provides digit normalization (Bengali <-> English) for search.
 */

const EC_GLYPH_MAP = {
  '\u008C': 'ন্ট',
  '\u008E': 'ফ্ফ',
  '\u008F': 'ব্ব',
  '\u0098': 'হে',
  '\u00CB': '্য',
  '\u00D1': 'ক্ক',
  '\u00D2': 'ক্ট',
  '\u00D3': 'ক্ত',
  '\u00D4': 'ক্স',
  '\u00D5': 'ক্ম',
  '\u00D6': 'ক্র',
  '\u00D7': 'ক্ত',
  '\u00D8': 'ক্ল',
  '\u00D9': 'ক্ষ',
  '\u00DA': 'ক্ষ্ম',
  '\u00DB': 'ক্ষ্ণ',
  '\u00DC': 'গ্ধ',
  '\u00DD': 'গ্ন',
  '\u00DE': 'গ্ম',
  '\u00DF': 'গ্ল',
  '\u00E0': 'ঘ্ন',
  '\u00E1': 'ঙ্ক',
  '\u00E2': 'ঙ্গ',
  '\u00E3': 'ঙ্ক্ষ',
  '\u00E4': 'ঙ্খ',
  '\u00E5': 'গ্র',
  '\u00E6': 'ঘ্র',
  '\u00E7': 'ঙ্ক',
  '\u00E8': 'ঙ্খ',
  '\u00E9': 'ঙ্গ',
  '\u00EA': 'ঙ্গ',
  '\u00EB': 'ঙ্ঘ',
  '\u00EC': 'ঙ্ম',
  '\u00ED': 'চ্চ',
  '\u00EE': 'চ্চ',
  '\u00EF': 'চ্ছ',
  '\u00F0': 'চ্ছ্ব',
  '\u00F1': 'চঞ',
  '\u00F2': 'জ্জ',
  '\u00F3': 'জ্জ্ব',
  '\u00F4': 'জ্ঝ',
  '\u00F5': 'জ্জ',
  '\u00F6': 'জ্ঞ',
  '\u00F7': 'জ্ব',
  '\u00F8': 'জ্র',
  '\u00F9': 'ঞ্চ',
  '\u00FA': 'জ্জ',
  '\u00FB': 'ঞ্চ',
  '\u00FC': 'ঞ্ছ',
  '\u00FD': 'ঞ্জ',
  '\u00FE': 'ঞ্ঝ',
  '\u00FF': 'ট্ট',
  '\u0100': 'ট্ট',
  '\u0101': 'ট্ব',
  '\u0102': 'ট্ম',
  '\u0103': 'ড্র',
  '\u0104': 'ড্ড',
  '\u0105': 'ণ্ট',
  '\u0106': 'ণ্ঠ',
  '\u0107': 'ণ্ড',
  '\u0108': 'ণ্ঢ',
  '\u0109': 'ণ্ণ',
  '\u010A': 'ণ্ব',
  '\u010B': 'ণ্ম',
  '\u010C': 'ত্ত',
  '\u010D': 'ত্ত্ব',
  '\u010E': 'ত্থ',
  '\u010F': 'ত্ন',
  '\u0110': 'ত্ব',
  '\u0111': 'ত্ম',
  '\u0112': 'ত্র',
  '\u0113': 'ত্ত',
  '\u0114': 'ত্র',
  '\u0115': 'থ্ব',
  '\u0116': 'দ্গ',
  '\u0117': 'দ্দ',
  '\u0118': 'দ্ধ',
  '\u0119': 'দ্র',
  '\u011A': 'দ্ঘ',
  '\u011B': 'দ্ব',
  '\u011C': 'দ্ম',
  '\u011D': 'ধ্ন',
  '\u011E': 'ধ্ব',
  '\u011F': 'ধ্ম',
  '\u0120': 'ধ্র',
  '\u0121': 'ন্ট',
  '\u0122': 'ন্ত',
  '\u0123': 'ন্থ',
  '\u0124': 'ন্দ',
  '\u0125': 'ন্ম',
  '\u0126': 'ন্ধ',
  '\u0127': 'ন্দ্র',
  '\u0128': 'ন্ন',
  '\u0129': 'ন্স',
  '\u012A': 'ন্ত্ব',
  '\u012B': 'ন্ত্র',
  '\u012C': 'ন্দ্ব',
  '\u012D': 'ন্ধ্র',
  '\u012E': 'ন্ব',
  '\u012F': 'ন্য',
  '\u0130': 'ন্ত',
  '\u0131': 'প্ট',
  '\u0132': 'প্ত',
  '\u0133': 'প্ন',
  '\u0134': 'প্র',
  '\u0135': 'প্প',
  '\u0136': 'প্ল',
  '\u0137': 'প্স',
  '\u0138': 'ফ্র',
  '\u0139': 'ফ্ল',
  '\u013A': 'ব্দ',
  '\u013B': 'ব্ধ',
  '\u013C': 'ব্ব',
  '\u013D': 'ব্র',
  '\u013E': 'ব্ল',
  '\u013F': 'ব্জ',
  '\u0140': 'ভ্র',
  '\u0141': 'ম্ন',
  '\u0142': 'ম্প',
  '\u0143': 'ম্ফ',
  '\u0144': 'ম্ব',
  '\u0145': 'ম্ভ',
  '\u0146': 'ম্ভ্র',
  '\u0147': 'ম্ম',
  '\u0148': 'ম্র',
  '\u0149': 'ম্ল',
  '\u014A': 'ল্ক',
  '\u014B': 'ল্ট',
  '\u014C': 'ল্ল',
  '\u014D': 'ল্গ',
  '\u014E': 'ল্ড',
  '\u014F': 'ল্প',
  '\u0150': 'ল্ব',
  '\u0151': 'ল্ম',
  '\u0152': 'ল্ফ',
  '\u0153': 'শ্চ',
  '\u0154': 'শ্ছ',
  '\u0155': 'শ্ন',
  '\u0156': 'শ্ব',
  '\u0157': 'শ্ম',
  '\u0158': 'শ্র',
  '\u0159': 'শ্ল',
  '\u015A': 'শ্ন',
  '\u015B': 'শ্ব',
  '\u015C': 'ষ্ক',
  '\u015D': 'ষ্ট',
  '\u015E': 'স্ট',
  '\u015F': 'ষ্ঠ',
  '\u0160': 'ষ্ণ',
  '\u0161': 'ষ্প',
  '\u0162': 'স্ট্র',
  '\u0163': 'ষ্ফ',
  '\u0164': 'ষ্ম',
  '\u0165': 'স্ক',
  '\u0166': 'স্খ',
  '\u0167': 'স্ট',
  '\u0168': 'স্ত',
  '\u0169': 'স্ত',
  '\u016A': 'স্কু',
  '\u016B': 'স্ন',
  '\u016C': 'স্প',
  '\u016D': 'স্ফ',
  '\u016E': 'স্ব',
  '\u016F': 'স্ম',
  '\u0170': 'স্র',
  '\u0171': 'স্ত্র',
  '\u0172': 'স্ল',
  '\u0173': 'হ্ণ',
  '\u0174': 'হ্ন',
  '\u0175': 'হ্ম',
  '\u0176': 'হ্ল',
  '\u0177': 'হ্ব',
  '\u0178': 'হ্র',
  '\u0179': 'ঙ্ক্ষ',
  '\u017A': 'ক্ষ্ম',
  '\u017B': 'ম্প্র',
  '\u017C': 'ম্ভ্র',
  '\u017D': 'গু',
  '\u017E': 'শু',
  '\u017F': 'নু',
  '\u0180': 'সু',
  '\u0181': 'রু',
  '\u0182': 'রূ',
  '\u0183': 'দু',
  '\u0184': 'শু',
  '\u0185': 'হৃ',
  '\u0186': 'হু',
  '\u0187': 'কু',
  '\u0188': 'তু',
  '\u0189': 'ন্তু',
  '\u018A': 'স্তু',
  '\u018B': 'ভু',
  '\u018C': 'মু',
  '\u018D': 'গু',
  '\u018E': 'স্ত',
  '\u01A3': 'কু',
  '\u25CC': ''
};

// Pre-base vowel sign markers used in EC PDFs
const PRE_VOWEL_CHARS = new Set(['\u09BF', '\u09C7', '\u09C8', '\u00CF', '\u00D0']);
const PRE_VOWEL_TO_UNICODE = {
  '\u09BF': '\u09BF', // ি
  '\u09C7': '\u09C7', // ে
  '\u09C8': '\u09C8', // ৈ
  '\u00CF': '\u09C7', // Ï -> ে
  '\u00D0': '\u09C8'  // Ð -> ৈ
};

const BN_CONSONANT_RE = /^[\u0995-\u09B9\u09DC-\u09DF]/;
const BN_POST_ATTACH_RE = /^[\u09CD\u09BC]/;

/**
 * Detect whether a string uses the EC visual-order Bangla encoding.
 */
export function isEcEncodedBangla(str) {
  if (!str) return false;
  // Contains EC marker codepoints (Ï, Ð, Î, Ë, or mapped conjuncts) or pre-base ি/ে before a consonant
  if (/[\u008C-\u0098\u00CB-\u01A3]/.test(str)) return true;
  if (/(?:^|[\s:.,(\/\-\u09BE-\u09CC])[\u09BF\u09C7\u09C8][\u0995-\u09B9\u09DC-\u09DF]/.test(str)) return true;
  return false;
}

/**
 * Decode a single EC-encoded Bangla string into standard Unicode Bangla.
 */
export function decodeEcBangla(raw, forceDecode = false) {
  if (!raw) return '';
  if (!forceDecode && !isEcEncodedBangla(raw)) {
    return raw.replace(/\u25CC/g, '');
  }

  // Step 1: Strip dotted circle artifacts
  let s = raw.replace(/\u25CC/g, '');

  // Step 2: Tokenize into units so pre-base vowels and reph move cleanly over conjuncts
  const tokens = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (PRE_VOWEL_CHARS.has(ch)) {
      tokens.push({ type: 'pre_vowel', val: PRE_VOWEL_TO_UNICODE[ch] });
      i++;
    } else if (ch === '\u00CE') {
      tokens.push({ type: 'reph', val: 'র্' });
      i++;
    } else if (ch === '\u00CB') {
      tokens.push({ type: 'yaphala', val: '্য' });
      i++;
    } else if (EC_GLYPH_MAP[ch] !== undefined) {
      tokens.push({ type: 'base', val: EC_GLYPH_MAP[ch] });
      i++;
    } else if (BN_CONSONANT_RE.test(ch)) {
      // Collect full consonant cluster (C + hasanta + C ...)
      let cluster = ch;
      i++;
      while (i < s.length && s[i] === '\u09CD' && i + 1 < s.length && BN_CONSONANT_RE.test(s[i + 1])) {
        cluster += s[i] + s[i + 1];
        i += 2;
      }
      tokens.push({ type: 'base', val: cluster });
    } else if (ch === '\u09BE' || ch === '\u09D7') {
      // া or ৗ (used to form ো and ৌ with preceding ে)
      tokens.push({ type: 'post_vowel_part', val: ch });
      i++;
    } else if (ch === '\u09CD' && i + 1 < s.length && s[i + 1] === '\u09AF') {
      tokens.push({ type: 'yaphala', val: '্য' });
      i += 2;
    } else if (/[\u09C0-\u09C4\u0981-\u0983]/.test(ch)) {
      tokens.push({ type: 'sign', val: ch });
      i++;
    } else {
      tokens.push({ type: 'other', val: ch });
      i++;
    }
  }

  // Step 3: Reorder pre-base vowels (ি, ে, ৈ) to AFTER the following base (+ optional yaphala/reph)
  // Also combine ে + base + া -> base + ো, and ে + base + ৗ -> base + ৌ
  const out = [];
  let idx = 0;
  while (idx < tokens.length) {
    const t = tokens[idx];
    if (t.type === 'pre_vowel' && idx + 1 < tokens.length && tokens[idx + 1].type === 'base') {
      const vowel = t.val;
      const base = tokens[idx + 1];
      let next = idx + 2;

      // Attach trailing yaphala (্য) to the base before placing the vowel
      let cluster = base.val;
      let hasReph = false;
      while (next < tokens.length && (tokens[next].type === 'yaphala' || tokens[next].type === 'reph')) {
        if (tokens[next].type === 'yaphala') {
          cluster += tokens[next].val;
        } else if (tokens[next].type === 'reph') {
          hasReph = true;
        }
        next++;
      }

      // Check for ে + া => ো or ে + ৗ => ৌ
      let finalVowel = vowel;
      if (vowel === '\u09C7' && next < tokens.length && tokens[next].type === 'post_vowel_part') {
        if (tokens[next].val === '\u09BE') {
          finalVowel = '\u09CB'; // ো
          next++;
        } else if (tokens[next].val === '\u09D7') {
          finalVowel = '\u09CC'; // ৌ
          next++;
        }
      }

      if (hasReph) {
        out.push({ type: 'text', val: 'র্' + cluster + finalVowel });
      } else {
        out.push({ type: 'text', val: cluster + finalVowel });
      }
      idx = next;
    } else if (t.type === 'reph') {
      // Reph belongs BEFORE the immediately preceding base/text token
      if (out.length > 0) {
        const prev = out[out.length - 1];
        prev.val = 'র্' + prev.val;
      } else {
        out.push({ type: 'text', val: 'র্' });
      }
      idx++;
    } else if (t.type === 'yaphala') {
      if (out.length > 0) {
        out[out.length - 1].val += '্য';
      } else {
        out.push({ type: 'text', val: '্য' });
      }
      idx++;
    } else {
      out.push({ type: 'text', val: t.val });
      idx++;
    }
  }

  let result = out.map(x => x.val).join('');

  // Minor cleanup for edge cases like র্ + vowel sign placement (e.g. সূযÎবান -> সূর্যবান, গৃিহনী)
  result = result
    .replace(/([ক-হড়ঢ়য়])\u0981/g, '$1ঁ')
    .replace(/খঁান/g, 'খাঁন')
    .replace(/খঁা/g, 'খাঁ')
    .replace(/চঁান/g, 'চাঁন')
    .replace(/\s{2,}/g, ' ');

  return result;
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
const EN_DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

export function toEnglishDigits(str) {
  if (!str) return '';
  return String(str).replace(/[০-৯]/g, d => EN_DIGITS[BN_DIGITS.indexOf(d)]);
}

export function toBengaliDigits(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[0-9]/g, d => BN_DIGITS[Number(d)]);
}

export function normalizeForSearch(str) {
  if (!str) return '';
  return toEnglishDigits(String(str))
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
