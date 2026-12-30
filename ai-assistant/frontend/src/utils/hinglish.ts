// Converts Devanagari Hindi speech-recognition output into natural Roman Hinglish

const WORD_REPLACEMENTS: Array<[RegExp, string]> = [
  [/व्हाट्सएप|वॉट्सएप/g, 'whatsapp'],
  [/यूट्यूब/g, 'youtube'],
  [/गूगल/g, 'google'],
  [/जार्विस/g, 'jarvis'],
  [/गुड\s*मॉर्निंग/g, 'good morning'],
  [/गुड\s*नाइट/g, 'good night'],
  [/मैसेज|मेसेज/g, 'message'],
  [/ओपन/g, 'open'],
  [/सर्च/g, 'search'],
  [/कॉल/g, 'call'],
  [/बैटरी/g, 'battery'],
  [/टाइम/g, 'time'],
  [/हॉटस्पॉट/g, 'hotspot'],
  [/वाई[\s-]*फाई|वाईफाई/g, 'wifi'],
  [/इंस्टाग्राम/g, 'instagram'],
  [/फेसबुक/g, 'facebook'],
  [/सिस्टर/g, 'sister'],
  [/ब्रदर/g, 'brother'],
  [/हैलो|हेलो/g, 'hello'],
  [/हाय/g, 'hi'],
  [/थैंक्स|थैंक\s*यू/g, 'thank you'],
  [/प्लीज/g, 'please'],
  [/ओके/g, 'ok'],
  [/बंद/g, 'band'],
  [/शटडाउन/g, 'shutdown'],
  [/वॉल्यूम/g, 'volume'],
  [/ब्राइटनेस/g, 'brightness'],
  [/बजाओ|चलाओ|लगाओ/g, 'play'],
  [/प्रियांशी/g, 'priyanshi'],
  [/रविंद्र|रवींद्र/g, 'ravindra'],
  [/हिमेश/g, 'himesh'],
  [/यादव/g, 'yadav'],
];

const VOWELS: Record<string, string> = {
  'अ': 'a', 'आ': 'aa', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo',
  'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au',
};

const MATRAS: Record<string, string> = {
  'ा': 'a', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo',
  'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au',
  'ं': 'n', 'ँ': 'n', 'ः': 'h', '्': '',
};

const CONSONANTS: Record<string, string> = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'ng',
  'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'ny',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
  'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm',
  'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh',
  'ष': 'sh', 'स': 's', 'ह': 'h',
  'क़': 'q', 'ख़': 'kh', 'ग़': 'gh', 'ज़': 'z', 'ड़': 'd', 'ढ़': 'dh', 'फ़': 'f',
  'क्ष': 'ksh', 'त्र': 'tr', 'ज्ञ': 'gy',
};

const DIGITS: Record<string, string> = {
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
  '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
};

function transliterateWord(word: string): string {
  if (!/[\u0900-\u097F]/.test(word)) return word;
  let out = '';
  const chars = Array.from(word);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = chars[i + 1] || '';
    if (DIGITS[ch]) { out += DIGITS[ch]; continue; }
    if (VOWELS[ch]) { out += VOWELS[ch]; continue; }
    if (MATRAS[ch] !== undefined) { out += MATRAS[ch]; continue; }
    // Check nukta combo
    const combo = next === '़' ? ch + next : ch;
    const cons = CONSONANTS[combo] || CONSONANTS[ch];
    if (cons) {
      if (next === '़') i++;
      const after = chars[i + 1] || '';
      out += cons;
      // Add inherent 'a' if next char is another consonant/vowel and not end of word or matra/halant
      if (after && MATRAS[after] === undefined && (CONSONANTS[after] || VOWELS[after])) {
        out += 'a';
      }
      continue;
    }
    if (ch === '।' || ch === '॥') { out += '.'; continue; }
    out += ch;
  }
  return out;
}

export function toHinglish(input: string): string {
  if (!input || !/[\u0900-\u097F]/.test(input)) return input;
  let s = input;
  for (const [re, rep] of WORD_REPLACEMENTS) {
    s = s.replace(re, rep);
  }
  return s
    .split(/(\s+)/)
    .map((part) => (/\s+/.test(part) ? part : transliterateWord(part)))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}
