import express from 'express';
import { GoogleGenerativeAI } from '@google/generative-ai';
import Product from '../models/Product.js';
import Coupon from '../models/Coupon.js';

const router = express.Router();

let contextCache = { products: [], coupons: [], fetchedAt: 0 };
const CONTEXT_TTL_MS = 120 * 1000;

const responseCache = new Map();
const RESPONSE_TTL_MS = 180 * 1000;

async function getLiveCatalogAndCoupons() {
  const now = Date.now();
  if (contextCache.products.length > 0 && now - contextCache.fetchedAt < CONTEXT_TTL_MS) {
    return contextCache;
  }

  const [products, coupons] = await Promise.all([
    Product.find({})
      .select(
        'name category storeId storeName unit regularPrice discountedPrice discount stockQuantity availability image averageRating reviewCount'
      )
      .limit(60)
      .lean(),
    Coupon.find({
      isActive: true,
      isPublic: true,
      expiresAt: { $gt: new Date() },
      $or: [{ usageLimit: 0 }, { $expr: { $lt: ['$usedCount', '$usageLimit'] } }],
    })
      .select('code title discountType discountValue minOrderAmount')
      .limit(6)
      .lean(),
  ]);

  contextCache = { products, coupons, fetchedAt: now };
  return contextCache;
}

const PURE_GREETING_REGEX =
  /^(hi|hello|hey|hii+|helo+|assalamu\s*alaikum|salam|good\s*(morning|afternoon|evening)|how\s+are\s+you|kemon\s+acho|kemon\s+asen|what'?s\s+up|yo|sup|হ্যালো|হাই|সালাম|আসসালামু\s*আলাইকুম|কেমন\s*আছো|কেমন\s*আছেন)[!?.। ]*$/i;

const THANKS_REGEX =
  /^(thanks|thank\s+you|thx|dhonnobad|shukriya|ok|okay|cool|great|nice|ধন্যবাদ|ঠিক\s*আছে|ওকে)[!?.। ]*$/i;

const BANGLISH_HINT_REGEX =
  /\b(ache|ase|koto|korbo|chai|lagbe|bazar|sobji|dam|taka|dao|din|khabar|nasta|ranna|kemon|bolo|bolun|dekhao|kinte|mangsho|mach|chal|dal|dudh|dim|tel|cha|modhu|saptahik|offer|kon|kisu|kichu|nai|hoy)\b/i;

function detectLanguageStyle(text = '') {
  if (/[\u0980-\u09FF]/.test(text)) return 'bn';
  if (BANGLISH_HINT_REGEX.test(text)) return 'banglish';
  return 'en';
}

const BILINGUAL_SYNONYMS = {
  চাল: ['rice', 'basmati', 'grain'],
  chal: ['rice', 'basmati', 'grain'],
  ডাল: ['dal', 'lentil', 'masoor'],
  dal: ['dal', 'lentil', 'masoor'],
  দুধ: ['milk', 'dairy'],
  dudh: ['milk', 'dairy'],
  ডিম: ['egg', 'eggs'],
  dim: ['egg', 'eggs'],
  মাংস: ['beef', 'chicken', 'meat'],
  গরু: ['beef', 'meat'],
  mangsho: ['beef', 'chicken', 'meat'],
  মাছ: ['fish', 'seafood', 'hilsa', 'rohu'],
  mach: ['fish', 'seafood'],
  তেল: ['oil', 'olive', 'mustard'],
  tel: ['oil', 'olive', 'mustard'],
  চা: ['tea', 'green tea'],
  cha: ['tea', 'green tea'],
  মধু: ['honey'],
  modhu: ['honey'],
  সবজি: ['produce', 'spinach', 'tomato', 'potato', 'vegetable', 'fresh'],
  sobji: ['produce', 'spinach', 'tomato', 'potato', 'vegetable', 'fresh'],
  ফল: ['fruit', 'mango', 'banana', 'apple', 'produce'],
  fol: ['fruit', 'mango', 'banana', 'apple', 'produce'],
  নাস্তা: ['milk', 'egg', 'bread', 'tea', 'honey', 'dairy'],
  nasta: ['milk', 'egg', 'bread', 'tea', 'honey', 'dairy'],
  breakfast: ['milk', 'egg', 'bread', 'tea', 'honey', 'dairy'],
  বিরিয়ানি: ['rice', 'beef', 'oil', 'spices'],
  biryani: ['rice', 'beef', 'oil', 'spices'],
  মসলা: ['spice', 'spices', 'turmeric', 'chili'],
  mosla: ['spice', 'spices'],
  অফার: ['discount', 'offer'],
  offer: ['discount', 'offer'],
};

function expandSearchTokens(text) {
  const tokens = new Set(
    String(text || '')
      .toLowerCase()
      .split(/[\s,?.!।/\\-]+/)
      .filter((w) => w.length >= 2)
  );

  for (const token of [...tokens]) {
    const mapped = BILINGUAL_SYNONYMS[token];
    if (mapped) {
      mapped.forEach((syn) => tokens.add(syn));
    }
  }
  return [...tokens];
}

function effectivePrice(p) {
  const reg = Number(p.regularPrice || 0);
  const disc = Number(p.discountedPrice || 0);
  return disc > 0 && disc < reg ? disc : reg;
}

function formatRecommended(items) {
  return items.map((p) => ({
    ...p,
    price: effectivePrice(p),
  }));
}

function matchProductsForQuery(queryText, products, limit = 4) {
  const tokens = expandSearchTokens(queryText);
  const inStock = products.filter((p) => Number(p.stockQuantity || 0) > 0);
  const outOfStock = products.filter((p) => Number(p.stockQuantity || 0) <= 0);

  const scoreProduct = (p) => {
    const hay = `${p.name} ${p.category} ${p.storeName} ${p.unit}`.toLowerCase();
    let score = 0;
    for (const t of tokens) {
      if (hay.includes(t)) {
        score += p.name.toLowerCase().includes(t) ? 3 : 1;
      }
    }
    if ((tokens.includes('discount') || tokens.includes('offer')) && Number(p.discount || 0) > 0) {
      score += 2;
    }
    return score;
  };

  // Detect if user specifically asked about an Out-of-Stock item so we suggest same-category alternatives
  const outMatches = outOfStock
    .map((p) => ({ product: p, score: scoreProduct(p) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  const scoredInStock = inStock
    .map((p) => ({ product: p, score: scoreProduct(p) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.product);

  let alternatives = [];
  if (outMatches.length > 0 && scoredInStock.length < limit) {
    const altCategories = new Set(outMatches.map((m) => m.product.category));
    alternatives = inStock.filter(
      (p) =>
        altCategories.has(p.category) &&
        !scoredInStock.some((s) => String(s._id) === String(p._id))
    );
  }

  const combined = [...scoredInStock, ...alternatives];
  if (combined.length > 0) {
    return {
      picks: formatRecommended(combined.slice(0, limit)),
      outOfStockNames: outMatches.map((m) => m.product.name),
    };
  }

  const discounted = inStock.filter((p) => effectivePrice(p) < Number(p.regularPrice || 0));
  const fallbackList = (discounted.length > 0 ? discounted : inStock).slice(0, limit);
  return {
    picks: formatRecommended(fallbackList),
    outOfStockNames: [],
  };
}

function buildContextualFollowUps({ prompt, reply = '', picks = [], coupons = [], lang = 'en' }) {
  const q = `${prompt} ${reply}`.toLowerCase();
  const hasCoupon = coupons.length > 0;

  if (lang === 'bn') {
    if (q.includes('ইউনিট') || q.includes('kg') || q.includes('unit')) {
      return [
        '১ কেজি বা ৫০০ গ্রাম প্যাকের পণ্য দেখাও',
        '৳১,০০০ বাজেটে সাপ্তাহিক বাজারের লিস্ট দাও',
        hasCoupon ? 'চলমান প্রোমো কুপন কোড কী আছে?' : 'ডিসকাউন্ট অফারের পণ্যগুলো দেখাও',
      ];
    }
    if (q.includes('বিরিয়ানি') || q.includes('রান্না') || q.includes('নাস্তা') || q.includes('meal')) {
      return [
        'সাপ্তাহিক গ্রোসারি লিস্ট বানিয়ে দাও',
        hasCoupon ? 'অর্ডার করার জন্য কোন কুপন কোড আছে?' : 'আজকের ডিসকাউন্ট পণ্য দেখাও',
        'কোনো পণ্য স্টকে না থাকলে বিকল্প দেখাও',
      ];
    }
    if (picks.length > 0) {
      return [
        `${picks[0].category}-এর আরও পণ্য দেখাও`,
        '৳১,২০০+ অর্ডারে ফ্রি ডেলিভারি কীভাবে পাব?',
        'গ্রোসারি ইউনিট (kg, g, L, pcs) বুঝিয়ে দাও',
      ];
    }
    return [
      'আজকের স্পেশাল ডিসকাউন্ট পণ্য দেখাও',
      'সাপ্তাহিক বাজারের একটি লিস্ট দাও',
      'গ্রোসারি ইউনিট ও পরিমাণ বুঝিয়ে দাও',
    ];
  }

  if (lang === 'banglish') {
    if (q.includes('unit') || q.includes('kg') || q.includes('gram')) {
      return [
        '1 kg pack a kon kon product ase?',
        '1000 takar moddhe bazar list dao',
        hasCoupon ? 'Ekhon kono promo coupon code ase?' : 'Discount offer er product dekhao',
      ];
    }
    if (q.includes('biryani') || q.includes('ranna') || q.includes('nasta') || q.includes('list')) {
      return [
        'Saptahik bazarer ekta list dao',
        hasCoupon ? 'Checkout a deyar moto coupon ase?' : 'Ajker best discount items dekhao',
        'Nasta ba breakfast er fresh items dekhao',
      ];
    }
    return [
      'Ajke kon kon product a discount ase?',
      '1000 takar moddhe weekly list dao',
      'Grocery unit (kg, g, L, pcs) bujhaye dao',
    ];
  }

  // English smart contextual follow-ups
  if (q.includes('unit') || q.includes('weight') || q.includes('kg') || q.includes('litre')) {
    return [
      'Show 1 kg pantry staples in stock',
      'Suggest a weekly grocery list under ৳1,200',
      hasCoupon ? 'Are there any active promo coupons?' : 'Which items have active discounts?',
    ];
  }
  if (q.includes('biryani') || q.includes('recipe') || q.includes('breakfast') || q.includes('meal')) {
    return [
      'Suggest a balanced weekly shopping list',
      hasCoupon ? 'Show active coupon codes for checkout' : 'Show today’s discounted fresh deals',
      'Recommend healthy snacks & beverages in stock',
    ];
  }
  if (q.includes('coupon') || q.includes('promo') || q.includes('discount') || q.includes('budget')) {
    return [
      'How do I unlock free home delivery?',
      'Suggest essentials for quick breakfast',
      'Build a 7-day family grocery list',
    ];
  }
  if (picks.length > 0) {
    return [
      `More fresh items in ${picks[0].category}`,
      'Suggest alternatives if an item is out of stock',
      'Explain common grocery units & weights',
    ];
  }
  return [
    'Suggest a weekly grocery list',
    'Ingredients for chicken biryani',
    'Explain grocery units & weights',
  ];
}

function buildSmartCatalogFallback(message, { products, coupons }, lang) {
  const q = message.toLowerCase();
  const inStock = products.filter((p) => Number(p.stockQuantity || 0) > 0);
  const { picks, outOfStockNames } = matchProductsForQuery(message, products, 4);

  // Coupon / Promo queries
  if (q.includes('coupon') || q.includes('promo') || q.includes('কুপন') || q.includes('ডিসকাউন্ট')) {
    const couponLines =
      coupons.length > 0
        ? coupons
            .map((c) => {
              const disc =
                c.discountType === 'percent' ? `${c.discountValue}% OFF` : `৳${c.discountValue} OFF`;
              const min = c.minOrderAmount > 0 ? ` (Min ৳${c.minOrderAmount})` : '';
              return `• ${c.code}: ${disc}${min} — ${c.title}`;
            })
            .join('\n')
        : 'No public promo coupons are active right now, but many store items already carry direct product discounts!';

    const reply =
      lang === 'bn'
        ? `বর্তমানে সক্রিয় প্রোমো অফার ও ডিসকাউন্ট:\n${couponLines}\n\nএছাড়া ৳১,২০০+ অর্ডারে সম্পূর্ণ ফ্রি হোম ডেলিভারি পাবেন!`
        : lang === 'banglish'
        ? `Ekhon active promo coupon gulo holo:\n${couponLines}\n\nChharao ৳1,200+ order a FREE home delivery paben!`
        : `Active GreenBasket promo coupons:\n${couponLines}\n\nPlus, orders of ৳1,200 or more automatically unlock FREE home delivery!`;

    return {
      reply,
      recommendedProducts: picks,
      followUpSuggestions: buildContextualFollowUps({ prompt: message, reply, picks, coupons, lang }),
    };
  }

  // Unit & Weight explanations
  if (
    q.includes('unit') ||
    q.includes('weight') ||
    q.includes('kg') ||
    q.includes('litre') ||
    q.includes('ইউনিট') ||
    q.includes('পরিমাণ')
  ) {
    const reply =
      lang === 'bn'
        ? 'GreenBasket-এ পণ্যের সাধারণ ইউনিট:\n• kg ও g: চাল, ডাল, সবজি ও মাংসের জন্য (১ kg = ১,০০০ g)।\n• L ও ml: দুধ, রান্নার তেল ও পানীয়ের জন্য (১ L = ১,০০০ ml)।\n• pcs: ডিম বা প্যাক করা আইটেমের সংখ্যার জন্য।'
        : lang === 'banglish'
        ? 'GreenBasket ar sadharon unit gulo:\n• kg & g: Chal, dal, sobji o mangshor jonne (1 kg = 1,000 g).\n• L & ml: Dudh, tel o drinks ar jonne (1 L = 1,000 ml).\n• pcs: Dim ba piece hisebe bikri kora item ar jonne.'
        : 'Common grocery units on GreenBasket:\n• kg (kilogram) & g (gram): For produce, rice, lentils, meat, and spices (1 kg = 1,000 g).\n• L (litre) & ml (millilitre): For milk, cooking oils, and beverages (1 L = 1,000 ml).\n• pcs (pieces): For counted packs such as eggs.';

    return {
      reply,
      recommendedProducts: formatRecommended(inStock.slice(0, 3)),
      followUpSuggestions: buildContextualFollowUps({ prompt: message, reply, picks, coupons, lang }),
    };
  }

  // Budget / Weekly list builder
  if (
    q.includes('weekly') ||
    q.includes('list') ||
    q.includes('সাপ্তাহিক') ||
    q.includes('লিস্ট') ||
    q.includes('budget') ||
    /\b\d{3,4}\b/.test(q)
  ) {
    const budgetMatch = q.match(/\b(\d{3,4})\b/);
    const budget = budgetMatch ? Number(budgetMatch[1]) : 1200;
    const basket = [];
    let running = 0;

    for (const p of inStock) {
      const price = effectivePrice(p);
      if (running + price <= budget && basket.length < 5) {
        basket.push(p);
        running += price;
      }
    }

    const chosen = basket.length > 0 ? basket : inStock.slice(0, 4);
    const listText = chosen
      .map((p) => `• ${p.name} (${p.unit}) — ৳${effectivePrice(p).toFixed(0)}`)
      .join('\n');

    const reply =
      lang === 'bn'
        ? `আপনার জন্য স্টকে থাকা পণ্য দিয়ে ৳${running.toFixed(0)} টাকার একটি বাজারের তালিকা তৈরি করা হলো:\n${listText}\n\nনিচের কার্ড থেকে সরাসরি "+ Add" বা "Add All"-এ ক্লিক করে কার্টে যোগ করতে পারেন!`
        : lang === 'banglish'
        ? `Apnar jonne ৳${running.toFixed(0)} takar moddhe ekta weekly bazar list:\n${listText}\n\nNicher card thekei sorasori "+ Add" kore cart a nite parben!`
        : `Here is a balanced in-stock grocery list totaling ৳${running.toFixed(0)}:\n${listText}\n\nYou can click "+ Add" or "Add All" right below to load them into your basket!`;

    return {
      reply,
      recommendedProducts: formatRecommended(chosen),
      followUpSuggestions: buildContextualFollowUps({
        prompt: message,
        reply,
        picks: formatRecommended(chosen),
        coupons,
        lang,
      }),
    };
  }

  let reply;
  if (outOfStockNames.length > 0) {
    reply =
      lang === 'bn'
        ? `"${outOfStockNames.join(', ')}" বর্তমানে স্টকে নেই, তাই একই ক্যাটাগরির তাজা বিকল্প পণ্যগুলো নিচে সাজেস্ট করা হলো:`
        : lang === 'banglish'
        ? `"${outOfStockNames.join(', ')}" ekhon out of stock, tai eki category ar fresh bikolpo product gula niche dilam:`
        : `"${outOfStockNames.join(', ')}" is currently out of stock. Here are fresh in-stock alternatives from our partner stores:`;
  } else if (picks.length > 0) {
    reply =
      lang === 'bn'
        ? 'আপনার চাহিদা অনুযায়ী স্টকে থাকা সেরা গ্রোসারি পণ্যগুলো নিচে দেওয়া হলো। চাইলে সরাসরি "+ Add" বাটনে ক্লিক করে কার্টে নিতে পারেন!'
        : lang === 'banglish'
        ? 'Apnar proshno onujayi stock a thaka fresh product gula niche dilam. Chaile "+ Add" button a click korei cart a nite parben!'
        : 'Here are the best matching in-stock groceries from our partner stores. Click "+ Add" on any item below to add it straight to your cart!';
  } else {
    reply = 'Browse our Shop page to explore all fresh produce, dairy, grains, and pantry essentials.';
  }

  return {
    reply,
    recommendedProducts: picks,
    followUpSuggestions: buildContextualFollowUps({ prompt: message, reply, picks, coupons, lang }),
  };
}

function sanitizeGeminiHistory(history = []) {
  if (!Array.isArray(history)) return [];

  const mapped = history
    .filter((h) => h?.text && !h?.isError && (h.role === 'user' || h.role === 'assistant'))
    .slice(-6)
    .map((h) => ({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(h.text).trim().slice(0, 600) }],
    }));

  const firstUserIdx = mapped.findIndex((m) => m.role === 'user');
  if (firstUserIdx === -1) return [];

  const trimmed = mapped.slice(firstUserIdx);
  const alternating = [];
  for (const entry of trimmed) {
    const prev = alternating[alternating.length - 1];
    if (!prev || prev.role !== entry.role) {
      alternating.push(entry);
    }
  }
  return alternating;
}

router.post('/chat', async (req, res) => {
  try {
    const { message, history = [] } = req.body || {};
    const prompt = String(message || '').trim().slice(0, 500);

    if (!prompt) {
      return res.status(400).json({ message: 'Please provide a grocery question or message.' });
    }

    const lang = detectLanguageStyle(prompt);
    const { products, coupons } = await getLiveCatalogAndCoupons();

    // Instant trilingual responses for greetings & thanks (0ms, zero AI quota used)
    if (PURE_GREETING_REGEX.test(prompt)) {
      const reply =
        lang === 'bn'
          ? 'হ্যালো! GreenBasket-এ স্বাগতম। আজকে আপনার কী কী গ্রোসারি লাগবে? বাংলা, বাংলিশ বা ইংরেজিতে সাপ্তাহিক বাজারের লিস্ট, রান্নার উপকরণ, প্রোমো কুপন বা পণ্যের দাম জানতে পারেন!'
          : lang === 'banglish'
          ? 'Hello! GreenBasket a swagotom. Ajke apnar ki ki bazar lagbe? Bangla, Banglish ba English a weekly list, ranna-bannar upokoron, offer ba product dam jiggesh korte paren!'
          : 'Hello! Welcome to GreenBasket. Ask me in English, Bangla, or Banglish for weekly grocery lists, meal ingredients, active promo coupons, unit sizes, or in-stock alternatives!';

      return res.json({
        reply,
        recommendedProducts: [],
        followUpSuggestions: buildContextualFollowUps({ prompt, reply, picks: [], coupons, lang }),
      });
    }

    if (THANKS_REGEX.test(prompt)) {
      const reply =
        lang === 'bn'
          ? 'আপনাকেও ধন্যবাদ! যেকোনো গ্রোসারি সাজেশন বা অফারের জন্য আবার জিজ্ঞাসা করবেন।'
          : lang === 'banglish'
          ? 'Apnakeo dhonnobad! Bazar ba offer niye kono kichu jante chaile abar jiggesh korben.'
          : 'You are very welcome! Ask anytime for grocery lists, recipes, or store deals.';

      return res.json({
        reply,
        recommendedProducts: [],
        followUpSuggestions: buildContextualFollowUps({ prompt, reply, picks: [], coupons, lang }),
      });
    }

    // Fast response cache for standalone queries (zero history)
    const isStandalone = !Array.isArray(history) || history.filter((h) => !h.isWelcome && !h.isError).length === 0;
    const cacheKey = `${lang}:${prompt.toLowerCase()}`;
    if (isStandalone) {
      const cached = responseCache.get(cacheKey);
      if (cached && Date.now() - cached.ts < RESPONSE_TTL_MS) {
        return res.json(cached.payload);
      }
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.json(buildSmartCatalogFallback(prompt, { products, coupons }, lang));
    }

    const compactCatalog = products
      .map((p) => {
        const price = effectivePrice(p);
        const status = p.stockQuantity > 0 ? `${p.stockQuantity} left` : 'Out of Stock';
        return `${p.name}|${p.category}|${p.storeName}|${p.unit}|৳${price}|${status}`;
      })
      .join('\n');

    const compactCoupons =
      coupons.length > 0
        ? coupons
            .map(
              (c) =>
                `${c.code}:${c.discountType === 'percent' ? `${c.discountValue}%` : `৳${c.discountValue}`} off(min ৳${c.minOrderAmount})`
            )
            .join(', ')
        : 'None';

    const languageRule =
      lang === 'bn'
        ? 'Reply naturally in clean Bengali (বাংলা).'
        : lang === 'banglish'
        ? 'Reply naturally in friendly Romanized Banglish matching the user style.'
        : 'Reply in clear, friendly English.';

    const systemInstruction = `You are the GreenBasket Grocery Shopping Assistant.
${languageRule}
Help with:
1. Grocery & cooking questions, meal ingredients, and budget-friendly weekly shopping lists.
2. Explaining units (kg, g, L, ml, pcs) and quantities clearly.
3. Recommending exact matching items from the Live Catalog below (include unit and ৳ price).
4. Suggesting in-stock same-category alternatives if an item is Out of Stock.
5. Mentioning active promo coupons if relevant (${compactCoupons}), and note free delivery starts at ৳1,200.
Keep replies concise (under 170 words unless a list is requested).
Live Catalog:
${compactCatalog}`;

    const genAI = new GoogleGenerativeAI(apiKey);
    const formattedHistory = sanitizeGeminiHistory(history);
    const candidateModels = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-2.5-flash'];

    let reply = '';
    let hitRateLimit = false;

    const withTimeout = (promise, ms) =>
      Promise.race([
        promise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Gemini request timed out')), ms)
        ),
      ]);

    for (const modelName of candidateModels) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          systemInstruction,
          generationConfig: {
            maxOutputTokens: 380,
            temperature: 0.65,
          },
        });
        const chat = model.startChat({ history: formattedHistory });
        const result = await withTimeout(chat.sendMessage(prompt), 6500);
        reply = result.response.text();
        if (reply) break;
      } catch (modelErr) {
        if (modelErr?.status === 429 || String(modelErr?.message).includes('429')) {
          hitRateLimit = true;
          break;
        }
      }
    }

    if (!reply) {
      const smartFallback = buildSmartCatalogFallback(prompt, { products, coupons }, lang);
      return res.json({
        ...smartFallback,
        usageNotice: hitRateLimit
          ? 'AI demand is momentarily high — showing instant live GreenBasket catalog matches instead.'
          : 'Showing instant GreenBasket catalog recommendations.',
      });
    }

    const { picks } = matchProductsForQuery(`${prompt} ${reply}`, products, 4);
    const payload = {
      reply,
      recommendedProducts: picks,
      followUpSuggestions: buildContextualFollowUps({ prompt, reply, picks, coupons, lang }),
    };

    if (isStandalone) {
      if (responseCache.size > 80) {
        const firstKey = responseCache.keys().next().value;
        responseCache.delete(firstKey);
      }
      responseCache.set(cacheKey, { payload, ts: Date.now() });
    }

    return res.json(payload);
  } catch (err) {
    console.error('AI Assistant safe fallback triggered:', err?.message || err);
    try {
      const prompt = String(req.body?.message || '').trim();
      const lang = detectLanguageStyle(prompt);
      const liveData = await getLiveCatalogAndCoupons();
      const smartFallback = buildSmartCatalogFallback(prompt, liveData, lang);
      return res.json({
        ...smartFallback,
        usageNotice: 'Showing instant live catalog results right now.',
      });
    } catch {
      return res.status(200).json({
        reply:
          'I can help you browse fresh produce, dairy, pantry staples, and weekly grocery deals. Visit the Shop page or ask about any grocery category!',
        recommendedProducts: [],
        followUpSuggestions: [
          'Suggest a weekly grocery list',
          'Explain grocery units & weights',
          'Show today’s discounted items',
        ],
        usageNotice: 'Assistant reconnecting — quick catalog view active.',
      });
    }
  }
});

export default router;
