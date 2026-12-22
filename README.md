# GreenBasket — Smart Grocery Marketplace & Delivery System (Server)

Backend REST API for **GreenBasket**, built with Node.js, Express, MongoDB, Mongoose Aggregation Pipelines, Custom JWT, Google OAuth, Stripe Checkout, and Google Gemini AI.

## Live Links & Repositories
- **Client Live Website:** [https://greenbasket-bazar.vercel.app](https://greenbasket-bazar.vercel.app)
- **Server Live API:** [https://greenbasket-server-indol.vercel.app](https://greenbasket-server-indol.vercel.app)
- **Server Repository:** [https://github.com/Saidulhimu/greenbasket-server](https://github.com/Saidulhimu/greenbasket-server)
- **Client Repository:** [https://github.com/Saidulhimu/greenbasket-client](https://github.com/Saidulhimu/greenbasket-client)

## Purpose
Powers multi-store grocery catalog CRUD, role-based access control (Admin, Store Manager, Customer), server-side order and promo coupon calculations, Stripe Checkout payment verification and callbacks, real-time notifications, MongoDB aggregation analytics, and a catalog-aware Gemini Grocery Shopping Assistant.

## Key Features
- **Authentication & Role-Based Authorization:** Custom JWT (`jsonwebtoken`), `bcryptjs` password hashing, Google ID token verification (`google-auth-library`), and strict role guards (`admin`, `manager`, `customer`).
- **Advanced Product Search, Filtering & Pagination:** Regex search across products, stores, categories, and descriptions; discount and stock filtering; sorting; and server-side pagination (`GET /api/products`).
- **Verified Buyer Reviews & Wishlist:** Delivered-order verification before allowing product ratings/reviews (locking reviewer identity strictly to the authenticated database user) and MongoDB-backed customer wishlists.
- **Store Manager Isolation & Quick Restock:** Strictly scoped product management, quick `+5` / `+15` stock replenishment (`PATCH /api/manager/products/:id/restock`), and store-only order status transitions.
- **MongoDB Aggregation Analytics:** Dashboard metrics, inventory breakdowns, order summaries, and daily revenue trends powered by MongoDB `$match`, `$group`, `$sum`, and `$cond` pipelines.
- **Orders, Coupons & Stripe Payments:** Server-side subtotal, product discount, promo coupon validation, free-delivery threshold (`৳1,200+`), stock reservation/restoration, Cash on Delivery, and Stripe Checkout (`/api/payments/init`, `/success`, `/fail`, `/cancel`).
- **Real-Time Notifications & Gemini AI:** Order creation, status updates, and Admin promo coupon broadcasts stored in MongoDB alongside a rate-limit-safe `POST /api/ai/chat` Gemini assistant endpoint.

## NPM Packages Used
- `express`, `cors`, `dotenv`, `morgan`
- `mongoose`, `stripe`
- `bcryptjs`, `jsonwebtoken`, `google-auth-library`
- `@google/generative-ai`

## Environment Variables
Create a `.env` file in the server root directory:
```env
PORT=5000
NODE_ENV=development
MONGODB_URI=your_mongodb_atlas_uri
JWT_SECRET=your_jwt_secret
JWT_EXPIRES_IN=7d
CLIENT_URL=http://localhost:5173
SERVER_URL=http://localhost:5000
GOOGLE_CLIENT_ID=your_google_oauth_client_id
GEMINI_API_KEY=your_gemini_api_key
STRIPE_SECRET_KEY=your_stripe_secret_key
```

## Local Setup
```bash
npm install
npm run seed
npm run dev
```
