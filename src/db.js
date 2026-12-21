import mongoose from 'mongoose';

export function connectDB(uri = process.env.MONGODB_URI) {
  if (typeof uri !== 'string' || uri.trim() === '') {
    throw new Error('MONGODB_URI is required to connect to MongoDB');
  }

  return mongoose.connect(uri);
}
