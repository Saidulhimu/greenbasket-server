import express from 'express';
import mongoose from 'mongoose';
import Product from '../models/Product.js';
import Review from '../models/Review.js';
import Order from '../models/Order.js';
import { verifyToken, requireRoles } from '../middleware/auth.js';

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const {
      search = '',
      category = '',
      discounted = '',
      inStock = '',
      exclude = '',
      sort = 'newest',
      page = '1',
      limit = '12',
    } = req.query;

    const filter = {};

    if (exclude && mongoose.Types.ObjectId.isValid(exclude)) {
      filter._id = { $ne: new mongoose.Types.ObjectId(exclude) };
    }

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
      Product.find(filter).sort(sortOrder).skip(skip).limit(limitNum).lean(),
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

// Get Verified Product Reviews & Rating Summary
router.get('/:id/reviews', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    const productObjectId = new mongoose.Types.ObjectId(id);
    const [reviews, summaryAgg] = await Promise.all([
      Review.find({ productId: productObjectId }).sort({ createdAt: -1 }),
      Review.aggregate([
        { $match: { productId: productObjectId } },
        {
          $group: {
            _id: '$rating',
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

    const breakdown = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let totalCount = 0;
    let ratingSum = 0;
    for (const row of summaryAgg) {
      const star = Number(row._id);
      if (star >= 1 && star <= 5) {
        breakdown[star] = row.count;
        totalCount += row.count;
        ratingSum += star * row.count;
      }
    }

    const averageRating = totalCount > 0 ? Number((ratingSum / totalCount).toFixed(1)) : 0;

    res.json({
      reviews,
      summary: {
        averageRating,
        reviewCount: totalCount,
        breakdown,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Check whether logged-in customer has a Delivered order for this product
router.get('/:id/reviews/eligibility', verifyToken, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    if (req.user.role !== 'customer') {
      return res.json({
        canReview: false,
        reason: 'Only Customer accounts with delivered orders can leave verified reviews.',
        existingReview: null,
      });
    }

    const [deliveredOrder, existingReview] = await Promise.all([
      Order.findOne({
        customerId: req.user._id,
        orderStatus: 'Delivered',
        'items.productId': new mongoose.Types.ObjectId(id),
      }).select('_id orderNumber createdAt'),
      Review.findOne({
        productId: id,
        customerId: req.user._id,
      }),
    ]);

    res.json({
      canReview: Boolean(deliveredOrder),
      orderNumber: deliveredOrder?.orderNumber || '',
      reason: deliveredOrder
        ? ''
        : 'Verified Purchase Required: You can review this item once an order containing it is marked "Delivered".',
      existingReview: existingReview || null,
    });
  } catch (err) {
    next(err);
  }
});

// Submit or Update a Verified Product Review (identity locked strictly to authenticated user)
router.post('/:id/reviews', verifyToken, requireRoles('customer'), async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    const product = await Product.findById(id);
    if (!product) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    const deliveredOrder = await Order.findOne({
      customerId: req.user._id,
      orderStatus: 'Delivered',
      'items.productId': product._id,
    }).sort({ createdAt: -1 });

    if (!deliveredOrder) {
      return res.status(403).json({
        message:
          'Only verified buyers whose order status is "Delivered" can submit a review for this product.',
      });
    }

    const rating = parseInt(req.body.rating, 10);
    const comment = String(req.body.comment || '').trim();

    if (Number.isNaN(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ message: 'Please select a star rating between 1 and 5.' });
    }

    if (comment.length < 5) {
      return res
        .status(400)
        .json({ message: 'Please write at least 5 characters in your review.' });
    }

    // Never accept fake reviewer names from request body — lock strictly to authenticated DB user
    const review = await Review.findOneAndUpdate(
      { productId: product._id, customerId: req.user._id },
      {
        productId: product._id,
        customerId: req.user._id,
        orderId: deliveredOrder._id,
        customerName: req.user.name,
        customerPhoto: req.user.photoURL || '',
        rating,
        comment,
        isVerifiedPurchase: true,
      },
      { upsert: true, new: true, runValidators: true }
    );

    const [stats] = await Review.aggregate([
      { $match: { productId: product._id } },
      {
        $group: {
          _id: null,
          averageRating: { $avg: '$rating' },
          reviewCount: { $sum: 1 },
        },
      },
    ]);

    product.averageRating = Number((stats?.averageRating || rating).toFixed(1));
    product.reviewCount = stats?.reviewCount || 1;
    await product.save();

    res.status(201).json({
      review,
      averageRating: product.averageRating,
      reviewCount: product.reviewCount,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
