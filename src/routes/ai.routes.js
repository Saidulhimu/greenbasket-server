import express from 'express';
import { GoogleGenerativeAI } from '@google/generative-ai';
import Product from '../models/Product.js';

const router = express.Router();

router.post('/chat', async (req, res) => {
  try {
    const { message, history = [] } = req.body;
    if (!message?.trim()) {
      return res.status(400).json({ message: 'Please provide a grocery question or message.' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({
        message: 'Gemini API key is not configured on the server yet.',
      });
    }

    const catalog = await Product.find({})
      .select('name category storeName unit regularPrice discountedPrice stockQuantity availability')
      .limit(50)
      .lean();

    const catalogSummary = catalog.map((p) => ({
      id: p._id.toString(),
      name: p.name,
      category: p.category,
      storeName: p.storeName,
      unit: p.unit,
      price: p.discountedPrice > 0 ? p.discountedPrice : p.regularPrice,
      stockQuantity: p.stockQuantity,
      availability: p.availability,
    }));

    const systemInstruction = `You are the GreenBasket Grocery Shopping Assistant.
Help customers with:
1. Grocery-related questions, nutrition/storage tips, and unit/quantity explanations (kg, g, L, pcs).
2. Suggesting relevant products directly from the live GreenBasket catalog below.
3. Recommending available in-stock alternatives when an item is Out of Stock.
4. Building weekly shopping lists and meal-based grocery recommendations.

Rules:
- Only recommend store products that exist in the catalog JSON below, and mention their unit and BDT (৳) price.
- Keep responses concise, friendly, and practical.
- Live Catalog JSON: ${JSON.stringify(catalogSummary)}`;

    const genAI = new GoogleGenerativeAI(apiKey);
    const formattedHistory = Array.isArray(history)
      ? history
          .filter((h) => h?.text && (h.role === 'user' || h.role === 'assistant'))
          .slice(-6)
          .map((h) => ({
            role: h.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: h.text }],
          }))
      : [];

    const candidateModels = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];
    let reply = '';
    let lastError = null;

    for (const modelName of candidateModels) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          systemInstruction,
        });
        const chat = model.startChat({ history: formattedHistory });
        const result = await chat.sendMessage(message.trim());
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
      throw lastError || new Error('No response returned from Gemini.');
    }

    const replyLower = reply.toLowerCase();
    const recommendedProducts = catalog
      .filter((p) => p.stockQuantity > 0 && replyLower.includes(p.name.toLowerCase()))
      .slice(0, 3);

    res.json({
      reply,
      recommendedProducts,
    });
  } catch (err) {
    console.error('Gemini AI Error:', err?.message || err);
    if (err?.status === 429 || String(err?.message).includes('429')) {
      return res.status(429).json({
        message: 'Gemini API rate limit reached. Please wait a moment and try again.',
      });
    }
    return res.status(500).json({
      message: 'Unable to generate grocery recommendations right now. Please try again.',
    });
  }
});

export default router;
