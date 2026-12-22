import mongoose from 'mongoose';

const orderConfirmationSchema = new mongoose.Schema(
  {
    confirmationId: { type: String, required: true, unique: true },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    cartFingerprint: { type: String, required: true },
    expiresAt: { type: Date, required: true, index: true },
    usedAt: { type: Date, default: null }
  },
  { collection: 'order_confirmations', timestamps: false, versionKey: false }
);

const OrderConfirmation =
  mongoose.models.OrderConfirmation ||
  mongoose.model('OrderConfirmation', orderConfirmationSchema);

export default OrderConfirmation;
