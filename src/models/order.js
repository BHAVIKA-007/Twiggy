import mongoose from 'mongoose';

const orderItemSchema = new mongoose.Schema(
  {
    dishId: { type: String, required: true },
    name: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
    unitPrice: { type: Number, required: true, min: 0 },
    lineTotal: { type: Number, required: true, min: 0 }
  },
  { _id: false, id: false }
);

const destinationSchema = new mongoose.Schema(
  {
    city: { type: String, required: true },
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 }
  },
  { _id: false, id: false }
);

const orderSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    confirmationId: { type: String, required: true, unique: true },
    restaurantId: { type: String, required: true },
    restaurantName: { type: String, required: true },
    items: { type: [orderItemSchema], required: true },
    city: { type: String, required: true },
    deliveryAddress: { type: String, required: true },
    destination: { type: destinationSchema, required: true },
    total: { type: Number, required: true, min: 0 },
    etaMinutes: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
    cancelledAt: { type: Date },
    status: {
      type: String,
      required: true,
      enum: [
        'PLACED',
        'ACCEPTED',
        'PREPARING',
        'OUT_FOR_DELIVERY',
        'DELIVERED',
        'CANCELLED'
      ],
      default: 'PLACED'
    },
    createdAt: { type: Date, required: true, default: Date.now }
  },
  { collection: 'orders', timestamps: false, versionKey: false }
);

const Order = mongoose.models.Order || mongoose.model('Order', orderSchema);

export default Order;
