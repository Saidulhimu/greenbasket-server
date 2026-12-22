import crypto from 'crypto';
import mongoose from 'mongoose';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import Transaction from '../models/Transaction.js';
import Notification from '../models/Notification.js';
import Coupon from '../models/Coupon.js';

const generateCode = (prefix) =>
  `${prefix}-${Date.now().toString(36).toUpperCase()}-${crypto
    .randomBytes(2)
    .toString('hex')
    .toUpperCase()}`;

export async function validateAndComputeCoupon({ code, subtotal }) {
  const cleanCode = String(code || '').trim().toUpperCase();
  if (!cleanCode) {
    const err = new Error('Please enter a promo coupon code.');
    err.status = 400;
    throw err;
  }

  const coupon = await Coupon.findOne({ code: cleanCode });
  if (!coupon || !coupon.isActive) {
    const err = new Error('This coupon code is invalid or currently inactive.');
    err.status = 404;
    throw err;
  }

  if (coupon.expiresAt && new Date(coupon.expiresAt).getTime() < Date.now()) {
    const err = new Error(`Coupon "${coupon.code}" has expired.`);
    err.status = 400;
    throw err;
  }

  if (coupon.usageLimit > 0 && coupon.usedCount >= coupon.usageLimit) {
    const err = new Error(`Coupon "${coupon.code}" has reached its maximum usage limit.`);
    err.status = 400;
    throw err;
  }

  const orderSubtotal = Number(subtotal || 0);
  if (coupon.minOrderAmount > 0 && orderSubtotal < coupon.minOrderAmount) {
    const err = new Error(
      `Minimum order amount of ৳${coupon.minOrderAmount} is required to use "${coupon.code}".`
    );
    err.status = 400;
    throw err;
  }

  let discountAmount = 0;
  if (coupon.discountType === 'percent') {
    discountAmount = (orderSubtotal * Number(coupon.discountValue || 0)) / 100;
    if (coupon.maxDiscountAmount > 0) {
      discountAmount = Math.min(discountAmount, Number(coupon.maxDiscountAmount));
    }
  } else {
    discountAmount = Number(coupon.discountValue || 0);
  }

  discountAmount = Math.max(0, Math.min(orderSubtotal, Number(discountAmount.toFixed(2))));

  return {
    coupon,
    code: coupon.code,
    title: coupon.title,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    discountAmount,
  };
}

export async function buildAndCreateOrders({
  user,
  items,
  deliveryInfo,
  paymentMethod,
  couponCode = '',
}) {
  if (!Array.isArray(items) || items.length === 0) {
    const err = new Error('Cart items are required to place an order.');
    err.status = 400;
    throw err;
  }

  const fixedCustomerName = user?.name?.trim() || deliveryInfo?.customerName?.trim();

  if (
    !fixedCustomerName ||
    !deliveryInfo?.contactNumber?.trim() ||
    !deliveryInfo?.deliveryAddress?.trim()
  ) {
    const err = new Error('Complete delivery information is required.');
    err.status = 400;
    throw err;
  }

  const productIds = items.map((i) => i.productId).filter((id) => mongoose.Types.ObjectId.isValid(id));
  const dbProducts = await Product.find({ _id: { $in: productIds } });
  const productMap = new Map(dbProducts.map((p) => [p._id.toString(), p]));

  const storeBuckets = new Map();
  let grandSubtotal = 0;

  for (const rawItem of items) {
    const product = productMap.get(String(rawItem.productId));
    if (!product) {
      const err = new Error('One or more selected products are no longer available.');
      err.status = 404;
      throw err;
    }

    const qty = Math.max(1, parseInt(rawItem.quantity, 10) || 1);
    if (product.stockQuantity < qty) {
      const err = new Error(
        `Insufficient stock for "${product.name}". Only ${product.stockQuantity} remaining.`
      );
      err.status = 400;
      throw err;
    }

    const unitRegular = Number(product.regularPrice || 0);
    const unitEffective =
      product.discountedPrice > 0 && product.discountedPrice < unitRegular
        ? Number(product.discountedPrice)
        : unitRegular;

    const lineSubtotal = unitRegular * qty;
    const lineEffective = unitEffective * qty;
    const lineDiscount = Math.max(0, lineSubtotal - lineEffective);
    grandSubtotal += lineEffective;

    const storeKey = product.storeId.toString();
    if (!storeBuckets.has(storeKey)) {
      storeBuckets.set(storeKey, {
        storeId: product.storeId,
        storeName: product.storeName,
        managerId: product.managerId,
        items: [],
        subtotal: 0,
        discount: 0,
        effectiveTotal: 0,
      });
    }

    const bucket = storeBuckets.get(storeKey);
    bucket.items.push({
      productId: product._id,
      name: product.name,
      image: product.image,
      unit: product.unit,
      price: unitEffective,
      quantity: qty,
    });
    bucket.subtotal += lineSubtotal;
    bucket.discount += lineDiscount;
    bucket.effectiveTotal += lineEffective;
  }

  const sharedDeliveryCharge = grandSubtotal >= 1200 ? 0 : 60;

  let appliedCoupon = null;
  let remainingCouponDiscount = 0;
  if (String(couponCode || '').trim()) {
    appliedCoupon = await validateAndComputeCoupon({
      code: couponCode,
      subtotal: grandSubtotal,
    });
    remainingCouponDiscount = appliedCoupon.discountAmount;
  }

  const masterTransactionId = generateCode('GBTX');
  const createdOrders = [];
  const totalBuckets = storeBuckets.size;
  let bucketIndex = 0;

  for (const bucket of storeBuckets.values()) {
    const deliveryCharge = bucketIndex === 0 ? sharedDeliveryCharge : 0;
    bucketIndex += 1;

    let bucketCouponDiscount = 0;
    if (appliedCoupon && remainingCouponDiscount > 0 && grandSubtotal > 0) {
      if (bucketIndex === totalBuckets) {
        bucketCouponDiscount = Math.min(bucket.effectiveTotal, remainingCouponDiscount);
      } else {
        const share = (bucket.effectiveTotal / grandSubtotal) * appliedCoupon.discountAmount;
        bucketCouponDiscount = Math.min(
          bucket.effectiveTotal,
          Number(share.toFixed(2)),
          remainingCouponDiscount
        );
      }
      bucketCouponDiscount = Number(bucketCouponDiscount.toFixed(2));
      remainingCouponDiscount = Number(
        Math.max(0, remainingCouponDiscount - bucketCouponDiscount).toFixed(2)
      );
    }

    const totalAmount = Number(
      Math.max(0, bucket.effectiveTotal - bucketCouponDiscount + deliveryCharge).toFixed(2)
    );
    const orderNumber = generateCode('GB');
    const txId =
      totalBuckets > 1 ? `${masterTransactionId}-${bucketIndex}` : masterTransactionId;

    const order = await Order.create({
      orderNumber,
      customerId: user._id,
      customerName: fixedCustomerName,
      customerEmail: user.email,
      storeId: bucket.storeId,
      storeName: bucket.storeName,
      managerId: bucket.managerId,
      items: bucket.items,
      deliveryInfo: {
        customerName: fixedCustomerName,
        contactNumber: deliveryInfo.contactNumber.trim(),
        deliveryAddress: deliveryInfo.deliveryAddress.trim(),
      },
      subtotal: Number(bucket.subtotal.toFixed(2)),
      discount: Number(bucket.discount.toFixed(2)),
      couponCode: appliedCoupon ? appliedCoupon.code : '',
      couponDiscount: bucketCouponDiscount,
      deliveryCharge,
      totalAmount,
      paymentMethod,
      paymentStatus: 'Unpaid',
      orderStatus: 'pending',
      transactionId: txId,
    });

    await Transaction.create({
      transactionId: txId,
      orderId: order._id,
      orderNumber: order.orderNumber,
      customerId: user._id,
      customerName: order.customerName,
      customerEmail: user.email,
      amount: order.totalAmount,
      paymentMethod,
      paymentStatus: 'Unpaid',
    });

    for (const item of bucket.items) {
      const product = productMap.get(item.productId.toString());
      if (product) {
        product.stockQuantity = Math.max(0, product.stockQuantity - item.quantity);
        await product.save();
      }
    }

    if (paymentMethod === 'cod') {
      await Notification.create({
        recipientId: bucket.managerId,
        storeId: bucket.storeId,
        orderId: order._id,
        orderNumber: order.orderNumber,
        type: 'new_order',
        title: 'New Order Received (COD)',
        message: `${fixedCustomerName} ordered ${bucket.items.length} item(s) worth ৳${order.totalAmount.toFixed(2)}.`,
        amount: order.totalAmount,
        customerName: fixedCustomerName,
      });
    }

    createdOrders.push(order);
  }

  if (appliedCoupon?.coupon) {
    await Coupon.findByIdAndUpdate(appliedCoupon.coupon._id, { $inc: { usedCount: 1 } });
  }

  const totalCouponDiscount = Number(
    createdOrders.reduce((acc, o) => acc + Number(o.couponDiscount || 0), 0).toFixed(2)
  );

  return {
    orders: createdOrders,
    masterTransactionId,
    appliedCoupon: appliedCoupon ? { code: appliedCoupon.code, title: appliedCoupon.title } : null,
    totalCouponDiscount,
    totalPayable: Number(
      createdOrders.reduce((acc, o) => acc + o.totalAmount, 0).toFixed(2)
    ),
  };
}
