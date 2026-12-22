import express from 'express';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Store from '../models/Store.js';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import Transaction from '../models/Transaction.js';
import Coupon from '../models/Coupon.js';
import Notification from '../models/Notification.js';
import { verifyToken, requireRoles } from '../middleware/auth.js';

const router = express.Router();

router.use(verifyToken, requireRoles('admin'));

// Challenge 3: MongoDB Aggregation Pipelines for Admin Dashboard Analytics
router.get('/overview', async (req, res, next) => {
  try {
    const [userCounts, totalStores, totalProducts, orderStats, revenueStats, monthlyRevenue] =
      await Promise.all([
        User.aggregate([
          {
            $group: {
              _id: '$role',
              count: { $sum: 1 },
            },
          },
        ]),
        Store.countDocuments(),
        Product.countDocuments(),
        Order.aggregate([
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              pendingOrders: {
                $sum: {
                  $cond: [{ $eq: ['$orderStatus', 'pending'] }, 1, 0],
                },
              },
              deliveredOrders: {
                $sum: {
                  $cond: [{ $eq: ['$orderStatus', 'Delivered'] }, 1, 0],
                },
              },
            },
          },
        ]),
        Transaction.aggregate([
          { $match: { paymentStatus: 'Paid' } },
          {
            $group: {
              _id: null,
              totalRevenue: { $sum: '$amount' },
            },
          },
        ]),
        Transaction.aggregate([
          { $match: { paymentStatus: 'Paid' } },
          {
            $group: {
              _id: {
                $dateToString: { format: '%Y-%m-%d', date: '$createdAt' },
              },
              revenue: { $sum: '$amount' },
            },
          },
          { $sort: { _id: 1 } },
          { $limit: 14 },
          {
            $project: {
              _id: 0,
              label: '$_id',
              revenue: 1,
            },
          },
        ]),
      ]);

    const roleCountMap = userCounts.reduce((acc, item) => {
      acc[item._id] = item.count;
      return acc;
    }, {});

    const orderAgg = orderStats[0] || {};
    const revAgg = revenueStats[0] || {};

    res.json({
      stats: {
        totalCustomers: roleCountMap.customer || 0,
        totalStoreManagers: roleCountMap.manager || 0,
        totalStores,
        totalProducts,
        totalOrders: orderAgg.totalOrders || 0,
        pendingOrders: orderAgg.pendingOrders || 0,
        deliveredOrders: orderAgg.deliveredOrders || 0,
        totalRevenue: Number((revAgg.totalRevenue || 0).toFixed(2)),
        monthlyRevenue,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/managers', async (req, res, next) => {
  try {
    const managers = await User.find({ role: 'manager' })
      .select('-password')
      .sort({ createdAt: -1 });
    res.json({ managers });
  } catch (err) {
    next(err);
  }
});

router.patch('/managers/:id/status', async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: 'Store Manager not found.' });
    }
    if (!['active', 'inactive'].includes(status)) {
      return res.status(400).json({ message: 'Status must be "active" or "inactive".' });
    }

    const manager = await User.findOneAndUpdate(
      { _id: id, role: 'manager' },
      { status },
      { new: true }
    ).select('-password');

    if (!manager) {
      return res.status(404).json({ message: 'Store Manager not found.' });
    }

    if (manager.storeId) {
      await Store.findByIdAndUpdate(manager.storeId, { isActive: status === 'active' });
    }

    res.json({ manager });
  } catch (err) {
    next(err);
  }
});

router.get('/transactions', async (req, res, next) => {
  try {
    const { status } = req.query;
    const filter = {};
    if (status && ['Paid', 'Unpaid', 'Failed'].includes(status)) {
      filter.paymentStatus = status;
    }

    const transactions = await Transaction.find(filter).sort({ createdAt: -1 });
    res.json({ transactions });
  } catch (err) {
    next(err);
  }
});

async function broadcastCouponToCustomers(coupon) {
  const customers = await User.find({ role: 'customer', status: 'active' }).select('_id');
  if (customers.length === 0) return 0;

  const discountText =
    coupon.discountType === 'percent'
      ? `${coupon.discountValue}% OFF`
      : `৳${coupon.discountValue} OFF`;
  const minText =
    coupon.minOrderAmount > 0 ? ` on orders ৳${coupon.minOrderAmount}+` : '';

  const docs = customers.map((c) => ({
    recipientId: c._id,
    type: 'promo_coupon',
    couponCode: coupon.code,
    title: `Promo Code: ${coupon.code} (${discountText})`,
    message: `${coupon.title} — Use code "${coupon.code}" at Checkout${minText}.`,
  }));

  await Notification.insertMany(docs);
  return docs.length;
}

// Admin Coupon Management
router.get('/coupons', async (req, res, next) => {
  try {
    const coupons = await Coupon.find().sort({ createdAt: -1 });
    res.json({ coupons });
  } catch (err) {
    next(err);
  }
});

router.post('/coupons', async (req, res, next) => {
  try {
    const {
      code,
      title,
      description,
      discountType = 'percent',
      discountValue,
      maxDiscountAmount = 0,
      minOrderAmount = 0,
      usageLimit = 0,
      expiresAt,
      isPublic = true,
      notifyCustomers = true,
    } = req.body;

    const cleanCode = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleanCode.length < 3) {
      return res
        .status(400)
        .json({ message: 'Coupon code must be at least 3 alphanumeric characters.' });
    }
    if (!title?.trim()) {
      return res.status(400).json({ message: 'Coupon title is required.' });
    }

    const numericValue = Number(discountValue);
    if (Number.isNaN(numericValue) || numericValue <= 0) {
      return res.status(400).json({ message: 'Discount value must be greater than 0.' });
    }
    if (discountType === 'percent' && numericValue > 90) {
      return res.status(400).json({ message: 'Percentage discount cannot exceed 90%.' });
    }

    const expiryDate = expiresAt ? new Date(expiresAt) : null;
    if (!expiryDate || Number.isNaN(expiryDate.getTime()) || expiryDate.getTime() <= Date.now()) {
      return res.status(400).json({ message: 'Please provide a valid future expiration date.' });
    }

    const existing = await Coupon.findOne({ code: cleanCode });
    if (existing) {
      return res.status(409).json({ message: `Coupon code "${cleanCode}" already exists.` });
    }

    const coupon = await Coupon.create({
      code: cleanCode,
      title: title.trim(),
      description: description?.trim() || '',
      discountType: discountType === 'fixed' ? 'fixed' : 'percent',
      discountValue: numericValue,
      maxDiscountAmount: Math.max(0, Number(maxDiscountAmount || 0)),
      minOrderAmount: Math.max(0, Number(minOrderAmount || 0)),
      usageLimit: Math.max(0, parseInt(usageLimit, 10) || 0),
      expiresAt: expiryDate,
      isActive: true,
      isPublic: Boolean(isPublic),
      createdBy: req.user._id,
    });

    let notifiedCount = 0;
    if (notifyCustomers) {
      notifiedCount = await broadcastCouponToCustomers(coupon);
    }

    res.status(201).json({ coupon, notifiedCount });
  } catch (err) {
    next(err);
  }
});

router.patch('/coupons/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: 'Coupon not found.' });
    }

    const coupon = await Coupon.findById(id);
    if (!coupon) {
      return res.status(404).json({ message: 'Coupon not found.' });
    }

    if (req.body.isActive !== undefined) coupon.isActive = Boolean(req.body.isActive);
    if (req.body.isPublic !== undefined) coupon.isPublic = Boolean(req.body.isPublic);

    await coupon.save();
    res.json({ coupon });
  } catch (err) {
    next(err);
  }
});

router.post('/coupons/:id/broadcast', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: 'Coupon not found.' });
    }

    const coupon = await Coupon.findById(id);
    if (!coupon) {
      return res.status(404).json({ message: 'Coupon not found.' });
    }
    if (!coupon.isActive) {
      return res.status(400).json({ message: 'Activate the coupon before broadcasting.' });
    }

    const notifiedCount = await broadcastCouponToCustomers(coupon);
    res.json({
      message: `Sent promo notification for "${coupon.code}" to ${notifiedCount} customer(s).`,
      notifiedCount,
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/coupons/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: 'Coupon not found.' });
    }

    const deleted = await Coupon.findByIdAndDelete(id);
    if (!deleted) {
      return res.status(404).json({ message: 'Coupon not found.' });
    }

    res.json({ message: 'Coupon deleted.' });
  } catch (err) {
    next(err);
  }
});

export default router;
