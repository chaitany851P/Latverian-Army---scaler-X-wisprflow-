import { useEffect, useState } from "react";
import type { AnalyticsRange, GallaResetMode, KhataSortOrder, LocaleCode } from "@voicekhata/shared";
import { translateTexts } from "../lib/api-client";
import type { AppLocale } from "./translations";

export interface EnterpriseLabels {
  brandName: string;
  brandTagline: string;
  nav: {
    counter: string;
    qa: string;
    khata: string;
    inventory: string;
    galla: string;
    copilot: string;
    analysis: string;
    settings: string;
    login: string;
    signup: string;
    logout: string;
  };
  landing: {
    badge: string;
    heroTitle: string;
    heroSubtitle: string;
    primaryCta: string;
    secondaryCta: string;
    loginCta: string;
    featuresHeading: string;
    featuresSubheading: string;
    features: Array<{ title: string; desc: string }>;
    trustStrip: string;
  };
  auth: {
    loginTitle: string;
    loginSubtitle: string;
    signupTitle: string;
    signupSubtitle: string;
    emailTab: string;
    phoneTab: string;
    fullNameLabel: string;
    emailLabel: string;
    passwordLabel: string;
    shopNameLabel: string;
    shopSlugLabel: string;
    openingBalanceLabel: string;
    presetLabel: string;
    languageLabel: string;
    coldStartNote: string;
    seedDemoOptIn: string;
    signInBtn: string;
    createAccountBtn: string;
    googleBtn: string;
    noAccountPrompt: string;
    hasAccountPrompt: string;
    verifyBannerTitle: string;
    verifyBannerBody: string;
    resendBtn: string;
    resending: string;
    resentOk: string;
    verifyingEmail: string;
    verifySuccess: string;
    verifyFailed: string;
    goToDashboard: string;
    protectedTitle: string;
    protectedBody: string;
  };
  khataSort: Record<KhataSortOrder, string>;
  khataExtra: {
    sortLabel: string;
    totalReceivables: string;
    customerCount: string;
    dueSincePrefix: string;
    balanceLabel: string;
    editCustomerBtn: string;
    deactivateCustomerBtn: string;
    confirmDeactivateCustomer: string;
  };
  copilotExtra: {
    selectItemLabel: string;
    selectBlankOption: string;
    priceAnalysisTitle: string;
    lockedCapital: string;
    currentStock: string;
    sales30d: string;
    daysSinceSale: string;
    currentPrice: string;
    suggestedPrice: string;
    newPriceInputLabel: string;
    applyPriceBtn: string;
    priceUpdatedToast: string;
    priceHistoryTitle: string;
    noPriceHistory: string;
    aiPoweredBadge: string;
    ruleEngineBadge: string;
    allStoreItemsTitle: string;
    noProductSelectedHint: string;
    classificationLabels: Record<
      "DEAD_STOCK" | "SLOW_MOVING" | "HEALTHY" | "LOW_MARGIN" | "OUT_OF_STOCK",
      string
    >;
  };
  gallaExtra: {
    enterAmountRupees: string;
    adjustDrawerTitle: string;
    adjustDeltaPlaceholder: string;
    adjustReasonPlaceholder: string;
    applyAdjustmentBtn: string;
    settingsTitle: string;
    resetModeLabel: string;
    resetModes: Record<GallaResetMode, string>;
    customResetLabel: string;
    minThresholdLabel: string;
    saveSettingsBtn: string;
    lowThresholdWarning: string;
    historyTitle: string;
    selectDateLabel: string;
    noRecordForDate: string;
    eventLogTitle: string;
    emptyGallaColdStart: string;
  };
  voidDialog: {
    title: string;
    subtitle: string;
    reasonLabel: string;
    reasonPlaceholder: string;
    partialToggle: string;
    returnQtyHint: string;
    confirmVoidBtn: string;
    voidingBtn: string;
    successToast: string;
    queuedToast: string;
  };
  stockExtra: {
    addItemBtn: string;
    editItemBtn: string;
    deleteItemBtn: string;
    adjustStockBtn: string;
    historyBtn: string;
    itemNameLabel: string;
    skuCodeLabel: string;
    categoryLabel: string;
    addCategoryBtn: string;
    newCategoryPlaceholder: string;
    skuTypeLabel: string;
    packedOption: string;
    looseOption: string;
    baseUnitLabel: string;
    sellUnitNameLabel: string;
    sellUnitBaseQtyLabel: string;
    purchasePriceLabel: string;
    sellingPriceLabel: string;
    openingStockLabel: string;
    minThresholdLabel: string;
    saveItemBtn: string;
    confirmDeleteTitle: string;
    confirmDeleteBody: string;
    confirmDeleteBtn: string;
    adjustDeltaLabel: string;
    adjustReasonLabel: string;
    movementsTitle: string;
    priceHistoryTitle: string;
    purchasesTabTitle: string;
    voidPurchaseBtn: string;
    voidReasonPrompt: string;
    emptyStockHint: string;
    emptyPurchaseHint: string;
  };
  quickTapExtra: {
    qtyLabel: string;
    unitLabel: string;
    addBtn: string;
    linePriceLabel: string;
    insufficientStockError: string;
    outOfStockBadge: string;
    draftLineUnitPrice: string;
  };
  analysis: {
    title: string;
    subtitle: string;
    ranges: Record<AnalyticsRange, string>;
    fromLabel: string;
    toLabel: string;
    applyCustomBtn: string;
    totalSales: string;
    netProfit: string;
    grossProfit: string;
    totalPurchases: string;
    totalExpenses: string;
    stockValuationCost: string;
    stockValuationMrp: string;
    txCount: string;
    gallaCollection: string;
    trendChartTitle: string;
    bestSellingTitle: string;
    slowMovingTitle: string;
    deadStockTitle: string;
    dailyGallaTitle: string;
    noDataInRange: string;
  };
  settings: {
    title: string;
    subtitle: string;
    shopIdentityTitle: string;
    shopNameLabel: string;
    shopSlugLabel: string;
    slugAvailable: string;
    slugTaken: string;
    subdomainPreviewLabel: string;
    customDomainLabel: string;
    customDomainPlaceholder: string;
    defaultLanguageLabel: string;
    timezoneLabel: string;
    gstModeLabel: string;
    gstinLabel: string;
    upiVpaLabel: string;
    expiryAlertDaysLabel: string;
    saveSettingsBtn: string;
    savedToast: string;
  };
}

const EN_ENTERPRISE: EnterpriseLabels = {
  brandName: "M.U.N.I.M.J.I.",
  brandTagline: "Multilingual Utility for Natural Interpretation and Money Management · Journal Intelligence",
  nav: {
    counter: "Counter",
    qa: "Voice Q&A",
    khata: "Khata",
    inventory: "Stock & Purchases",
    galla: "Galla",
    copilot: "Copilot",
    analysis: "Analysis",
    settings: "Settings",
    login: "Log in",
    signup: "Start Free",
    logout: "Sign out"
  },
  landing: {
    badge: "Built for Indian Retail · Hindi, Gujarati & English",
    heroTitle: "Speak bills, track credit, control stock, and tally your daily Galla.",
    heroSubtitle:
      "M.U.N.I.M.J.I. replaces paper notebooks with real-time voice billing, strict PostgreSQL inventory and purchase ledgers, customer Khata sorting, and AI-driven margin intelligence.",
    primaryCta: "Create Your Shop Free",
    secondaryCta: "Open Counter",
    loginCta: "Owner Login",
    featuresHeading: "Every daily shop workflow, connected to one source of truth",
    featuresSubheading:
      "Designed for shopkeepers who want zero typing overhead, transparent profit analytics, and persistent accounting.",
    features: [
      {
        title: "Real-Time Voice Counter",
        desc: "Speak natural Hindi, Hinglish, or Gujarati orders and convert them to itemized bills with live stock checks."
      },
      {
        title: "Dynamic Stock & Purchase CRUD",
        desc: "Manage loose or packed units (kg, g, L, ml, pcs, pack), batches, purchase bills, and complete price audit trails."
      },
      {
        title: "Daily Galla & Date History",
        desc: "Direct cash entries, configurable midnight reset rules, low-cash threshold alerts, and full date-wise history."
      },
      {
        title: "Clean Customer Khata",
        desc: "Sort receivables by highest due, lowest balance, or due date without confusing labels—every paisa persisted in DB."
      },
      {
        title: "AI Pricing & Dead-Stock Copilot",
        desc: "Gemini-powered product analysis highlights zero-sale inventory, trapped capital, and safe margin adjustments."
      },
      {
        title: "Business Profit Analytics",
        desc: "Switch between Today, Week, Month, Year, or Custom dates to track Sales, COGS, Expenses, and Net Profit."
      }
    ],
    trustStrip: "Database-Backed Persistence · Multi-Tenant Shop Isolation · Gemini + Local Ollama Resilience"
  },
  auth: {
    loginTitle: "Sign in to M.U.N.I.M.J.I.",
    loginSubtitle: "Journal Intelligence: use email & password, Google account, or shop PIN.",
    signupTitle: "Set up your store on M.U.N.I.M.J.I.",
    signupSubtitle: "Start clean with an empty database—add only your real items and opening cash.",
    emailTab: "Email & Password",
    phoneTab: "Phone & PIN",
    fullNameLabel: "Owner Full Name",
    emailLabel: "Email Address",
    passwordLabel: "Password (min 8 chars)",
    shopNameLabel: "Shop Name",
    shopSlugLabel: "Shop URL Handle",
    openingBalanceLabel: "Opening Galla Cash (₹)",
    presetLabel: "Store Type",
    languageLabel: "Default Language",
    coldStartNote: "New shops start clean with 0 sample products or fake Galla records.",
    seedDemoOptIn: "Load starter sample catalog & customers for evaluation",
    signInBtn: "Sign In",
    createAccountBtn: "Create Shop & Verify Email",
    googleBtn: "Continue with Google",
    noAccountPrompt: "New to M.U.N.I.M.J.I.?",
    hasAccountPrompt: "Already have a shop?",
    verifyBannerTitle: "Verify your email address",
    verifyBannerBody: "We sent a verification link to your inbox so your account stays secure.",
    resendBtn: "Resend link",
    resending: "Sending...",
    resentOk: "Verification email dispatched!",
    verifyingEmail: "Verifying your email...",
    verifySuccess: "Email verified! Your M.U.N.I.M.J.I. shop account is active.",
    verifyFailed: "Verification link is invalid or expired.",
    goToDashboard: "Go to Shop Counter",
    protectedTitle: "Authentication required",
    protectedBody: "Sign in to view your shop's live inventory, Khata, Galla, and analytics."
  },
  khataSort: {
    default: "Default (Name)",
    high_to_low: "High to Low Udhaar",
    low_to_high: "Low to High Udhaar",
    oldest_due: "Old to New – Date",
    newest_due: "New to Old – Date"
  },
  khataExtra: {
    sortLabel: "Sort by",
    totalReceivables: "Total Receivables",
    customerCount: "Customers",
    dueSincePrefix: "Due date",
    balanceLabel: "Outstanding",
    editCustomerBtn: "Edit",
    deactivateCustomerBtn: "Archive",
    confirmDeactivateCustomer: "Archive this customer? Historical bills and ledger entries will remain preserved."
  },
  copilotExtra: {
    selectItemLabel: "Select Product for AI & Price Review",
    selectBlankOption: "-- Select an item --",
    priceAnalysisTitle: "Price & Stock Analysis",
    lockedCapital: "Locked Capital",
    currentStock: "Current Stock",
    sales30d: "30-Day Sales",
    daysSinceSale: "Days Since Last Sale",
    currentPrice: "Current Selling Price",
    suggestedPrice: "Suggested Price",
    newPriceInputLabel: "Update Selling Price (₹)",
    applyPriceBtn: "Save New Price",
    priceUpdatedToast: "Product selling price updated & saved to price history.",
    priceHistoryTitle: "Price Change History",
    noPriceHistory: "No prior price changes recorded yet.",
    aiPoweredBadge: "AI Insight",
    ruleEngineBadge: "Live DB Metric",
    allStoreItemsTitle: "All Store Items & MRP",
    noProductSelectedHint: "Choose any product from the dropdown above to inspect live stock, 30-day sales velocity, locked capital, and price suggestions.",
    classificationLabels: {
      DEAD_STOCK: "Dead Stock",
      SLOW_MOVING: "Slow Moving",
      HEALTHY: "Healthy Velocity",
      LOW_MARGIN: "Low Margin",
      OUT_OF_STOCK: "Out of Stock"
    }
  },
  gallaExtra: {
    enterAmountRupees: "Enter exact amount (₹)",
    adjustDrawerTitle: "Opening Float / Drawer Adjustment",
    adjustDeltaPlaceholder: "Amount (+/- ₹)",
    adjustReasonPlaceholder: "Reason (e.g. Morning change added)",
    applyAdjustmentBtn: "Apply Cash Entry",
    settingsTitle: "Daily Galla Reset & Alert Rules",
    resetModeLabel: "Midnight New-Day Reset Rule",
    resetModes: {
      ZERO: "Reset to ₹0 every new day",
      CUSTOM: "Reset to fixed custom float",
      CARRY_FORWARD: "Carry forward previous closing cash"
    },
    customResetLabel: "Custom Daily Reset Amount (₹)",
    minThresholdLabel: "Low Cash Warning Threshold (₹)",
    saveSettingsBtn: "Save Galla Rules",
    lowThresholdWarning: "Warning: Current Galla cash is below your configured minimum threshold",
    historyTitle: "Date-Wise Galla History",
    selectDateLabel: "Select Date",
    noRecordForDate: "No Galla record exists for this date.",
    eventLogTitle: "Galla Audit Log",
    emptyGallaColdStart: "₹0.00 (Clean start — enter opening cash or record sales)"
  },
  voidDialog: {
    title: "Void / Return Invoice",
    subtitle: "Reverse stock and payment entries accurately without deleting audit history.",
    reasonLabel: "Reason for Void / Return",
    reasonPlaceholder: "e.g. Customer returned damaged pack",
    partialToggle: "Return specific item quantities",
    returnQtyHint: "Enter quantity to return in base unit",
    confirmVoidBtn: "Confirm Void",
    voidingBtn: "Processing...",
    successToast: "Invoice reversed and stock/Galla updated.",
    queuedToast: "Network offline — void queued for sync."
  },
  stockExtra: {
    addItemBtn: "Add Item",
    editItemBtn: "Edit",
    deleteItemBtn: "Deactivate",
    adjustStockBtn: "Adjust Qty",
    historyBtn: "History",
    itemNameLabel: "Item Name",
    skuCodeLabel: "SKU Code (optional)",
    categoryLabel: "Category",
    addCategoryBtn: "+ Category",
    newCategoryPlaceholder: "New category name",
    skuTypeLabel: "Item Type",
    packedOption: "Packed Unit",
    looseOption: "Loose Bulk",
    baseUnitLabel: "Base Unit",
    sellUnitNameLabel: "Selling Unit Label",
    sellUnitBaseQtyLabel: "Base Qty per Sell Unit",
    purchasePriceLabel: "Purchase Cost (₹)",
    sellingPriceLabel: "Selling MRP (₹)",
    openingStockLabel: "Opening Stock (Base Qty)",
    minThresholdLabel: "Low Stock Alert Qty (Base)",
    saveItemBtn: "Save Product",
    confirmDeleteTitle: "Deactivate this product?",
    confirmDeleteBody: "Sales & purchase history stays intact, and the item hides from active billing.",
    confirmDeleteBtn: "Yes, Deactivate",
    adjustDeltaLabel: "Quantity Change (+/- Base Unit)",
    adjustReasonLabel: "Adjustment Reason",
    movementsTitle: "Stock Movement Ledger",
    priceHistoryTitle: "Cost & MRP History",
    purchasesTabTitle: "Recorded Purchase Bills",
    voidPurchaseBtn: "Void Purchase",
    voidReasonPrompt: "Reason for voiding this purchase receipt?",
    emptyStockHint: "No items in inventory yet. Add your first product or speak a purchase command.",
    emptyPurchaseHint: "No purchases recorded yet."
  },
  quickTapExtra: {
    qtyLabel: "Qty",
    unitLabel: "Unit",
    addBtn: "Add",
    linePriceLabel: "Price",
    insufficientStockError: "Requested quantity exceeds available stock",
    outOfStockBadge: "Out of stock",
    draftLineUnitPrice: "Rate"
  },
  analysis: {
    title: "Business Analytics & Profit",
    subtitle: "Live revenue, cost of goods sold, expenses, stock valuation, and item performance from PostgreSQL.",
    ranges: {
      today: "Today",
      yesterday: "Yesterday",
      week: "This Week",
      month: "This Month",
      month_wise: "Month-wise",
      year_wise: "Year-wise",
      custom: "Custom"
    },
    fromLabel: "From",
    toLabel: "To",
    applyCustomBtn: "Apply",
    totalSales: "Total Sales",
    netProfit: "Net Profit",
    grossProfit: "Gross Profit",
    totalPurchases: "Total Purchases",
    totalExpenses: "Total Expenses",
    stockValuationCost: "Stock Value (Cost)",
    stockValuationMrp: "Stock Value (MRP)",
    txCount: "Bills Count",
    gallaCollection: "Net Galla Flow",
    trendChartTitle: "Sales, Purchases & Net Profit Trend",
    bestSellingTitle: "Best-Selling Products",
    slowMovingTitle: "Slow-Moving Inventory",
    deadStockTitle: "Dead Stock (Zero Sales in Range)",
    dailyGallaTitle: "Daily Galla Records",
    noDataInRange: "No transactions recorded in this period."
  },
  settings: {
    title: "Shop Identity & Configuration",
    subtitle: "Configure shop branding, unique handle URL, timezone, GST, and daily accounting preferences.",
    shopIdentityTitle: "Store Profile & URL Identity",
    shopNameLabel: "Shop Name",
    shopSlugLabel: "Shop Handle (Slug)",
    slugAvailable: "Available",
    slugTaken: "Already taken",
    subdomainPreviewLabel: "Shop Portal Address",
    customDomainLabel: "Custom Domain (Optional)",
    customDomainPlaceholder: "shop.yourdomain.in",
    defaultLanguageLabel: "Default Language",
    timezoneLabel: "Shop Timezone",
    gstModeLabel: "GST Mode",
    gstinLabel: "GSTIN (Optional)",
    upiVpaLabel: "UPI VPA ID",
    expiryAlertDaysLabel: "Expiry Alert Lead Days",
    saveSettingsBtn: "Save Shop Settings",
    savedToast: "Shop settings saved to database."
  }
};

const HI_ENTERPRISE: EnterpriseLabels = {
  brandName: "M.U.N.I.M.J.I. (मुनीमजी)",
  brandTagline: "जर्नल इंटेलिजेंस · बोलकर व्यापार, बिलिंग और धन प्रबंधन",
  nav: {
    counter: "काउंटर",
    qa: "सवाल-जवाब",
    khata: "उधार खाता",
    inventory: "स्टॉक व खरीद",
    galla: "गल्ला",
    copilot: "कोपायलट",
    analysis: "बिजनेस रिपोर्ट",
    settings: "सेटिंग्स",
    login: "लॉग इन",
    signup: "नया खाता",
    logout: "लॉग आउट"
  },
  landing: {
    badge: "भारतीय दुकानदारों के लिए · हिन्दी, गुजराती और अंग्रेज़ी",
    heroTitle: "बोलकर बिल बनाएं, उधार खाता संभालें, स्टॉक और रोज़ का गल्ला पक्का रखें।",
    heroSubtitle:
      "गल्ला कागज़ की डायरी की जगह आवाज़ से बिलिंग, सटीक स्टॉक और खरीद रिकॉर्ड, सरल उधार खाता और AI मुनाफ़ा विश्लेषण देता है — सीधे डेटाबेस में सुरक्षित।",
    primaryCta: "मुफ़्त दुकान शुरू करें",
    secondaryCta: "काउंटर खोलें",
    loginCta: "दुकान लॉग इन",
    featuresHeading: "दुकान का हर काम, एक भरोसेमंद सिस्टम में",
    featuresSubheading: "बिना टाइपिंग की झंझट के तेज़ बिलिंग, सटीक नकद हिसाब और असली मुनाफ़े की जानकारी।",
    features: [
      {
        title: "बोलकर तुरंत बिलिंग",
        desc: "हिन्दी, हिंग्लिश या गुजराती में बोलें और तुरंत आइटम, मात्रा और स्टॉक जांच के साथ बिल बनाएं।"
      },
      {
        title: "पूरा स्टॉक और खरीद प्रबंधन",
        desc: "खुलता/पैक माल (kg, g, L, ml, pcs), खरीद बिल जोड़ना-सुधारना और हर दाम बदलाव का रिकॉर्ड।"
      },
      {
        title: "रोज़ का गल्ला और तारीख-वार इतिहास",
        desc: "सीधी रकम दर्ज करें, रात 12 बजे ऑटो-रीसेट नियम सेट करें और कम नकद चेतावनी पाएं।"
      },
      {
        title: "साफ़ और आसान उधार खाता",
        desc: "ज्यादा से कम उधार, कम से ज्यादा या तारीख के अनुसार ग्राहकों की सूची क्रम में देखें।"
      },
      {
        title: "AI दाम सुझाव और डेड स्टॉक",
        desc: "बिना बिके स्टॉक, फंसी पूंजी और सही बिक्री भाव के सुझाव पाएं।"
      },
      {
        title: "मुनाफ़ा और व्यापार विश्लेषण",
        desc: "आज, सप्ताह, महीना या कस्टम तारीख में बिक्री, खरीद, खर्च और शुद्ध मुनाफ़ा देखें।"
      }
    ],
    trustStrip: "डेटाबेस में सुरक्षित · हर दुकान का अलग खाता · Gemini + Ollama AI सपोर्ट"
  },
  auth: {
    loginTitle: "अपनी गल्ला दुकान में लॉग इन करें",
    loginSubtitle: "ईमेल और पासवर्ड, Google या फोन + पिन से प्रवेश करें।",
    signupTitle: "अपनी नई गल्ला दुकान बनाएं",
    signupSubtitle: "बिल्कुल खाली शुरुआत — केवल अपना असली स्टॉक और गल्ला जोड़ें।",
    emailTab: "ईमेल और पासवर्ड",
    phoneTab: "फोन और पिन",
    fullNameLabel: "मालिक का पूरा नाम",
    emailLabel: "ईमेल पता",
    passwordLabel: "पासवर्ड (कम से कम 8 अक्षर)",
    shopNameLabel: "दुकान का नाम",
    shopSlugLabel: "दुकान हैंडल (URL)",
    openingBalanceLabel: "शुरुआती गल्ला नकद (₹)",
    presetLabel: "दुकान का प्रकार",
    languageLabel: "पसंदीदा भाषा",
    coldStartNote: "नए खाते 0 नकली डेटा के साथ खाली शुरू होते हैं।",
    seedDemoOptIn: "डेमो देखने के लिए सैंपल सामान और ग्राहक जोड़ें",
    signInBtn: "लॉग इन करें",
    createAccountBtn: "दुकान बनाएं और ईमेल सत्यापित करें",
    googleBtn: "Google से जारी रखें",
    noAccountPrompt: "गल्ला पर नए हैं?",
    hasAccountPrompt: "पहले से दुकान है?",
    verifyBannerTitle: "अपना ईमेल सत्यापित करें",
    verifyBannerBody: "हमने आपके ईमेल पर सत्यापन लिंक भेजा है।",
    resendBtn: "लिंक दोबारा भेजें",
    resending: "भेजा जा रहा है...",
    resentOk: "सत्यापन ईमेल भेज दिया गया!",
    verifyingEmail: "ईमेल की पुष्टि हो रही है...",
    verifySuccess: "ईमेल सत्यापित हो गया! आपका खाता तैयार है।",
    verifyFailed: "सत्यापन लिंक अमान्य है या समाप्त हो गया है।",
    goToDashboard: "दुकान काउंटर पर जाएं",
    protectedTitle: "लॉग इन आवश्यक है",
    protectedBody: "अपना असली स्टॉक, उधार खाता, गल्ला और रिपोर्ट देखने के लिए लॉग इन करें।"
  },
  khataSort: {
    default: "डिफ़ॉल्ट (नाम)",
    high_to_low: "ज्यादा से कम उधार",
    low_to_high: "कम से ज्यादा उधार",
    oldest_due: "पुराने से नया (तारीख)",
    newest_due: "नए से पुराना (तारीख)"
  },
  khataExtra: {
    sortLabel: "क्रम चुनें",
    totalReceivables: "कुल बाकी उधार",
    customerCount: "ग्राहक",
    dueSincePrefix: "देय तारीख",
    balanceLabel: "बाकी रकम",
    editCustomerBtn: "बदलें",
    deactivateCustomerBtn: "हटाएं",
    confirmDeactivateCustomer: "इस ग्राहक को निष्क्रिय करें? पुराना खाता और बिल सुरक्षित रहेंगे।"
  },
  copilotExtra: {
    selectItemLabel: "AI और भाव समीक्षा के लिए आइटम चुनें",
    selectBlankOption: "-- आइटम चुनें --",
    priceAnalysisTitle: "भाव समीक्षा और स्टॉक विश्लेषण",
    lockedCapital: "फंसी पूंजी",
    currentStock: "मौजूदा स्टॉक",
    sales30d: "30 दिनों की बिक्री",
    daysSinceSale: "आखिरी बिक्री से दिन",
    currentPrice: "वर्तमान बिक्री भाव",
    suggestedPrice: "सुझाया गया भाव",
    newPriceInputLabel: "नया दाम बदलें (₹)",
    applyPriceBtn: "नया दाम सेव करें",
    priceUpdatedToast: "नया बिक्री दाम सेव हो गया और इतिहास में दर्ज हुआ।",
    priceHistoryTitle: "दाम बदलाव इतिहास",
    noPriceHistory: "अभी तक कोई दाम बदलाव दर्ज नहीं हुआ है।",
    aiPoweredBadge: "AI सुझाव",
    ruleEngineBadge: "डेटाबेस आंकड़ा",
    allStoreItemsTitle: "दुकान के सभी आइटम और MRP",
    noProductSelectedHint: "किसी भी आइटम का स्टॉक, 30 दिन की बिक्री, फंसी पूंजी और नया भाव सुझाव देखने के लिए ऊपर से चुनें।",
    classificationLabels: {
      DEAD_STOCK: "डेड स्टॉक",
      SLOW_MOVING: "धीमी बिक्री",
      HEALTHY: "अच्छी बिक्री",
      LOW_MARGIN: "कम मुनाफ़ा",
      OUT_OF_STOCK: "स्टॉक खत्म"
    }
  },
  gallaExtra: {
    enterAmountRupees: "सीधी रकम लिखें (₹)",
    adjustDrawerTitle: "गल्ला नकद समायोजन",
    adjustDeltaPlaceholder: "रकम (+/- ₹)",
    adjustReasonPlaceholder: "कारण (जैसे सुबह छुट्टे डाले)",
    applyAdjustmentBtn: "नकद एंट्री जोड़ें",
    settingsTitle: "दैनिक गल्ला रीसेट और चेतावनी नियम",
    resetModeLabel: "नए दिन का ऑटो-रीसेट नियम",
    resetModes: {
      ZERO: "हर नए दिन ₹0 से शुरू करें",
      CUSTOM: "तय की गई रकम से शुरू करें",
      CARRY_FORWARD: "पिछले दिन की बची नकद आगे ले जाएं"
    },
    customResetLabel: "कस्टम रीसेट रकम (₹)",
    minThresholdLabel: "न्यूनतम गल्ला चेतावनी सीमा (₹)",
    saveSettingsBtn: "गल्ला नियम सेव करें",
    lowThresholdWarning: "चेतावनी: गल्ले में नकद आपकी तय सीमा से कम हो गई है",
    historyTitle: "तारीख-वार गल्ला इतिहास",
    selectDateLabel: "तारीख चुनें",
    noRecordForDate: "इस तारीख का कोई गल्ला रिकॉर्ड नहीं है।",
    eventLogTitle: "गल्ला लेन-देन लॉग",
    emptyGallaColdStart: "₹0.00 (खाली शुरुआत — शुरुआती नकद या बिक्री दर्ज करें)"
  },
  voidDialog: {
    title: "बिल रद्द / माल वापसी",
    subtitle: "पुराने बिल को मिटाए बिना स्टॉक और नकद हिसाब वापस ठीक करें।",
    reasonLabel: "रद्द या वापसी का कारण",
    reasonPlaceholder: "जैसे ग्राहक ने पैकेट वापस किया",
    partialToggle: "चुनिंदा आइटम की मात्रा वापस लें",
    returnQtyHint: "बेस यूनिट में वापसी मात्रा लिखें",
    confirmVoidBtn: "वापसी पक्की करें",
    voidingBtn: "प्रक्रिया जारी...",
    successToast: "बिल वापस हुआ और स्टॉक/गल्ला अपडेट हो गया।",
    queuedToast: "इंटरनेट बंद है — कतार में सेव हुआ।"
  },
  stockExtra: {
    addItemBtn: "नया आइटम जोड़ें",
    editItemBtn: "सुधारें",
    deleteItemBtn: "निष्क्रिय करें",
    adjustStockBtn: "मात्रा बदलें",
    historyBtn: "इतिहास",
    itemNameLabel: "आइटम का नाम",
    skuCodeLabel: "कोड / SKU (वैकल्पिक)",
    categoryLabel: "श्रेणी",
    addCategoryBtn: "+ नई श्रेणी",
    newCategoryPlaceholder: "श्रेणी का नाम लिखें",
    skuTypeLabel: "माल का प्रकार",
    packedOption: "पैक किया हुआ",
    looseOption: "खुला माल",
    baseUnitLabel: "मूल इकाई",
    sellUnitNameLabel: "बिक्री इकाई नाम",
    sellUnitBaseQtyLabel: "1 बिक्री इकाई में मूल मात्रा",
    purchasePriceLabel: "खरीद भाव (₹)",
    sellingPriceLabel: "बिक्री MRP (₹)",
    openingStockLabel: "शुरुआती स्टॉक (मूल मात्रा)",
    minThresholdLabel: "कम स्टॉक चेतावनी सीमा",
    saveItemBtn: "आइटम सेव करें",
    confirmDeleteTitle: "क्या इस आइटम को निष्क्रिय करें?",
    confirmDeleteBody: "पुराना बिक्री व खरीद रिकॉर्ड सुरक्षित रहेगा, केवल नई बिलिंग से हटेगा।",
    confirmDeleteBtn: "हां, निष्क्रिय करें",
    adjustDeltaLabel: "मात्रा में बदलाव (+/-)",
    adjustReasonLabel: "बदलाव का कारण",
    movementsTitle: "स्टॉक आने-जाने का विवरण",
    priceHistoryTitle: "भाव बदलाव इतिहास",
    purchasesTabTitle: "दर्ज खरीद बिल",
    voidPurchaseBtn: "खरीद रद्द करें",
    voidReasonPrompt: "इस खरीद बिल को रद्द करने का कारण?",
    emptyStockHint: "अभी कोई आइटम नहीं है। नया आइटम जोड़ें या बोलकर खरीद दर्ज करें।",
    emptyPurchaseHint: "अभी तक कोई खरीद बिल दर्ज नहीं हुआ है।"
  },
  quickTapExtra: {
    qtyLabel: "मात्रा",
    unitLabel: "इकाई",
    addBtn: "जोड़ें",
    linePriceLabel: "कुल भाव",
    insufficientStockError: "मांगी गई मात्रा उपलब्ध स्टॉक से अधिक है",
    outOfStockBadge: "स्टॉक खत्म",
    draftLineUnitPrice: "दर"
  },
  analysis: {
    title: "व्यापार विश्लेषण और मुनाफ़ा",
    subtitle: "सीधे डेटाबेस से बिक्री, खरीद लागत, खर्च, स्टॉक मूल्य और आइटम प्रदर्शन।",
    ranges: {
      today: "आज",
      yesterday: "कल",
      week: "इस सप्ताह",
      month: "इस महीने",
      month_wise: "महीने-वार",
      year_wise: "साल-वार",
      custom: "कस्टम तारीख"
    },
    fromLabel: "से",
    toLabel: "तक",
    applyCustomBtn: "दिखाएं",
    totalSales: "कुल बिक्री",
    netProfit: "शुद्ध मुनाफ़ा",
    grossProfit: "सकल मुनाफ़ा",
    totalPurchases: "कुल खरीद",
    totalExpenses: "कुल खर्च",
    stockValuationCost: "स्टॉक मूल्य (लागत)",
    stockValuationMrp: "स्टॉक मूल्य (MRP)",
    txCount: "कुल बिल",
    gallaCollection: "गल्ला प्रवाह",
    trendChartTitle: "बिक्री, खरीद और मुनाफ़ा ग्राफ़",
    bestSellingTitle: "सबसे ज्यादा बिकने वाले आइटम",
    slowMovingTitle: "धीमी बिक्री वाले आइटम",
    deadStockTitle: "डेड स्टॉक (कोई बिक्री नहीं)",
    dailyGallaTitle: "दैनिक गल्ला रिकॉर्ड",
    noDataInRange: "इस अवधि में कोई लेन-देन दर्ज नहीं है।"
  },
  settings: {
    title: "दुकान पहचान और सेटिंग्स",
    subtitle: "दुकान का नाम, यूनिक हैंडल, समय क्षेत्र, GST और गल्ला नियम संभालें।",
    shopIdentityTitle: "दुकान प्रोफ़ाइल और URL पहचान",
    shopNameLabel: "दुकान का नाम",
    shopSlugLabel: "दुकान हैंडल (Slug)",
    slugAvailable: "उपलब्ध",
    slugTaken: "पहले से उपयोग में",
    subdomainPreviewLabel: "दुकान पोर्टल पता",
    customDomainLabel: "कस्टम डोमेन (वैकल्पिक)",
    customDomainPlaceholder: "shop.yourdomain.in",
    defaultLanguageLabel: "मुख्य भाषा",
    timezoneLabel: "समय क्षेत्र",
    gstModeLabel: "GST मोड",
    gstinLabel: "GSTIN (वैकल्पिक)",
    upiVpaLabel: "UPI ID",
    expiryAlertDaysLabel: "एक्सपायरी चेतावनी दिन",
    saveSettingsBtn: "सेटिंग्स सेव करें",
    savedToast: "दुकान की सेटिंग्स सेव हो गईं।"
  }
};

const GU_ENTERPRISE: EnterpriseLabels = {
  brandName: "M.U.N.I.M.J.I. (મુનીમજી)",
  brandTagline: "જર્નલ ઇન્ટેલિજન્સ · અવાજથી વેપાર, બિલિંગ અને હિસાબ સંચાલન",
  nav: {
    counter: "કાઉન્ટર",
    qa: "સવાલ-જવાબ",
    khata: "ઉધાર ખાતું",
    inventory: "સ્ટોક અને ખરીદી",
    galla: "ગલ્લો",
    copilot: "કોપાયલટ",
    analysis: "બિઝનેસ રિપોર્ટ",
    settings: "સેટિંગ્સ",
    login: "લૉગ ઇન",
    signup: "નવું ખાતું",
    logout: "લૉગ આઉટ"
  },
  landing: {
    badge: "ભારતીય દુકાનદારો માટે · ગુજરાતી, હિન્દી અને અંગ્રેજી",
    heroTitle: "બોલીને બિલ બનાવો, ઉધાર ખાતું રાખો અને રોજનો ગલ્લો પાકો રાખો.",
    heroSubtitle:
      "ગલ્લા કાગળની નોટની જગ્યાએ વોઇસ બિલિંગ, ચોક્કસ સ્ટોક અને ખરીદી રેકોર્ડ, સરળ ઉધાર ખાતું અને AI નફા-નુકસાનનું વિશ્લેષણ આપે છે.",
    primaryCta: "મફત દુકાન શરૂ કરો",
    secondaryCta: "કાઉન્ટર ખોલો",
    loginCta: "માલિક લૉગ ઇન",
    featuresHeading: "દુકાનનું દરેક કામ એક વિશ્વાસપાત્ર સિસ્ટમમાં",
    featuresSubheading: "ટાઈપિંગ વગર ઝડપી બિલિંગ, ચોક્કસ રોકડ હિસાબ અને સાચા નફાની માહિતી.",
    features: [
      {
        title: "બોલીને ઝડપી બિલિંગ",
        desc: "ગુજરાતી, હિન્દી અથવા હિંગ્લિશમાં બોલો અને સ્ટોક તપાસ સાથે તરત બિલ બનાવો."
      },
      {
        title: "પૂર્ણ સ્ટોક અને ખરીદી મેનેજમેન્ટ",
        desc: "છૂટક કે પેક આઇટમ (kg, g, L, ml, pcs), ખરીદી બિલ અને ભાવ ફેરફારનો પૂરો ઇતિહાસ."
      },
      {
        title: "રોજનો ગલ્લો અને તારીખ મુજબ ઇતિહાસ",
        desc: "સીધી રકમ લખો, ઓટો-રીસેટ નિયમ અને ઓછા કેશની ચેતવણી મેળવો."
      },
      {
        title: "સરળ ગ્રાહક ઉધાર ખાતું",
        desc: "વધુથી ઓછી બાકી રકમ કે તારીખ પ્રમાણે ગ્રાહકોની યાદી ગોઠવો."
      },
      {
        title: "AI ભાવ સૂચન અને ડેડ સ્ટોક",
        desc: "ન વેચાતા માલ, ફસાયેલી મૂડી અને યોગ્ય વેચાણ ભાવની સલાહ મેળવો."
      },
      {
        title: "વ્યાપાર નફો અને રિપોર્ટ",
        desc: "આજ, સપ્તાહ, મહિનો કે કસ્ટમ તારીખમાં વેચાણ, ખરીદી, ખર્ચ અને ચોખ્ખો નફો જુઓ."
      }
    ],
    trustStrip: "ડેટાબેઝમાં સુરક્ષિત · દરેક દુકાનનો અલગ ડેટા · Gemini + Ollama AI"
  },
  auth: {
    loginTitle: "તમારી ગલ્લા દુકાનમાં લૉગ ઇન કરો",
    loginSubtitle: "ઇમેઇલ અને પાસવર્ડ, Google અથવા ફોન + પિનથી દાખલ થાઓ.",
    signupTitle: "તમારી નવી ગલ્લા દુકાન બનાવો",
    signupSubtitle: "ખાલી શરૂઆત — માત્ર તમારી સાચી વસ્તુઓ અને ગલ્લો ઉમેરો.",
    emailTab: "ઇમેઇલ અને પાસવર્ડ",
    phoneTab: "ફોન અને પિન",
    fullNameLabel: "માલિકનું પૂરું નામ",
    emailLabel: "ઇમેઇલ સરનામું",
    passwordLabel: "પાસવર્ડ (ઓછામાં ઓછા 8 અક્ષર)",
    shopNameLabel: "દુકાનનું નામ",
    shopSlugLabel: "દુકાન હેન્ડલ (URL)",
    openingBalanceLabel: "શરૂઆતનો ગલ્લો રોકડ (₹)",
    presetLabel: "દુકાનનો પ્રકાર",
    languageLabel: "પસંદગીની ભાષા",
    coldStartNote: "નવા ખાતા 0 નકલી ડેટા સાથે ખાલી શરૂ થાય છે.",
    seedDemoOptIn: "ડેમો જોવા માટે સેમ્પલ માલ અને ગ્રાહકો ઉમેરો",
    signInBtn: "લૉગ ઇન કરો",
    createAccountBtn: "દુકાન બનાવો અને ઇમેઇલ ચકાસો",
    googleBtn: "Google સાથે આગળ વધો",
    noAccountPrompt: "ગલ્લા પર નવા છો?",
    hasAccountPrompt: "પહેલેથી દુકાન છે?",
    verifyBannerTitle: "તમારું ઇમેઇલ ચકાસો",
    verifyBannerBody: "અમે તમારા ઇમેઇલ પર ચકાસણી લિંક મોકલી છે.",
    resendBtn: "લિંક ફરી મોકલો",
    resending: "મોકલી રહ્યા છીએ...",
    resentOk: "ચકાસણી ઇમેઇલ મોકલાયો!",
    verifyingEmail: "ઇમેઇલ ચકાસાઈ રહ્યું છે...",
    verifySuccess: "ઇમેઇલ ચકાસણી પૂર્ણ! તમારી દુકાન તૈયાર છે.",
    verifyFailed: "ચકાસણી લિંક અમાન્ય અથવા સમાપ્ત થઈ ગઈ છે.",
    goToDashboard: "દુકાન કાઉન્ટર પર જાઓ",
    protectedTitle: "લૉગ ઇન જરૂરી છે",
    protectedBody: "તમારો સ્ટોક, ઉધાર ખાતું, ગલ્લો અને રિપોર્ટ જોવા માટે લૉગ ઇન કરો."
  },
  khataSort: {
    default: "ડિફોલ્ટ (નામ)",
    high_to_low: "વધુથી ઓછું ઉધાર",
    low_to_high: "ઓછાથી વધુ ઉધાર",
    oldest_due: "જૂનીથી નવી (તારીખ)",
    newest_due: "નવીથી જૂની (તારીખ)"
  },
  khataExtra: {
    sortLabel: "ક્રમ પસંદ કરો",
    totalReceivables: "કુલ બાકી ઉધાર",
    customerCount: "ગ્રાહકો",
    dueSincePrefix: "બાકી તારીખ",
    balanceLabel: "બાકી રકમ",
    editCustomerBtn: "સુધારો",
    deactivateCustomerBtn: "આર્કાઇવ",
    confirmDeactivateCustomer: "આ ગ્રાહકને નિષ્ક્રિય કરો? જૂના બિલ અને ખાતાવહી સુરક્ષિત રહેશે."
  },
  copilotExtra: {
    selectItemLabel: "AI અને ભાવ સમીક્ષા માટે વસ્તુ પસંદ કરો",
    selectBlankOption: "-- વસ્તુ પસંદ કરો --",
    priceAnalysisTitle: "ભાવ સમીક્ષા અને સ્ટોક વિશ્લેષણ",
    lockedCapital: "ફસાયેલી મૂડી",
    currentStock: "હાલનો સ્ટોક",
    sales30d: "30 દિવસનું વેચાણ",
    daysSinceSale: "છેલ્લા વેચાણથી દિવસ",
    currentPrice: "હાલનો વેચાણ ભાવ",
    suggestedPrice: "સૂચવેલ ભાવ",
    newPriceInputLabel: "નવો ભાવ બદલો (₹)",
    applyPriceBtn: "નવો ભાવ સેવ કરો",
    priceUpdatedToast: "નવો વેચાણ ભાવ સેવ થયો અને ઇતિહાસમાં નોંધાયો.",
    priceHistoryTitle: "ભાવ ફેરફાર ઇતિહાસ",
    noPriceHistory: "હજુ સુધી કોઈ ભાવ ફેરફાર નોંધાયો નથી.",
    aiPoweredBadge: "AI સલાહ",
    ruleEngineBadge: "લાઇવ ડેટા",
    allStoreItemsTitle: "દુકાનની બધી વસ્તુઓ અને MRP",
    noProductSelectedHint: "કોઈપણ વસ્તુનો સ્ટોક, 30 દિવસનું વેચાણ અને ભાવ સલાહ જોવા ઉપરથી પસંદ કરો.",
    classificationLabels: {
      DEAD_STOCK: "ડેડ સ્ટોક",
      SLOW_MOVING: "ધીમું વેચાણ",
      HEALTHY: "સારું વેચાણ",
      LOW_MARGIN: "ઓછો નફો",
      OUT_OF_STOCK: "સ્ટોક ખાલી"
    }
  },
  gallaExtra: {
    enterAmountRupees: "સીધી રકમ લખો (₹)",
    adjustDrawerTitle: "ગલ્લા રોકડ સુધારો",
    adjustDeltaPlaceholder: "રકમ (+/- ₹)",
    adjustReasonPlaceholder: "કારણ (જેમ સવારનું રોકડ)",
    applyAdjustmentBtn: "રોકડ એન્ટ્રી ઉમેરો",
    settingsTitle: "રોજિંદા ગલ્લા રીસેટ અને ચેતવણી નિયમો",
    resetModeLabel: "નવા દિવસનો ઓટો-રીસેટ નિયમ",
    resetModes: {
      ZERO: "દરરોજ ₹0 થી શરૂ કરો",
      CUSTOM: "નક્કી કરેલી રકમથી શરૂ કરો",
      CARRY_FORWARD: "આગલા દિવસની બચેલી રોકડ આગળ લાવો"
    },
    customResetLabel: "કસ્ટમ રીસેટ રકમ (₹)",
    minThresholdLabel: "ઓછી રોકડ ચેતવણી મર્યાદા (₹)",
    saveSettingsBtn: "ગલ્લા નિયમો સેવ કરો",
    lowThresholdWarning: "ચેતવણી: ગલ્લામાં રોકડ તમારી નક્કી મર્યાદા કરતા ઓછી છે",
    historyTitle: "તારીખ મુજબ ગલ્લા ઇતિહાસ",
    selectDateLabel: "તારીખ પસંદ કરો",
    noRecordForDate: "આ તારીખનો કોઈ ગલ્લો રેકોર્ડ નથી.",
    eventLogTitle: "ગલ્લા ઓડિટ લોગ",
    emptyGallaColdStart: "₹0.00 (ખાલી શરૂઆત — શરૂઆતની રોકડ કે વેચાણ લખો)"
  },
  voidDialog: {
    title: "બિલ રદ / માલ પરત",
    subtitle: "ઓડિટ ઇતિહાસ ભૂંસ્યા વગર સ્ટોક અને રોકડ હિસાબ પાછો ઉમેરો.",
    reasonLabel: "પરત કે રદ કરવાનું કારણ",
    reasonPlaceholder: "જેમ ગ્રાહકે પેકેટ પાછું આપ્યું",
    partialToggle: "પસંદ કરેલ વસ્તુઓની માત્રા પરત લો",
    returnQtyHint: "બેઝ યુનિટમાં પરત માત્રા લખો",
    confirmVoidBtn: "પાકું કરો",
    voidingBtn: "પ્રક્રિયા ચાલુ...",
    successToast: "બિલ રદ થયું અને સ્ટોક/ગલ્લો અપડેટ થયો.",
    queuedToast: "ઇન્ટરનેટ બંધ — સિંક કતારમાં સેવ થયું."
  },
  stockExtra: {
    addItemBtn: "નવી વસ્તુ ઉમેરો",
    editItemBtn: "સુધારો",
    deleteItemBtn: "નિષ્ક્રિય",
    adjustStockBtn: "સ્ટોક બદલો",
    historyBtn: "ઇતિહાસ",
    itemNameLabel: "વસ્તુનું નામ",
    skuCodeLabel: "SKU કોડ (વૈકલ્પિક)",
    categoryLabel: "શ્રેણી",
    addCategoryBtn: "+ શ્રેણી",
    newCategoryPlaceholder: "શ્રેણીનું નામ",
    skuTypeLabel: "માલનો પ્રકાર",
    packedOption: "પેક આઇટમ",
    looseOption: "છૂટક માલ",
    baseUnitLabel: "મૂળ એકમ",
    sellUnitNameLabel: "વેચાણ એકમ નામ",
    sellUnitBaseQtyLabel: "1 વેચાણ એકમમાં મૂળ જથ્થો",
    purchasePriceLabel: "ખરીદ કિંમત (₹)",
    sellingPriceLabel: "વેચાણ MRP (₹)",
    openingStockLabel: "શરૂઆતનો સ્ટોક (મૂળ જથ્થો)",
    minThresholdLabel: "ઓછા સ્ટોકની ચેતવણી",
    saveItemBtn: "વસ્તુ સેવ કરો",
    confirmDeleteTitle: "આ વસ્તુ નિષ્ક્રિય કરવી છે?",
    confirmDeleteBody: "જૂના બિલ અને ખરીદી ઇતિહાસ સુરક્ષિત રહેશે, માત્ર નવા વેચાણમાં દેખાશે નહીં.",
    confirmDeleteBtn: "હા, નિષ્ક્રિય કરો",
    adjustDeltaLabel: "જથ્થામાં ફેરફાર (+/-)",
    adjustReasonLabel: "ફેરફારનું કારણ",
    movementsTitle: "સ્ટોક આવક-જાવક વિગત",
    priceHistoryTitle: "ભાવ ફેરફાર ઇતિહાસ",
    purchasesTabTitle: "નોંધાયેલ ખરીદી બિલ",
    voidPurchaseBtn: "ખરીદી રદ કરો",
    voidReasonPrompt: "આ ખરીદી બિલ રદ કરવાનું કારણ?",
    emptyStockHint: "હજુ સુધી કોઈ વસ્તુ નથી. નવી વસ્તુ ઉમેરો અથવા બોલીને ખરીદી લખો.",
    emptyPurchaseHint: "હજુ સુધી કોઈ ખરીદી નોંધાઈ નથી."
  },
  quickTapExtra: {
    qtyLabel: "જથ્થો",
    unitLabel: "એકમ",
    addBtn: "ઉમેરો",
    linePriceLabel: "રકમ",
    insufficientStockError: "માગેલો જથ્થો ઉપલબ્ધ સ્ટોક કરતા વધુ છે",
    outOfStockBadge: "સ્ટોક ખાલી",
    draftLineUnitPrice: "ભાવ"
  },
  analysis: {
    title: "વ્યાપાર વિશ્લેષણ અને નફો",
    subtitle: "ડેટાબેઝમાંથી સીધું વેચાણ, ખરીદ કિંમત, ખર્ચ, સ્ટોક મૂલ્ય અને આઇટમ પ્રદર્શન.",
    ranges: {
      today: "આજે",
      yesterday: "ગઈકાલે",
      week: "આ સપ્તાહ",
      month: "આ મહિનો",
      month_wise: "મહિનાવાર",
      year_wise: "વર્ષવાર",
      custom: "કસ્ટમ તારીખ"
    },
    fromLabel: "થી",
    toLabel: "સુધી",
    applyCustomBtn: "લાગુ કરો",
    totalSales: "કુલ વેચાણ",
    netProfit: "ચોખ્ખો નફો",
    grossProfit: "કુલ નફો",
    totalPurchases: "કુલ ખરીદી",
    totalExpenses: "કુલ ખર્ચ",
    stockValuationCost: "સ્ટોક મૂલ્ય (ખરીદ)",
    stockValuationMrp: "સ્ટોક મૂલ્ય (MRP)",
    txCount: "બિલ સંખ્યા",
    gallaCollection: "ગલ્લો પ્રવાહ",
    trendChartTitle: "વેચાણ, ખરીદી અને નફાનો ગ્રાફ",
    bestSellingTitle: "સૌથી વધુ વેચાતી વસ્તુઓ",
    slowMovingTitle: "ધીમું વેચાણ ધરાવતો સ્ટોક",
    deadStockTitle: "ડેડ સ્ટોક (કોઈ વેચાણ નહીં)",
    dailyGallaTitle: "રોજિંદા ગલ્લા રેકોર્ડ",
    noDataInRange: "આ સમયગાળામાં કોઈ વ્યવહાર નથી."
  },
  settings: {
    title: "દુકાન ઓળખ અને સેટિંગ્સ",
    subtitle: "દુકાનનું નામ, યુનિક હેન્ડલ, ટાઇમઝોન, GST અને ગલ્લા નિયમો સેટ કરો.",
    shopIdentityTitle: "દુકાન પ્રોફાઇલ અને URL ઓળખ",
    shopNameLabel: "દુકાનનું નામ",
    shopSlugLabel: "દુકાન હેન્ડલ (Slug)",
    slugAvailable: "ઉપલબ્ધ",
    slugTaken: "પહેલેથી વપરાયેલ",
    subdomainPreviewLabel: "દુકાન પોર્ટલ સરનામું",
    customDomainLabel: "કસ્ટમ ડોમેન (વૈકલ્પિક)",
    customDomainPlaceholder: "shop.yourdomain.in",
    defaultLanguageLabel: "મુખ્ય ભાષા",
    timezoneLabel: "ટાઇમઝોન",
    gstModeLabel: "GST મોડ",
    gstinLabel: "GSTIN (વૈકલ્પિક)",
    upiVpaLabel: "UPI ID",
    expiryAlertDaysLabel: "એક્સપાયરી એલર્ટ દિવસો",
    saveSettingsBtn: "સેટિંગ્સ સેવ કરો",
    savedToast: "દુકાનની સેટિંગ્સ ડેટાબેઝમાં સેવ થઈ ગઈ."
  }
};

export function getEnterpriseLabels(locale: AppLocale): EnterpriseLabels {
  if (locale === "hi") return HI_ENTERPRISE;
  if (locale === "gu") return GU_ENTERPRISE;
  return EN_ENTERPRISE;
}

const CLIENT_AI_TRANSLATION_CACHE = new Map<string, string>();

/**
 * Dynamically translates variable server strings (advisories, query summaries, etc.)
 * into the active locale via `/api/v1/i18n/translate` (backed by Postgres translation_cache + Gemini/Ollama).
 */
export function useAiTranslatedTexts(
  texts: string[],
  targetLanguage: LocaleCode,
  contextDomain = "retail"
): string[] {
  const [translated, setTranslated] = useState<string[]>(texts);
  const serialized = JSON.stringify(texts);

  useEffect(() => {
    const parsedTexts = JSON.parse(serialized) as string[];
    const clean = parsedTexts.map((t) => t.trim());
    if (clean.length === 0 || targetLanguage === "en") {
      setTranslated(parsedTexts);
      return;
    }

    const allCached = clean.every((t) =>
      CLIENT_AI_TRANSLATION_CACHE.has(`${targetLanguage}:${contextDomain}:${t}`)
    );
    if (allCached) {
      setTranslated(
        clean.map(
          (t) => CLIENT_AI_TRANSLATION_CACHE.get(`${targetLanguage}:${contextDomain}:${t}`) ?? t
        )
      );
      return;
    }

    let cancelled = false;
    void translateTexts(clean, targetLanguage, contextDomain)
      .then((res) => {
        if (cancelled) return;
        res.translations.forEach((tr, i) => {
          const src = clean[i];
          if (src && tr) {
            CLIENT_AI_TRANSLATION_CACHE.set(`${targetLanguage}:${contextDomain}:${src}`, tr);
          }
        });
        setTranslated(res.translations);
      })
      .catch(() => {
        if (!cancelled) setTranslated(parsedTexts);
      });

    return () => {
      cancelled = true;
    };
  }, [serialized, targetLanguage, contextDomain]);

  return translated;
}
