const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
  orderId: { type: String, required: true, unique: true, index: true },
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  productName: { type: String, required: true, trim: true },
  quantity: { type: Number, required: true, min: 0.01, max: 100 },
  unit: { type: String, required: true, trim: true },
  unitPrice: { type: Number, required: true, min: 0 },
  total: { type: Number, required: true, min: 0 },
  country: { type: String, trim: true, default: '' },
  customerName: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
  customerPhone: { type: String, required: true, trim: true, maxlength: 20 },
  paymentMethod: { type: String, enum: ['Easypaisa', 'JazzCash', 'Bank Account', 'Cash on Delivery'], required: true },
  deliveryLocation: {
    latitude: { type: Number, required: true, min: -90, max: 90 },
    longitude: { type: Number, required: true, min: -180, max: 180 },
    address: { type: String, trim: true, maxlength: 300, default: '' }
  },
  status: { type: String, enum: ['received', 'processing', 'completed', 'cancelled'], default: 'received' },
  cancellationRequested: { type: Boolean, default: false, index: true }
}, { timestamps: true });

module.exports = mongoose.models.Order || mongoose.model('Order', orderSchema);
