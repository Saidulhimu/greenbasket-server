import 'dotenv/config';
import app from './app.js';
import { connectDB } from './config/db.js';
import { seedIfEmpty } from './seed/seedData.js';

const PORT = process.env.PORT || 5000;

if (process.env.VERCEL !== '1') {
  connectDB()
    .then(() => seedIfEmpty())
    .then(() => {
      app.listen(PORT, () => {
        console.log(`GreenBasket server listening on http://localhost:${PORT}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}

export default app;
