import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      trim: true,
      lowercase: true,
      unique: true,
      sparse: true,
      select: false
    },
    passwordHash: { type: String, select: false },
    tokenHash: { type: String, select: false },
    tokenExpiresAt: { type: Date, select: false },
    diet: {
      type: String,
      required: true,
      enum: ['veg', 'jain', 'eggetarian', 'nonveg']
    },
    allergens: { type: [String], required: true, default: [] },
    budget: { type: Number, required: true, min: 0 },
    city: { type: String, required: true },
    address: {
      type: String,
      required() {
        return Boolean(this.email || this.passwordHash);
      }
    }
  },
  { collection: 'users', timestamps: false, versionKey: false }
);

const User = mongoose.models.User || mongoose.model('User', userSchema);

export default User;
