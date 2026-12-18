import express from 'express';
import mongoose from 'mongoose';
import Product from '../models/Product.js';

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const {
      search = '',
      category = '',
      discounted = '',
      inStock = '',
      sort = 'newest',
      page = '1',
      limit = '12',
    } = req.query;

    const filter = {};

    if (search.trim()) {
      const regex = new RegExp(search.trim(), 'i');
      filter.$or = [
        { name: regex },
        { storeName: regex },
        { category: regex },
        { description: regex },
      ];
    }

    if (category.trim() && category !== 'All') {
      filter.category = category.trim();
    }

    if (discounted === 'true') {
      filter.discount = { $gt: 0 };
    }

    if (inStock === 'true') {
      filter.stockQuantity = { $gt: 0 };
    }

    const sortMap = {
      newest: { createdAt: -1 },
      price_asc: { discountedPrice: 1, regularPrice: 1 },
      price_desc: { regularPrice: -1 },
      discount_desc: { discount: -1, createdAt: -1 },
    };
    const sortOrder = sortMap[sort] || sortMap.newest;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(48, Math.max(1, parseInt(limit, 10) || 12));
    const skip = (pageNum - 1) * limitNum;

    const [products, total] = await Promise.all([
      Product.find(filter).sort(sortOrder).skip(skip).limit(limitNum),
      Product.countDocuments(filter),
    ]);

    res.json({
      products,
      total,
      page: pageNum,
      totalPages: Math.max(1, Math.ceil(total / limitNum)),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    const product = await Product.findById(id);
    if (!product) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    res.json({ product });
  } catch (err) {
    next(err);
  }
});

export default router;
