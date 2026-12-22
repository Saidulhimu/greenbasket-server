import express from 'express';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Product from '../models/Product.js';
import Notification from '../models/Notification.js';
import { verifyToken, requireRoles } from '../middleware/auth.js';

const router = express.Router();

router.use(verifyToken, requireRoles('customer'));

// Challenge 3: MongoDB Aggregation Pipeline for Customer Dashboard Analytics
router.get('/overview', async (req, res, next) => {
  try {
    const customerObjectId = new mongoose.Types.ObjectId(req.user._id);

    const [statsResult, recentOrders] = await Promise.all([
      Order.aggregate([
        { $match: { customerId: customerObjectId } },
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            pendingOrders: {
              $sum: {
                $cond: [
                  {
                    $in: [
                      '$orderStatus',
                      ['pending', 'confirm', 'Processing', 'Ready for Delivery', 'Out for Delivery'],
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            completedOrders: {
              $sum: { $cond: [{ $eq: ['$orderStatus', 'Delivered'] }, 1, 0] },
            },
            cancelledOrders: {
              $sum: { $cond: [{ $eq: ['$orderStatus', 'cancel'] }, 1, 0] },
            },
          },
        },
      ]),
      Order.find({ customerId: customerObjectId }).sort({ createdAt: -1 }).limit(5),
    ]);

    const agg = statsResult[0] || {};
    res.json({
      stats: {
        totalOrders: agg.totalOrders || 0,
        pendingOrders: agg.pendingOrders || 0,
        completedOrders: agg.completedOrders || 0,
        cancelledOrders: agg.cancelledOrders || 0,
        recentOrders,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/orders', async (req, res, next) => {
  try {
    const orders = await Order.find({ customerId: req.user._id }).sort({ createdAt: -1 });
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

router.patch('/orders/:id/cancel', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: 'Order not found.' });
    }

    const order = await Order.findOne({ _id: id, customerId: req.user._id });
    if (!order) {
      return res.status(404).json({ message: 'Order not found.' });
    }

    if (!['pending', 'confirm'].includes(order.orderStatus)) {
      return res.status(400).json({
        message: `Orders in "${order.orderStatus}" status can no longer be cancelled.`,
      });
    }

    order.orderStatus = 'cancel';
    await order.save();

    for (const item of order.items) {
      const product = await Product.findById(item.productId);
      if (product) {
        product.stockQuantity += item.quantity;
        await product.save();
      }
    }

    await Notification.create({
      recipientId: order.managerId,
      storeId: order.storeId,
      orderId: order._id,
      orderNumber: order.orderNumber,
      type: 'order_status',
      title: `Order ${order.orderNumber} Cancelled`,
      message: `${order.customerName} cancelled order ${order.orderNumber}. Stock has been restored.`,
      amount: order.totalAmount,
      customerName: order.customerName,
    });

    res.json({ order });
  } catch (err) {
    next(err);
  }
});

// Customer Wishlist Endpoints
router.get('/wishlist', async (req, res, next) => {
  try {
    const wishlistIds = Array.isArray(req.user.wishlist) ? req.user.wishlist : [];
    if (wishlistIds.length === 0) {
      return res.json({ products: [], wishlistIds: [] });
    }

    const products = await Product.find({ _id: { $in: wishlistIds } }).sort({ createdAt: -1 });
    const validIds = products.map((p) => p._id.toString());

    res.json({ products, wishlistIds: validIds });
  } catch (err) {
    next(err);
  }
});

router.post('/wishlist/:productId/toggle', async (req, res, next) => {
  try {
    const { productId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    const productExists = await Product.exists({ _id: productId });
    if (!productExists) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    const currentIds = (req.user.wishlist || []).map((id) => id.toString());
    const alreadySaved = currentIds.includes(productId);

    if (alreadySaved) {
      req.user.wishlist = req.user.wishlist.filter((id) => id.toString() !== productId);
    } else {
      req.user.wishlist.push(new mongoose.Types.ObjectId(productId));
    }

    await req.user.save();
    const updatedIds = req.user.wishlist.map((id) => id.toString());

    res.json({
      wishlisted: !alreadySaved,
      wishlistIds: updatedIds,
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/wishlist/:productId', async (req, res, next) => {
  try {
    const { productId } = req.params;
    req.user.wishlist = (req.user.wishlist || []).filter((id) => id.toString() !== productId);
    await req.user.save();

    res.json({
      wishlisted: false,
      wishlistIds: req.user.wishlist.map((id) => id.toString()),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
