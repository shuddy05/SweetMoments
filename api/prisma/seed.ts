// NOTE: All SweetMoments catalogue, pricing, zone, and account data in this file
// is fictional and created for a demo portfolio project (not a real business).
import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { z } from "zod";
import {
  OptionGroup,
  PrismaClient,
  ProductionLine,
  ProductType,
  Role,
} from "../src/generated/prisma/client.js";

const PLACEHOLDER_IMAGE_URL = "/images/placeholder-product.svg";

const seedEnvSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  OWNER_EMAIL: z.string().email("OWNER_EMAIL must be a valid email address"),
  OWNER_PASSWORD: z
    .string()
    .min(8, "OWNER_PASSWORD must be at least 8 characters"),
});

const parsedEnv = seedEnvSchema.safeParse(process.env);
if (!parsedEnv.success) {
  const issues = parsedEnv.error.issues
    .map((issue) => `  - ${issue.path.join(".") || "env"}: ${issue.message}`)
    .join("\n");
  console.error(
    `Invalid or missing environment variables for seeding:\n${issues}\nCheck api/.env against api/.env.example.`,
  );
  process.exit(1);
}

const seedEnv = parsedEnv.data;

const DELIVERY_ZONES: ReadonlyArray<{ name: string; fee: number }> = [
  { name: "Lekki", fee: 350_000 },
  { name: "Victoria Island", fee: 350_000 },
  { name: "Yaba", fee: 300_000 },
  { name: "Ikeja", fee: 400_000 },
  { name: "Mainland", fee: 450_000 },
  { name: "Other", fee: 0 },
];

interface SeedCategory {
  name: string;
  slug: string;
  sortOrder: number;
}

interface SeedSize {
  name: string;
  price: number; // kobo
  servings: number | null;
  sortOrder: number;
}

interface SeedOption {
  group: OptionGroup;
  name: string;
  priceDelta: number; // kobo (>= 0)
  sortOrder: number;
  isDefault: boolean;
}

interface SeedProduct {
  name: string;
  slug: string;
  categorySlug: string;
  description: string;
  productType: ProductType;
  productionLine: ProductionLine;
  leadTimeHours: number;
  dietaryTags: string[];
  allergens: string[];
  sizes: SeedSize[];
  options: SeedOption[];
}

function buildOptions(
  group: OptionGroup,
  items: ReadonlyArray<{ name: string; priceDelta: number }>,
  defaultName: string | null,
): SeedOption[] {
  if (defaultName === null) {
    return items.map((item, idx) => ({
      group,
      name: item.name,
      priceDelta: item.priceDelta,
      sortOrder: idx + 1,
      isDefault: false,
    }));
  }

  const defaultItem = items.find((item) => item.name === defaultName);
  if (!defaultItem) {
    throw new Error(`Default option "${defaultName}" missing in group ${group}`);
  }

  const rest = items.filter((item) => item.name !== defaultName);
  return [
    {
      group,
      name: defaultItem.name,
      priceDelta: 0,
      sortOrder: 1,
      isDefault: true,
    },
    ...rest.map((item, idx) => ({
      group,
      name: item.name,
      priceDelta: item.priceDelta,
      sortOrder: idx + 2,
      isDefault: false,
    })),
  ];
}

const CATEGORIES: ReadonlyArray<SeedCategory> = [
  { name: "Birthday Cakes", slug: "birthday-cakes", sortOrder: 1 },
  { name: "Wedding Cakes", slug: "wedding-cakes", sortOrder: 2 },
  { name: "Cupcakes", slug: "cupcakes", sortOrder: 3 },
  { name: "Cheesecakes", slug: "cheesecakes", sortOrder: 4 },
  { name: "Savoury Pastries", slug: "savoury-pastries", sortOrder: 5 },
  { name: "Small Chops", slug: "small-chops", sortOrder: 6 },
  { name: "Yoghurt and Parfaits", slug: "yoghurt-and-parfaits", sortOrder: 7 },
  { name: "Snack Boxes", slug: "snack-boxes", sortOrder: 8 },
];

const BASE_CAKE_FLAVOURS = [
  { name: "Vanilla", priceDelta: 0 },
  { name: "Chocolate", priceDelta: 0 },
  { name: "Red Velvet", priceDelta: 150_000 },
  { name: "Marble", priceDelta: 100_000 },
  { name: "Lemon", priceDelta: 100_000 },
  { name: "Coconut", priceDelta: 150_000 },
] as const;

const BASE_CAKE_FILLINGS = [
  { name: "Whipped Vanilla Buttercream", priceDelta: 0 },
  { name: "Cream Cheese", priceDelta: 200_000 },
  { name: "Dark Chocolate Ganache", priceDelta: 250_000 },
  { name: "Salted Caramel", priceDelta: 200_000 },
  { name: "Mixed Berry Compote", priceDelta: 200_000 },
] as const;

const BASE_CAKE_FROSTINGS = [
  { name: "Swiss Meringue Buttercream", priceDelta: 0 },
  { name: "Cream Cheese Frosting", priceDelta: 150_000 },
  { name: "Smooth Fondant Finish", priceDelta: 400_000 },
] as const;

const CAKE_ADD_ONS: SeedOption[] = buildOptions(
  OptionGroup.ADD_ON,
  [
    { name: "Candles", priceDelta: 150_000 },
    { name: "Handwritten Card", priceDelta: 100_000 },
    { name: "Acrylic Topper", priceDelta: 350_000 },
    { name: "Mini Balloons", priceDelta: 300_000 },
  ],
  null,
);

function buildCakeOptions(params: {
  defaultFlavour: string;
  defaultFilling: string;
  defaultFrosting: string;
  flavourOverrides?: ReadonlyArray<{ name: string; priceDelta: number }>;
  fillingOverrides?: ReadonlyArray<{ name: string; priceDelta: number }>;
  frostingOverrides?: ReadonlyArray<{ name: string; priceDelta: number }>;
}): SeedOption[] {
  return [
    ...buildOptions(
      OptionGroup.FLAVOUR,
      params.flavourOverrides ?? BASE_CAKE_FLAVOURS,
      params.defaultFlavour,
    ),
    ...buildOptions(
      OptionGroup.FILLING,
      params.fillingOverrides ?? BASE_CAKE_FILLINGS,
      params.defaultFilling,
    ),
    ...buildOptions(
      OptionGroup.FROSTING,
      params.frostingOverrides ?? BASE_CAKE_FROSTINGS,
      params.defaultFrosting,
    ),
    ...CAKE_ADD_ONS,
  ];
}

const BEEF_FIRST_VARIANTS: SeedOption[] = buildOptions(
  OptionGroup.VARIANT,
  [
    { name: "Beef", priceDelta: 0 },
    { name: "Chicken", priceDelta: 50_000 },
    { name: "Vegetarian", priceDelta: 0 },
  ],
  "Beef",
);

const CHICKEN_FIRST_VARIANTS: SeedOption[] = buildOptions(
  OptionGroup.VARIANT,
  [
    { name: "Chicken", priceDelta: 0 },
    { name: "Beef", priceDelta: 0 },
    { name: "Vegetarian", priceDelta: 0 },
  ],
  "Chicken",
);

const VEGETARIAN_FIRST_VARIANTS: SeedOption[] = buildOptions(
  OptionGroup.VARIANT,
  [
    { name: "Vegetarian", priceDelta: 0 },
    { name: "Chicken", priceDelta: 50_000 },
    { name: "Beef", priceDelta: 50_000 },
  ],
  "Vegetarian",
);

const YOGHURT_FLAVOURS: SeedOption[] = buildOptions(
  OptionGroup.FLAVOUR,
  [
    { name: "Vanilla", priceDelta: 0 },
    { name: "Strawberry", priceDelta: 20_000 },
    { name: "Mango", priceDelta: 20_000 },
    { name: "Coconut", priceDelta: 20_000 },
    { name: "Lemon", priceDelta: 0 },
  ],
  "Vanilla",
);

const CHILLED_ADD_ONS: SeedOption[] = buildOptions(
  OptionGroup.ADD_ON,
  [
    { name: "Insulated Cold Pack", priceDelta: 100_000 },
    { name: "Extra Toasted Granola", priceDelta: 50_000 },
  ],
  null,
);

const PRODUCTS: ReadonlyArray<SeedProduct> = [
  // ---------- Birthday Cakes (4) ----------
  {
    name: "Classic Red Velvet Celebration Cake",
    slug: "classic-red-velvet-celebration-cake",
    categorySlug: "birthday-cakes",
    description:
      "Three tender cocoa-kissed red velvet sponge layers paired with our signature tangy cream cheese buttercream. Finished with fine crimson crumb detailing and piped rosettes for effortless birthday table presence. Baked fresh in our Lagos kitchen to hold its structure in warm weather.",
    productType: ProductType.CAKE,
    productionLine: ProductionLine.CAKES,
    leadTimeHours: 48,
    dietaryTags: [],
    allergens: ["wheat", "eggs", "dairy"],
    sizes: [
      { name: "6 inch", price: 2_800_000, servings: 10, sortOrder: 1 },
      { name: "8 inch", price: 4_200_000, servings: 18, sortOrder: 2 },
      { name: "10 inch", price: 5_800_000, servings: 28, sortOrder: 3 },
    ],
    options: buildCakeOptions({
      defaultFlavour: "Red Velvet",
      defaultFilling: "Cream Cheese",
      defaultFrosting: "Cream Cheese Frosting",
      flavourOverrides: [
        { name: "Red Velvet", priceDelta: 0 },
        { name: "Vanilla", priceDelta: 0 },
        { name: "Chocolate", priceDelta: 0 },
        { name: "Marble", priceDelta: 100_000 },
        { name: "Lemon", priceDelta: 100_000 },
        { name: "Coconut", priceDelta: 150_000 },
      ],
      fillingOverrides: [
        { name: "Cream Cheese", priceDelta: 0 },
        { name: "Whipped Vanilla Buttercream", priceDelta: 0 },
        { name: "Dark Chocolate Ganache", priceDelta: 200_000 },
        { name: "Salted Caramel", priceDelta: 200_000 },
        { name: "Mixed Berry Compote", priceDelta: 200_000 },
      ],
      frostingOverrides: [
        { name: "Cream Cheese Frosting", priceDelta: 0 },
        { name: "Swiss Meringue Buttercream", priceDelta: 0 },
        { name: "Smooth Fondant Finish", priceDelta: 400_000 },
      ],
    }),
  },
  {
    name: "Double Chocolate Fudge Birthday Cake",
    slug: "double-chocolate-fudge-birthday-cake",
    categorySlug: "birthday-cakes",
    description:
      "Rich dark cocoa sponge layered with silky whipped fudge ganache and a satin chocolate glaze drip. Crafted without eggs while keeping an ultra-moist, bakery-soft crumb that chocolate lovers come back for. Ideal for milestone birthdays and office celebrations.",
    productType: ProductType.CAKE,
    productionLine: ProductionLine.CAKES,
    leadTimeHours: 48,
    dietaryTags: ["eggless"],
    allergens: ["wheat", "dairy", "soy"],
    sizes: [
      { name: "6 inch", price: 3_000_000, servings: 10, sortOrder: 1 },
      { name: "8 inch", price: 4_500_000, servings: 18, sortOrder: 2 },
      { name: "10 inch", price: 6_200_000, servings: 28, sortOrder: 3 },
    ],
    options: buildCakeOptions({
      defaultFlavour: "Chocolate",
      defaultFilling: "Dark Chocolate Ganache",
      defaultFrosting: "Swiss Meringue Buttercream",
      flavourOverrides: [
        { name: "Chocolate", priceDelta: 0 },
        { name: "Marble", priceDelta: 100_000 },
        { name: "Red Velvet", priceDelta: 150_000 },
        { name: "Vanilla", priceDelta: 0 },
        { name: "Coconut", priceDelta: 150_000 },
        { name: "Lemon", priceDelta: 100_000 },
      ],
      fillingOverrides: [
        { name: "Dark Chocolate Ganache", priceDelta: 0 },
        { name: "Salted Caramel", priceDelta: 150_000 },
        { name: "Whipped Vanilla Buttercream", priceDelta: 0 },
        { name: "Cream Cheese", priceDelta: 150_000 },
        { name: "Mixed Berry Compote", priceDelta: 150_000 },
      ],
    }),
  },
  {
    name: "Vanilla Berry Crown Birthday Cake",
    slug: "vanilla-berry-crown-birthday-cake",
    categorySlug: "birthday-cakes",
    description:
      "Madagascar vanilla bean sponge stacked with house-simmered berry compote and lightly whipped Swiss meringue buttercream. Topped with a neat crown of fresh seasonal berries and delicate gold leaf flecks. Available in single tiers or a showstopping two-tier option for bigger parties.",
    productType: ProductType.CAKE,
    productionLine: ProductionLine.CAKES,
    leadTimeHours: 48,
    dietaryTags: [],
    allergens: ["wheat", "eggs", "dairy"],
    sizes: [
      { name: "6 inch", price: 2_600_000, servings: 10, sortOrder: 1 },
      { name: "8 inch", price: 4_000_000, servings: 18, sortOrder: 2 },
      { name: "10 inch", price: 5_500_000, servings: 28, sortOrder: 3 },
      { name: "2-Tier (6 + 8 inch)", price: 9_200_000, servings: 35, sortOrder: 4 },
    ],
    options: buildCakeOptions({
      defaultFlavour: "Vanilla",
      defaultFilling: "Mixed Berry Compote",
      defaultFrosting: "Swiss Meringue Buttercream",
      fillingOverrides: [
        { name: "Mixed Berry Compote", priceDelta: 0 },
        { name: "Whipped Vanilla Buttercream", priceDelta: 0 },
        { name: "Cream Cheese", priceDelta: 200_000 },
        { name: "Salted Caramel", priceDelta: 200_000 },
        { name: "Dark Chocolate Ganache", priceDelta: 250_000 },
      ],
    }),
  },
  {
    name: "Citrus & Coconut Island Cake",
    slug: "citrus-coconut-island-cake",
    categorySlug: "birthday-cakes",
    description:
      "Bright zested lemon and toasted coconut sponge layered with silky dairy-free coconut cream frosting. Made completely plant-based and eggless without sacrificing height, flavour, or celebratory polish. A refreshing crowd-pleaser for daytime brunches and garden birthdays.",
    productType: ProductType.CAKE,
    productionLine: ProductionLine.CAKES,
    leadTimeHours: 48,
    dietaryTags: ["eggless", "vegan"],
    allergens: ["wheat", "tree nuts"],
    sizes: [
      { name: "6 inch", price: 2_700_000, servings: 10, sortOrder: 1 },
      { name: "8 inch", price: 4_100_000, servings: 18, sortOrder: 2 },
      { name: "10 inch", price: 5_600_000, servings: 28, sortOrder: 3 },
    ],
    options: buildCakeOptions({
      defaultFlavour: "Coconut",
      defaultFilling: "Whipped Coconut Cream",
      defaultFrosting: "Coconut Cream Frosting",
      flavourOverrides: [
        { name: "Coconut", priceDelta: 0 },
        { name: "Lemon", priceDelta: 0 },
        { name: "Vanilla", priceDelta: 0 },
        { name: "Chocolate", priceDelta: 0 },
        { name: "Marble", priceDelta: 100_000 },
        { name: "Red Velvet", priceDelta: 150_000 },
      ],
      fillingOverrides: [
        { name: "Whipped Coconut Cream", priceDelta: 0 },
        { name: "Mixed Berry Compote", priceDelta: 150_000 },
        { name: "Salted Caramel", priceDelta: 200_000 },
        { name: "Dark Chocolate Ganache", priceDelta: 200_000 },
      ],
      frostingOverrides: [
        { name: "Coconut Cream Frosting", priceDelta: 0 },
        { name: "Smooth Fondant Finish", priceDelta: 400_000 },
      ],
    }),
  },

  // ---------- Wedding Cakes (2) ----------
  {
    name: "Ivory Pearl Two-Tier Wedding Cake",
    slug: "ivory-pearl-two-tier-wedding-cake",
    categorySlug: "wedding-cakes",
    description:
      "An understated ivory buttercream tiered cake accented with hand-placed edible sugar pearls and soft palette-knife texture. Built on internal dowels for safe Lagos delivery across Lekki, VI, and the Mainland. Choose your preferred sponge and filling combination for a timeless reception centerpiece.",
    productType: ProductType.CAKE,
    productionLine: ProductionLine.CAKES,
    leadTimeHours: 72,
    dietaryTags: [],
    allergens: ["wheat", "eggs", "dairy"],
    sizes: [
      { name: "2-Tier (6 + 8 inch)", price: 8_500_000, servings: 35, sortOrder: 1 },
      { name: "2-Tier (8 + 10 inch)", price: 10_500_000, servings: 55, sortOrder: 2 },
      { name: "3-Tier (6 + 8 + 10 inch)", price: 12_000_000, servings: 75, sortOrder: 3 },
    ],
    options: buildCakeOptions({
      defaultFlavour: "Vanilla",
      defaultFilling: "Whipped Vanilla Buttercream",
      defaultFrosting: "Swiss Meringue Buttercream",
    }),
  },
  {
    name: "Golden Bloom Tiered Celebration Cake",
    slug: "golden-bloom-tiered-celebration-cake",
    categorySlug: "wedding-cakes",
    description:
      "Smooth satin-finished tiers dressed with warm champagne-gold accents and handcrafted wafer-paper florals. Baked eggless so every guest at your engagement, traditional introduction, or reception can enjoy a slice. Requires 72 hours notice for careful assembly and chilling.",
    productType: ProductType.CAKE,
    productionLine: ProductionLine.CAKES,
    leadTimeHours: 72,
    dietaryTags: ["eggless"],
    allergens: ["wheat", "dairy"],
    sizes: [
      { name: "2-Tier (6 + 8 inch)", price: 9_500_000, servings: 35, sortOrder: 1 },
      { name: "3-Tier (6 + 8 + 10 inch)", price: 12_000_000, servings: 75, sortOrder: 2 },
    ],
    options: buildCakeOptions({
      defaultFlavour: "Vanilla",
      defaultFilling: "Whipped Vanilla Buttercream",
      defaultFrosting: "Swiss Meringue Buttercream",
    }),
  },

  // ---------- Cupcakes (3) ----------
  {
    name: "Signature Assorted Cupcake Box",
    slug: "signature-assorted-cupcake-box",
    categorySlug: "cupcakes",
    description:
      "A curated box of our best-selling vanilla, chocolate, red velvet, and marble cupcakes crowned with tall buttercream swirls. Each box is neatly packed in a windowed presentation carton ready for gifting or office sharing. Add a custom card or candles at checkout.",
    productType: ProductType.CAKE,
    productionLine: ProductionLine.CAKES,
    leadTimeHours: 48,
    dietaryTags: [],
    allergens: ["wheat", "eggs", "dairy"],
    sizes: [
      { name: "Box of 6", price: 1_500_000, servings: 6, sortOrder: 1 },
      { name: "Box of 12", price: 2_800_000, servings: 12, sortOrder: 2 },
      { name: "Box of 24", price: 5_200_000, servings: 24, sortOrder: 3 },
    ],
    options: [
      ...buildOptions(OptionGroup.FLAVOUR, BASE_CAKE_FLAVOURS, "Vanilla"),
      ...CAKE_ADD_ONS,
    ],
  },
  {
    name: "Red Velvet Cream Cheese Cupcakes",
    slug: "red-velvet-cream-cheese-cupcakes",
    categorySlug: "cupcakes",
    description:
      "Plush red velvet cupcakes baked in crisp white liners and topped with generous ribbons of cool cream cheese frosting. Lightly dusted with red velvet crumbs for a boutique patisserie finish. Popular for bridal showers, birthdays, and thoughtful thank-you gifts.",
    productType: ProductType.CAKE,
    productionLine: ProductionLine.CAKES,
    leadTimeHours: 48,
    dietaryTags: [],
    allergens: ["wheat", "eggs", "dairy"],
    sizes: [
      { name: "Box of 6", price: 1_650_000, servings: 6, sortOrder: 1 },
      { name: "Box of 12", price: 3_100_000, servings: 12, sortOrder: 2 },
      { name: "Box of 24", price: 5_800_000, servings: 24, sortOrder: 3 },
    ],
    options: [
      ...buildOptions(
        OptionGroup.FLAVOUR,
        [
          { name: "Red Velvet", priceDelta: 0 },
          { name: "Chocolate", priceDelta: 0 },
          { name: "Vanilla", priceDelta: 0 },
        ],
        "Red Velvet",
      ),
      ...CAKE_ADD_ONS,
    ],
  },
  {
    name: "Vegan Dark Cocoa Cupcakes",
    slug: "vegan-dark-cocoa-cupcakes",
    categorySlug: "cupcakes",
    description:
      "Deep espresso-kissed dark chocolate cupcakes piped with whipped plant-based fudge frosting and cacao nibs. Completely eggless and dairy-free while staying moist for days. Packaged in gift-ready boxes for inclusive workplace and family celebrations.",
    productType: ProductType.CAKE,
    productionLine: ProductionLine.CAKES,
    leadTimeHours: 48,
    dietaryTags: ["eggless", "vegan"],
    allergens: ["wheat", "soy"],
    sizes: [
      { name: "Box of 6", price: 1_700_000, servings: 6, sortOrder: 1 },
      { name: "Box of 12", price: 3_200_000, servings: 12, sortOrder: 2 },
      { name: "Box of 24", price: 6_000_000, servings: 24, sortOrder: 3 },
    ],
    options: [
      ...buildOptions(
        OptionGroup.FLAVOUR,
        [
          { name: "Chocolate", priceDelta: 0 },
          { name: "Vanilla", priceDelta: 0 },
          { name: "Coconut", priceDelta: 100_000 },
        ],
        "Chocolate",
      ),
      ...CAKE_ADD_ONS,
    ],
  },

  // ---------- Cheesecakes (3) ----------
  {
    name: "Baked Vanilla Bean Cheesecake",
    slug: "baked-vanilla-bean-cheesecake",
    categorySlug: "cheesecakes",
    description:
      "Slow-baked velvety cream cheese custard speckled with real vanilla pods on a buttery digestive biscuit crust. Chilled overnight for clean, decadent slices that pair effortlessly with fresh berries or coffee. A refined alternative to sponge cake for intimate dinners.",
    productType: ProductType.CAKE,
    productionLine: ProductionLine.CAKES,
    leadTimeHours: 48,
    dietaryTags: [],
    allergens: ["wheat", "eggs", "dairy"],
    sizes: [
      { name: "6 inch", price: 3_200_000, servings: 8, sortOrder: 1 },
      { name: "8 inch", price: 4_800_000, servings: 14, sortOrder: 2 },
      { name: "10 inch", price: 6_500_000, servings: 20, sortOrder: 3 },
    ],
    options: [
      ...buildOptions(
        OptionGroup.FLAVOUR,
        [
          { name: "Vanilla", priceDelta: 0 },
          { name: "Lemon", priceDelta: 100_000 },
        ],
        "Vanilla",
      ),
      ...CAKE_ADD_ONS,
    ],
  },
  {
    name: "Biscoff Caramel Swirl Cheesecake",
    slug: "biscoff-caramel-swirl-cheesecake",
    categorySlug: "cheesecakes",
    description:
      "No-bake eggless spiced biscuit cheesecake set over a caramelized Lotus cookie base and glazed with melted Biscoff spread. Ringed with whipped cream rosettes and whole biscuit accents for an unmistakable crunch. Delivered chilled and ready to slice.",
    productType: ProductType.CAKE,
    productionLine: ProductionLine.CAKES,
    leadTimeHours: 48,
    dietaryTags: ["eggless"],
    allergens: ["wheat", "dairy", "soy"],
    sizes: [
      { name: "6 inch", price: 3_500_000, servings: 8, sortOrder: 1 },
      { name: "8 inch", price: 5_200_000, servings: 14, sortOrder: 2 },
      { name: "10 inch", price: 7_000_000, servings: 20, sortOrder: 3 },
    ],
    options: [
      ...buildOptions(
        OptionGroup.FLAVOUR,
        [
          { name: "Vanilla", priceDelta: 0 },
          { name: "Chocolate", priceDelta: 150_000 },
        ],
        "Vanilla",
      ),
      ...CAKE_ADD_ONS,
    ],
  },
  {
    name: "No-Sugar-Added Berry Cheesecake",
    slug: "no-sugar-added-berry-cheesecake",
    categorySlug: "cheesecakes",
    description:
      "Lightly sweetened with stevia-monk fruit blend and finished with a tart hibiscus-berry glaze over a toasted oat-and-almond base. Crafted eggless and sugar-free for guests watching refined sugar intake without skipping dessert. Balanced, creamy, and refreshing.",
    productType: ProductType.CAKE,
    productionLine: ProductionLine.CAKES,
    leadTimeHours: 48,
    dietaryTags: ["eggless", "sugar-free"],
    allergens: ["dairy", "tree nuts"],
    sizes: [
      { name: "6 inch", price: 3_600_000, servings: 8, sortOrder: 1 },
      { name: "8 inch", price: 5_400_000, servings: 14, sortOrder: 2 },
      { name: "10 inch", price: 7_200_000, servings: 20, sortOrder: 3 },
    ],
    options: [
      ...buildOptions(
        OptionGroup.FLAVOUR,
        [
          { name: "Vanilla", priceDelta: 0 },
          { name: "Lemon", priceDelta: 100_000 },
        ],
        "Vanilla",
      ),
      ...CAKE_ADD_ONS,
    ],
  },

  // ---------- Savoury Pastries (4) ----------
  {
    name: "Classic Lagos Meat Pie",
    slug: "classic-lagos-meat-pie",
    categorySlug: "savoury-pastries",
    description:
      "Golden, melt-in-the-mouth shortcrust pastry generously packed with slow-simmered minced beef, diced Irish potatoes, sweet carrots, and warm Lagos spices. Baked to order in small batches so every box arrives crisp rather than soggy. A dependable favourite for office breakfasts and weekend visits.",
    productType: ProductType.PASTRY,
    productionLine: ProductionLine.HOT_PASTRIES,
    leadTimeHours: 24,
    dietaryTags: [],
    allergens: ["wheat", "eggs", "dairy"],
    sizes: [
      { name: "Box of 6", price: 900_000, servings: 6, sortOrder: 1 },
      { name: "Box of 12", price: 1_750_000, servings: 12, sortOrder: 2 },
      { name: "Box of 24", price: 3_400_000, servings: 24, sortOrder: 3 },
    ],
    options: BEEF_FIRST_VARIANTS,
  },
  {
    name: "Flaky Spiced Chicken Pie",
    slug: "flaky-spiced-chicken-pie",
    categorySlug: "savoury-pastries",
    description:
      "Tender shredded chicken simmered in a velvety thyme-and-ginger sauce with sweet corn and carrots, sealed inside buttery flaky pastry. Baked fresh each morning for clean bite and rich savoury aroma. Ideal alongside chilled yoghurt for lunch meetings.",
    productType: ProductType.PASTRY,
    productionLine: ProductionLine.HOT_PASTRIES,
    leadTimeHours: 24,
    dietaryTags: [],
    allergens: ["wheat", "eggs", "dairy"],
    sizes: [
      { name: "Box of 6", price: 950_000, servings: 6, sortOrder: 1 },
      { name: "Box of 12", price: 1_850_000, servings: 12, sortOrder: 2 },
      { name: "Box of 24", price: 3_600_000, servings: 24, sortOrder: 3 },
    ],
    options: CHICKEN_FIRST_VARIANTS,
  },
  {
    name: "Crispy Scotch Egg Roll",
    slug: "crispy-scotch-egg-roll",
    categorySlug: "savoury-pastries",
    description:
      "Whole soft-set boiled eggs wrapped in lightly sweetened nutmeg-scented dough and fried to a crisp, non-greasy golden shell. Made fresh to order so the crumb stays fluffy and tender inside. Packed in ventilated boxes that preserve crunch during delivery.",
    productType: ProductType.PASTRY,
    productionLine: ProductionLine.HOT_PASTRIES,
    leadTimeHours: 24,
    dietaryTags: [],
    allergens: ["wheat", "eggs", "dairy"],
    sizes: [
      { name: "Box of 6", price: 900_000, servings: 6, sortOrder: 1 },
      { name: "Box of 12", price: 1_750_000, servings: 12, sortOrder: 2 },
      { name: "Box of 24", price: 3_400_000, servings: 24, sortOrder: 3 },
    ],
    options: buildOptions(
      OptionGroup.VARIANT,
      [
        { name: "Classic Mild", priceDelta: 0 },
        { name: "Pepper Spiced", priceDelta: 50_000 },
      ],
      "Classic Mild",
    ),
  },
  {
    name: "Golden Beef Sausage Roll",
    slug: "golden-beef-sausage-roll",
    categorySlug: "savoury-pastries",
    description:
      "Flaky, laminated pastry sheets wrapped around well-seasoned spiced sausage filling and glazed with butter milk wash for an eggless golden finish. Crisp on the outside and juicy at the centre, sized generously for satisfying midday snacking. Choose beef, chicken, or herb vegetarian filling.",
    productType: ProductType.PASTRY,
    productionLine: ProductionLine.HOT_PASTRIES,
    leadTimeHours: 24,
    dietaryTags: ["eggless"],
    allergens: ["wheat", "dairy"],
    sizes: [
      { name: "Box of 6", price: 850_000, servings: 6, sortOrder: 1 },
      { name: "Box of 12", price: 1_650_000, servings: 12, sortOrder: 2 },
      { name: "Box of 24", price: 3_200_000, servings: 24, sortOrder: 3 },
    ],
    options: BEEF_FIRST_VARIANTS,
  },

  // ---------- Small Chops (3) ----------
  {
    name: "Crispy Spiced Samosa Tray",
    slug: "crispy-spiced-samosa-tray",
    categorySlug: "small-chops",
    description:
      "Hand-folded paper-thin pastry triangles stuffed with curried filling, fresh spring onions, and gentle Scotch bonnet warmth. Fried just before dispatch for maximum shatter-crisp texture. Available in beef, chicken, or spiced vegetable fillings.",
    productType: ProductType.PASTRY,
    productionLine: ProductionLine.HOT_PASTRIES,
    leadTimeHours: 24,
    dietaryTags: ["eggless"],
    allergens: ["wheat"],
    sizes: [
      { name: "Box of 6", price: 800_000, servings: 6, sortOrder: 1 },
      { name: "Box of 12", price: 1_550_000, servings: 12, sortOrder: 2 },
      { name: "Box of 24", price: 3_000_000, servings: 24, sortOrder: 3 },
    ],
    options: BEEF_FIRST_VARIANTS,
  },
  {
    name: "Crunchy Garden Spring Rolls",
    slug: "crunchy-garden-spring-rolls",
    categorySlug: "small-chops",
    description:
      "Crisp golden rolls filled with finely shredded cabbage, sweet carrots, bell peppers, and sesame-ginger seasoning. Made completely eggless and plant-based in the default vegetarian variant, with chicken and beef options available on request. Served with a side of sweet chilli dip.",
    productType: ProductType.PASTRY,
    productionLine: ProductionLine.HOT_PASTRIES,
    leadTimeHours: 24,
    dietaryTags: ["eggless", "vegan"],
    allergens: ["wheat", "sesame", "soy"],
    sizes: [
      { name: "Box of 6", price: 800_000, servings: 6, sortOrder: 1 },
      { name: "Box of 12", price: 1_550_000, servings: 12, sortOrder: 2 },
      { name: "Box of 24", price: 3_000_000, servings: 24, sortOrder: 3 },
    ],
    options: VEGETARIAN_FIRST_VARIANTS,
  },
  {
    name: "Lagos Party Small Chops Pack",
    slug: "lagos-party-small-chops-pack",
    categorySlug: "small-chops",
    description:
      "Our complete party classic featuring fluffy puff-puff, crispy samosas, vegetable spring rolls, sweet plantain mosa, and peppered protein bites. Portioned into neat individual or group packs so hosting at home or the office takes zero prep. Freshly fried to order.",
    productType: ProductType.PASTRY,
    productionLine: ProductionLine.HOT_PASTRIES,
    leadTimeHours: 24,
    dietaryTags: ["eggless"],
    allergens: ["wheat", "soy"],
    sizes: [
      { name: "Box of 6", price: 1_500_000, servings: 6, sortOrder: 1 },
      { name: "Box of 12", price: 2_900_000, servings: 12, sortOrder: 2 },
      { name: "Box of 24", price: 5_600_000, servings: 24, sortOrder: 3 },
    ],
    options: BEEF_FIRST_VARIANTS,
  },

  // ---------- Yoghurt and Parfaits (3) ----------
  {
    name: "Creamy Sweetened Yoghurt Bottle",
    slug: "creamy-sweetened-yoghurt-bottle",
    categorySlug: "yoghurt-and-parfaits",
    description:
      "Small-batch cultured Lagos yoghurt blended to a silky pourable finish with gentle sweetness and zero artificial thickeners. Bottled cold and delivered chilled for a refreshing mid-afternoon drink or pastry pairing. Available in 250 ml and 500 ml bottles.",
    productType: ProductType.CHILLED,
    productionLine: ProductionLine.CHILLED,
    leadTimeHours: 24,
    dietaryTags: ["eggless"],
    allergens: ["dairy"],
    sizes: [
      { name: "250 ml", price: 180_000, servings: 1, sortOrder: 1 },
      { name: "500 ml", price: 320_000, servings: 2, sortOrder: 2 },
    ],
    options: [...YOGHURT_FLAVOURS, ...CHILLED_ADD_ONS],
  },
  {
    name: "Greek Yoghurt & Granola Parfait",
    slug: "greek-yoghurt-granola-parfait",
    categorySlug: "yoghurt-and-parfaits",
    description:
      "Thick strained Greek yoghurt layered with honey-toasted oat granola, diced mango, apple, grapes, and coconut flakes. Assembled cold on the morning of delivery so the granola stays crunchy right up to the first spoonful. A wholesome breakfast or desk treat.",
    productType: ProductType.CHILLED,
    productionLine: ProductionLine.CHILLED,
    leadTimeHours: 24,
    dietaryTags: ["eggless"],
    allergens: ["dairy", "tree nuts"],
    sizes: [
      { name: "250 ml", price: 220_000, servings: 1, sortOrder: 1 },
      { name: "500 ml", price: 350_000, servings: 2, sortOrder: 2 },
    ],
    options: [...YOGHURT_FLAVOURS, ...CHILLED_ADD_ONS],
  },
  {
    name: "Unsweetened Greek Yoghurt Cup",
    slug: "unsweetened-greek-yoghurt-cup",
    categorySlug: "yoghurt-and-parfaits",
    description:
      "Rich, clean-tasting strained Greek yoghurt made with zero added sugar and live active cultures. Smooth enough to spoon straight from the cup or pair with fresh fruit and nuts. Delivered cold in sealed food-grade cups.",
    productType: ProductType.CHILLED,
    productionLine: ProductionLine.CHILLED,
    leadTimeHours: 24,
    dietaryTags: ["eggless", "sugar-free"],
    allergens: ["dairy"],
    sizes: [
      { name: "250 ml", price: 200_000, servings: 1, sortOrder: 1 },
      { name: "500 ml", price: 340_000, servings: 2, sortOrder: 2 },
    ],
    options: [
      ...buildOptions(
        OptionGroup.FLAVOUR,
        [
          { name: "Vanilla", priceDelta: 0 },
          { name: "Lemon", priceDelta: 0 },
          { name: "Coconut", priceDelta: 20_000 },
        ],
        "Vanilla",
      ),
      ...CHILLED_ADD_ONS,
    ],
  },

  // ---------- Snack Boxes (2) ----------
  {
    name: "Office Morning Pastry Box",
    slug: "office-morning-pastry-box",
    categorySlug: "snack-boxes",
    description:
      "A balanced assortment of freshly baked meat pies, chicken pies, and golden sausage rolls curated for team stand-ups and client meetings. Each pastry is individually sleeved so colleagues can grab and go cleanly. Baked fresh on the morning of your chosen slot.",
    productType: ProductType.PASTRY,
    productionLine: ProductionLine.HOT_PASTRIES,
    leadTimeHours: 24,
    dietaryTags: [],
    allergens: ["wheat", "eggs", "dairy"],
    sizes: [
      { name: "Box of 6", price: 960_000, servings: 6, sortOrder: 1 },
      { name: "Box of 12", price: 1_850_000, servings: 12, sortOrder: 2 },
      { name: "Box of 24", price: 3_600_000, servings: 24, sortOrder: 3 },
    ],
    options: BEEF_FIRST_VARIANTS,
  },
  {
    name: "Weekend Family Snack Box",
    slug: "weekend-family-snack-box",
    categorySlug: "snack-boxes",
    description:
      "A generous sharing box combining crisp samosas, garden spring rolls, golden sausage rolls, and warm cinnamon puff-puff. Completely eggless and ready to serve straight to the coffee table for movie nights or Sunday visitors. Choose your preferred savoury filling style.",
    productType: ProductType.PASTRY,
    productionLine: ProductionLine.HOT_PASTRIES,
    leadTimeHours: 24,
    dietaryTags: ["eggless"],
    allergens: ["wheat", "dairy", "soy"],
    sizes: [
      { name: "Box of 6", price: 1_100_000, servings: 6, sortOrder: 1 },
      { name: "Box of 12", price: 2_100_000, servings: 12, sortOrder: 2 },
      { name: "Box of 24", price: 4_000_000, servings: 24, sortOrder: 3 },
    ],
    options: BEEF_FIRST_VARIANTS,
  },
];

const pool = new Pool({ connectionString: seedEnv.DATABASE_URL });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

async function syncProductChildren(
  productId: string,
  sizes: SeedSize[],
  options: SeedOption[],
): Promise<void> {
  const existingSizes = await prisma.productSize.findMany({
    where: { productId },
    select: { id: true, name: true },
  });
  const sizeByName = new Map(existingSizes.map((s) => [s.name, s.id]));

  for (const size of sizes) {
    const existingId = sizeByName.get(size.name);
    if (existingId) {
      await prisma.productSize.update({
        where: { id: existingId },
        data: {
          price: size.price,
          servings: size.servings,
          sortOrder: size.sortOrder,
        },
      });
    } else {
      await prisma.productSize.create({
        data: {
          productId,
          name: size.name,
          price: size.price,
          servings: size.servings,
          sortOrder: size.sortOrder,
        },
      });
    }
  }

  const existingOptions = await prisma.productOption.findMany({
    where: { productId },
    select: { id: true, group: true, name: true },
  });
  const optionByKey = new Map(
    existingOptions.map((o) => [`${o.group}:${o.name}`, o.id]),
  );
  const desiredKeys = new Set(options.map((o) => `${o.group}:${o.name}`));

  for (const option of options) {
    const key = `${option.group}:${option.name}`;
    const existingId = optionByKey.get(key);
    if (existingId) {
      await prisma.productOption.update({
        where: { id: existingId },
        data: {
          priceDelta: option.priceDelta,
          sortOrder: option.sortOrder,
          isDefault: option.isDefault,
          isActive: true,
        },
      });
    } else {
      await prisma.productOption.create({
        data: {
          productId,
          group: option.group,
          name: option.name,
          priceDelta: option.priceDelta,
          sortOrder: option.sortOrder,
          isDefault: option.isDefault,
          isActive: true,
        },
      });
    }
  }

  // Deactivate any legacy option rows removed from this product's seed definition
  const staleOptionIds = existingOptions
    .filter((o) => !desiredKeys.has(`${o.group}:${o.name}`))
    .map((o) => o.id);

  if (staleOptionIds.length > 0) {
    await prisma.productOption.updateMany({
      where: { id: { in: staleOptionIds } },
      data: { isActive: false, isDefault: false },
    });
  }
}

async function main(): Promise<void> {
  for (const zone of DELIVERY_ZONES) {
    await prisma.deliveryZone.upsert({
      where: { name: zone.name },
      update: { fee: zone.fee, isActive: true },
      create: {
        name: zone.name,
        fee: zone.fee,
        isActive: true,
      },
    });
  }

  const ownerEmail = seedEnv.OWNER_EMAIL.trim().toLowerCase();
  const passwordHash = await bcrypt.hash(seedEnv.OWNER_PASSWORD, 12);

  await prisma.user.upsert({
    where: { email: ownerEmail },
    update: {
      role: Role.OWNER,
      emailVerified: true,
    },
    create: {
      name: "Mrs. Bello",
      email: ownerEmail,
      passwordHash,
      role: Role.OWNER,
      emailVerified: true,
    },
  });

  const categoryIdBySlug = new Map<string, string>();
  for (const category of CATEGORIES) {
    const saved = await prisma.category.upsert({
      where: { slug: category.slug },
      update: {
        name: category.name,
        sortOrder: category.sortOrder,
        image: PLACEHOLDER_IMAGE_URL,
      },
      create: {
        name: category.name,
        slug: category.slug,
        sortOrder: category.sortOrder,
        image: PLACEHOLDER_IMAGE_URL,
      },
      select: { id: true, slug: true },
    });
    categoryIdBySlug.set(saved.slug, saved.id);
  }

  for (const item of PRODUCTS) {
    const categoryId = categoryIdBySlug.get(item.categorySlug);
    if (!categoryId) {
      throw new Error(`Missing category for slug: ${item.categorySlug}`);
    }

    const basePrice = Math.min(...item.sizes.map((s) => s.price));

    const product = await prisma.product.upsert({
      where: { slug: item.slug },
      update: {
        name: item.name,
        description: item.description,
        categoryId,
        productType: item.productType,
        productionLine: item.productionLine,
        images: [PLACEHOLDER_IMAGE_URL],
        basePrice,
        leadTimeHours: item.leadTimeHours,
        dietaryTags: item.dietaryTags,
        allergens: item.allergens,
        isActive: true,
      },
      create: {
        name: item.name,
        slug: item.slug,
        description: item.description,
        categoryId,
        productType: item.productType,
        productionLine: item.productionLine,
        images: [PLACEHOLDER_IMAGE_URL],
        basePrice,
        leadTimeHours: item.leadTimeHours,
        dietaryTags: item.dietaryTags,
        allergens: item.allergens,
        isActive: true,
      },
      select: { id: true },
    });

    await syncProductChildren(product.id, item.sizes, item.options);
  }

  console.log(
    `Seeded ${DELIVERY_ZONES.length} delivery zones, ${CATEGORIES.length} categories, ${PRODUCTS.length} products, and owner account.`,
  );
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
