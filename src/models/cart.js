import mongoose from 'mongoose';

const cartItemSchema = new mongoose.Schema(
  {
    dishId: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1, validate: Number.isInteger }
  },
  { _id: false, id: false }
);

const cartSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true
    },
    restaurantId: { type: String, default: null },
    maxTotal: {
      type: Number,
      default: null,
      validate: {
        validator: (value) =>
          value === null || (Number.isFinite(value) && value > 0),
        message: 'maxTotal must be a positive number'
      }
    },
    revision: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },
    items: { type: [cartItemSchema], required: true, default: [] },
    excludeAllergens: { type: [String], required: true, default: [] }
  },
  { collection: 'carts', timestamps: false, versionKey: false }
);

const Cart = mongoose.models.Cart || mongoose.model('Cart', cartSchema);

export default Cart;
