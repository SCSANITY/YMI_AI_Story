export interface User {
  id: string;
  name: string;
  email: string;
  avatar: string;
  customerId?: string;
  role?: 'customer' | 'admin';
  avatarAssetId?: string;
  avatarStoragePath?: string;
}

export type MagicAttribute = {
  label: string;
  percent: number;
}

export type BookPackageType = 'basic' | 'supreme';
export type HomeBookSectionKey = 'brand_new' | 'for_boys' | 'for_girls' | 'in_discount';

export type BookPackagePrice = {
  packageType: BookPackageType | 'digital';
  listPriceUsd: number;
  salePriceUsd: number | null;
  effectivePriceUsd: number;
  displayDiscountPercent: number | null;
  computedDiscountPercent: number | null;
  discountPercent: number | null;
  version: number;
};

export type BookPackagePricing = Record<BookPackageType, BookPackagePrice> & { digital?: BookPackagePrice };

export type TemplateFinalPreviewPage = {
  pageIndex: number;
  url: string;
  role: 'final_front_cover' | 'final_interior';
  spreadIndex: number;
  side: 'left' | 'right' | null;
  pageNumber: number | null;
}

export type TemplateLockedPreviewPage = {
  sourceName: string;
  url: string;
  spreadIndex: number;
  side: 'left' | 'right';
  pageNumber: number;
}

export type TemplatePreviewFirstSpreadPage = {
  sourceName: string;
  url: string;
  spreadIndex: 1;
  side: 'left' | 'right';
  pageNumber: 1 | 2;
}

export interface Book {
  bookID: string;
  title: string;
  author: string;
  price: number;
  compareAtPrice?: number | null;
  discountPercent?: number | null;
  packagePricing?: BookPackagePricing;
  catalogDisplayPackageType?: BookPackageType;
  coverUrl: string;
  showcaseImages: string[];
  finalPreviewImages?: string[];
  finalPreviewPages?: TemplateFinalPreviewPage[];
  lockedPreviewPages?: TemplateLockedPreviewPage[];
  previewFirstSpreadPages?: TemplatePreviewFirstSpreadPage[];
  description: string;
  innerDescription?: string;
  category: string;
  ageRange: string;
  gender: string;
  coverZoom?: number;
  storyTypes?: string[];
  storyTypeLabel?: string;
  ageGroup?: string;
  ageLabel?: string;
  homeSections?: string[];
  homePlacementPositions?: Partial<Record<HomeBookSectionKey, number>>;
  isBrandNew?: boolean;
  isForBoys?: boolean;
  isForGirls?: boolean;
  isDiscount?: boolean;
  isComingSoon?: boolean;
  displayOrder?: number | null;
  magicAttributes?: MagicAttribute[];
}

export type StoryLanguage = 'English' | 'Simplified Chinese' | 'Traditional Chinese' | 'Spanish' | 'French' | 'German';

export interface PersonalizationData {
  childName: string;
  childAge: string;
  language: StoryLanguage;
  photo?: File | null;
  photoUrl?: string; // For preview display
  assetId?: string;
  storagePath?: string;
  faceImageUrl?: string;
  voiceAssetId?: string;
  voiceStoragePath?: string;
  previewJobId?: string;
  creationId?: string;
  textOverrides?: Record<string, unknown>;
  params?: Record<string, unknown>;
  // Historical paid snapshots remain readable; only BookPackageType is sellable.
  bookType?: 'digital' | 'basic' | 'premium' | 'supreme';
}

export interface CartItem {
  orderId?: string; // Coalesce changes sharing an unpaid order.
  id: string; // Unique ID for cart item
  creationId?: string;
  bookID: string;
  quantity: number;
  book: Book;
  coverStatus?: 'ready' | 'pending' | 'unavailable';
  personalization?: PersonalizationData;
  priceAtPurchase?: number; // Server-resolved selected-edition unit price; validated at the read boundary.
  savedStep?: number; // To resume progress
}

export interface ShippingAddress {
  firstName: string;
  lastName: string;
  address: string;
  city: string;
  zip: string;
  country?: string;
  phone?: string;
}

export interface AddressBookEntry {
  assetId: string;
  metadata: ShippingAddress;
  createdAt: string;
}

export interface Order {
  id: string;
  displayId?: string;
  date: string;
  items?: CartItem[];
  total: number;
  status: 'unpaid' | 'paid' | 'production' | 'processing' | 'shipped' | 'delivered' | 'cancelled' | 'refunded';
  shippingAddress?: {
    firstName?: string;
    lastName?: string;
    address?: string;
    city?: string;
    zip?: string;
  };
}

export type DisplayCurrency =
  | 'USD'
  | 'EUR'
  | 'GBP'
  | 'JPY'
  | 'AUD'
  | 'CAD'
  | 'SGD'
  | 'HKD'
  | 'KRW'
  | 'CNY';

export interface CollaborationLeadForm {
  nickname: string;
  contact_email: string;
  phone: string;
  whatsapp_or_wechat: string;
  country_region: string;
  primary_market: string;
  audience_size: string;
  content_focus: string;
  website_url: string;
  instagram: string;
  tiktok: string;
  youtube: string;
  xiaohongshu: string;
  notes: string;
}

export type CollaborationLeadCreatePayload = CollaborationLeadForm

export interface ToggleFavoriteResult {
  success: boolean;
  error?: 'login_required' | string;
}

export type ViewState = 'home' | 'personalize' | 'cart' | 'checkout' | 'success' | 'favorites' | 'support' | 'orders' | 'my-books';

export interface GlobalContextType {
  user: User | null;
  displayCurrency: DisplayCurrency;
  displayRegion: string;
  cart: CartItem[];
  cartFormats: import('@/lib/cart-format-saves').CartFormatSaves;
  cartInitializing: boolean;
  cartLoadError: string | null;
  checkoutLoadError: string | null;
  favorites: Book[];
  isFavoritesLoading: boolean;
  isLoginModalOpen: boolean;
  loginModalMode: 'login' | 'signup';
  loginModalEmail: string;
  checkoutEmail: string;
  isHydrated: boolean;
  isAuthResolved: boolean;
  readIdentity: import('@/lib/read-identity').ReadIdentity | null;
  // WEB-UIUX-001/34: true while the customer merge is incomplete (failed or
  // deferred); retryCustomerMerge forces a fresh merge attempt and resolves
  // true when the ownership claim completed.
  customerMergeFailed: boolean;
  retryCustomerMerge: () => Promise<boolean>;

  // Checkout State
  checkoutItems: CartItem[];

  // Router State
  resumeData: CartItem | null; // Data to populate wizard when resuming
  resumePersonalization: (item: CartItem | null) => void;

  login: (email: string, password: string, mode?: 'login' | 'signup') => Promise<{ error?: string; otpRequired?: boolean } | void>;
  loginWithOAuth: (provider: 'google' | 'facebook' | 'apple', nextPath?: string) => Promise<{ error?: string } | void>;
  verifySignupOtp: (email: string, code: string, password: string) => Promise<{ error?: string } | void>;
  requestPasswordReset: (email: string) => Promise<{ error?: string; message?: string }>;
  logout: () => void;
  addToCart: (book: Book,personalization?: PersonalizationData,step?: number,finalPrice?: number,previewCoverUrl?: string) => Promise<CartItem | null>;
  removeFromCart: (itemId: string) => Promise<boolean>;
  updateCartQuantity: (itemId: string, quantity: number) => Promise<boolean>;
  updateCheckoutQuantity: (itemId: string, quantity: number, format?: PersonalizationData['bookType']) => Promise<boolean>;
  prepareCheckout: (items: CartItem[]) => void;
  addToCheckout: (items: CartItem[]) => void;
  hydrateCheckoutItems: (items: unknown) => void;
  reconcileCartItemPrices: (items: Array<{ cartItemId: string; priceAtPurchase: number; packageType: string }>, orderId?: string) => void;
  restoreCheckout: (items: CartItem[]) => void;
  registerCheckoutRemoval: (handler: (itemId: string) => Promise<boolean> | undefined) => () => void;
  removeFromCheckout: (itemId: string, returned?: CartItem, action?: 'return' | 'remove') => void;
  clearCheckout: () => void;
  removeOrderedItems: (itemIds: string[]) => void;
  refreshCart: () => Promise<void>;
  refreshUserProfile: () => Promise<void>;
  toggleFavorite: (book: Book) => ToggleFavoriteResult;
  setDisplayCurrency: (currency: DisplayCurrency) => void;
  setCurrencyRegion: (region: string) => void;
  setCheckoutEmail: (email: string) => void;
  openLoginModal: (mode?: 'login' | 'signup', email?: string) => void;
  closeLoginModal: () => void;
  clearCart: () => void;
}
