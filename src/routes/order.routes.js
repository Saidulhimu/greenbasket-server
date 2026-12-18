import express from 'express';
import { verifyToken, requireRoles } from '../middleware/auth.js';
import { buildAndCreateOrders } from '../services/orderService.js';

const router = express.Router();

router.post('/', verifyToken, requireRoles('customer'), async (req, res, next) => {
  try {
    const { items, deliveryInfo } = req.body;
    const result = await buildAndCreateOrders({
      user: req.user,
      items,
      deliveryInfo,
      paymentMethod: 'cod',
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
