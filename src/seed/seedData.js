import bcrypt from 'bcryptjs';
import 'dotenv/config';
import { connectDB } from '../config/db.js';
import User from '../models/User.js';
import Store from '../models/Store.js';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import Transaction from '../models/Transaction.js';

export async function seedIfEmpty() {
  const existingUsers = await User.estimatedDocumentCount();
  if (existingUsers > 0) return false;

  const adminPasswordHash = await bcrypt.hash('Mdsaidul', 10);
  const passwordHash = await bcrypt.hash('GreenBasket@2026', 10);

  const admin = await User.create({
    name: 'Md Saidul Islam',
    email: 'mdsaidul@gmail.com',
    password: adminPasswordHash,
    role: 'admin',
    status: 'active',
    photoURL: 'https://ui-avatars.com/api/?name=Md+Saidul&background=0F3D2E&color=fff',
    phone: '+880 1700-111111',
    address: 'Banani Head Office, Dhaka',
  });

  const manager1 = await User.create({
    name: 'Tariq Mahmud',
    email: 'manager@greenbasket.market',
    password: passwordHash,
    role: 'manager',
    status: 'active',
    storeName: 'Banani Fresh Mart',
    photoURL: 'https://ui-avatars.com/api/?name=Tariq+Mahmud&background=16A34A&color=fff',
    phone: '+880 1700-222222',
    address: 'Road 11, Banani, Dhaka',
  });

  const manager2 = await User.create({
    name: 'Nusrat Jahan',
    email: 'nusrat.store@greenbasket.market',
    password: passwordHash,
    role: 'manager',
    status: 'active',
    storeName: 'Dhanmondi Organic Pantry',
    photoURL: 'https://ui-avatars.com/api/?name=Nusrat+Jahan&background=0F3D2E&color=fff',
    phone: '+880 1700-333333',
    address: 'Satmasjid Road, Dhanmondi, Dhaka',
  });

  const store1 = await Store.create({
    name: 'Banani Fresh Mart',
    managerId: manager1._id,
    address: 'Road 11, Banani, Dhaka',
    isActive: true,
  });

  const store2 = await Store.create({
    name: 'Dhanmondi Organic Pantry',
    managerId: manager2._id,
    address: 'Satmasjid Road, Dhanmondi, Dhaka',
    isActive: true,
  });

  manager1.storeId = store1._id;
  manager2.storeId = store2._id;
  await Promise.all([manager1.save(), manager2.save()]);

  const customer = await User.create({
    name: 'Arafat Hossain',
    email: 'customer@greenbasket.market',
    password: passwordHash,
    role: 'customer',
    status: 'active',
    photoURL: 'https://ui-avatars.com/api/?name=Arafat+Hossain&background=0F3D2E&color=fff',
    phone: '+880 1700-444444',
    address: 'House 18, Road 4, Gulshan 1, Dhaka',
  });

  const sampleProducts = [
    {
      name: 'Organic Vine Tomatoes',
      description: 'Hand-picked juicy red tomatoes grown without synthetic pesticides, ideal for curries and salads.',
      category: 'Fresh Produce',
      storeId: store1._id,
      storeName: store1.name,
      managerId: manager1._id,
      image: 'https://images.unsplash.com/photo-1592924357228-91a4daadcfea?auto=format&fit=crop&w=800&q=80',
      unit: '1 kg',
      regularPrice: 120,
      discountedPrice: 95,
      stockQuantity: 45,
    },
    {
      name: 'Baby Spinach Leaves',
      description: 'Crisp triple-washed tender spinach leaves packed fresh every morning.',
      category: 'Fresh Produce',
      storeId: store2._id,
      storeName: store2.name,
      managerId: manager2._id,
      image: 'https://images.unsplash.com/photo-1576045057995-568f588f82fb?auto=format&fit=crop&w=800&q=80',
      unit: '250 g',
      regularPrice: 75,
      discountedPrice: 0,
      stockQuantity: 3,
    },
    {
      name: 'Sweet Red Apples (Fuji)',
      description: 'Crunchy and naturally sweet Fuji apples imported fresh for daily snacking.',
      category: 'Fresh Produce',
      storeId: store1._id,
      storeName: store1.name,
      managerId: manager1._id,
      image: 'https://images.unsplash.com/photo-1560806887-1e4cd0b6cbd6?auto=format&fit=crop&w=800&q=80',
      unit: '1 kg',
      regularPrice: 320,
      discountedPrice: 279,
      stockQuantity: 28,
    },
    {
      name: 'Farm Fresh Whole Milk',
      description: 'Pasteurized rich whole dairy milk from pasture-raised local farms.',
      category: 'Dairy & Eggs',
      storeId: store1._id,
      storeName: store1.name,
      managerId: manager1._id,
      image: 'https://images.unsplash.com/photo-1563636619-e9143da7973b?auto=format&fit=crop&w=800&q=80',
      unit: '1 L',
      regularPrice: 110,
      discountedPrice: 98,
      stockQuantity: 34,
    },
    {
      name: 'Free-Range Brown Eggs',
      description: 'Nutritious farm-fresh brown eggs packed securely in recyclable cartons.',
      category: 'Dairy & Eggs',
      storeId: store2._id,
      storeName: store2.name,
      managerId: manager2._id,
      image: 'https://images.unsplash.com/photo-1582722872445-44dc5f7e3c8f?auto=format&fit=crop&w=800&q=80',
      unit: '12 pcs',
      regularPrice: 165,
      discountedPrice: 0,
      stockQuantity: 22,
    },
    {
      name: 'Greek Natural Yogurt',
      description: 'Creamy unsweetened probiotic yogurt perfect for breakfast bowls and smoothies.',
      category: 'Dairy & Eggs',
      storeId: store2._id,
      storeName: store2.name,
      managerId: manager2._id,
      image: 'https://images.unsplash.com/photo-1488477181946-6428a0291777?auto=format&fit=crop&w=800&q=80',
      unit: '400 g',
      regularPrice: 210,
      discountedPrice: 185,
      stockQuantity: 0,
    },
    {
      name: 'Aged Basmati Rice',
      description: 'Long-grain aromatic basmati rice ideal for biryani, pulao, and everyday meals.',
      category: 'Bakery & Grains',
      storeId: store1._id,
      storeName: store1.name,
      managerId: manager1._id,
      image: 'https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=800&q=80',
      unit: '2 kg',
      regularPrice: 360,
      discountedPrice: 325,
      stockQuantity: 50,
    },
    {
      name: 'Multigrain Sourdough Loaf',
      description: 'Freshly baked artisanal multigrain bread with oats, flax, and sesame crust.',
      category: 'Bakery & Grains',
      storeId: store2._id,
      storeName: store2.name,
      managerId: manager2._id,
      image: 'https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=800&q=80',
      unit: '500 g',
      regularPrice: 180,
      discountedPrice: 0,
      stockQuantity: 4,
    },
    {
      name: 'Boneless Chicken Breast',
      description: 'Hygienically processed tender skinless chicken breast ready for grilling or curry.',
      category: 'Meat & Seafood',
      storeId: store1._id,
      storeName: store1.name,
      managerId: manager1._id,
      image: 'https://images.unsplash.com/photo-1604503468506-a8da13d82791?auto=format&fit=crop&w=800&q=80',
      unit: '1 kg',
      regularPrice: 420,
      discountedPrice: 385,
      stockQuantity: 19,
    },
    {
      name: 'Fresh River Rui Steak Cuts',
      description: 'Cleaned and cut fresh river fish steaks packed chilled for same-day delivery.',
      category: 'Meat & Seafood',
      storeId: store2._id,
      storeName: store2.name,
      managerId: manager2._id,
      image: 'https://images.unsplash.com/photo-1519708227418-c8fd9a32b7a2?auto=format&fit=crop&w=800&q=80',
      unit: '1 kg',
      regularPrice: 490,
      discountedPrice: 0,
      stockQuantity: 14,
    },
    {
      name: 'Extra Virgin Olive Oil',
      description: 'Cold-pressed Mediterranean olive oil rich in antioxidants for cooking and dressings.',
      category: 'Pantry Staples',
      storeId: store2._id,
      storeName: store2.name,
      managerId: manager2._id,
      image: 'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?auto=format&fit=crop&w=800&q=80',
      unit: '500 ml',
      regularPrice: 890,
      discountedPrice: 790,
      stockQuantity: 18,
    },
    {
      name: 'Red Masoor Lentils (Dal)',
      description: 'Cleaned and sorted premium red lentils that cook quickly into comforting dal.',
      category: 'Pantry Staples',
      storeId: store1._id,
      storeName: store1.name,
      managerId: manager1._id,
      image: 'https://images.unsplash.com/photo-1515543904379-3d757afe72e4?auto=format&fit=crop&w=800&q=80',
      unit: '1 kg',
      regularPrice: 155,
      discountedPrice: 0,
      stockQuantity: 60,
    },
    {
      name: 'Pure Sylhet Green Tea',
      description: 'Refreshing single-origin green tea leaves harvested from Sylhet gardens.',
      category: 'Beverages',
      storeId: store2._id,
      storeName: store2.name,
      managerId: manager2._id,
      image: 'https://images.unsplash.com/photo-1564890369478-c89ca6d9cde9?auto=format&fit=crop&w=800&q=80',
      unit: '200 g',
      regularPrice: 260,
      discountedPrice: 220,
      stockQuantity: 25,
    },
    {
      name: 'Cold-Pressed Valencia Orange Juice',
      description: '100% pure squeezed orange juice with no added sugar or preservatives.',
      category: 'Beverages',
      storeId: store1._id,
      storeName: store1.name,
      managerId: manager1._id,
      image: 'https://images.unsplash.com/photo-1621506289937-a8e4df240d0b?auto=format&fit=crop&w=800&q=80',
      unit: '1 L',
      regularPrice: 295,
      discountedPrice: 0,
      stockQuantity: 16,
    },
    {
      name: 'Whole Garam Masala & Cinnamon Pack',
      description: 'Aromatic whole cardamom, cloves, bay leaf, and cinnamon sticks for rich curries.',
      category: 'Snacks & Spices',
      storeId: store1._id,
      storeName: store1.name,
      managerId: manager1._id,
      image: 'https://images.unsplash.com/photo-1596040033229-a9821ebd058d?auto=format&fit=crop&w=800&q=80',
      unit: '200 g',
      regularPrice: 240,
      discountedPrice: 199,
      stockQuantity: 32,
    },
    {
      name: 'Roasted California Almonds',
      description: 'Lightly roasted crunchy almonds ideal for healthy snacking and desserts.',
      category: 'Snacks & Spices',
      storeId: store2._id,
      storeName: store2.name,
      managerId: manager2._id,
      image: 'https://images.unsplash.com/photo-1508061253366-f7da158b6d46?auto=format&fit=crop&w=800&q=80',
      unit: '250 g',
      regularPrice: 450,
      discountedPrice: 399,
      stockQuantity: 20,
    },
  ];

  const products = await Product.create(sampleProducts);

  const sampleOrder1 = await Order.create({
    orderNumber: 'GB-SEED-1001',
    customerId: customer._id,
    customerName: customer.name,
    customerEmail: customer.email,
    storeId: store1._id,
    storeName: store1.name,
    managerId: manager1._id,
    items: [
      {
        productId: products[0]._id,
        name: products[0].name,
        image: products[0].image,
        unit: products[0].unit,
        price: 95,
        quantity: 2,
      },
      {
        productId: products[6]._id,
        name: products[6].name,
        image: products[6].image,
        unit: products[6].unit,
        price: 325,
        quantity: 1,
      },
    ],
    deliveryInfo: {
      customerName: customer.name,
      contactNumber: customer.phone,
      deliveryAddress: customer.address,
    },
    subtotal: 600,
    discount: 85,
    deliveryCharge: 60,
    totalAmount: 575,
    paymentMethod: 'sslcommerz',
    paymentStatus: 'Paid',
    orderStatus: 'Delivered',
    transactionId: 'GBTX-SEED-1001',
  });

  const sampleOrder2 = await Order.create({
    orderNumber: 'GB-SEED-1002',
    customerId: customer._id,
    customerName: customer.name,
    customerEmail: customer.email,
    storeId: store2._id,
    storeName: store2.name,
    managerId: manager2._id,
    items: [
      {
        productId: products[10]._id,
        name: products[10].name,
        image: products[10].image,
        unit: products[10].unit,
        price: 790,
        quantity: 1,
      },
    ],
    deliveryInfo: {
      customerName: customer.name,
      contactNumber: customer.phone,
      deliveryAddress: customer.address,
    },
    subtotal: 890,
    discount: 100,
    deliveryCharge: 60,
    totalAmount: 850,
    paymentMethod: 'cod',
    paymentStatus: 'Unpaid',
    orderStatus: 'pending',
    transactionId: 'GBTX-SEED-1002',
  });

  await Transaction.create([
    {
      transactionId: 'GBTX-SEED-1001',
      orderId: sampleOrder1._id,
      orderNumber: sampleOrder1.orderNumber,
      customerId: customer._id,
      customerName: customer.name,
      customerEmail: customer.email,
      amount: sampleOrder1.totalAmount,
      paymentMethod: 'sslcommerz',
      paymentStatus: 'Paid',
      paidAt: new Date(),
    },
    {
      transactionId: 'GBTX-SEED-1002',
      orderId: sampleOrder2._id,
      orderNumber: sampleOrder2.orderNumber,
      customerId: customer._id,
      customerName: customer.name,
      customerEmail: customer.email,
      amount: sampleOrder2.totalAmount,
      paymentMethod: 'cod',
      paymentStatus: 'Unpaid',
    },
  ]);

  console.log(`Seeded GreenBasket DB (Admin: ${admin.email}, Managers: ${manager1.email}, ${manager2.email})`);
  return true;
}

if (process.argv[1]?.endsWith('seedData.js')) {
  connectDB()
    .then(() => seedIfEmpty())
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Seed error:', err);
      process.exit(1);
    });
}
