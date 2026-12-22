import express from 'express';
import { GoogleGenerativeAI } from '@google/generative-ai';
import Product from '../models/Product.js';

const router = express.Router();

let catalogCache = { items: [], fetchedAt: 0 };
const CATALOG_TTL_MS = 60 * 1000;

async function getLiveCatalog() {
  const now = Date.now();
  if (catalogCache.items.length > 0 && now - catalogCache.fetchedAt < CATALOG_TTL_MS) {
    return catalogCache.items;
  }

  const items = await Product.find({})
    .select('name category storeName unit regularPrice discountedPrice stockQuantity availability image')
    .limit(50)
    .lean();

  catalogCache = { items, fetchedAt: now };
  return items;
}

const PURE_GREETING_REGEX =
  /^(hi|hello|hey|hii+|helo+|assalamu\s*alaikum|salam|good\s*(morning|afternoon|evening)|how\s+are\s+you|kemon\s+acho|what'?s\s+up|yo|sup)[!?. ]*$/i;

const THANKS_REGEX = /^(thanks|thank\s+you|thx|dhonnobad|ok|okay|cool|great|nice)[!?. ]*$/i;

function sanitizeGeminiHistory(history = []) {
  if (!Array.isArray(history)) return [];

  const mapped = history
    .filter((h) => h?.text && !h?.isError && (h.role === 'user' || h.role === 'assistant'))
    .slice(-8)
    .map((h) => ({
      role: h.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(h.text).trim() }],
    }));

  // Gemini strictly requires chat history to start with a 'user' message
  const firstUserIdx = mapped.findIndex((m) => m.role === 'user');
  if (firstUserIdx === -1) return [];

  const trimmed = mapped.slice(firstUserIdx);

  // Ensure alternating user/model turns cleanly
  const alternating = [];
  for (const entry of trimmed) {
    const prev = alternating[alternating.length - 1];
    if (!prev || prev.role !== entry.role) {
      alternating.push(entry);
    }
  }
  return alternating;
}

function formatRecommended(items) {
  return items.map((p) => {
    const reg = Number(p.regularPrice || 0);
    const disc = Number(p.discountedPrice || 0);
    const price = disc > 0 && disc < reg ? disc : reg;
    return { ...p, price };
  });
}

function buildSmartCatalogFallback(message, catalog) {
  const q = message.toLowerCase();
  const inStock = catalog.filter((p) => Number(p.stockQuantity || 0) > 0);
  const discounted = inStock.filter(
    (p) => Number(p.discountedPrice || 0) > 0 && p.discountedPrice < p.regularPrice
  );

  if (q.includes('unit') || q.includes('weight') || q.includes('kg')) {
    return {
      reply:
        'Common grocery units on GreenBasket:\n• kg (kilogram) & g (gram): Used for produce, rice, lentils, meat, and spices (1 kg = 1,000 g).\n• L (litre) & ml (millilitre): Used for milk, cooking oil, and juices (1 L = 1,000 ml).\n• pcs (pieces): Used for counted items like eggs or packs.',
      recommendedProducts: formatRecommended(inStock.slice(0, 3)),
    };
  }

  const matched = inStock.filter(
    (p) =>
      q.includes(p.name.toLowerCase()) ||
      q.includes(p.category.toLowerCase()) ||
      p.name
        .toLowerCase()
        .split(/\s+/)
        .some((word) => word.length > 3 && q.includes(word))
  );

  const picks = (matched.length > 0 ? matched : discounted.length > 0 ? discounted : inStock).slice(
    0,
    3
  );

  return {
    reply:
      picks.length > 0
        ? 'Here are fresh in-stock picks from our GreenBasket stores right now. Click any item below to view full details or add it to your basket!'
        : 'Browse our Shop page to explore all available fresh produce, dairy, grains, and pantry items.',
    recommendedProducts: formatRecommended(picks),
  };
}

router.post('/chat', async (req, res) => {
  try {
    const { message, history = [] } = req.body;
    const prompt = message?.trim();

    if (!prompt) {
      return res.status(400).json({ message: 'Please provide a grocery question or message.' });
    }

    // Instant friendly response for casual greetings and acknowledgements
    if (PURE_GREETING_REGEX.test(prompt)) {
      return res.json({
        reply:
          'Hello! Welcome to GreenBasket. How can I help with your grocery shopping today? Ask me for a weekly shopping list, meal ingredients, product prices, unit conversions, or in-stock alternatives!',
        recommendedProducts: [],
      });
    }

    if (THANKS_REGEX.test(prompt)) {
      return res.json({
        reply:
          'You are very welcome! Let me know anytime you need grocery suggestions, recipe ingredients, or store product details.',
        recommendedProducts: [],
      });
    }

    const catalog = await getLiveCatalog();
    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey) {
      return res.json(buildSmartCatalogFallback(prompt, catalog));
    }

    const compactCatalog = catalog
      .map((p) => {
        const price =
          p.discountedPrice > 0 && p.discountedPrice < p.regularPrice
            ? p.discountedPrice
            : p.regularPrice;
        const status = p.stockQuantity > 0 ? `${p.stockQuantity} in stock` : 'Out of Stock';
        return `- ${p.name} | ${p.category} | ${p.storeName} | ${p.unit} | ৳${price} | ${status}`;
      })
      .join('\n');

    const systemInstruction = `You are the friendly GreenBasket Grocery Shopping Assistant.
Reply naturally and conversationally to greetings, general questions, and grocery requests.
Help customers with:
- General grocery, nutrition, storage, and cooking questions.
- Explaining grocery units and quantities (kg, g, L, ml, pcs).
- Weekly shopping lists and meal-based grocery suggestions.
- Recommending products directly from the live GreenBasket catalog below (mention unit & BDT ৳ price).
- Suggesting in-stock alternatives whenever an item is Out of Stock.

Keep answers concise, clear, and practical (under 180 words unless a full list is requested).
Live GreenBasket Catalog:
${compactCatalog}`;

    const genAI = new GoogleGenerativeAI(apiKey);
    const formattedHistory = sanitizeGeminiHistory(history);
    const candidateModels = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];

    let reply = '';
    let lastError = null;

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
            temperature: 0.7,
          },
        });
        const chat = model.startChat({ history: formattedHistory });
        const result = await withTimeout(chat.sendMessage(prompt), 9000);
        reply = result.response.text();
        if (reply) break;
      } catch (modelErr) {
        lastError = modelErr;
        if (modelErr?.status === 429 || String(modelErr?.message).includes('429')) {
          throw modelErr;
        }
      }
    }

    if (!reply) {
      console.warn('Gemini models temporarily unavailable, using catalog fallback:', lastError?.message);
      return res.json(buildSmartCatalogFallback(prompt, catalog));
    }

    const replyLower = reply.toLowerCase();
    const recommendedProducts = formatRecommended(
      catalog
        .filter((p) => p.stockQuantity > 0 && replyLower.includes(p.name.toLowerCase()))
        .slice(0, 3)
    );

    res.json({
      reply,
      recommendedProducts,
    });
  } catch (err) {
    console.error('Gemini AI Error:', err?.message || err);
    if (err?.status === 429 || String(err?.message).includes('429')) {
      return res.status(429).json({
        message: 'Our Grocery Assistant is busy right now (rate limit reached). Please wait a few seconds and try again.',
      });
    }
    return res.status(500).json({
      message: 'Unable to reach the Grocery Assistant right now. Please try again shortly.',
    });
  }
});

export default router;
