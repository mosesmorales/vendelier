export interface Tenant {
  slug: string;
  name: string;
  published: boolean;
}

export type MemberRole = "owner" | "admin" | "catalog" | "orders" | "analyst";
export type AssignableMemberRole = Exclude<MemberRole, "owner">;

export interface TenantMember {
  userId: string;
  email: string;
  role: MemberRole;
  createdAt: string;
}

export interface Session {
  user: { email: string; role?: MemberRole };
  tenant: Tenant;
}

export interface ProductOptionInput {
  name: string;
  values: string[];
}

export interface ProductOption extends ProductOptionInput {
  id: string;
}

export interface ProductVariantInput {
  id?: string;
  title: string;
  sku: string;
  priceCents: number;
  stock: number;
  selectedOptions: Record<string, string>;
}

export interface ProductVariant extends ProductVariantInput {
  id: string;
}

export interface ProductInput {
  name: string;
  description: string;
  sku: string;
  priceCents: number;
  stock: number;
  imageId?: string | null;
  options?: ProductOptionInput[];
  variants?: ProductVariantInput[];
}

export interface Product {
  id: string;
  /** URL slug, unique per store. Derived from the name when the product is created. */
  handle: string;
  name: string;
  description: string;
  sku: string;
  priceCents: number;
  stock: number;
  imageId: string | null;
  options: ProductOption[];
  variants: ProductVariant[];
}

export interface Order {
  id: string;
  number: string;
  totalCents: number;
  customerName: string;
  customerEmail?: string;
  customerAddress?: string;
  createdAt: string;
  status: "pending" | "fulfilled";
  items: { name: string; variantTitle?: string; sku: string; quantity: number; priceCents: number }[];
}

export interface StudioOverview {
  tenant: Tenant;
  products: Product[];
  orders: Order[];
  theme: AppearanceTheme | null;
}

export interface Store {
  tenant: Tenant;
  products: Product[];
  theme: AppearanceTheme | null;
}

export interface StoreProductPage {
  tenant: Tenant;
  product: Product;
  theme: AppearanceTheme | null;
}

export interface Collection {
  handle: string;
  title: string;
  description: string;
  imageId: string | null;
}

export interface StoreCollections {
  tenant: Tenant;
  theme: AppearanceTheme | null;
  collections: (Collection & { productCount: number })[];
}

export interface StoreCollectionPage {
  tenant: Tenant;
  theme: AppearanceTheme | null;
  collection: Collection;
  products: Product[];
  page: number;
  pageSize: number;
  total: number;
}

export const collectionPageSize = 24;

export type ThemeScope = "studio" | "storefront";
export type ThemeMode = "light" | "dark";

export interface ThemePalette {
  background: string;
  surface: string;
  text: string;
  accent: string;
}

export interface AppearanceTheme {
  displayName: string;
  logoId: string | null;
  bannerId: string | null;
  light: ThemePalette;
  dark: ThemePalette;
}

export interface ThemeState {
  draft: AppearanceTheme;
  published: AppearanceTheme | null;
  version: number;
  revision: number;
}

export type AppearanceState = Record<ThemeScope, ThemeState>;

export type ThemeSettingValue = string | number | boolean | null;

export interface ThemeSettingField {
  id: string;
  type: "text" | "textarea" | "url" | "range" | "select" | "checkbox" | "color" | "image_picker";
  label: string;
  info?: string;
  default?: ThemeSettingValue;
  min?: number;
  max?: number;
  step?: number;
  maxLength?: number;
  options?: { value: string; label: string }[];
}

export interface ThemeSectionSchema {
  name: string;
  enabledOn: string[];
  limit?: number;
  settings: ThemeSettingField[];
}

export interface ThemeSectionInstance {
  type: string;
  settings: Record<string, ThemeSettingValue>;
}

export interface ThemeSectionTree {
  sections: Record<string, ThemeSectionInstance>;
  order: string[];
}

export interface ThemeConfig {
  settings: Record<string, ThemeSettingValue>;
  templates: Record<string, ThemeSectionTree>;
  groups: Record<string, ThemeSectionTree>;
}

export interface ThemeDescriptor {
  manifest: { id: string; name: string; version: string; templates: string[]; groups: string[] };
  settings: { name: string; settings: ThemeSettingField[] };
  sections: Record<string, ThemeSectionSchema>;
  defaults: ThemeConfig;
}

export interface ThemeRevisionSummary {
  id: string;
  number: number;
  publishedAt: string | null;
  restoredFromNumber: number | null;
}

export interface ThemeEditorState {
  descriptor: ThemeDescriptor;
  /** Counter every write must present; a stale one gets a 409. */
  version: number;
  draft: { id: string; number: number; config: ThemeConfig; updatedAt: string };
  published: (ThemeRevisionSummary & { config: ThemeConfig }) | null;
  history: ThemeRevisionSummary[];
}

export interface ThemeIssue {
  path: string;
  message: string;
}

export interface CheckoutInput {
  checkoutKey: string;
  items: { productId: string; variantId?: string; quantity: number }[];
  customer: { name: string; email: string; address: string };
  payment: "approved" | "declined";
}

export type CatalogImportFormat = "json" | "csv";
export type CatalogImportAction = "create" | "update" | "skip";

export interface CatalogImportInput {
  format: CatalogImportFormat;
  /** File contents, at most 1 MB. */
  content: string;
  /** true validates and returns the plan without writing anything. */
  dryRun: boolean;
}

export interface CatalogImportResult {
  dryRun: boolean;
  /** false when dryRun or when any row has an error (nothing is written in that case). */
  applied: boolean;
  summary: Record<CatalogImportAction, number>;
  items: { row: number; sku: string; name: string; action: CatalogImportAction }[];
  collections: { handle: string; title: string; action: CatalogImportAction }[];
  /** row is 1-based: product index in JSON, file line in CSV (header = 1). row 0 = the whole file. */
  errors: { row: number; field?: string; message: string }[];
}

export interface PlatformAuditEntry {
  id: string;
  actor: string;
  action: string;
  targetSlug: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface PlatformTenant extends Tenant {
  status: "active" | "suspended";
}

export interface PlatformOverview {
  tenants: PlatformTenant[];
  orderCount: number;
  revenueCents: number;
  auditLogs: PlatformAuditEntry[];
}

interface Credentials {
  email: string;
  password: string;
}

export interface Registration extends Credentials {
  storeName: string;
  slug: string;
}

export const websiteUrl = "/";
export const platformUrl = "/control";
export const studioUrl = "/studio";
export const storefrontUrl = "/tiendas";

export function websiteLoginUrl() {
  return "/?mode=login#acceso";
}

export const storeUrl = (slug: string) =>
  `${storefrontUrl}/${encodeURIComponent(slug)}`;
export const storeProductUrl = (slug: string, handle: string) =>
  `${storeUrl(slug)}/p/${encodeURIComponent(handle)}`;
export const storeCollectionUrl = (slug: string, handle: string, page = 1) =>
  `${storeUrl(slug)}/c/${encodeURIComponent(handle)}${page > 1 ? `?page=${page}` : ""}`;

const apiUrl = "/api";

export const studioMediaUrl = (id: string) => `${apiUrl}/studio/media/${encodeURIComponent(id)}`;
export const storeMediaUrl = (slug: string, id: string) =>
  `${apiUrl}/store/${encodeURIComponent(slug)}/media/${encodeURIComponent(id)}`;

export const storeAtelierUrl = (slug: string) => `${apiUrl}/store/${encodeURIComponent(slug)}/atelier`;
export const studioAtelierDraftUrl = `${apiUrl}/studio/appearance/storefront/atelier`;
export const studioThemePreviewUrl = (template: string, productId?: string) =>
  `${apiUrl}/studio/theme/preview?template=${encodeURIComponent(template)}${productId ? `&productId=${encodeURIComponent(productId)}` : ""}`;

export class ApiError extends Error {
  constructor(readonly status: number, readonly issues: ThemeIssue[] = []) {
    super("Error al consultar la API");
    this.name = "ApiError";
  }
}

export function errorIssues(error: unknown): ThemeIssue[] {
  return error instanceof ApiError ? error.issues : [];
}

export function errorStatus(error: unknown) {
  return error instanceof ApiError ? error.status : undefined;
}

export function errorMessage(
  error: unknown,
  fallback: string,
  messages: Partial<Record<number, string>> = {},
) {
  const status = errorStatus(error);
  if (status && messages[status]) return messages[status];
  if (error instanceof TypeError) return "No pudimos conectar con el servicio. Inténtalo de nuevo.";
  return fallback;
}

interface RequestOptions {
  method?: "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  token?: string;
  signal?: AbortSignal;
}

async function readIssues(response: Response): Promise<ThemeIssue[]> {
  try {
    const body = (await response.json()) as { issues?: unknown };
    return Array.isArray(body.issues)
      ? body.issues.filter((issue): issue is ThemeIssue => typeof issue?.path === "string" && typeof issue?.message === "string")
      : [];
  } catch {
    return [];
  }
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers = new Headers({ Accept: "application/json" });
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  if (options.token) headers.set("Authorization", `Bearer ${options.token}`);

  const response = await fetch(apiUrl + path, {
    method: options.method ?? "GET",
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    credentials: "same-origin",
    cache: "no-store",
    headers,
    signal: options.signal,
  });

  if (!response.ok) throw new ApiError(response.status, await readIssues(response));
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

export const api = {
  register: (body: Registration) => request<Session>("/auth/register", { method: "POST", body }),
  login: (body: Credentials) => request<Session>("/auth/login", { method: "POST", body }),
  logout: () => request<void>("/auth/logout", { method: "POST" }),
  studio: (signal?: AbortSignal) => request<StudioOverview>("/studio/overview", { signal }),
  studioOrders: (signal?: AbortSignal) => request<Order[]>("/studio/orders", { signal }),
  team: (signal?: AbortSignal) => request<TenantMember[]>("/studio/team", { signal }),
  inviteMember: (email: string, role: AssignableMemberRole) =>
    request<TenantMember>("/studio/team/invite", { method: "POST", body: { email, role } }),
  updateMemberRole: (userId: string, role: AssignableMemberRole) =>
    request<TenantMember>(`/studio/team/${encodeURIComponent(userId)}`, { method: "PATCH", body: { role } }),
  removeMember: (userId: string) =>
    request<void>(`/studio/team/${encodeURIComponent(userId)}`, { method: "DELETE" }),
  theme: (signal?: AbortSignal) => request<ThemeEditorState>("/studio/theme", { signal }),
  saveThemeDraft: (version: number, config: ThemeConfig, signal?: AbortSignal) =>
    request<Omit<ThemeEditorState, "descriptor">>("/studio/theme/draft", { method: "PUT", body: { version, config }, signal }),
  publishTheme: (version: number) =>
    request<Omit<ThemeEditorState, "descriptor">>("/studio/theme/publish", { method: "POST", body: { version } }),
  restoreThemeRevision: (id: string, version: number) =>
    request<Omit<ThemeEditorState, "descriptor">>(`/studio/theme/revisions/${encodeURIComponent(id)}/restore`, { method: "POST", body: { version } }),
  appearance: (signal?: AbortSignal) => request<AppearanceState>("/studio/appearance", { signal }),
  saveAppearance: (scope: ThemeScope, draft: AppearanceTheme, revision: number) =>
    request<ThemeState>(`/studio/appearance/${scope}`, { method: "PATCH", body: { draft, revision } }),
  publishAppearance: (scope: ThemeScope, revision: number) =>
    request<ThemeState>(`/studio/appearance/${scope}/publish`, { method: "POST", body: { revision } }),
  importMedia: (url: string) => request<{ id: string }>("/studio/media", { method: "POST", body: { url } }),
  createProduct: (body: ProductInput) => request<Product>("/studio/products", { method: "POST", body }),
  updateProduct: (id: string, body: Partial<ProductInput>) =>
    request<Product>(`/studio/products/${encodeURIComponent(id)}`, { method: "PATCH", body }),
  deleteProduct: (id: string) =>
    request<void>(`/studio/products/${encodeURIComponent(id)}`, { method: "DELETE" }),
  importCatalog: (body: CatalogImportInput) =>
    request<CatalogImportResult>("/studio/catalog/import", { method: "POST", body }),
  publish: () => request<Tenant>("/studio/publish", { method: "POST" }),
  fulfill: (id: string) =>
    request<Order>(`/studio/orders/${encodeURIComponent(id)}/fulfillment`, {
      method: "PATCH",
      body: { status: "fulfilled" },
    }),
  store: (slug: string, signal?: AbortSignal) => request<Store>(`/store/${encodeURIComponent(slug)}`, { signal }),
  storeProduct: (slug: string, handle: string, signal?: AbortSignal) =>
    request<StoreProductPage>(`/store/${encodeURIComponent(slug)}/products/${encodeURIComponent(handle)}`, { signal }),
  storeCollections: (slug: string, signal?: AbortSignal) =>
    request<StoreCollections>(`/store/${encodeURIComponent(slug)}/collections`, { signal }),
  storeCollection: (slug: string, handle: string, { page = 1, pageSize = collectionPageSize }: { page?: number; pageSize?: number } = {}, signal?: AbortSignal) =>
    request<StoreCollectionPage>(
      `/store/${encodeURIComponent(slug)}/collections/${encodeURIComponent(handle)}?page=${page}&pageSize=${pageSize}`,
      { signal },
    ),
  checkout: (slug: string, body: CheckoutInput) =>
    request<Order>(`/store/${encodeURIComponent(slug)}/checkout`, { method: "POST", body }),
  platform: (token: string) => request<PlatformOverview>("/platform/overview", { token }),
  platformTenants: (token: string, filters: { status?: "active" | "suspended"; q?: string } = {}) => {
    const search = new URLSearchParams();
    if (filters.status) search.set("status", filters.status);
    if (filters.q) search.set("q", filters.q);
    const query = search.toString();
    return request<PlatformTenant[]>(`/platform/tenants${query ? `?${query}` : ""}`, { token });
  },
  platformAuditLogs: (token: string, limit?: number) =>
    request<PlatformAuditEntry[]>(`/platform/audit-logs${limit ? `?limit=${limit}` : ""}`, { token }),
  setTenantStatus: (token: string, slug: string, status: "active" | "suspended", reason?: string) =>
    request<PlatformTenant>(`/platform/tenants/${encodeURIComponent(slug)}/status`, {
      method: "PATCH",
      token,
      body: { status, ...(reason ? { reason } : {}) },
    }),
};
