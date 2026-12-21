import mongoose from 'mongoose';

const dishSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    restaurant_id: { type: String, required: true, index: true },
    name: { type: String, required: true },
    veg_type: { type: String, required: true },
    jain_friendly: { type: Boolean, required: true },
    spice_level: { type: Number, required: true },
    allergens: { type: [String], required: true, default: undefined },
    price: { type: Number, required: true },
    prep_minutes: { type: Number, required: true },
    rating: { type: Number, required: true }
  },
  { collection: 'dishes', id: false, timestamps: false, versionKey: false }
);

const Dish = mongoose.models.Dish || mongoose.model('Dish', dishSchema);

export default Dish;
