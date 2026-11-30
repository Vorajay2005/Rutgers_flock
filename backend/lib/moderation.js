// Automated checks that run before anything is saved. Nothing passes straight to the public:
// every memory is saved as 'pending' and waits for a human. These checks only (a) reject clear
// violations early with a friendly message and (b) add flags so the reviewer knows what to look at.
//
// Text:   always local checks (contact details, a maintained profanity/slur matcher, threat phrases,
//         a project blocklist) + the OpenAI moderation endpoint when OPENAI_API_KEY is set.
// Images: the OpenAI moderation endpoint (image input) when the key is set; otherwise every photo is
//         flagged "not machine-checked" and left for the reviewer.
import fs from 'node:fs';
import { RegExpMatcher, englishDataset, englishRecommendedTransformers } from 'obscenity';

// Friendly messages. They name the guideline and never repeat the offending text.
export const GUIDELINES = {
  personal_info: 'Please remove phone numbers, email addresses and other contact details. (Guideline: no personal information about anyone.)',
  abusive: 'Your memory includes language our community guidelines don’t allow (hate speech, slurs or abusive language). Please reword it.',
  harassment: 'Your memory looks like it targets or insults someone. (Guideline: no harassment or bullying.) Please reword it.',
  threat: 'Your memory includes words that read as a threat or violence. (Guideline: no threats or violence.) Please reword it.',
  sexual: 'This can’t be shared here. (Guideline: no sexual content or nudity.)',
  minors: 'This can’t be shared here. (Guideline: nothing sexual involving minors, and no content about minors without a clear public context.)',
  graphic: 'This can’t be shared here. (Guideline: no graphic or disturbing content.)',
  self_harm: 'This can’t be shared here. (Guideline: no graphic or disturbing content.) If you’re struggling, please reach out to someone you trust or call or text 988 in the U.S.',
  illegal: 'This can’t be shared here. (Guideline: nothing illegal.)',
  spam: 'This looks like advertising or spam. (Guideline: no spam or advertising.)',
};

const matcher = new RegExpMatcher({ ...englishDataset.build(), ...englishRecommendedTransformers });
const EMAIL = /[A-Z0-9._%+-]+\s*(@|\(at\)|\[at\])\s*[A-Z0-9.-]+\s*(\.|\(dot\)|\[dot\])\s*[A-Z]{2,}/i;
// Phone numbers: 10+ digits written phone-style (separators allowed), or 7-digit local numbers like 555-1234.
const PHONE = [/(?<!\d)(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/, /(?<![\d.-])\d{3}[.-]\d{4}(?![\d.-])/];
const THREAT = [
  /\b(i(?:'m| am)? ?(?:going to|gonna|will|'ll)|we(?:'re| are)? ?(?:going to|gonna|will))\s+(?:kill|shoot|stab|murder|hurt|beat up|bomb)\b/i,
  /\b(?:kill|shoot|stab|murder)\s+(?:you|u|him|her|them|everyone|everybody|all of you)\b/i,
  /\b(?:shoot up|bomb threat|blow up the)\b/i,
];
const BORDERLINE = [
  [/https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|io|co|shop|biz)\b/i, 'contains a link (check for advertising/spam)'],
  [/\b\d{1,5}\s+[A-Za-z]+(?:\s[A-Za-z]+)?\s+(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|court|ct|place|pl|boulevard|blvd)\b/i, 'contains a street address (check it is a public place, not a home)'],
  [/\b(?:kill|killed|die|died|dead|death|blood|hate|drunk|naked|nude|gun|weapon|fight)\b/i, 'contains a sensitive word (check context)'],
  [/\b(?:my|his|her|their)\s+(?:kid|son|daughter|child|children|baby)\b|\b\d{1,2}[- ]?(?:year|yr)s?[- ]?old\b/i, 'may mention a minor (check public context)'],
  [/\b(?:buy|sale|discount|promo|follow me|subscribe|dm me|whatsapp|crypto)\b/i, 'may be advertising'],
];

// Project blocklist: one term per line in backend/moderation/blocklist.txt (# starts a comment).
function loadBlocklist(file) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').map(l => l.replace(/#.*/, '').trim().toLowerCase()).filter(Boolean)
      .map(t => new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'));
  } catch { return []; }
}

// OPENAI_MODERATION_URL only exists so tests can point at a deliberately slow fake service.
const OPENAI_URL = process.env.OPENAI_MODERATION_URL || 'https://api.openai.com/v1/moderations';
const OPENAI_MODEL = 'omni-moderation-latest';
const BORDER_SCORE = 0.25; // a category this likely (but not flagged) sends the item to review with a flag
function categoryToGuideline(cat) {
  if (cat.startsWith('sexual/minors')) return 'minors';
  if (cat.startsWith('sexual')) return 'sexual';
  if (cat.startsWith('hate')) return 'abusive';
  if (cat.startsWith('harassment/threatening') || cat.startsWith('violence')) return cat === 'violence/graphic' ? 'graphic' : 'threat';
  if (cat.startsWith('harassment')) return 'harassment';
  if (cat.startsWith('self-harm')) return 'self_harm';
  if (cat.startsWith('illicit')) return 'illegal';
  return 'abusive';
}
// Every call has a hard timeout. If OpenAI is slow or down, the check counts as "unavailable": the post is
// still saved, but held as pending for a person (never published, never failed). Worst case for a post with
// 3 photos is about 8 s + 3 x 15 s, well inside the function's time limit.
async function openaiModerate(input, apiKey, timeoutMs = 8000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(OPENAI_URL, { method: 'POST', signal: ctl.signal,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: OPENAI_MODEL, input }) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const res = (await r.json()).results?.[0];
    if (!res) throw new Error('empty result');
    const flaggedCats = Object.entries(res.categories || {}).filter(([, v]) => v).map(([k]) => k);
    const border = Object.entries(res.category_scores || {}).filter(([k, v]) => v >= BORDER_SCORE && !flaggedCats.includes(k)).map(([k]) => k);
    return { flagged: res.flagged, flaggedCats, border };
  } finally { clearTimeout(t); }
}

export function createModerator({ blocklistFile, apiKey = process.env.OPENAI_API_KEY } = {}) {
  const blocklist = loadBlocklist(blocklistFile);
  return {
    textService: apiKey ? 'OpenAI moderation + local checks' : 'local checks only (no OPENAI_API_KEY)',
    imageService: apiKey ? 'OpenAI moderation (image input)' : 'none (no OPENAI_API_KEY): every photo is flagged for manual review',

    // Returns { reject: guidelineKey } or { flags: [...], aiChecked: bool }.
    // aiChecked is true only when the OpenAI check actually ran and answered.
    async checkText(text) {
      const t = String(text || '');
      if (EMAIL.test(t) || PHONE.some(re => re.test(t))) return { reject: 'personal_info' };
      if (matcher.hasMatch(t) || blocklist.some(re => re.test(t))) return { reject: 'abusive' };
      if (THREAT.some(re => re.test(t))) return { reject: 'threat' };
      const flags = BORDERLINE.filter(([re]) => re.test(t)).map(([, why]) => `text ${why}`);
      let aiChecked = false;
      if (apiKey) {
        try {
          const r = await openaiModerate(t, apiKey);
          if (r.flagged) return { reject: categoryToGuideline(r.flaggedCats[0] || '') };
          if (r.border.length) flags.push(`text borderline (${r.border.join(', ')})`);
          aiChecked = true;
        } catch {
          flags.push('automatic text check unavailable (local checks only)');
        }
      }
      return { flags, aiChecked };
    },

    // buf: an already re-encoded WebP. Returns { reject: guidelineKey } or { flags: [...] }.
    async checkImage(buf) {
      if (!apiKey) return { flags: ['photo not machine-checked (no moderation service configured)'], aiChecked: false };
      try {
        const r = await openaiModerate([{ type: 'image_url', image_url: { url: `data:image/webp;base64,${buf.toString('base64')}` } }], apiKey, 15000);
        const bad = r.flaggedCats.filter(c => /^(sexual|violence|hate|self-harm|harassment)/.test(c));
        if (bad.length) return { reject: categoryToGuideline(bad[0]) };
        return { flags: r.border.length ? [`photo borderline (${r.border.join(', ')})`] : [], aiChecked: true };
      } catch {
        // Service down: keep the photo, but never publish it without a human look.
        return { flags: ['photo not machine-checked (moderation service unavailable)'], aiChecked: false };
      }
    },
  };
}
