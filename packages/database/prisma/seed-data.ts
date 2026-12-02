/** Datos sintéticos de demostración. No contienen información real de personas ni empresas. */

export type DemoVariant = {
  title: string;
  sku: string;
  priceCents: number;
  stock: number;
  selectedOptions: Record<string, string>;
};

export type DemoProduct = {
  name: string;
  description: string;
  sku: string;
  priceCents: number;
  /** Se ignora cuando hay variantes: el stock del producto es la suma de sus variantes. */
  stock: number;
  options: { name: string; values: string[] }[];
  variants: DemoVariant[];
};

export type DemoOrder = {
  /** Sufijo del número de pedido: VD-<SLUG3>-<suffix>. */
  suffix: string;
  status: "PENDING" | "FULFILLED";
  daysAgo: number;
  customer: { name: string; email: string; address: string };
  /** SKU de variante (o de producto sin variantes) y cantidad. */
  items: { sku: string; quantity: number }[];
};

export type DemoTenant = {
  slug: string;
  name: string;
  ownerEmail: string;
  accent: string;
  surface: string;
  tagline: string;
  products: DemoProduct[];
  orders: DemoOrder[];
};

export const DEMO_PASSWORD = "VendelierDemo2026!";

/** Cuentas de equipo para probar RBAC: `<localPart>@<dominio del propietario>`, misma contraseña de demostración. */
export const STAFF_ROLES = [
  { localPart: "admin", role: "ADMIN" },
  { localPart: "catalogo", role: "CATALOG" },
  { localPart: "pedidos", role: "ORDERS" },
  { localPart: "analista", role: "ANALYST" },
] as const;

const customers = {
  sofia: { name: "Sofía Ramírez", email: "sofia@ejemplo.mx", address: "Av. Reforma 220, CDMX" },
  diego: { name: "Diego Morales", email: "diego@ejemplo.mx", address: "Calle Morelos 45, Guadalajara" },
  valeria: { name: "Valeria Núñez", email: "valeria@ejemplo.mx", address: "Calle 5 de Mayo 118, Puebla" },
  mateo: { name: "Mateo Herrera", email: "mateo@ejemplo.mx", address: "Blvd. Díaz Ordaz 902, Monterrey" },
};

export const demoTenants: DemoTenant[] = [
  {
    slug: "urban-kicks",
    name: "Urban Kicks",
    ownerEmail: "owner@urbankicks.mx",
    accent: "#4A6B11",
    surface: "#F4F2ED",
    tagline: "Calzado y accesorios urbanos",
    products: [
      {
        name: "Tenis Volta Runner",
        description: "Silueta urbana ligera con suela de doble densidad para uso diario.",
        sku: "UK-VOLTA-01",
        priceCents: 249900,
        stock: 0,
        options: [{ name: "Talla", values: ["25 MX", "26 MX", "27 MX", "28 MX"] }],
        variants: [
          { title: "25 MX", sku: "UK-VOLTA-25", priceCents: 249900, stock: 5, selectedOptions: { Talla: "25 MX" } },
          { title: "26 MX", sku: "UK-VOLTA-26", priceCents: 249900, stock: 8, selectedOptions: { Talla: "26 MX" } },
          { title: "27 MX", sku: "UK-VOLTA-27", priceCents: 249900, stock: 6, selectedOptions: { Talla: "27 MX" } },
          // Variante agotada a propósito para probar el estado "sin existencias".
          { title: "28 MX", sku: "UK-VOLTA-28", priceCents: 249900, stock: 0, selectedOptions: { Talla: "28 MX" } },
        ],
      },
      {
        name: "Gorra Street Twill",
        description: "Algodón cepillado con visera curva y ajuste posterior metálico.",
        sku: "UK-CAP-02",
        priceCents: 54900,
        stock: 0,
        options: [{ name: "Color", values: ["Negro", "Oliva"] }],
        variants: [
          { title: "Negro", sku: "UK-CAP-BLK", priceCents: 54900, stock: 12, selectedOptions: { Color: "Negro" } },
          { title: "Oliva", sku: "UK-CAP-OLV", priceCents: 54900, stock: 6, selectedOptions: { Color: "Oliva" } },
        ],
      },
      {
        name: "Calcetas Pack 3",
        description: "Tres pares de algodón peinado con refuerzo en talón y puntera.",
        sku: "UK-SOCK-03",
        priceCents: 32900,
        stock: 40,
        options: [],
        variants: [],
      },
    ],
    orders: [
      {
        suffix: "1001", status: "FULFILLED", daysAgo: 21, customer: customers.sofia,
        items: [{ sku: "UK-VOLTA-26", quantity: 1 }, { sku: "UK-SOCK-03", quantity: 2 }],
      },
      {
        suffix: "1002", status: "PENDING", daysAgo: 2, customer: customers.diego,
        items: [{ sku: "UK-VOLTA-27", quantity: 1 }],
      },
      {
        suffix: "1003", status: "FULFILLED", daysAgo: 9, customer: customers.valeria,
        items: [{ sku: "UK-CAP-BLK", quantity: 2 }],
      },
      {
        suffix: "1004", status: "PENDING", daysAgo: 0, customer: customers.mateo,
        items: [{ sku: "UK-VOLTA-25", quantity: 1 }, { sku: "UK-CAP-OLV", quantity: 1 }],
      },
    ],
  },
  {
    slug: "casa-studio",
    name: "Casa Studio",
    ownerEmail: "owner@casastudio.mx",
    accent: "#7A4E2D",
    surface: "#F3E9DE",
    tagline: "Objetos de hogar hechos a mano",
    products: [
      {
        name: "Lámpara Mesa Arcilla",
        description: "Base torneada a mano con pantalla de lino natural y luz cálida.",
        sku: "CS-LAMP-01",
        priceCents: 329000,
        stock: 0,
        options: [{ name: "Acabado", values: ["Arena", "Terracota"] }],
        variants: [
          { title: "Arena", sku: "CS-LAMP-ARN", priceCents: 329000, stock: 7, selectedOptions: { Acabado: "Arena" } },
          { title: "Terracota", sku: "CS-LAMP-TER", priceCents: 349000, stock: 4, selectedOptions: { Acabado: "Terracota" } },
        ],
      },
      {
        name: "Set 2 Tazas Gres",
        description: "Cerámica de alta temperatura apta para lavavajillas.",
        sku: "CS-MUG-02",
        priceCents: 68000,
        stock: 0,
        options: [{ name: "Esmalte", values: ["Hueso", "Obsidiana"] }],
        variants: [
          { title: "Hueso", sku: "CS-MUG-HUE", priceCents: 68000, stock: 12, selectedOptions: { Esmalte: "Hueso" } },
          { title: "Obsidiana", sku: "CS-MUG-OBS", priceCents: 68000, stock: 8, selectedOptions: { Esmalte: "Obsidiana" } },
        ],
      },
      {
        name: "Vela Aromática Cedro",
        description: "Cera de soya con mecha de algodón y aroma a cedro y ámbar. 45 horas de duración.",
        sku: "CS-CAND-03",
        priceCents: 42000,
        stock: 25,
        options: [],
        variants: [],
      },
    ],
    orders: [
      {
        suffix: "1001", status: "FULFILLED", daysAgo: 18, customer: customers.sofia,
        items: [{ sku: "CS-LAMP-ARN", quantity: 1 }, { sku: "CS-CAND-03", quantity: 2 }],
      },
      {
        suffix: "1002", status: "PENDING", daysAgo: 3, customer: customers.diego,
        items: [{ sku: "CS-LAMP-TER", quantity: 1 }],
      },
      {
        suffix: "1003", status: "FULFILLED", daysAgo: 11, customer: customers.mateo,
        items: [{ sku: "CS-MUG-HUE", quantity: 2 }],
      },
      {
        suffix: "1004", status: "PENDING", daysAgo: 1, customer: customers.valeria,
        items: [{ sku: "CS-MUG-OBS", quantity: 1 }, { sku: "CS-CAND-03", quantity: 1 }],
      },
    ],
  },
  {
    slug: "bloom",
    name: "Bloom",
    ownerEmail: "owner@bloom.mx",
    accent: "#2F5D3A",
    surface: "#F5F4EA",
    tagline: "Flores y plantas de temporada",
    products: [
      {
        name: "Ramo Temporada Silvestre",
        description: "Selección fresca de flores de temporada envueltas en papel kraft.",
        sku: "BL-RAMO-01",
        priceCents: 89000,
        stock: 0,
        options: [{ name: "Tamaño", values: ["Chico", "Mediano", "Grande"] }],
        variants: [
          { title: "Chico", sku: "BL-RAMO-S", priceCents: 69000, stock: 6, selectedOptions: { Tamaño: "Chico" } },
          { title: "Mediano", sku: "BL-RAMO-M", priceCents: 89000, stock: 6, selectedOptions: { Tamaño: "Mediano" } },
          { title: "Grande", sku: "BL-RAMO-L", priceCents: 119000, stock: 3, selectedOptions: { Tamaño: "Grande" } },
        ],
      },
      {
        name: "Maceta Cerámica Mate",
        description: "Incluye plato drenante y sustrato preparado.",
        sku: "BL-POT-02",
        priceCents: 45000,
        stock: 0,
        options: [{ name: "Diámetro", values: ["14 cm", "20 cm"] }],
        variants: [
          { title: "14 cm", sku: "BL-POT-14", priceCents: 45000, stock: 9, selectedOptions: { Diámetro: "14 cm" } },
          { title: "20 cm", sku: "BL-POT-20", priceCents: 62000, stock: 5, selectedOptions: { Diámetro: "20 cm" } },
        ],
      },
      {
        name: "Kit Cuidado de Plantas",
        description: "Rociador de latón, tijeras de poda y fertilizante orgánico líquido de 250 ml.",
        sku: "BL-KIT-03",
        priceCents: 38000,
        stock: 30,
        options: [],
        variants: [],
      },
    ],
    orders: [
      {
        suffix: "1001", status: "FULFILLED", daysAgo: 25, customer: customers.sofia,
        items: [{ sku: "BL-RAMO-M", quantity: 1 }, { sku: "BL-KIT-03", quantity: 1 }],
      },
      {
        suffix: "1002", status: "PENDING", daysAgo: 1, customer: customers.diego,
        items: [{ sku: "BL-POT-20", quantity: 2 }],
      },
      {
        suffix: "1003", status: "FULFILLED", daysAgo: 7, customer: customers.valeria,
        items: [{ sku: "BL-RAMO-L", quantity: 1 }],
      },
      {
        suffix: "1004", status: "PENDING", daysAgo: 0, customer: customers.mateo,
        items: [{ sku: "BL-RAMO-S", quantity: 1 }, { sku: "BL-POT-14", quantity: 1 }],
      },
    ],
  },
];
