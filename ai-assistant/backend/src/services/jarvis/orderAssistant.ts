import { getDb } from '../../database/db.js';
import { searchWeb } from '../../tools/webSearch.js';
import { generateWithFallback } from '../../providers/aiOrchestrator.js';

export type OrderPlatform = 'zomato' | 'swiggy' | 'blinkit';
export type PaymentPreference = 'cod' | 'online' | null;

export interface ParsedOrderIntent {
  platform: OrderPlatform;
  items: string;
  isCheckoutConfirm: boolean;
  paymentMethod: PaymentPreference;
}

const PLATFORM_META: Record<OrderPlatform, { label: string; homeUrl: string; searchUrl: (q: string) => string; checkoutUrl: string }> = {
  zomato: {
    label: 'Zomato',
    homeUrl: 'https://www.zomato.com',
    searchUrl: (q) => `https://www.zomato.com/search?q=${encodeURIComponent(q)}`,
    checkoutUrl: 'https://www.zomato.com/',
  },
  swiggy: {
    label: 'Swiggy',
    homeUrl: 'https://www.swiggy.com',
    searchUrl: (q) => `https://www.swiggy.com/search?query=${encodeURIComponent(q)}`,
    checkoutUrl: 'https://www.swiggy.com/checkout',
  },
  blinkit: {
    label: 'Blinkit',
    homeUrl: 'https://blinkit.com',
    searchUrl: (q) => `https://blinkit.com/s/?q=${encodeURIComponent(q)}`,
    checkoutUrl: 'https://blinkit.com/checkout',
  },
};

export function detectOrderPlatform(text: string): OrderPlatform | null {
  const raw = String(text || '');
  const lower = raw.toLowerCase();
  if (/\b(zomato|jomato)\b/i.test(lower) || /ज़ोमैटो|जोमैटो/.test(raw)) return 'zomato';
  if (/\b(swiggy|swigy|swigi)\b/i.test(lower) || /स्विगी/.test(raw)) return 'swiggy';
  if (/\b(blinkit|blancate|blanket|blink\s*it|blinket|blincit)\b/i.test(lower) || /ब्लिंकिट|ब्लैंकेट/.test(raw)) return 'blinkit';
  return null;
}

export function getRecentOrderPlatform(userId?: string): OrderPlatform | null {
  if (!userId) return null;
  try {
    const rows = getDb()
      .prepare("SELECT prompt, result FROM jarvis_agent_runs WHERE user_id = ? AND started_at >= datetime('now', '-20 minutes') ORDER BY started_at DESC LIMIT 4")
      .all(userId) as Array<{ prompt: string; result: string }>;
    for (const r of rows) {
      const p = detectOrderPlatform(r.prompt) || detectOrderPlatform(r.result);
      if (p) return p;
    }
  } catch { /* ignore */ }
  return null;
}

export function parseOrderCommand(prompt: string, userId?: string): ParsedOrderIntent | null {
  const raw = prompt.trim();
  const lower = raw.toLowerCase();

  let platform = detectOrderPlatform(raw);

  const isOrderIntent =
    /\b(order|mangwa|manga|mangao|buy|cart|price|check|khana|grocery|saman|checkout|confirm|cod|cash\s*on\s*delivery)\b/i.test(lower) ||
    /ऑर्डर|मंगवा|मंगा|प्राइस|दाम|चेक|सामान|खाना/.test(raw);

  // Inherit platform from recent order conversation (e.g. follow-up "ismein se chips aur cold drink order karni hai")
  if (!platform && isOrderIntent) {
    platform = getRecentOrderPlatform(userId);
  }
  if (!platform || !isOrderIntent) return null;

  let paymentMethod: PaymentPreference = null;
  if (/\b(cod|cash\s*on\s*delivery|cash\s*me)\b/i.test(lower)) paymentMethod = 'cod';
  else if (/\b(online|upi|gpay|phonepe|paytm|card)\b/i.test(lower)) paymentMethod = 'online';

  const isCheckoutConfirm =
    /\b(confirm\s*order|place\s*order|checkout|proceed\s*to\s*pay|pay\s*now)\b/i.test(lower) ||
    Boolean(paymentMethod) ||
    /ऑर्डर\s*(?:कन्फर्म|पक्का|प्लेस)/.test(raw);

  // Extract item phrase cleanly by stripping platform aliases and filler words
  const items = raw
    .replace(/\b(zomato|jomato|swiggy|swigy|swigi|blinkit|blancate|blanket|blink\s*it|blinket|blincit|jara|zara|jarvis|open|kholo|karo|kar|kr|karni|karna|dijiye|diya|se|par|pe|per|from|on|order|mangwa|manga|mangao|de|do|mujhe|mujhko|please|ek|kaam|check|price|prices|batao|bata|hai|h|hain|hamen|humein|aur|kuch|kuchh|ismein|isme|confirm|place|theek|thik|cod|cash|delivery|online|upi)\b/gi, ' ')
    .replace(/(?:ज़ोमैटो|जोमैटो|स्विगी|ब्लिंकिट|ब्लैंकेट|ज़ारा|जारा|जार्विस|से|पर|ओपन|खोलो|ऑर्डर|करना|करनी|है|हैं|कर|दे|दो|दीजिए|मंगवा|प्राइस|बताओ|मुझे|कुछ)/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { platform, items, isCheckoutConfirm, paymentMethod };
}

export function getOrderPlatformMeta(platform: OrderPlatform) {
  return PLATFORM_META[platform];
}

export async function runOrderAssistant(userId: string, intent: ParsedOrderIntent) {
  const meta = PLATFORM_META[intent.platform];

  if (!intent.items) {
    return {
      url: meta.homeUrl,
      label: meta.label,
      reply:
        `Maine **${meta.label}** open kar diya hai! 🛒\n\n` +
        `Batao aapko **${meta.label}** se **kya-kya order karna hai**, kitni quantity/size chahiye, aur payment kaise karoge (**COD** ya **Online UPI/Card**)? Main items & prices check karke dikha dunga!`,
    };
  }

  const targetUrl = intent.isCheckoutConfirm ? meta.checkoutUrl : meta.searchUrl(intent.items);
  const hits = await searchWeb(`${meta.label} ${intent.items} price India`, 4);
  const webSummary = hits.length
    ? hits.map((h, i) => `[${i + 1}] ${h.title} (${h.url}) — ${h.snippet}`).join('\n')
    : 'No live price snippets returned from web search.';

  const payLabel = intent.paymentMethod === 'cod' ? 'COD (Cash on Delivery)' : intent.paymentMethod === 'online' ? 'Online (UPI/Card)' : 'Not selected yet';

  const ai = await generateWithFallback(
    userId,
    [
      {
        role: 'system',
        content:
          `You are J.A.R.V.I.S. acting as the user's personal order co-pilot on ${meta.label}. Address the user warmly as "Boss" in natural Hinglish. ` +
          'NEVER say "mere paas access nahi hai" — you HAVE opened the live search/checkout page in their browser and can watch their screen (Screen Watch) to guide every step! ' +
          'ONLY report prices/listings actually present in the live web snippets below (never invent exact cart totals or delivery fees). ' +
          'In crisp, interactive Hinglish: ' +
          '1) Confirm the requested items and share any real price/product details found, ' +
          '2) Ask Boss specifically: **kaun sa brand/item** final karna hai, **kitni quantity** chahiye, aur **kis address** par mangwana hai (plus mention that Screen Watch se aap live screen dikha kar bhi confirm kar sakte ho), ' +
          '3) Ask payment preference before checkout: **COD (Cash on Delivery)** ya **Online (UPI/Card)**.',
      },
      {
        role: 'user',
        content: `Platform: ${meta.label}\nRequested items: ${intent.items}\nPayment preference: ${payLabel}\nLive search findings:\n${webSummary}`,
      },
    ],
    undefined,
    undefined,
    { onToken: () => {} }
  );

  return {
    url: targetUrl,
    label: `${meta.label}: ${intent.items}`,
    reply: `${ai.content}\n\n🔗 **[Open ${meta.label} for "${intent.items}" →](${targetUrl})**`,
  };
}
