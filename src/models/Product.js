import mongoose from 'mongoose';

const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      default: '',
      trim: true,
    },
    category: {
      type: String,
      required: true,
      trim: true,
    },
    storeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Store',
      required: true,
      index: true,
    },
    storeName: {
      type: String,
      required: true,
      trim: true,
    },
    managerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    image: {
      type: String,
      required: true,
    },
    images: {
      type: [String],
      default: [],
    },
    unit: {
      type: String,
      required: true,
      default: '1 kg',
      trim: true,
    },
    regularPrice: {
      type: Number,
      required: true,
      min: 0,
    },
    discountedPrice: {
      type: Number,
      default: 0,
      min: 0,
    },
    discount: {
      type: Number,
      default: 0,
      min: 0,
      max: 99,
    },
    stockQuantity: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    availability: {
      type: String,
      enum: ['In Stock', 'Low Stock', 'Out of Stock'],
      default: 'In Stock',
    },
    averageRating: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
    },
    reviewCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    isFeatured: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

productSchema.pre('save', function (next) {
  const cleanGallery = Array.isArray(this.images)
    ? this.images.map((img) => String(img || '').trim()).filter(Boolean).slice(0, 3)
    : [];
  if (cleanGallery.length > 0) {
    this.images = cleanGallery;
    this.image = cleanGallery[0];
  } else if (this.image) {
    this.images = [this.image];
  }

  const reg = Number(this.regularPrice || 0);
  const discPrice = Number(this.discountedPrice || 0);
  if (discPrice > 0 && discPrice < reg) {
    this.discount = Math.round(((reg - discPrice) / reg) * 100);
  } else if (this.discount > 0 && this.discount < 100 && discPrice === 0) {
    this.discountedPrice = Number((reg * (1 - this.discount / 100)).toFixed(2));
  } else {
    this.discountedPrice = 0;
    this.discount = 0;
  }

  const stock = Number(this.stockQuantity || 0);
  if (stock <= 0) {
    this.availability = 'Out of Stock';
  } else if (stock <= 5) {
    this.availability = 'Low Stock';
  } else {
    this.availability = 'In Stock';
  }
  next();
});

export default mongoose.model('Product', productSchema);
