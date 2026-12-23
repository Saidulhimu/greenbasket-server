import dns from 'dns';
import mongoose from 'mongoose';

let cachedConnection = null;
let connectionPromise = null;

export async function connectDB() {
  if (cachedConnection && mongoose.connection.readyState === 1) {
    return cachedConnection;
  }

  if (connectionPromise) {
    return connectionPromise;
  }

  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error('MONGODB_URI is not defined in environment variables.');
  }

  const options = {
    maxPoolSize: 10,
    minPoolSize: 1,
    serverSelectionTimeoutMS: 8000,
    socketTimeoutMS: 30000,
  };

  connectionPromise = (async () => {
    try {
      cachedConnection = await mongoose.connect(uri, options);
    } catch (err) {
      // Fallback to public DNS resolvers when local ISP/Windows DNS blocks SRV lookups
      if (
        String(err?.code || err?.message).includes('ECONNREFUSED') ||
        String(err?.message).includes('querySrv')
      ) {
        dns.setServers(['8.8.8.8', '1.1.1.1']);
        cachedConnection = await mongoose.connect(uri, options);
      } else {
        throw err;
      }
    }

    console.log(`MongoDB connected: ${mongoose.connection.host}`);
    return cachedConnection;
  })();

  try {
    return await connectionPromise;
  } finally {
    connectionPromise = null;
  }
}
