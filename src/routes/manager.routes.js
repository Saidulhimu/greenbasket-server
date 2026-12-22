import express from 'express';
import mongoose from 'mongoose';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import Store from '../models/Store.js';
import Notification from '../models/Notification.js';
import { verifyToken, requireRoles } from '../middleware/auth.js';

const router = express.Router();

router.use(verifyToken, requireRoles('manager'));

const ALLOWED_STATUSES = [
  'pending',
  'confirm',
  'Processing',
  'Ready for Delivery',
  'Out for Delivery',
  'Delivered',
  'cancel',
];

async function ensureManagerStore(user) {
  if (user.storeId) return { storeId: user.storeId, storeName: user.storeName };

  let store = await Store.findOne({ managerId: user._id });
  if (!store) {
    store = await Store.create({
      name: user.storeName || `${user.name}'s Store`,
      managerId: user._id,
      isActive: true,
    });
  }
  user.storeId = store._id;
  user.storeName = store.name;
  await user.save();
  return { storeId: store._id, storeName: store.name };
}

// Challenge 3: MongoDB Aggregation Pipelines scoped strictly to Store Manager's store
router.get('/overview', async (req, res, next) => {
  try {
    const managerObjectId = new mongoose.Types.ObjectId(req.user._id);

    const [productStats, orderStats, lowStockItems] = await Promise.all([
      Product.aggregate([
        { $match: { managerId: managerObjectId } },
        {
          $group: {
            _id: null,
            totalProducts: { $sum: 1 },
            availableProducts: {
              $sum: { $cond: [{ $gt: ['$stockQuantity', 0] }, 1, 0] },
            },
            lowStockProducts: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $gt: ['$stockQuantity', 0] },
                      { $lte: ['$stockQuantity', 5] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            outOfStockProducts: {
              $sum: { $cond: [{ $lte: ['$stockQuantity', 0] }, 1, 0] },
            },
          },
        },
      ]),
      Order.aggregate([
        { $match: { managerId: managerObjectId } },
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            pendingOrders: {
              $sum: { $cond: [{ $eq: ['$orderStatus', 'pending'] }, 1, 0] },
            },
            completedOrders: {
              $sum: { $cond: [{ $eq: ['$orderStatus', 'Delivered'] }, 1, 0] },
            },
            totalSales: {
              $sum: {
                $cond: [{ $ne: ['$orderStatus', 'cancel'] }, '$totalAmount', 0],
              },
            },
          },
        },
      ]),
      Product.find({ managerId: managerObjectId, stockQuantity: { $lte: 5 } })
        .select('name category unit stockQuantity availability image regularPrice discountedPrice')
        .sort({ stockQuantity: 1, updatedAt: -1 })
        .limit(8),
    ]);

    const pAgg = productStats[0] || {};
    const oAgg = orderStats[0] || {};

    res.json({
      stats: {
        totalProducts: pAgg.totalProducts || 0,
        availableProducts: pAgg.availableProducts || 0,
        lowStockProducts: pAgg.lowStockProducts || 0,
        outOfStockProducts: pAgg.outOfStockProducts || 0,
        totalOrders: oAgg.totalOrders || 0,
        pendingOrders: oAgg.pendingOrders || 0,
        completedOrders: oAgg.completedOrders || 0,
        totalSales: Number((oAgg.totalSales || 0).toFixed(2)),
        lowStockItems,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/products', async (req, res, next) => {
  try {
    const products = await Product.find({ managerId: req.user._id }).sort({ createdAt: -1 });
    res.json({ products });
  } catch (err) {
    next(err);
  }
});

router.post('/products', async (req, res, next) => {
  try {
    const { storeId, storeName: assignedStoreName } = await ensureManagerStore(req.user);
    const {
      name,
      category,
      description,
      regularPrice,
      discountedPrice,
      unit,
      stockQuantity,
      image,
      images,
    } = req.body;

    const gallery = Array.isArray(images)
      ? images.map((img) => String(img || '').trim()).filter(Boolean).slice(0, 3)
      : [];
    if (gallery.length === 0 && image?.trim()) {
      gallery.push(image.trim());
    }

    if (!name?.trim() || !category?.trim() || gallery.length === 0) {
      return res.status(400).json({
        message: 'Product name, category, and at least one product image are required.',
      });
    }

    const regPrice = Number(regularPrice);
    const discPrice = Number(discountedPrice || 0);
    if (Number.isNaN(regPrice) || regPrice <= 0) {
      return res.status(400).json({ message: 'Regular price must be greater than 0.' });
    }
    if (discPrice > 0 && discPrice >= regPrice) {
      return res.status(400).json({ message: 'Discounted price must be lower than regular price.' });
    }

    const product = await Product.create({
      name: name.trim(),
      category: category.trim(),
      storeId,
      storeName: assignedStoreName,
      managerId: req.user._id,
      description: description?.trim() || '',
      regularPrice: regPrice,
      discountedPrice: discPrice,
      unit: unit?.trim() || '1 kg',
      stockQuantity: Math.max(0, Number(stockQuantity || 0)),
      image: gallery[0],
      images: gallery,
    });

    res.status(201).json({ product });
  } catch (err) {
    next(err);
  }
});

router.patch('/products/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    const product = await Product.findOne({ _id: id, managerId: req.user._id });
    if (!product) {
      return res.status(404).json({ message: 'Product not found in your assigned store.' });
    }

    const fields = [
      'name',
      'category',
      'description',
      'unit',
      'regularPrice',
      'discountedPrice',
      'stockQuantity',
      'image',
      'images',
    ];
    for (const key of fields) {
      if (req.body[key] !== undefined) {
        product[key] = req.body[key];
      }
    }

    await product.save();
    res.json({ product });
  } catch (err) {
    next(err);
  }
});

router.patch('/products/:id/restock', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    const product = await Product.findOne({ _id: id, managerId: req.user._id });
    if (!product) {
      return res.status(404).json({ message: 'Product not found in your assigned store.' });
    }

    if (req.body.addStock !== undefined) {
      const delta = Math.max(1, parseInt(req.body.addStock, 10) || 0);
      product.stockQuantity = Math.max(0, Number(product.stockQuantity || 0) + delta);
    } else if (req.body.stockQuantity !== undefined) {
      const nextStock = parseInt(req.body.stockQuantity, 10);
      if (Number.isNaN(nextStock) || nextStock < 0) {
        return res.status(400).json({ message: 'Stock quantity must be 0 or more.' });
      }
      product.stockQuantity = nextStock;
    } else {
      return res.status(400).json({ message: 'Provide addStock or stockQuantity to restock.' });
    }

    await product.save();
    res.json({ product });
  } catch (err) {
    next(err);
  }
});

router.delete('/products/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: 'Product not found.' });
    }

    const deleted = await Product.findOneAndDelete({ _id: id, managerId: req.user._id });
    if (!deleted) {
      return res.status(404).json({ message: 'Product not found in your assigned store.' });
    }

    res.json({ message: 'Product deleted successfully.' });
  } catch (err) {
    next(err);
  }
});

router.get('/orders', async (req, res, next) => {
  try {
    const orders = await Order.find({ managerId: req.user._id }).sort({ createdAt: -1 });
    res.json({ orders });
  } catch (err) {
    next(err);
  }
});

router.patch('/orders/:id/status', async (req, res, next) => {
  try {
    const { id } = req.params;
    const { orderStatus } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: 'Order not found.' });
    }
    if (!ALLOWED_STATUSES.includes(orderStatus)) {
      return res.status(400).json({ message: 'Invalid order status provided.' });
    }

    const order = await Order.findOneAndUpdate(
      { _id: id, managerId: req.user._id },
      { orderStatus },
      { new: true }
    );

    if (!order) {
      return res.status(404).json({ message: 'Order not found for your store.' });
    }

    await Notification.create({
      recipientId: order.customerId,
      storeId: order.storeId,
      orderId: order._id,
      orderNumber: order.orderNumber,
      type: 'order_status',
      title: `Order ${order.orderNumber} Updated`,
      message: `${order.storeName} updated your order status to "${orderStatus}".`,
      amount: order.totalAmount,
      customerName: order.customerName,
    });

    res.json({ order });
  } catch (err) {
    next(err);
  }
});

export default router;
