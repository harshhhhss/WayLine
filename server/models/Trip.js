import mongoose from 'mongoose';

const { Schema } = mongoose;

const stopSchema = new Schema(
  {
    type: { type: String, enum: ['stop', 'lunch'], default: 'stop' },
    order: Number,
    name: String,
    category: String,
    lat: Number,
    lng: Number,
    durationMin: Number,
    priority: Number,
    estCost: Number,
    description: String,
    localName: String,
    travelFromPrevMin: Number,
    startTime: String,
    endTime: String,
    startMin: Number,
    endMin: Number,
    reason: String,
    // Multi-city: which city this stop belongs to.
    cityIndex: Number,
    city: String,
  },
  { _id: false }
);

const daySchema = new Schema(
  {
    day: Number,
    stops: [stopSchema],
    endTime: String,
    endMin: Number,
    totalTravelMin: Number,
    totalCost: Number,
    distanceKm: Number,
    lunch: {
      type: new Schema({ startTime: String, endTime: String }, { _id: false }),
      default: null,
    },
    cityIndex: Number,
    city: String,
    /** "YYYY-MM-DD" when the trip has a start date. */
    date: String,
  },
  { _id: false }
);

const pointSchema = new Schema({ lat: Number, lng: Number }, { _id: false });

const citySchema = new Schema(
  {
    index: Number,
    name: String,
    days: Number,
    anchor: { type: pointSchema, default: null },
    firstDay: Number,
    lastDay: Number,
    startDate: String,
    endDate: String,
  },
  { _id: false }
);

/** One estimated travel option on a leg between two cities. */
const legOptionSchema = new Schema(
  {
    mode: String,
    label: String,
    distanceKm: Number,
    durationMin: Number,
    pricePerPersonINR: Number,
    totalPriceINR: Number,
    currency: String,
    source: String,
    priceBasis: String,
  },
  { _id: false }
);

const travelLegSchema = new Schema(
  {
    from: String,
    to: String,
    fromIndex: Number,
    toIndex: Number,
    straightLineKm: Number,
    recommended: String,
    reason: String,
    options: [legOptionSchema],
    source: String,
    disclaimer: String,
    afterDay: Number,
    date: String,
  },
  { _id: false }
);

/**
 * A checklist row. `status` is the whole point of the feature, so it is the
 * only field with an enum - everything else is free text the traveller owns.
 */
const bookingSchema = new Schema(
  {
    id: { type: String, required: true },
    kind: {
      type: String,
      enum: ['transport', 'stay', 'activity', 'other'],
      default: 'transport',
    },
    status: {
      type: String,
      enum: ['to_book', 'booked', 'skipped'],
      default: 'to_book',
    },
    title: String,
    provider: String,
    confirmation: String,
    notes: String,
    priceINR: Number,
    start: String,
    end: String,
    date: String,
    location: String,
    deepLink: String,
  },
  { _id: false }
);

const tripSchema = new Schema(
  {
    destination: { type: String, required: true, trim: true },
    cities: [citySchema],
    days: { type: Number, required: true, min: 1, max: 20 },
    budget: { type: String, enum: ['low', 'medium', 'high'], required: true },
    pace: {
      type: String,
      enum: ['relaxed', 'balanced', 'packed'],
      required: true,
    },
    interests: [String],

    origin: String,
    travellers: { type: Number, default: 1, min: 1, max: 12 },
    budgetPerPerson: { type: Number, default: null },
    startDate: String,

    itinerary: {
      days: [daySchema],
      unscheduled: [stopSchema],
    },
    travelLegs: [travelLegSchema],

    summary: {
      totalStops: Number,
      totalCost: Number,
      totalDistanceKm: Number,
      totalTravelMin: Number,
    },

    /**
     * The bookings checklist. Stored on the trip rather than in its own
     * collection: it is never queried independently and never grows large.
     */
    bookings: { type: [bookingSchema], default: [] },

    model: String,
  },
  { timestamps: true }
);

tripSchema.index({ createdAt: -1 });

export const Trip = mongoose.models.Trip || mongoose.model('Trip', tripSchema);
export default Trip;
