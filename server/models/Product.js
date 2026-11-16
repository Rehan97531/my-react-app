const mongoose = require('mongoose');

const productSchema = new mongoose.Schema({
  slug: { type: String, required: true, unique: true, index: true },
  name: { type: String, required: true, trim: true },
  category: { type: String, required: true, trim: true, index: true },
  price: { type: Number, required: true, min: 0 },
  unit: { type: String, required: true, trim: true },
  stock: { type: Number, min: 0, default: 0 },
  isAvailable: { type: Boolean, default: false },
  availabilityDate: { type: String, default: '' }
}, { timestamps: true });

module.exports = mongoose.models.Product || mongoose.model('Product', productSchema);
