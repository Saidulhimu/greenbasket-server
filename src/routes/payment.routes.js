import express from 'express';
import Stripe from 'stripe';
import Order from '../models/Order.js';
import Product from '../models/Product.js';
import Transaction from '../models/Transaction.js';
import Notification from '../models/Notification.js';
import { verifyToken, requireRoles } from '../middleware/auth.js';
import { buildAndCreateOrders } from '../services/orderService.js';

const router = express.Router();

const getBaseUrls = (req) => {
  const clientUrl = (process.env.CLIENT_URL || 'http://localhost:5173')
    .split(',')[0]
    .trim()
    .replace(/\/$/, '');
  const serverUrl = (
    process.env.SERVER_URL || `${req.protocol}://${req.get('host')}`
  ).replace(/\/$/, '');
  return { clientUrl, serverUrl };
};

const getStripeClient = () => {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey || !secretKey.startsWith('sk_')) {
    return null;
  }
  return new Stripe(secretKey);
};

router.post('/init', verifyToken, requireRoles('customer'), async (req, res, next) => {
  try {
    const { items, deliveryInfo, couponCode } = req.body;
    const stripe = getStripeClient();

    if (!stripe) {
      return res.status(503).json({
        message:
          'Stripe secret key (STRIPE_SECRET_KEY) is not configured in server .env yet. Please add your Stripe Sandbox key or choose Cash on Delivery.',
      });
    }

    const result = await buildAndCreateOrders({
      user: req.user,
      items,
      deliveryInfo,
      paymentMethod: 'stripe',
      couponCode,
    });

    if (result.totalPayable < 60) {
      await cancelUnpaidOrdersAndRestoreStock(result.masterTransactionId, 'Failed');
      return res.status(400).json({
        message:
          'Online card payment requires at least ৳60 payable after promo discount. Please choose Cash on Delivery for smaller totals.',
      });
    }

    const { serverUrl } = getBaseUrls(req);
    const primaryOrder = result.orders[0];
    const txPrefix = result.masterTransactionId;

    const lineItems = result.orders.flatMap((ord) => {
      const productLines = ord.items.map((item) => ({
        price_data: {
          currency: 'bdt',
          product_data: {
            name: item.name,
            description: `${ord.storeName} (${item.unit})`,
          },
          unit_amount: Math.max(50, Math.round(Number(item.price) * 100)),
        },
        quantity: item.quantity,
      }));

      if (ord.deliveryCharge > 0) {
        productLines.push({
          price_data: {
            currency: 'bdt',
            product_data: {
              name: 'Home Delivery Charge',
              description: ord.storeName,
            },
            unit_amount: Math.round(Number(ord.deliveryCharge) * 100),
          },
          quantity: 1,
        });
      }

      return productLines;
    });

    const sessionPayload = {
      mode: 'payment',
      customer_email: req.user.email,
      line_items: lineItems,
      metadata: {
        tran_id: txPrefix,
        orderNumber: primaryOrder.orderNumber,
        couponCode: result.appliedCoupon?.code || '',
      },
      success_url: `${serverUrl}/api/payments/success?session_id={CHECKOUT_SESSION_ID}&tran_id=${encodeURIComponent(
        txPrefix
      )}&order=${encodeURIComponent(primaryOrder.orderNumber)}`,
      cancel_url: `${serverUrl}/api/payments/cancel?tran_id=${encodeURIComponent(
        txPrefix
      )}&order=${encodeURIComponent(primaryOrder.orderNumber)}`,
    };

    if (result.totalCouponDiscount > 0 && result.appliedCoupon?.code) {
      const stripeCoupon = await stripe.coupons.create({
        amount_off: Math.round(result.totalCouponDiscount * 100),
        currency: 'bdt',
        duration: 'once',
        name: `Promo ${result.appliedCoupon.code}`,
      });
      sessionPayload.discounts = [{ coupon: stripeCoupon.id }];
    }

    const session = await stripe.checkout.sessions.create(sessionPayload);

    res.json({
      url: session.url,
      sessionId: session.id,
      transactionId: txPrefix,
      orderNumber: primaryOrder.orderNumber,
    });
  } catch (err) {
    next(err);
  }
});

const handleSuccess = async (req, res) => {
  const { clientUrl } = getBaseUrls(req);
  const sessionId = req.query.session_id || '';
  const tranId = req.query.tran_id || '';
  const orderNumber = req.query.order || '';

  try {
    const stripe = getStripeClient();
    let isPaid = false;

    if (stripe && sessionId) {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      isPaid = session?.payment_status === 'paid';
    }

    if (tranId && isPaid) {
      const regex = new RegExp(`^${tranId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
      const paidOrders = await Order.find({ transactionId: regex });

      await Promise.all([
        Transaction.updateMany(
          { transactionId: regex },
          { paymentStatus: 'Paid', paidAt: new Date() }
        ),
        Order.updateMany(
          { transactionId: regex },
          { paymentStatus: 'Paid', orderStatus: 'confirm' }
        ),
      ]);

      await Promise.all(
        paidOrders.map((ord) =>
          Notification.create({
            recipientId: ord.managerId,
            storeId: ord.storeId,
            orderId: ord._id,
            orderNumber: ord.orderNumber,
            type: 'new_order',
            title: 'New Paid Order Received',
            message: `${ord.customerName} paid ৳${Number(ord.totalAmount || 0).toFixed(2)} via Stripe for ${ord.orderNumber}.`,
            amount: ord.totalAmount,
            customerName: ord.customerName,
          })
        )
      );

      return res.redirect(
        302,
        `${clientUrl}/payment/success?tran_id=${encodeURIComponent(
          tranId
        )}&order=${encodeURIComponent(orderNumber)}`
      );
    }

    return res.redirect(
      302,
      `${clientUrl}/payment/fail?tran_id=${encodeURIComponent(tranId)}&order=${encodeURIComponent(
        orderNumber
      )}`
    );
  } catch (err) {
    console.error('Stripe callback verification error:', err.message);
    return res.redirect(
      302,
      `${clientUrl}/payment/fail?tran_id=${encodeURIComponent(tranId)}&order=${encodeURIComponent(
        orderNumber
      )}`
    );
  }
};

const cancelUnpaidOrdersAndRestoreStock = async (tranId, paymentStatus = 'Failed') => {
  if (!tranId) return;
  const regex = new RegExp(`^${tranId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
  const orders = await Order.find({ transactionId: regex, paymentStatus: { $ne: 'Paid' } });

  for (const order of orders) {
    if (order.orderStatus !== 'cancel') {
      for (const item of order.items) {
        const product = await Product.findById(item.productId);
        if (product) {
          product.stockQuantity += item.quantity;
          await product.save();
        }
      }
      order.orderStatus = 'cancel';
    }
    order.paymentStatus = paymentStatus;
    await order.save();
  }

  await Transaction.updateMany(
    { transactionId: regex, paymentStatus: { $ne: 'Paid' } },
    { paymentStatus }
  );
};

const handleFail = async (req, res) => {
  const { clientUrl } = getBaseUrls(req);
  const tranId = req.query.tran_id || '';
  const orderNumber = req.query.order || '';

  await cancelUnpaidOrdersAndRestoreStock(tranId, 'Failed');

  return res.redirect(
    302,
    `${clientUrl}/payment/fail?tran_id=${encodeURIComponent(tranId)}&order=${encodeURIComponent(
      orderNumber
    )}`
  );
};

const handleCancel = async (req, res) => {
  const { clientUrl } = getBaseUrls(req);
  const tranId = req.query.tran_id || '';
  const orderNumber = req.query.order || '';

  await cancelUnpaidOrdersAndRestoreStock(tranId, 'Unpaid');

  return res.redirect(
    302,
    `${clientUrl}/payment/cancel?tran_id=${encodeURIComponent(tranId)}&order=${encodeURIComponent(
      orderNumber
    )}`
  );
};

router.get('/success', handleSuccess);
router.post('/success', handleSuccess);
router.get('/fail', handleFail);
router.post('/fail', handleFail);
router.get('/cancel', handleCancel);
router.post('/cancel', handleCancel);

export default router;
