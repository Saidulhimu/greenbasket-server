# GreenBasket — Smart Grocery Marketplace & Delivery System (Server)

Backend REST API for GreenBasket built with Node.js, Express, MongoDB, Mongoose Aggregation Pipelines, Custom JWT, SSLCommerz, and Google Gemini AI.

## Live Website
- **Client Live URL:** _Add your deployed Vercel / Netlify URL here_
- **Client Repository:** https://github.com/Saidulhimu/greenbasket-client

## Purpose
Powers multi-store grocery catalog management, role-based access control (Admin, Store Manager, Normal User), server-side order calculation, SSLCommerz payment callbacks, MongoDB aggregation analytics, and a Gemini-powered Grocery Shopping Assistant.

## Key Features
- **Custom JWT + Google OAuth:** Password hashing with `bcryptjs`, role-based route protection (`admin`, `manager`, `customer`), and Google ID token verification.
- **Advanced Product Querying & Pagination:** Regex search across products/stores/categories, discount & stock filters, sorting, and paginated responses.
- **Store Manager Isolation:** Strict manager-scoped product CRUD and order status management.
- **MongoDB Aggregation Analytics:** Real-time dashboard metrics and revenue trends computed using MongoDB `$match`, `$group`, `$sum`, and `$cond` pipelines.
- **Order & Payment Integration:** Server-side subtotal/discount/delivery calculation, Cash on Delivery, and SSLCommerz initialization + `/success`, `/fail`, `/cancel` callbacks.
- **Gemini AI Grocery Assistant:** Live catalog-aware `POST /api/ai/chat` endpoint with error and rate-limit handling.

## NPM Packages Used
- `express`, `cors`, `dotenv`, `morgan`
- `mongoose`
- `bcryptjs`, `jsonwebtoken`, `google-auth-library`
- `@google/generative-ai`

## Environment Variables
Configure `.env` with:
- `PORT`, `MONGODB_URI`, `JWT_SECRET`, `CLIENT_URL`, `SERVER_URL`
- `GOOGLE_CLIENT_ID`, `GEMINI_API_KEY`
- `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASS`, `SSLCOMMERZ_IS_LIVE`

## Local Setup
```bash
npm install
npm run dev
```
