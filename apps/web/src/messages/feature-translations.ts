import type { AppLocale } from "./translations";

export interface FeatureLabels {
  auth: {
    title: string;
    subtitle: string;
    phoneLabel: string;
    phonePlaceholder: string;
    pinLabel: string;
    pinPlaceholder: string;
    loginButton: string;
    loggingIn: string;
    setupNewStore: string;
    continueSandbox: string;
    sandboxHint: string;
    logout: string;
    loginOrSetup: string;
  };
  onboarding: {
    title: string;
    subtitle: string;
    shopNameLabel: string;
    shopNamePlaceholder: string;
    phoneLabel: string;
    pinLabel: string;
    presetLabel: string;
    languageLabel: string;
    gstModeLabel: string;
    gstinLabel: string;
    upiVpaLabel: string;
    upiVpaPlaceholder: string;
    openingCashLabel: string;
    seedDemoLabel: string;
    submitButton: string;
    submitting: string;
    backToLogin: string;
    idempotentHint: string;
  };
  tabs: {
    counter: string;
    khata: string;
    inventory: string;
    galla: string;
    copilot: string;
  };
  sync: {
    drawerTitle: string;
    drawerSubtitle: string;
    syncNow: string;
    syncing: string;
    onlineLabel: string;
    offlineLabel: string;
    sandboxModeLabel: string;
    pendingBadge: string;
    syncingBadge: string;
    needsAttentionBadge: string;
    syncedBadge: string;
    retryButton: string;
    discardButton: string;
    emptyState: string;
    salesSection: string;
    mutationsSection: string;
    clearSynced: string;
  };
  counter: {
    quickTapTitle: string;
    quickTapHint: string;
    commitSale: string;
    commitPayment: string;
    queueOffline: string;
    saveSandbox: string;
    committing: string;
    resolveAmbiguityFirst: string;
    selectCustomerForUdhaar: string;
    routeExpenseNotice: string;
    riskGreenTitle: string;
    riskAmberTitle: string;
    riskRedTitle: string;
    riskRedWarning: string;
    previousBalance: string;
    newUdhaar: string;
    expenseCardTitle: string;
    confirmExpenseBtn: string;
    purchaseCardTitle: string;
    confirmPurchaseBtn: string;
    queryCardTitle: string;
    privacyVeilLabel: string;
    showPrivateAnswer: string;
    hidePrivateAnswer: string;
    audioSuppressedHint: string;
    speakAnswer: string;
  };
  khata: {
    title: string;
    searchPlaceholder: string;
    addCustomer: string;
    totalReceivable: string;
    overdueCount: string;
    allFilter: string;
    noCustomers: string;
    statementTitle: string;
    ledgerHistory: string;
    recentInvoices: string;
    recordPayment: string;
    callCustomer: string;
    sendSmsReminder: string;
    cashReceivedLabel: string;
    upiReceivedLabel: string;
    submitPayment: string;
    displayNameLabel: string;
    phoneLabel: string;
    creditLimitLabel: string;
    billingCycleDayLabel: string;
    openingBalanceLabel: string;
    saveCustomer: string;
    riskGreen: string;
    riskAmber: string;
    riskRed: string;
  };
  inventory: {
    title: string;
    subtitle: string;
    addPurchase: string;
    expiryTitle: string;
    looseBinsTitle: string;
    lowStockTitle: string;
    deadStockTitle: string;
    markBinEmptied: string;
    seasonalLabel: string;
    totalLockedCapital: string;
  };
  galla: {
    title: string;
    subtitle: string;
    openingFloat: string;
    expectedCash: string;
    upiTotal: string;
    addExpenseTitle: string;
    saveExpense: string;
    todayExpenses: string;
    eodTitle: string;
    actualCashLabel: string;
    liveVariance: string;
    closeDayBtn: string;
    voidInvoiceBtn: string;
  };
  copilot: {
    title: string;
    subtitle: string;
    runDateLabel: string;
    filterAll: string;
    filterPending: string;
    filterExecuted: string;
    filterDismissed: string;
    approveApply: string;
    dismiss: string;
    overridePriceLabel: string;
    noActions: string;
    humanApprovalHint: string;
  };
}

export type FeatureLocale = "en" | "hi" | "gu";

export const FEATURE_TRANSLATIONS: Record<FeatureLocale, FeatureLabels> = {
  en: {
    auth: {
      title: "Shop Sign In",
      subtitle: "Sign in with your registered shop phone and 4–6 digit PIN to sync live stock & khata.",
      phoneLabel: "Owner Phone Number",
      phonePlaceholder: "e.g. 9876543210",
      pinLabel: "Shop PIN (4–6 digits)",
      pinPlaceholder: "••••",
      loginButton: "Sign In to Shop",
      loggingIn: "Signing in...",
      setupNewStore: "New Store? 1-Minute Setup",
      continueSandbox: "Continue in Local Sandbox",
      sandboxHint: "No login needed — bills & voice drafts work locally right away.",
      logout: "Sign Out",
      loginOrSetup: "Login / Setup Shop"
    },
    onboarding: {
      title: "1-Minute Store Setup",
      subtitle: "Create your shop profile, preset catalog, and opening galla cash.",
      shopNameLabel: "Shop Name",
      shopNamePlaceholder: "e.g. Laxmi Kirana Store",
      phoneLabel: "Owner Phone",
      pinLabel: "Create PIN (4–6 digits)",
      presetLabel: "Store Preset",
      languageLabel: "Default Voice & App Language",
      gstModeLabel: "GST Registration Mode",
      gstinLabel: "GSTIN (Optional)",
      upiVpaLabel: "Shop UPI ID (VPA)",
      upiVpaPlaceholder: "e.g. laxmikirana@okaxis",
      openingCashLabel: "Opening Galla Cash (₹)",
      seedDemoLabel: "Seed starter catalog & demo customers",
      submitButton: "Launch My Shop",
      submitting: "Setting up shop...",
      backToLogin: "Already registered? Sign In",
      idempotentHint: "Safe retry enabled — your setup will never create duplicate shops."
    },
    tabs: {
      counter: "Counter",
      khata: "Khata",
      inventory: "Inventory",
      galla: "Galla / EOD",
      copilot: "Copilot"
    },
    sync: {
      drawerTitle: "Offline Sync Queue",
      drawerSubtitle: "FIFO outbox serialized safely — 4xx conflicts pause for your review.",
      syncNow: "Sync Now",
      syncing: "Syncing...",
      onlineLabel: "Online",
      offlineLabel: "Offline",
      sandboxModeLabel: "Sandbox",
      pendingBadge: "Pending Sync",
      syncingBadge: "Syncing",
      needsAttentionBadge: "Needs Attention",
      syncedBadge: "Synced",
      retryButton: "Retry",
      discardButton: "Discard",
      emptyState: "All caught up! No queued bills or offline changes.",
      salesSection: "Queued Bills & Payments",
      mutationsSection: "Queued Khata & Store Updates",
      clearSynced: "Clear Synced"
    },
    counter: {
      quickTapTitle: "Quick-Tap Counter SKUs",
      quickTapHint: "Tap to add 1 unit directly into the active bill",
      commitSale: "Commit Sale",
      commitPayment: "Record Payment",
      queueOffline: "Queue Offline",
      saveSandbox: "Save Draft (Sandbox)",
      committing: "Committing...",
      resolveAmbiguityFirst: "Resolve highlighted ambiguous item or customer first.",
      selectCustomerForUdhaar: "Select a customer before committing Udhaar credit.",
      routeExpenseNotice: "Expense / Purchase / Query drafts do not commit as sales.",
      riskGreenTitle: "Customer Good Standing",
      riskAmberTitle: "Credit Watch (Amber)",
      riskRedTitle: "Overdue Risk (Red)",
      riskRedWarning: "Customer has overdue balance — prefer Cash or UPI.",
      previousBalance: "Prev Balance",
      newUdhaar: "Adding Udhaar",
      expenseCardTitle: "Confirm Galla Expense",
      confirmExpenseBtn: "Save Galla Expense",
      purchaseCardTitle: "Log Purchase Restock",
      confirmPurchaseBtn: "Save Purchase Restock",
      queryCardTitle: "Bol ke Poocho · Private Answer",
      privacyVeilLabel: "Counter Privacy Veil Active",
      showPrivateAnswer: "Show Private Answer",
      hidePrivateAnswer: "Hide Private Answer",
      audioSuppressedHint: "Voice readout disabled so nearby customers cannot hear private margins/cash.",
      speakAnswer: "Read Answer Aloud"
    },
    khata: {
      title: "Customer Khata & Risk",
      searchPlaceholder: "Search customer by name, phone, or alias...",
      addCustomer: "Add Customer",
      totalReceivable: "Total Receivable",
      overdueCount: "Overdue (RED)",
      allFilter: "All",
      noCustomers: "No customers match your search.",
      statementTitle: "Customer Statement",
      ledgerHistory: "Ledger History",
      recentInvoices: "Recent Bills",
      recordPayment: "Record Payment",
      callCustomer: "Call",
      sendSmsReminder: "SMS Reminder",
      cashReceivedLabel: "Cash Received (₹)",
      upiReceivedLabel: "UPI Received (₹)",
      submitPayment: "Save Payment",
      displayNameLabel: "Customer Name",
      phoneLabel: "Phone Number",
      creditLimitLabel: "Credit Limit (₹)",
      billingCycleDayLabel: "Monthly Cycle Day (1–28, optional)",
      openingBalanceLabel: "Opening Balance (₹)",
      saveCustomer: "Create Customer",
      riskGreen: "Green · On Time",
      riskAmber: "Amber · Watch",
      riskRed: "Red · Overdue"
    },
    inventory: {
      title: "Inventory, FEFO & Loose Bins",
      subtitle: "Batch expiry alerts, loose bin freshness rotation, and reorder velocity.",
      addPurchase: "Add Purchase Restock",
      expiryTitle: "Near-Expiry FEFO Batches",
      looseBinsTitle: "Loose Bins Freshness",
      lowStockTitle: "Low Stock & Reorder",
      deadStockTitle: "Dead Stock Capital Lockup",
      markBinEmptied: "Mark Bin Emptied",
      seasonalLabel: "Seasonal",
      totalLockedCapital: "Locked Capital"
    },
    galla: {
      title: "Galla Cash Drawer & EOD",
      subtitle: "Daily cash expenses, owner draws, and end-of-day drawer reconciliation.",
      openingFloat: "Opening Float",
      expectedCash: "Expected Cash in Galla",
      upiTotal: "UPI Total",
      addExpenseTitle: "Add Expense / Owner Draw",
      saveExpense: "Save Expense",
      todayExpenses: "Today's Expenses & Draws",
      eodTitle: "Close Day / Reconcile Drawer",
      actualCashLabel: "Actual Cash Count (₹)",
      liveVariance: "Variance",
      closeDayBtn: "Close Day & Reconcile",
      voidInvoiceBtn: "Void / Return Bill"
    },
    copilot: {
      title: "Morning Copilot & Daily Advisories",
      subtitle: "Review pricing, expiry clearance, restock POs, and overdue reminders.",
      runDateLabel: "Run Date",
      filterAll: "All",
      filterPending: "Pending",
      filterExecuted: "Approved / Executed",
      filterDismissed: "Dismissed",
      approveApply: "Approve & Apply",
      dismiss: "Dismiss",
      overridePriceLabel: "Override New Price (₹, optional)",
      noActions: "No copilot actions match this filter.",
      humanApprovalHint: "No price or discount changes automatically — human approval is required."
    }
  },
  hi: {
    auth: {
      title: "दुकान लॉगिन",
      subtitle: "लाइव स्टॉक और खाता सिंक करने के लिए फ़ोन और 4–6 अंकों के पिन से लॉगिन करें।",
      phoneLabel: "दुकानदार फ़ोन नंबर",
      phonePlaceholder: "जैसे 9876543210",
      pinLabel: "दुकान पिन (4–6 अंक)",
      pinPlaceholder: "••••",
      loginButton: "दुकान में लॉगिन करें",
      loggingIn: "लॉगिन हो रहा है...",
      setupNewStore: "नई दुकान? 1-मिनट सेटअप",
      continueSandbox: "लोकल सैंडबॉक्स में जारी रखें",
      sandboxHint: "बिना लॉगिन के बिल और वॉइस ड्राफ्ट तुरंत चलाएं।",
      logout: "लॉगआउट",
      loginOrSetup: "लॉगिन / दुकान सेटअप"
    },
    onboarding: {
      title: "1-मिनट दुकान सेटअप",
      subtitle: "अपनी दुकान, कैटलॉग प्रीसेट और शुरुआती गल्ला कैश जोड़ें।",
      shopNameLabel: "दुकान का नाम",
      shopNamePlaceholder: "जैसे लक्ष्मी किराना स्टोर",
      phoneLabel: "दुकानदार फ़ोन",
      pinLabel: "पिन बनाएं (4–6 अंक)",
      presetLabel: "दुकान प्रकार",
      languageLabel: "वॉइस और ऐप भाषा",
      gstModeLabel: "GST मोड",
      gstinLabel: "GSTIN (वैकल्पिक)",
      upiVpaLabel: "दुकान UPI आईडी (VPA)",
      upiVpaPlaceholder: "जैसे laxmikirana@okaxis",
      openingCashLabel: "शुरुआती गल्ला कैश (₹)",
      seedDemoLabel: "स्टार्टर कैटलॉग और डेमो ग्राहक जोड़ें",
      submitButton: "दुकान शुरू करें",
      submitting: "दुकान तैयार हो रही है...",
      backToLogin: "पहले से खाता है? लॉगिन करें",
      idempotentHint: "सुरक्षित रीट्राई — दोबारा क्लिक करने पर डुप्लीकेट दुकान नहीं बनेगी।"
    },
    tabs: {
      counter: "काउंटर",
      khata: "खाता",
      inventory: "स्टॉक",
      galla: "गल्ला / EOD",
      copilot: "कोपायलट"
    },
    sync: {
      drawerTitle: "ऑफ़लाइन सिंक कतार",
      drawerSubtitle: "FIFO क्रम में सुरक्षित सिंक — 4xx त्रुटि पर जांच के लिए रुकता है।",
      syncNow: "अभी सिंक करें",
      syncing: "सिंक हो रहा है...",
      onlineLabel: "ऑनलाइन",
      offlineLabel: "ऑफ़लाइन",
      sandboxModeLabel: "सैंडबॉक्स",
      pendingBadge: "सिंक बाकी",
      syncingBadge: "सिंक जारी",
      needsAttentionBadge: "ध्यान दें",
      syncedBadge: "सिंक पूरा",
      retryButton: "पुनः प्रयास",
      discardButton: "हटाएं",
      emptyState: "सब सिंक है! कोई बाकी बिल या अपडेट नहीं।",
      salesSection: "बाकी बिल और पेमेंट",
      mutationsSection: "बाकी खाता और दुकान अपडेट",
      clearSynced: "सिंक हुए हटाएं"
    },
    counter: {
      quickTapTitle: "क्विक-टैप आइटम",
      quickTapHint: "सीधे बिल में 1 यूनिट जोड़ने के लिए टैप करें",
      commitSale: "बिल पक्का करें",
      commitPayment: "जमा दर्ज करें",
      queueOffline: "ऑफ़लाइन कतार में जोड़ें",
      saveSandbox: "ड्राफ्ट सेव करें (सैंडबॉक्स)",
      committing: "सेव हो रहा है...",
      resolveAmbiguityFirst: "पहले अस्पष्ट आइटम या ग्राहक चुनें।",
      selectCustomerForUdhaar: "उधार जोड़ने से पहले ग्राहक चुनें।",
      routeExpenseNotice: "खर्च, खरीद या सवाल वाले ड्राफ्ट बिक्री में सेव नहीं होते।",
      riskGreenTitle: "अच्छा रिकॉर्ड",
      riskAmberTitle: "सतर्क रहें (Amber)",
      riskRedTitle: "बकाया जोखिम (Red)",
      riskRedWarning: "ग्राहक का पिछला उधार बाकी है — नकद या UPI प्राथमिकता दें।",
      previousBalance: "पिछला बाकी",
      newUdhaar: "नया उधार",
      expenseCardTitle: "गल्ला खर्च पक्का करें",
      confirmExpenseBtn: "गल्ला खर्च सेव करें",
      purchaseCardTitle: "खरीद / माल आवक दर्ज करें",
      confirmPurchaseBtn: "खरीद स्टॉक सेव करें",
      queryCardTitle: "बोल के पूछो · निजी जवाब",
      privacyVeilLabel: "काउंटर प्राइवेसी पर्दा चालू",
      showPrivateAnswer: "निजी जवाब दिखाएं",
      hidePrivateAnswer: "जवाब छुपाएं",
      audioSuppressedHint: "ग्राहकों के सामने निजी मुनाफा/गल्ला कैश बचाने के लिए आवाज़ बंद है।",
      speakAnswer: "जवाब सुनें"
    },
    khata: {
      title: "ग्राहक खाता और जोखिम",
      searchPlaceholder: "नाम, फ़ोन या उपनाम से खोजें...",
      addCustomer: "नया ग्राहक",
      totalReceivable: "कुल लेना (उधार)",
      overdueCount: "बकाया (RED)",
      allFilter: "सभी",
      noCustomers: "कोई ग्राहक नहीं मिला।",
      statementTitle: "ग्राहक खाता विवरण",
      ledgerHistory: "लेन-देन इतिहास",
      recentInvoices: "हाल के बिल",
      recordPayment: "जमा दर्ज करें",
      callCustomer: "कॉल करें",
      sendSmsReminder: "SMS रिमाइंडर",
      cashReceivedLabel: "नकद मिला (₹)",
      upiReceivedLabel: "UPI मिला (₹)",
      submitPayment: "जमा सेव करें",
      displayNameLabel: "ग्राहक का नाम",
      phoneLabel: "फ़ोन नंबर",
      creditLimitLabel: "उधार सीमा (₹)",
      billingCycleDayLabel: "मासिक बिल दिन (1–28, वैकल्पिक)",
      openingBalanceLabel: "शुरुआती बाकी (₹)",
      saveCustomer: "ग्राहक जोड़ें",
      riskGreen: "Green · समय पर",
      riskAmber: "Amber · ध्यान",
      riskRed: "Red · बकाया"
    },
    inventory: {
      title: "स्टॉक, FEFO और खुले डिब्बे",
      subtitle: "एक्सपायरी अलर्ट, खुले सामान की ताज़गी और रीऑर्डर सुझाव।",
      addPurchase: "खरीद / माल आवक जोड़ें",
      expiryTitle: "एक्सपायरी के करीब FEFO बैच",
      looseBinsTitle: "खुले डिब्बों की ताज़गी",
      lowStockTitle: "कम स्टॉक और रीऑर्डर",
      deadStockTitle: "डेड स्टॉक फंसी पूंजी",
      markBinEmptied: "डिब्बा खाली / नया किया",
      seasonalLabel: "मौसमी (Seasonal)",
      totalLockedCapital: "फंसी पूंजी"
    },
    galla: {
      title: "गल्ला कैश और दिन बंद (EOD)",
      subtitle: "रोज़ाना खर्च, मालिक निकासी और गल्ला मिलान।",
      openingFloat: "शुरुआती गल्ला",
      expectedCash: "गल्ले में अपेक्षित नकद",
      upiTotal: "कुल UPI",
      addExpenseTitle: "खर्च / मालिक निकासी जोड़ें",
      saveExpense: "खर्च सेव करें",
      todayExpenses: "आज के खर्च और निकासी",
      eodTitle: "दिन बंद / गल्ला मिलान",
      actualCashLabel: "गिनती में असली नकद (₹)",
      liveVariance: "अंतर (Variance)",
      closeDayBtn: "दिन बंद और मिलान करें",
      voidInvoiceBtn: "बिल रद्द / वापसी"
    },
    copilot: {
      title: "मॉर्निंग कोपायलट और रोज़ाना सुझाव",
      subtitle: "दाम सुझाव, एक्सपायरी छूट, रीऑर्डर और बकाया रिमाइंडर जांचें।",
      runDateLabel: "तारीख",
      filterAll: "सभी",
      filterPending: "बाकी",
      filterExecuted: "स्वीकृत / लागू",
      filterDismissed: "खारिज",
      approveApply: "मंज़ूर और लागू करें",
      dismiss: "खारिज करें",
      overridePriceLabel: "नया दाम बदलें (₹, वैकल्पिक)",
      noActions: "इस फ़िल्टर में कोई कोपायलट सुझाव नहीं है।",
      humanApprovalHint: "कोई भी दाम या छूट अपने आप नहीं बदलती — आपकी मंज़ूरी ज़रूरी है।"
    }
  },
  gu: {
    auth: {
      title: "દુકાન લૉગિન",
      subtitle: "લાઇવ સ્ટોક અને ખાતું સિંક કરવા માટે ફોન અને 4–6 અંકનો પિન નાખો.",
      phoneLabel: "દુકાનદાર ફોન નંબર",
      phonePlaceholder: "દા.ત. 9876543210",
      pinLabel: "દુકાન પિન (4–6 અંક)",
      pinPlaceholder: "••••",
      loginButton: "દુકાનમાં લૉગિન કરો",
      loggingIn: "લૉગિન થઈ રહ્યું છે...",
      setupNewStore: "નવી દુકાન? 1-મિનિટ સેટઅપ",
      continueSandbox: "લોકલ સેન્ડબોક્સમાં આગળ વધો",
      sandboxHint: "લૉગિન વગર તરત જ બિલ અને વૉઇસ ડ્રાફ્ટ ચલાવો.",
      logout: "લૉગઆઉટ",
      loginOrSetup: "લૉગિન / દુકાન સેટઅપ"
    },
    onboarding: {
      title: "1-મિનિટ દુકાન સેટઅપ",
      subtitle: "તમારી દુકાન, કેટલોગ પ્રીસેટ અને શરૂઆતની ગલ્લા રોકડ ઉમેરો.",
      shopNameLabel: "દુકાનનું નામ",
      shopNamePlaceholder: "દા.ત. લક્ષ્મી કિરાણા સ્ટોર",
      phoneLabel: "માલિકનો ફોન",
      pinLabel: "પિન બનાવો (4–6 અંક)",
      presetLabel: "દુકાનનો પ્રકાર",
      languageLabel: "વૉઇસ અને એપ ભાષા",
      gstModeLabel: "GST મોડ",
      gstinLabel: "GSTIN (વૈકલ્પિક)",
      upiVpaLabel: "દુકાન UPI આઈડી (VPA)",
      upiVpaPlaceholder: "દા.ત. laxmikirana@okaxis",
      openingCashLabel: "શરૂઆતની ગલ્લા રોકડ (₹)",
      seedDemoLabel: "સ્ટાર્ટર કેટલોગ અને ડેમો ગ્રાહકો ઉમેરો",
      submitButton: "દુકાન શરૂ કરો",
      submitting: "દુકાન તૈયાર થઈ રહી છે...",
      backToLogin: "પહેલેથી એકાઉન્ટ છે? લૉગિન કરો",
      idempotentHint: "સુરક્ષિત રીટ્રાય — ફરી ક્લિક કરવાથી ડુપ્લિકેટ દુકાન નહીં બને."
    },
    tabs: {
      counter: "કાઉન્ટર",
      khata: "ખાતું",
      inventory: "સ્ટોક",
      galla: "ગલ્લો / EOD",
      copilot: "કોપાયલટ"
    },
    sync: {
      drawerTitle: "ઑફલાઇન સિંક કતાર",
      drawerSubtitle: "FIFO ક્રમમાં સુરક્ષિત સિંક — 4xx ભૂલ પર તપાસ માટે અટકે છે.",
      syncNow: "હવે સિંક કરો",
      syncing: "સિંક થઈ રહ્યું છે...",
      onlineLabel: "ઑનલાઇન",
      offlineLabel: "ઑફલાઇન",
      sandboxModeLabel: "સેન્ડબોક્સ",
      pendingBadge: "સિંક બાકી",
      syncingBadge: "સિંક ચાલુ",
      needsAttentionBadge: "ધ્યાન આપો",
      syncedBadge: "સિંક પૂર્ણ",
      retryButton: "ફરી પ્રયાસ",
      discardButton: "કાઢી નાખો",
      emptyState: "બધું સિંક છે! કોઈ બાકી બિલ કે અપડેટ નથી.",
      salesSection: "બાકી બિલ અને ચુકવણી",
      mutationsSection: "બાકી ખાતું અને દુકાન અપડેટ",
      clearSynced: "સિંક થયેલ દૂર કરો"
    },
    counter: {
      quickTapTitle: "ક્વિક-ટેપ આઇટમ્સ",
      quickTapHint: "સક્રિય બિલમાં સીધું 1 યુનિટ ઉમેરવા ટેપ કરો",
      commitSale: "બિલ પાક્કું કરો",
      commitPayment: "જમા નોંધો",
      queueOffline: "ઑફલાઇન કતારમાં મૂકો",
      saveSandbox: "ડ્રાફ્ટ સેવ કરો (સેન્ડબોક્સ)",
      committing: "સેવ થઈ રહ્યું છે...",
      resolveAmbiguityFirst: "પહેલા અસ્પષ્ટ વસ્તુ અથવા ગ્રાહક પસંદ કરો.",
      selectCustomerForUdhaar: "ઉધાર ઉમેરતા પહેલા ગ્રાહક પસંદ કરો.",
      routeExpenseNotice: "ખર્ચ, ખરીદી કે પ્રશ્ન ડ્રાફ્ટ વેચાણ તરીકે સેવ થતા નથી.",
      riskGreenTitle: "સારો વ્યવહાર",
      riskAmberTitle: "સાવચેત રહો (Amber)",
      riskRedTitle: "બાકી જોખમ (Red)",
      riskRedWarning: "ગ્રાહકનું જૂનું ઉધાર બાકી છે — રોકડ અથવા UPI પસંદ કરો.",
      previousBalance: "જૂનું બાકી",
      newUdhaar: "નવું ઉધાર",
      expenseCardTitle: "ગલ્લો ખર્ચ પાક્કો કરો",
      confirmExpenseBtn: "ગલ્લો ખર્ચ સેવ કરો",
      purchaseCardTitle: "ખરીદી / સ્ટોક આવક નોંધો",
      confirmPurchaseBtn: "ખરીદી સ્ટોક સેવ કરો",
      queryCardTitle: "બોલીને પૂછો · ખાનગી જવાબ",
      privacyVeilLabel: "કાઉન્ટર પ્રાઇવસી પડદો ચાલુ",
      showPrivateAnswer: "ખાનગી જવાબ બતાવો",
      hidePrivateAnswer: "જવાબ છુપાવો",
      audioSuppressedHint: "ગ્રાહકો સામે ખાનગી નફો/ગલ્લો રોકડ સુરક્ષિત રાખવા અવાજ બંધ છે.",
      speakAnswer: "જવાબ સાંભળો"
    },
    khata: {
      title: "ગ્રાહક ખાતું અને જોખમ",
      searchPlaceholder: "નામ, ફોન કે ઉપનામથી શોધો...",
      addCustomer: "નવો ગ્રાહક",
      totalReceivable: "કુલ લેણું (ઉધાર)",
      overdueCount: "બાકી મુદત (RED)",
      allFilter: "બધા",
      noCustomers: "કોઈ ગ્રાહક મળ્યો નથી.",
      statementTitle: "ગ્રાહક ખાતા વિગત",
      ledgerHistory: "વ્યવહાર ઇતિહાસ",
      recentInvoices: "તાજેતરના બિલ",
      recordPayment: "જમા નોંધો",
      callCustomer: "કૉલ કરો",
      sendSmsReminder: "SMS રિમાઇન્ડર",
      cashReceivedLabel: "રોકડ મળી (₹)",
      upiReceivedLabel: "UPI મળ્યા (₹)",
      submitPayment: "જમા સેવ કરો",
      displayNameLabel: "ગ્રાહકનું નામ",
      phoneLabel: "ફોન નંબર",
      creditLimitLabel: "ઉધાર મર્યાદા (₹)",
      billingCycleDayLabel: "માસિક બિલ દિવસ (1–28, વૈકલ્પિક)",
      openingBalanceLabel: "શરૂઆતનું બાકી (₹)",
      saveCustomer: "ગ્રાહક ઉમેરો",
      riskGreen: "Green · સમયસર",
      riskAmber: "Amber · ધ્યાન",
      riskRed: "Red · બાકી"
    },
    inventory: {
      title: "સ્ટોક, FEFO અને છૂટક ડબ્બા",
      subtitle: "એક્સપાયરી એલર્ટ, છૂટક માલની તાજગી અને રીઓર્ડર અંદાજ.",
      addPurchase: "ખરીદી / માલ આવક ઉમેરો",
      expiryTitle: "એક્સપાયરી નજીકના FEFO બેચ",
      looseBinsTitle: "છૂટક ડબ્બાની તાજગી",
      lowStockTitle: "ઓછો સ્ટોક અને રીઓર્ડર",
      deadStockTitle: "ડેડ સ્ટોક રોકાયેલ મૂડી",
      markBinEmptied: "ડબ્બો ખાલી / તાજો કર્યો",
      seasonalLabel: "સીઝનલ (Seasonal)",
      totalLockedCapital: "રોકાયેલ મૂડી"
    },
    galla: {
      title: "ગલ્લો રોકડ અને દિવસ બંધ (EOD)",
      subtitle: "દૈનિક ખર્ચ, માલિક ઉપાડ અને ગલ્લા મિલાન.",
      openingFloat: "શરૂઆતનો ગલ્લો",
      expectedCash: "ગલ્લામાં અપેક્ષિત રોકડ",
      upiTotal: "કુલ UPI",
      addExpenseTitle: "ખર્ચ / માલિક ઉપાડ ઉમેરો",
      saveExpense: "ખર્ચ સેવ કરો",
      todayExpenses: "આજના ખર્ચ અને ઉપાડ",
      eodTitle: "દિવસ બંધ / ગલ્લો મિલાન",
      actualCashLabel: "ગણતરીમાં મળેલ રોકડ (₹)",
      liveVariance: "તફાવત (Variance)",
      closeDayBtn: "દિવસ બંધ અને મિલાન કરો",
      voidInvoiceBtn: "બિલ રદ / પરત"
    },
    copilot: {
      title: "મોર્નિંગ કોપાયલટ અને દૈનિક સૂચનો",
      subtitle: "ભાવ સૂચન, એક્સપાયરી છૂટ, રીઓર્ડર અને બાકી રિમાઇન્ડર ચકાસો.",
      runDateLabel: "તારીખ",
      filterAll: "બધા",
      filterPending: "બાકી",
      filterExecuted: "મંજૂર / લાગુ",
      filterDismissed: "રદ",
      approveApply: "મંજૂર અને લાગુ કરો",
      dismiss: "રદ કરો",
      overridePriceLabel: "નવો ભાવ બદલો (₹, વૈકલ્પિક)",
      noActions: "આ ફિલ્ટરમાં કોઈ કોપાયલટ સૂચન નથી.",
      humanApprovalHint: "કોઈ પણ ભાવ કે છૂટ આપમેળે બદલાતા નથી — તમારી મંજૂરી જરૂરી છે."
    }
  }
};

export function getFeatureLabels(locale: AppLocale): FeatureLabels {
  if (locale === "hi") return FEATURE_TRANSLATIONS.hi;
  if (locale === "gu") return FEATURE_TRANSLATIONS.gu;
  return FEATURE_TRANSLATIONS.en;
}
