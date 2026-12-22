import express from 'express';
import Coupon from '../models/Coupon.js';
import { verifyToken, requireRoles } from '../middleware/auth.js';
import { buildAndCreateOrders, validateAndComputeCoupon } from '../services/orderService.js';

const router = express.Router();

// List active public coupons for customers to discover in Checkout
router.get('/active-coupons', verifyToken, async (req, res, next) => {
  try {
    const now = new Date();
    const coupons = await Coupon.find({
      isActive: true,
      isPublic: true,
      expiresAt: { $gt: now },
      $or: [{ usageLimit: 0 }, { $expr: { $lt: ['$usedCount', '$usageLimit'] } }],
    })
      .select('code title description discountType discountValue maxDiscountAmount minOrderAmount expiresAt')
      .sort({ createdAt: -1 })
      .limit(8);

    res.json({ coupons });
  } catch (err) {
    next(err);
  }
});

// Preview & validate a coupon against cart subtotal
router.post('/validate-coupon', verifyToken, requireRoles('customer'), async (req, res, next) => {
  try {
    const { code, subtotal } = req.body;
    const result = await validateAndComputeCoupon({ code, subtotal });
    res.json({
      code: result.code,
      title: result.title,
      discountType: result.discountType,
      discountValue: result.discountValue,
      discountAmount: result.discountAmount,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/', verifyToken, requireRoles('customer'), async (req, res, next) => {
  try {
    const { items, deliveryInfo, couponCode } = req.body;
    const result = await buildAndCreateOrders({
      user: req.user,
      items,
      deliveryInfo,
      paymentMethod: 'cod',
      couponCode,
    });

    res.status(201).json({
      message: 'Order placed successfully with Cash on Delivery.',
      orders: result.orders,
      orderNumber: result.orders[0]?.orderNumber,
      transactionId: result.masterTransactionId,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
