import express from 'express';
import bcrypt from 'bcryptjs';
import { OAuth2Client } from 'google-auth-library';
import User from '../models/User.js';
import Store from '../models/Store.js';
import Product from '../models/Product.js';
import { signToken, verifyToken } from '../middleware/auth.js';

const router = express.Router();
const googleClient = new OAuth2Client();

const sanitizeUser = (user) => ({
  _id: user._id,
  name: user.name,
  email: user.email,
  photoURL: user.photoURL,
  role: user.role,
  status: user.status,
  storeId: user.storeId,
  storeName: user.storeName,
  phone: user.phone,
  address: user.address,
});

const validatePassword = (password) => {
  if (!password || password.length < 6) {
    return 'Password must be at least 6 characters long.';
  }
  if (!/[A-Z]/.test(password)) {
    return 'Password must contain at least one uppercase letter.';
  }
  if (!/[a-z]/.test(password)) {
    return 'Password must contain at least one lowercase letter.';
  }
  return null;
};

router.post('/register', async (req, res, next) => {
  try {
    const { name, email, photoURL, password, role, storeName } = req.body;

    if (!name?.trim() || !email?.trim()) {
      return res.status(400).json({ message: 'Name and email are required.' });
    }

    const passwordError = validatePassword(password);
    if (passwordError) {
      return res.status(400).json({ message: passwordError });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) {
      return res.status(409).json({ message: 'An account with this email already exists.' });
    }

    const assignedRole = role === 'manager' || role === 'store_manager' ? 'manager' : 'customer';
    if (assignedRole === 'manager' && !storeName?.trim()) {
      return res.status(400).json({ message: 'Store Name is required for Store Manager registration.' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      password: hashedPassword,
      photoURL: photoURL?.trim() || '',
      role: assignedRole,
      status: 'active',
      storeName: assignedRole === 'manager' ? storeName.trim() : '',
    });

    if (assignedRole === 'manager') {
      const store = await Store.create({
        name: storeName.trim(),
        managerId: user._id,
        isActive: true,
      });
      user.storeId = store._id;
      await user.save();
    }

    const token = signToken(user);
    res.status(201).json({
      message: 'Account registered successfully.',
      token,
      user: sanitizeUser(user),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email?.trim() || !password) {
      return res.status(400).json({ message: 'Email and password are required.' });
    }

    const user = await User.findOne({ email: email.trim().toLowerCase() })
      .select('+password')
      .lean();
    if (!user || !user.password) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    if (user.role === 'manager' && user.status === 'inactive') {
      return res.status(403).json({
        message: 'Your Store Manager account is currently deactivated. Contact Admin.',
      });
    }

    const token = signToken(user);
    res.json({
      token,
      user: sanitizeUser(user),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/google', async (req, res, next) => {
  try {
    const { idToken, role } = req.body;
    if (!idToken) {
      return res.status(400).json({ message: 'Google ID token is required.' });
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
      return res.status(503).json({ message: 'Google OAuth is not configured on the server.' });
    }

    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: clientId,
    });
    const payload = ticket.getPayload();
    const email = payload?.email?.toLowerCase();

    if (!email) {
      return res.status(400).json({ message: 'Unable to retrieve email from Google account.' });
    }

    let user = await User.findOne({ email });
    if (!user) {
      const assignedRole = role === 'manager' ? 'manager' : 'customer';
      const defaultStoreName =
        assignedRole === 'manager' ? `${payload.name || 'Partner'}'s Fresh Store` : '';

      user = await User.create({
        name: payload.name || 'GreenBasket User',
        email,
        photoURL: payload.picture || '',
        role: assignedRole,
        status: 'active',
        storeName: defaultStoreName,
      });

      if (assignedRole === 'manager') {
        const store = await Store.create({
          name: defaultStoreName,
          managerId: user._id,
          isActive: true,
        });
        user.storeId = store._id;
        await user.save();
      }
    } else if (!user.photoURL && payload.picture) {
      user.photoURL = payload.picture;
      await user.save();
    }

    if (user.role === 'manager' && user.status === 'inactive') {
      return res.status(403).json({
        message: 'Your Store Manager account has been deactivated by an administrator.',
      });
    }

    const token = signToken(user);
    res.json({
      token,
      user: sanitizeUser(user),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/me', verifyToken, (req, res) => {
  res.json({ user: sanitizeUser(req.user) });
});

router.patch('/profile', verifyToken, async (req, res, next) => {
  try {
    const { name, photoURL, phone, address, storeName } = req.body;
    const user = req.user;

    if (name?.trim()) user.name = name.trim();
    if (typeof photoURL === 'string') user.photoURL = photoURL.trim();
    if (typeof phone === 'string') user.phone = phone.trim();
    if (typeof address === 'string') user.address = address.trim();

    if (user.role === 'manager' && storeName?.trim() && storeName.trim() !== user.storeName) {
      user.storeName = storeName.trim();
      if (user.storeId) {
        await Store.findByIdAndUpdate(user.storeId, { name: user.storeName });
        await Product.updateMany({ managerId: user._id }, { storeName: user.storeName });
      }
    }

    await user.save();
    res.json({ user: sanitizeUser(user) });
  } catch (err) {
    next(err);
  }
});

export default router;
