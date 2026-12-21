import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    diet: {
      type: String,
      required: true,
      enum: ['veg', 'jain', 'eggetarian', 'nonveg']
    },
    allergens: { type: [String], required: true, default: [] },
    budget: { type: Number, required: true, min: 0 },
    city: { type: String, required: true },
    address: { type: String, required: true }
  },
  { collection: 'users', timestamps: false, versionKey: false }
);

const User = mongoose.models.User || mongoose.model('User', userSchema);

export default User;
