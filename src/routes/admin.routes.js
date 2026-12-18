import express from 'express';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Store from '../models/Store.js';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import Transaction from '../models/Transaction.js';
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

export default router;
