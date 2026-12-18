import express from 'express';
import Order from '../models/Order.js';
import Transaction from '../models/Transaction.js';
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

router.post('/init', verifyToken, requireRoles('customer'), async (req, res, next) => {
  try {
    const { items, deliveryInfo } = req.body;
    const storeId = process.env.SSLCOMMERZ_STORE_ID;
    const storePass = process.env.SSLCOMMERZ_STORE_PASS;

    if (!storeId || !storePass) {
      return res.status(503).json({
        message:
          'Online payment gateway (SSLCommerz) credentials are not configured in server .env. You can use Cash on Delivery or add your SSLCommerz Sandbox credentials.',
      });
    }

    const result = await buildAndCreateOrders({
      user: req.user,
      items,
      deliveryInfo,
      paymentMethod: 'sslcommerz',
    });

    const { serverUrl } = getBaseUrls(req);
    const primaryOrder = result.orders[0];
    const txPrefix = result.masterTransactionId;

    const sslEndpoint =
      process.env.SSLCOMMERZ_IS_LIVE === 'true'
        ? 'https://securepay.sslcommerz.com/gwprocess/v4/api.php'
        : 'https://sandbox.sslcommerz.com/gwprocess/v4/api.php';

    const formBody = new URLSearchParams({
      store_id: storeId,
      store_passwd: storePass,
      total_amount: String(result.totalPayable),
      currency: 'BDT',
      tran_id: txPrefix,
      success_url: `${serverUrl}/api/payments/success?tran_id=${encodeURIComponent(
        txPrefix
      )}&order=${encodeURIComponent(primaryOrder.orderNumber)}`,
      fail_url: `${serverUrl}/api/payments/fail?tran_id=${encodeURIComponent(
        txPrefix
      )}&order=${encodeURIComponent(primaryOrder.orderNumber)}`,
      cancel_url: `${serverUrl}/api/payments/cancel?tran_id=${encodeURIComponent(
        txPrefix
      )}&order=${encodeURIComponent(primaryOrder.orderNumber)}`,
      ipn_url: `${serverUrl}/api/payments/ipn`,
      shipping_method: 'Home Delivery',
      product_name: 'GreenBasket Grocery Order',
      product_category: 'Groceries',
      product_profile: 'general',
      cus_name: deliveryInfo.customerName,
      cus_email: req.user.email,
      cus_add1: deliveryInfo.deliveryAddress,
      cus_city: 'Dhaka',
      cus_country: 'Bangladesh',
      cus_phone: deliveryInfo.contactNumber,
      ship_name: deliveryInfo.customerName,
      ship_add1: deliveryInfo.deliveryAddress,
      ship_city: 'Dhaka',
      ship_country: 'Bangladesh',
      ship_postcode: '1213',
    });

    const sslResponse = await fetch(sslEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formBody.toString(),
    });
    const sslData = await sslResponse.json();

    if (sslData?.status !== 'SUCCESS' || !sslData?.GatewayPageURL) {
      return res.status(502).json({
        message: sslData?.failedreason || 'Failed to initialize SSLCommerz payment session.',
      });
    }

    res.json({
      url: sslData.GatewayPageURL,
      transactionId: txPrefix,
      orderNumber: primaryOrder.orderNumber,
    });
  } catch (err) {
    next(err);
  }
});

const handleSuccess = async (req, res) => {
  const { clientUrl } = getBaseUrls(req);
  const tranId = req.query.tran_id || req.body?.tran_id || '';
  const orderNumber = req.query.order || '';

  if (tranId) {
    const regex = new RegExp(`^${tranId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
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
  }

  return res.redirect(
    302,
    `${clientUrl}/payment/success?tran_id=${encodeURIComponent(tranId)}&order=${encodeURIComponent(
      orderNumber
    )}`
  );
};

const handleFail = async (req, res) => {
  const { clientUrl } = getBaseUrls(req);
  const tranId = req.query.tran_id || req.body?.tran_id || '';
  const orderNumber = req.query.order || '';

  if (tranId) {
    const regex = new RegExp(`^${tranId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
    await Promise.all([
      Transaction.updateMany({ transactionId: regex }, { paymentStatus: 'Failed' }),
      Order.updateMany({ transactionId: regex }, { paymentStatus: 'Failed' }),
    ]);
  }

  return res.redirect(
    302,
    `${clientUrl}/payment/fail?tran_id=${encodeURIComponent(tranId)}&order=${encodeURIComponent(
      orderNumber
    )}`
  );
};

const handleCancel = async (req, res) => {
  const { clientUrl } = getBaseUrls(req);
  const tranId = req.query.tran_id || req.body?.tran_id || '';
  const orderNumber = req.query.order || '';

  return res.redirect(
    302,
    `${clientUrl}/payment/cancel?tran_id=${encodeURIComponent(tranId)}&order=${encodeURIComponent(
      orderNumber
    )}`
  );
};

router.post('/success', handleSuccess);
router.get('/success', handleSuccess);
router.post('/fail', handleFail);
router.get('/fail', handleFail);
router.post('/cancel', handleCancel);
router.get('/cancel', handleCancel);
router.post('/ipn', (req, res) => res.status(200).json({ received: true }));

export default router;
