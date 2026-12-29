# Product Requirements Document: SweetMoments

**Type:** Fictional business, built as a portfolio and marketing project\
**Author:** Shuddy\
**Status:** Draft v1\
**Note:** SweetMoments does not exist. Everything here is designed to look and behave like a real business so the project demonstrates production-level work. Payments run in test mode only.

## 1. Overview

### 1.1 Product summary

SweetMoments is a premium custom cake and pastry business based in Lagos, selling custom cakes, savoury pastries (meat pies, egg rolls, sausage rolls), small chops and chilled items such as yoghurt and parfaits. The product is a web platform where customers browse cakes, customise an order (size, flavour, message, design reference), pick a delivery or pickup slot, and pay online. An admin dashboard lets the business owner manage products, orders, production capacity and customers.

### 1.2 Problem statement

Most small cake vendors in Lagos take orders through WhatsApp and Instagram DMs. This causes lost orders, unclear pricing, double-booked delivery dates, no order tracking, and no record of customers. Customers cannot easily see prices, availability or design options before messaging.

### 1.3 Solution

A branded storefront with structured custom ordering, real-time slot availability, online payment, order tracking, and a dashboard that replaces the DM-and-notebook workflow.

### 1.4 Why this works as a portfolio piece

It shows a real-world, multi-role system: catalogue, customisation logic, scheduling and capacity, payments, notifications, admin tooling, and strong visual design. It is also easy for non-technical clients (bakeries, restaurants, boutiques) to understand, which makes it good marketing material.

## 2. Goals and Non-Goals

### 2.1 Business goals (fictional but measurable)

- Move 80% of orders from WhatsApp/DMs to the website within 3 months of launch.
- Reduce order-clarification messages per order from roughly 10 to 2 or fewer.
- Eliminate double-booked delivery slots.
- Reach a 3% visitor-to-order conversion rate.

### 2.2 Portfolio goals (real)

- Ship a polished, live, demoable product with seeded realistic data.
- Produce a case study with screenshots, architecture notes and outcomes.
- Use it as a template pitch for bakery, catering and food-business clients.

### 2.3 Non-goals (v1)

- Real payment processing or real deliveries.
- Native mobile apps.
- Multi-branch or multi-vendor support.
- Inventory management of raw ingredients.

## 3. Target Users

### Persona 1: Ada, the gift buyer (primary)

28, works in Lagos, orders birthday and anniversary cakes for friends and family. Wants to see prices upfront, pick a date, pay quickly on her phone, and trust it will arrive on time.

### Persona 2: Mr. Okafor, the event planner

Orders multiple cakes and dessert tables for weddings and corporate events. Needs quotes, bulk ordering and a way to schedule weeks ahead.

### Persona 3: Mrs. Bello, the owner (admin)

Runs the bakery with two bakers and one rider. Needs to see today’s production list, accept or decline orders, block off busy dates and know who has paid.

## 4. Scope

### 4.1 MVP (must have)

1. Storefront: home, shop, product detail, about, contact, FAQ.
2. Product catalogue with categories and filters.
3. Cake customisation on the product page.
4. Cart and checkout (guest and registered).
5. Delivery or pickup scheduling with slot capacity.
6. Online payment (Paystack test mode).
7. Order confirmation emails and order tracking page.
8. User accounts: sign up, login, order history, saved addresses.
9. Admin dashboard: products, orders, slots, customers, basic analytics.

**Also in v1 (moved up from Phase 2):**

- Custom design request with reference image upload and a quote flow (section 5.10).
- WhatsApp click-to-chat and order-status message links (section 5.11).

### 4.2 Phase 2 (should have)

- Coupon codes and discount campaigns.
- Loyalty and referral system.
- Reviews and ratings on delivered orders.
- Automated order-status messages through the WhatsApp Business API (v1 uses message links).
- Blog or inspiration gallery for SEO.

### 4.3 Later (nice to have)

- Event and bulk-order quoting module.
- Gift cards.
- Subscription (weekly cupcakes).
- Multi-language support.

## 5. Functional Requirements

### 5.1 Storefront and catalogue

- Browse by category: Birthday, Wedding, Cupcakes, Cheesecakes, Dessert Boxes, Corporate, Savoury Pastries (meat pie, egg roll, sausage roll), Small Chops, Yoghurt and Parfaits, Snack Boxes.
- Filters: price range, flavour, size, dietary tag (eggless, vegan, sugar-free), occasion.
- Sort: popular, newest, price low to high and high to low.
- Product detail: image gallery, description, price by size, flavour options, lead time, allergen info, reviews.
- Search with suggestions.

### 5.2 Customisation

Cake products support the options below. Pastry and chilled items use a simpler model: fixed pack sizes (for example, box of 6, 12 or 24 meat pies), a variant (beef, chicken, vegetarian; yoghurt flavour and bottle or cup size) and a quantity. They have no message, tier or filling options.

- **Size:** 6 inch, 8 inch, 10 inch, tiered (price changes by size).
- **Flavour:** vanilla, chocolate, red velvet, lemon, coconut, marble.
- **Filling and frosting:** from an admin-defined list, with optional upcharge.
- **Message on cake:** max 40 characters, with live character count.
- **Add-ons:** candles, topper, card, balloons.
- **Notes:** free text up to 300 characters.
- Price recalculates live as options change.
- Each product has a configurable **minimum lead time** (for example, 48 hours for tiered cakes).

### 5.3 Cart and checkout

- Guest carts live in the browser (localStorage), so they cost the server nothing and 100 concurrent shoppers add no backend load. The cart stores only product IDs, selections and quantities, never prices, and the server re-prices every line at checkout. Logged-in carts are stored in the database, and a guest cart merges into it on login.
- Edit or remove items, change quantity.
- Checkout steps: contact details, delivery or pickup, date and time slot, payment, confirmation.
- Delivery fee calculated by zone (Lekki, Ikeja, Yaba, Victoria Island, Mainland, Other with quote).
- Coupon field (Phase 2).

### 5.4 Scheduling and capacity

- Admin defines daily capacity (for example, 12 cakes per day) and time windows (10am–1pm, 1pm–4pm, 4pm–7pm).
- A slot becomes unavailable when capacity is reached. Booking increments the slot with a single atomic SQL update, so two customers cannot take the last place. Capacity is tracked per production line (cakes, hot pastries, chilled items), because a baker’s time on a tiered cake does not compete with a tray of meat pies. Hot pastries are baked to order for same-day or next-day delivery, and chilled items are delivery-only with a cold-pack option.
- Dates earlier than the product’s lead time are disabled.
- Admin can block dates (holidays, fully booked days).
- Slot is held for 10 minutes during checkout and released if unpaid.

### 5.5 Payments

- Paystack integration in test mode, with card and bank transfer options.
- Order is confirmed only after payment webhook verification.
- Failed or abandoned payments leave the order as Pending Payment, and it expires after the hold period.
- Receipt generated per order.

### 5.6 Order lifecycle

Statuses: Pending Payment, Paid, Accepted, In Production, Ready, Out for Delivery, Delivered, Completed, Cancelled, Refunded.

- The customer sees a status timeline on the tracking page.
- Every status change triggers an email notification.
- Customers can cancel up to 48 hours before delivery. After that, cancellation requires admin approval.

### 5.7 Accounts

- Sign up and login with email and password, plus Google sign-in (optional).
- Email verification and password reset through a 6-digit email OTP sent via Brevo (details in section 17.4).
- Saved addresses, order history, reorder button.

### 5.8 Admin dashboard

- **Overview:** today’s orders, revenue, pending actions, upcoming deliveries.
- **Orders:** filter by status and date, view detail, change status, print production sheet.
- **Production view:** calendar and list of cakes due per day with flavours, sizes and notes.
- **Products:** create, edit, archive; manage categories, options, prices, images.
- **Slots and capacity:** set capacity, windows, blocked dates.
- **Customers:** list, order history, notes.
- **Delivery zones:** fees per zone.
- **Analytics:** revenue over time, top products, order volume by day, average order value.
- **Roles:** Owner (full access), Staff (orders and production only).

### 5.9 Notifications

- Email: order confirmation, status updates, delivery reminder (day before), review request (day after).
- Admin email or in-dashboard alert for new orders.

### 5.10 Custom design request and quote flow

A customer who wants a design not on the shop (a themed birthday cake, a wedding cake, a branded corporate order) submits a request instead of checking out, and the owner replies with a price.

**Request form fields:** occasion, date needed, servings, flavour preferences, budget range, design description, delivery zone, contact details, and up to 5 reference images.

**Image uploads:** JPG, PNG or WebP only, 5 MB each, validated by type and size on the server. Files go to private Cloudinary storage (authenticated delivery) and are shown to the owner through short-lived signed URLs. EXIF data is stripped on upload.

**Request statuses:** Submitted, Under Review, Quoted, Accepted, Declined, Expired, Converted to Order.

**Flow:**

1. Customer submits the request and receives a confirmation email with a private link (`/quotes/:token`, an unguessable token).
2. The owner reviews it in the admin dashboard, sets a price, a deposit percentage (default 50%), an expiry (default 72 hours) and optional notes, then sends the quote.
3. The customer sees the quote on the private link and can accept, decline or send a message asking for changes.
4. On acceptance the customer pays the deposit through Paystack, the slot is reserved on payment, and the request converts into a normal order.
5. Unpaid or unanswered quotes expire automatically and release any held slot.

**DesignRequest data:** id, userId or guest contact, occasion, eventDate, servings, budgetRange, description, images\[\], status, quoteAmount, depositPercent, quoteExpiresAt, ownerNotes, messages\[\], orderId.

**Admin additions:** a Quotes tab with a status filter, a quote editor, and a count of requests awaiting a reply on the dashboard overview.

### 5.11 WhatsApp integration

v1 uses plain WhatsApp links (`wa.me`), so it needs no API approval and no per-message cost. Use a dedicated WhatsApp Business number, not a personal one, since the number will be public.

- **Click-to-chat:** a floating button on every page, plus “Ask about this cake” on product pages and “Need help?” at checkout. Each link opens WhatsApp with a prefilled message containing the product name and page URL.
- **Order help link:** the confirmation page and confirmation email include a “Message us about this order” link prefilled with the order number.
- **Status messages from admin:** each order in the dashboard has a “Message customer on WhatsApp” button that opens the customer’s chat with a prefilled message for the current status (Accepted, Ready, Out for Delivery, Delivered). The owner taps send. Checkout collects the customer’s phone number in international format for this.
- **Later:** replace the manual send with automated status messages through the WhatsApp Business API.

## 6. User Flows

**Customer, primary flow:** Home, Shop, Product, Customise, Add to cart, Checkout, Pick slot, Pay, Confirmation, Track order.

**Admin, daily flow:** Login, Dashboard, Review new orders, Accept, Open production view, Update statuses through the day, Mark delivered.

## 7. Data Model (high level)

- **User:** id, name, email, phone, passwordHash, role, addresses\[\], createdAt
- **Category:** id, name, slug, image
- **Product:** id, name, slug, description, categoryId, images\[\], productType (cake, pastry or chilled), basePrice, sizes\[{name, price}\], packSizes\[{qty, price}\], variants\[\], flavours\[\], fillings\[\], addOns\[\], leadTimeHours, dietaryTags\[\], isActive
- **Order:** id, orderNumber, userId or guest info, items\[{productId, selections, notes, price}\], subtotal, deliveryFee, total, fulfilment (delivery or pickup), address, slotDate, slotWindow, status, paymentStatus, paymentRef, createdAt
- **Slot:** date, window, capacity, booked
- **DeliveryZone:** id, name, fee
- **Review:** id, orderId, productId, rating, comment
- **Coupon (Phase 2):** code, type, value, expiry, usageLimit

## 8. Technical Requirements

### 8.1 Proposed stack

- **Frontend:** Next.js (App Router, server-rendered product pages), Tailwind CSS, React Query, React Hook Form + Zod.
- **Backend:** Node.js and Express, REST API, JWT auth with refresh tokens, Prisma ORM (raw SQL through Prisma for the atomic slot-booking update).
- **Database:** Neon (serverless PostgreSQL), accessed only from the Express API. The API keeps its own JWT auth. Orders, slots and quotes are relational and need transactions, which Postgres handles well. Neon scales to zero when idle and wakes on the next query, so the demo stays live without manual restarts, and database branches let you test slot and payment logic on a copy of the seed data.
- **Payments:** Paystack (test mode) with webhook verification.
- **Email:** Brevo (transactional email API) for order emails and OTP codes.
- **Images:** Cloudinary for product images and customer reference uploads (signed direct uploads, private delivery for reference images).
- **Hosting:** Frontend on Vercel, API on Render, Railway or AWS, database on Neon.

### 8.2 API surface (examples)

- `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`
- `GET /products`, `GET /products/:slug`
- `GET /slots?date=`, `POST /slots/hold`
- `POST /orders`, `GET /orders/:id`, `GET /orders/track/:orderNumber`
- `POST /payments/initialize`, `POST /payments/webhook`
- Admin: `GET/POST/PATCH /admin/products`, `GET/PATCH /admin/orders`, `PUT /admin/slots`, `GET /admin/analytics`

### 8.3 Non-functional requirements

- **Performance:** Lighthouse performance 90+ on mobile; images lazy-loaded and optimised.
- **Responsive:** Mobile-first, since most customers will order from phones.
- **Security:** Hashed passwords, input validation, rate limiting, role-based access control, webhook signature verification, no card data stored.
- **Accessibility:** WCAG AA contrast, keyboard navigation, alt text.
- **SEO:** Server-rendered or pre-rendered product pages, meta tags, structured data (Product schema).
- **Reliability:** Idempotent order and payment handling, so a repeated webhook never double-confirms an order.

## 9. Design Direction

- **Brand feel:** Warm, premium, modern, approachable. Think boutique patisserie, not supermarket bakery.
- **Palette:** Cream, deep burgundy (red velvet), soft blush pink, gold accent.
- **Typography:** An elegant serif for headings and a clean sans for body text.
- **Imagery:** Large, high-quality cake photography with generous whitespace.
- **Key screens to design first:** Home, product detail with customiser, checkout, order tracking, admin production view.

## 10. Content and Seed Data

A portfolio project lives or dies on realistic content. Prepare:

- 20 to 30 products across all categories, with real-looking descriptions and prices in naira.
- 5 to 8 demo orders in different statuses.
- 10 to 15 reviews.
- Brand copy: about story, FAQ, delivery policy, terms.
- A demo admin login and a demo customer login shown on a “Try the demo” page.
- Image sources: royalty-free photos (Unsplash, Pexels) or AI-generated images. Keep a note of licences.

## 11. Success Metrics

**Product metrics (fictional targets):** conversion rate, average order value, repeat order rate, percentage of orders paid online.

**Portfolio metrics (real):**

- Live demo link and public GitHub repo with a strong README.
- Case study published on your portfolio site.
- Used as a pitch piece in at least 5 outreach messages to local food businesses.
- Shared as content (LinkedIn, X, Instagram) at least 4 times.

## 12. Milestones

| Phase | Deliverable | Estimate |
| --- | --- | --- |
| 1. Discovery and design | Brand, wireframes, UI designs | 1 week |
| 2. Foundation | Auth, database, product catalogue, admin product CRUD | 1.5 weeks |
| 3. Ordering core | Customiser, cart, slots and capacity, checkout | 2 weeks |
| 4. Payments and orders | Paystack flow, webhooks, order lifecycle, emails | 1 week |
| 5. Admin tools | Orders, production view, analytics | 1 week |
| 6. Polish and launch | Testing, seed data, SEO, performance, deployment | 1 week |
| 7. Marketing | Case study, demo video, social posts, outreach | Ongoing |

Moving custom-design quotes and WhatsApp links into v1 adds about 1 to 1.5 weeks, so plan for roughly 8.5 to 9 weeks in total.

## 13. Risks and Mitigations

- **Scope creep:** Hold to the MVP list. Move anything else to Phase 2.
- **Looks fake because of weak content:** Invest in photography, copy and seed data before launch.
- **Capacity and slot logic bugs:** Write tests for slot holding, expiry and concurrent bookings, since this is the most impressive and most fragile part.
- **Payment edge cases:** Use idempotent webhook handling and test failed, abandoned and duplicate payments.
- **Misleading people:** Add a visible “Demo project, not a real business” notice in the footer and on checkout, and use test-mode payments only, so nobody thinks they are buying a real cake.

## 14. Marketing the Project

1. **Case study:** Problem, approach, key technical decisions (slot capacity, payment webhooks), screenshots, outcome.
2. **Demo video:** 60 to 90 seconds showing a customer order and the admin production view.
3. **Short posts:** Build-in-public updates during the build, then a launch post.
4. **Outreach:** Message real bakeries and food vendors with “I built this concept, I can build one for you.”
5. **Repo quality:** Clean README with architecture diagram, setup steps, and screenshots.

## 15. Open Questions

- Should the owner price custom-design quotes manually only, or should the customer also see an instant estimate range?
- Is a 10-minute slot hold long enough for bank-transfer payments, or should transfers get a longer hold?
- Which sender address or domain will Brevo emails come from, given the business is fictional? It needs SPF and DKIM set up so messages do not land in spam.

## 16. Database Schema (Prisma)

This schema covers the v1 scope: catalogue, customisation, cart, orders, slot capacity, payments, custom-design quotes and auth. Reviews and coupons are Phase 2 and are left out on purpose.

**Conventions:** all money is stored as integers in kobo (Paystack’s unit), so there are no floating-point errors. Order items snapshot the product name, size, price and selections at purchase time, so later edits to the catalogue never change past orders. Dates are stored in UTC, with Africa/Lagos used for display.

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider  = "postgresql"
  url       = env("DATABASE_URL") // Neon pooled connection
  directUrl = env("DIRECT_URL")   // Neon direct connection, used for migrations
}

enum Role           { CUSTOMER STAFF OWNER }
enum ProductType    { CAKE PASTRY CHILLED }
enum ProductionLine { CAKES HOT_PASTRIES CHILLED }
enum OptionGroup    { FLAVOUR FILLING FROSTING ADD_ON VARIANT }
enum Fulfilment     { DELIVERY PICKUP }
enum TimeWindow     { MORNING AFTERNOON EVENING } // 10-1, 1-4, 4-7
enum PaymentStatus  { UNPAID PARTIALLY_PAID PAID FAILED REFUNDED }
enum PaymentKind    { FULL DEPOSIT BALANCE }
enum BookingStatus  { HELD CONFIRMED RELEASED }
enum MessageSender  { CUSTOMER OWNER }
enum OrderStatus {
  PENDING_PAYMENT PAID ACCEPTED IN_PRODUCTION READY
  OUT_FOR_DELIVERY DELIVERED COMPLETED CANCELLED REFUNDED
}
enum QuoteStatus {
  SUBMITTED UNDER_REVIEW QUOTED ACCEPTED DECLINED EXPIRED CONVERTED
}

// ---------- Users and auth ----------

model User {
  id            String   @id @default(cuid())
  name          String
  email         String   @unique
  phone         String?
  passwordHash  String
  role          Role     @default(CUSTOMER)
  emailVerified Boolean  @default(false)
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt

  addresses      Address[]
  cart           Cart?
  orders         Order[]
  designRequests DesignRequest[]
  refreshTokens  RefreshToken[]
}

model RefreshToken {
  id        String    @id @default(cuid())
  userId    String
  tokenHash String    @unique
  expiresAt DateTime
  revokedAt DateTime?
  createdAt DateTime  @default(now())
  user      User      @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId])
}

model DeliveryZone {
  id       String  @id @default(cuid())
  name     String  @unique
  fee      Int     // kobo
  isActive Boolean @default(true)

  addresses      Address[]
  orders         Order[]
  designRequests DesignRequest[]
}

model Address {
  id        String  @id @default(cuid())
  userId    String
  label     String  // Home, Office
  line1     String
  line2     String?
  zoneId    String
  phone     String?
  isDefault Boolean @default(false)
  user      User         @relation(fields: [userId], references: [id], onDelete: Cascade)
  zone      DeliveryZone @relation(fields: [zoneId], references: [id])

  @@index([userId])
}

enum OtpPurpose { EMAIL_VERIFY PASSWORD_RESET }

model OtpCode {
  id         String     @id @default(cuid())
  email      String
  purpose    OtpPurpose
  codeHash   String     // never store the code itself
  attempts   Int        @default(0)
  expiresAt  DateTime
  consumedAt DateTime?
  createdAt  DateTime   @default(now())

  @@index([email, purpose, createdAt])
}

// ---------- Catalogue ----------

model Category {
  id        String    @id @default(cuid())
  name      String
  slug      String    @unique
  image     String?
  sortOrder Int       @default(0)
  products  Product[]
}

model Product {
  id             String         @id @default(cuid())
  name           String
  slug           String         @unique
  description    String
  categoryId     String
  productType    ProductType
  productionLine ProductionLine
  images         String[]
  basePrice      Int            // kobo, shown as "from" price
  leadTimeHours  Int            @default(24)
  dietaryTags    String[]       // eggless, vegan, sugar-free
  allergens      String[]
  isActive       Boolean        @default(true)
  createdAt      DateTime       @default(now())
  updatedAt      DateTime       @updatedAt

  category   Category        @relation(fields: [categoryId], references: [id])
  sizes      ProductSize[]   // cake sizes or pack sizes (box of 6, 12, 24)
  options    ProductOption[] // flavours, fillings, add-ons, variants
  cartItems  CartItem[]
  orderItems OrderItem[]

  @@index([categoryId, isActive])
}

model ProductSize {
  id        String @id @default(cuid())
  productId String
  name      String // "8 inch", "Box of 12"
  price     Int    // kobo
  servings  Int?
  sortOrder Int    @default(0)
  product   Product    @relation(fields: [productId], references: [id], onDelete: Cascade)
  cartItems CartItem[]

  @@index([productId])
}

model ProductOption {
  id         String      @id @default(cuid())
  productId  String
  group      OptionGroup
  name       String      // "Red velvet", "Beef", "Candles"
  priceDelta Int         @default(0) // kobo
  isActive   Boolean     @default(true)
  product    Product     @relation(fields: [productId], references: [id], onDelete: Cascade)

  @@index([productId, group])
}

// ---------- Cart (logged-in users; guest carts stay in localStorage) ----------

model Cart {
  id        String     @id @default(cuid())
  userId    String     @unique
  updatedAt DateTime   @updatedAt
  user      User       @relation(fields: [userId], references: [id], onDelete: Cascade)
  items     CartItem[]
}

model CartItem {
  id            String  @id @default(cuid())
  cartId        String
  productId     String
  sizeId        String
  quantity      Int     @default(1)
  selections    Json    // array of ProductOption ids
  messageOnCake String?
  notes         String?
  cart          Cart        @relation(fields: [cartId], references: [id], onDelete: Cascade)
  product       Product     @relation(fields: [productId], references: [id])
  size          ProductSize @relation(fields: [sizeId], references: [id])

  @@index([cartId])
}

// ---------- Orders ----------

model Order {
  id             String        @id @default(cuid())
  orderNumber    String        @unique // e.g. SM-240815-0042
  userId         String?       // null for guest checkout
  contactName    String
  contactEmail   String
  contactPhone   String        // international format, used for WhatsApp links
  fulfilment     Fulfilment
  deliveryAddress String?
  zoneId         String?
  slotDate       DateTime      @db.Date
  slotWindow     TimeWindow
  subtotal       Int           // kobo
  deliveryFee    Int           @default(0)
  total          Int
  amountPaid     Int           @default(0)
  status         OrderStatus   @default(PENDING_PAYMENT)
  paymentStatus  PaymentStatus @default(UNPAID)
  notes          String?
  createdAt      DateTime      @default(now())
  updatedAt      DateTime      @updatedAt

  user          User?           @relation(fields: [userId], references: [id])
  zone          DeliveryZone?   @relation(fields: [zoneId], references: [id])
  items         OrderItem[]
  payments      Payment[]
  statusEvents  OrderStatusEvent[]
  slotBookings  SlotBooking[]
  designRequest DesignRequest?

  @@index([status, slotDate])
  @@index([userId])
  @@index([contactEmail])
}

model OrderItem {
  id            String  @id @default(cuid())
  orderId       String
  productId     String
  productName   String  // snapshot
  sizeName      String  // snapshot
  unitPrice     Int     // kobo, snapshot, includes option price changes
  quantity      Int
  selections    Json    // snapshot: [{ group, name, priceDelta }]
  messageOnCake String?
  notes         String?
  order         Order   @relation(fields: [orderId], references: [id], onDelete: Cascade)
  product       Product @relation(fields: [productId], references: [id])

  @@index([orderId])
}

model OrderStatusEvent {
  id        String      @id @default(cuid())
  orderId   String
  status    OrderStatus
  note      String?
  actorId   String?     // staff or owner who made the change
  createdAt DateTime    @default(now())
  order     Order       @relation(fields: [orderId], references: [id], onDelete: Cascade)

  @@index([orderId, createdAt])
}

// ---------- Capacity and slots ----------

model Slot {
  id       String         @id @default(cuid())
  date     DateTime       @db.Date
  window   TimeWindow
  line     ProductionLine
  capacity Int
  booked   Int            @default(0)
  isBlocked Boolean       @default(false)
  bookings SlotBooking[]

  @@unique([date, window, line])
}

model SlotBooking {
  id        String        @id @default(cuid())
  slotId    String
  orderId   String
  quantity  Int
  status    BookingStatus @default(HELD)
  expiresAt DateTime      // hold expiry, used by the cleanup job
  slot      Slot          @relation(fields: [slotId], references: [id])
  order     Order         @relation(fields: [orderId], references: [id], onDelete: Cascade)

  @@index([status, expiresAt])
  @@index([orderId])
}

// ---------- Payments ----------

model Payment {
  id        String        @id @default(cuid())
  orderId   String
  kind      PaymentKind   @default(FULL)
  provider  String        @default("paystack")
  reference String        @unique
  amount    Int           // kobo
  status    PaymentStatus @default(UNPAID)
  paidAt    DateTime?
  createdAt DateTime      @default(now())
  order     Order         @relation(fields: [orderId], references: [id])

  @@index([orderId])
}

model PaymentWebhookEvent {
  id              String    @id @default(cuid())
  providerEventId String    @unique // makes webhook handling idempotent
  type            String
  payload         Json
  processedAt     DateTime?
  createdAt       DateTime  @default(now())
}

// ---------- Custom design requests and quotes ----------

model DesignRequest {
  id             String      @id @default(cuid())
  token          String      @unique // random 32-byte value for the private /quotes/:token link
  userId         String?
  contactName    String
  contactEmail   String
  contactPhone   String
  occasion       String
  eventDate      DateTime    @db.Date
  servings       Int
  budgetMin      Int?        // kobo
  budgetMax      Int?
  flavourNotes   String?
  description    String
  zoneId         String?
  status         QuoteStatus @default(SUBMITTED)
  quoteAmount    Int?        // kobo
  depositPercent Int         @default(50)
  quoteExpiresAt DateTime?
  ownerNotes     String?
  orderId        String?     @unique // set when the quote converts to an order
  createdAt      DateTime    @default(now())
  updatedAt      DateTime    @updatedAt

  user     User?                  @relation(fields: [userId], references: [id])
  zone     DeliveryZone?          @relation(fields: [zoneId], references: [id])
  order    Order?                 @relation(fields: [orderId], references: [id])
  images   DesignRequestImage[]
  messages DesignRequestMessage[]

  @@index([status, quoteExpiresAt])
}

model DesignRequestImage {
  id         String        @id @default(cuid())
  requestId  String
  storageKey String        // Cloudinary public ID, never a public URL
  mimeType   String
  sizeBytes  Int
  request    DesignRequest @relation(fields: [requestId], references: [id], onDelete: Cascade)

  @@index([requestId])
}

model DesignRequestMessage {
  id        String        @id @default(cuid())
  requestId String
  sender    MessageSender
  body      String
  createdAt DateTime      @default(now())
  request   DesignRequest @relation(fields: [requestId], references: [id], onDelete: Cascade)

  @@index([requestId, createdAt])
}
```

### Design notes

- **Atomic slot booking:** Prisma cannot express this update, so use a raw query. If it updates zero rows, the slot is full or blocked, so return an error to the customer:

  `UPDATE "Slot" SET booked = booked + $1 WHERE id = $2 AND NOT "isBlocked" AND booked + $1 <= capacity`
- **Safety net:** add a check constraint in a migration (`CHECK (booked >= 0 AND booked <= capacity)`), so a bug in application code can never overbook a slot.
- **Hold expiry:** a scheduled job releases `SlotBooking` rows that are still `HELD` after `expiresAt`, decrements `Slot.booked`, and marks unpaid orders as cancelled.
- **Capacity per line:** an order with a cake and a tray of meat pies creates two `SlotBooking` rows, one per production line, for the same date and window.
- **Idempotent payments:** the webhook handler inserts into `PaymentWebhookEvent` first. If the event ID already exists, it stops, so a repeated Paystack webhook never confirms an order twice.
- **Snapshots:** `OrderItem` copies the name, size, price and selections, so archiving or repricing a product never rewrites history.
- **Guest orders:** `userId` is null and the contact fields identify the customer. Order tracking uses the order number plus email.
- **WhatsApp:** no extra tables are needed in v1. `contactPhone` is stored in international format, and the dashboard builds the `wa.me` links from it.
- **Prisma version:** check the current Prisma docs for where the connection URLs go. As far as I know, newer major versions move them out of `schema.prisma` into a `prisma.config.ts` file.
- **Phase 2 additions:** `Review` (order, product, rating, comment) and `Coupon` (code, type, value, expiry, usage limit) can be added later as separate migrations.

## 17. API Behaviour: Filtering, Caching and Rate Limiting

### 17.1 Filtering, sorting and pagination (the API is the source of truth)

`GET /api/v1/products` accepts these query parameters, all validated with Zod (unknown parameters are rejected):

- `category` (slug), `type` (cake, pastry, chilled), `dietary` (repeatable), `flavour`, `minPrice` and `maxPrice` (kobo), `q` (search text)
- `sort`: popular, newest, price\_asc, price\_desc
- `page` and `pageSize` (default 12, maximum 48)

The response returns the items, pagination metadata, and **facet counts** (how many products match each category and dietary tag under the current filters), so the filter panel always shows accurate numbers. Filtered columns are indexed.

**Frontend pattern:** filter state lives in the URL query string, which makes filtered views shareable and crawlable. Next.js Server Components fetch the first page from the API on the server, React Query hydrates that data on the client, and changing a filter updates the URL and refetches from the API. The client never filters or sorts a list itself, and never decides prices or availability. Any price shown in the UI is a display value, and the server re-validates it when the cart syncs and at checkout.

### 17.2 Caching

| Data | Strategy |
| --- | --- |
| Catalogue lists, product detail, categories, delivery zones | Public CDN caching with `Cache-Control: public, s-maxage=60, stale-while-revalidate=300` and ETags. The Next.js fetch cache is tagged by `products` and `product:<slug>`. When the owner edits a product, the API calls a protected revalidation route on the web app, so changes appear within seconds. |
| Slot availability | Not cached at the CDN. React Query uses a short stale time (about 15 seconds), and the atomic booking query is always the final check. |
| Cart, checkout, orders, quotes, account, admin | `Cache-Control: private, no-store`. |
| Auth, payments, webhooks | Never cached. |

React Query stale times on the client: 60 seconds for catalogue data, zero for carts and orders. There is no Redis cache for the catalogue in v1. Add one only if measurements show a need.

Rule: never cache anything that varies by user.

### 17.3 Rate limiting and abuse protection

Serverless instances do not share memory, so an in-memory limiter would not work. Use **Upstash Redis** with `@upstash/ratelimit` (sliding window). Key by client IP (read from `x-forwarded-for`, with Express `trust proxy` configured), and by email for auth routes.

| Route group | Starting limit |
| --- | --- |
| Login, register, refresh, forgot password | 5 per minute per IP and email, 20 per hour per IP |
| Public catalogue reads | 120 per minute per IP |
| Slot hold and order creation | 10 per minute per IP, and at most 3 active holds per IP |
| Payment initialisation | 5 per minute per IP |
| Custom design request submit | 3 per hour per IP, plus a captcha |
| Upload signature endpoint | 10 per hour per IP, maximum 5 images per request, type and size enforced in the signature parameters |
| Admin routes | 60 per minute per user |
| Paystack webhook | Not limited by IP. Protected by signature verification. |

The cap on active holds matters because a bot could otherwise reserve every slot for 10 minutes at a time. Exceeding a limit returns HTTP 429 with a `Retry-After` header and the error code `RATE_LIMITED`.

If Redis is unreachable, public reads fail open, and auth, checkout and uploads fail closed.

Other protections: Helmet, strict CORS, a 100 KB JSON body limit, Zod validation on every input, bcrypt password hashing, refresh token rotation, and Cloudflare Turnstile on sign-up and the design request form.

### 17.4 Email, OTP and IP rate limiting

**Email provider:** Brevo, called from the Express API with an API key kept in environment variables. Emails sent: OTP codes, order confirmation, status updates, delivery reminder, and quote notifications. Use a verified sender address. As far as I know, sending from a free Gmail address often lands in spam, so use a domain you own with SPF and DKIM configured.

**OTP rules (email verification and password reset):**

- 6-digit code generated with `crypto.randomInt`, never `Math.random`.
- Stored hashed in the `OtpCode` table (see section 16), never in plain text.
- Valid for 10 minutes. A maximum of 5 wrong attempts, after which the code is invalidated.
- Requesting a new code invalidates earlier ones, with a 60-second resend cooldown.
- Compare codes in constant time.
- Responses never reveal whether an email address is registered.

**OTP rate limits:** sending a code is limited to 3 per 10 minutes per email and 10 per hour per IP. Verifying is limited to 10 per 10 minutes per IP, on top of the 5-attempt cap per code.

**IP rate limiting, in three layers:**

1. **Global safety net:** 300 requests per minute per IP across the whole API.
2. **Route group limits:** the table in section 17.3, keyed by IP.
3. **Auth and OTP routes:** keyed by IP and email together, so an attacker cannot rotate IPs to hammer one account, or rotate emails from one IP.

Behind Vercel, read the client IP from `x-forwarded-for` (or `x-real-ip`) with Express `trust proxy` configured, and treat an IPv6 address as one client per /64 range. Vercel’s own firewall rules can be added as an outer layer later.
